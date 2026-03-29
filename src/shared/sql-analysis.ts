import type {
  AgentSQLClassification,
  AgentSQLStatementKind,
} from "./contracts";

const READ_KEYWORDS = new Set([
  "SELECT",
  "SHOW",
  "DESCRIBE",
  "DESC",
  "EXPLAIN",
  "PRAGMA",
  "VALUES",
  "TABLE",
]);

const WRITE_DML_KEYWORDS = new Set([
  "INSERT",
  "UPDATE",
  "DELETE",
  "UPSERT",
  "MERGE",
  "REPLACE",
]);

const WRITE_DDL_KEYWORDS = new Set([
  "CREATE",
  "ALTER",
  "DROP",
  "TRUNCATE",
  "GRANT",
  "REVOKE",
  "ANALYZE",
  "OPTIMIZE",
  "REINDEX",
  "VACUUM",
  "ATTACH",
  "DETACH",
  "COMMENT",
  "RENAME",
]);

const TRANSACTION_OR_SESSION_KEYWORDS = new Set([
  "BEGIN",
  "START",
  "COMMIT",
  "ROLLBACK",
  "LOCK",
  "UNLOCK",
  "SET",
  "USE",
  "PREPARE",
  "DEALLOCATE",
]);

const UNKNOWN_SIDE_EFFECT_KEYWORDS = new Set([
  "CALL",
  "COPY",
  "DO",
  "EXEC",
  "EXECUTE",
]);

const EXPLAIN_OPTION_KEYWORDS = new Set([
  "ANALYZE",
  "VERBOSE",
  "COSTS",
  "SETTINGS",
  "BUFFERS",
  "WAL",
  "TIMING",
  "SUMMARY",
]);

type StatementAnalysis = {
  statementKind: AgentSQLStatementKind;
  targets: string[];
};

export type SingleSQLAnalysis = {
  normalized: string;
  classification: AgentSQLClassification;
  statementKind: AgentSQLStatementKind;
  targets: string[];
};

function isWhitespace(char: string): boolean {
  return /\s/.test(char);
}

function isWordStart(char: string): boolean {
  return /[A-Za-z_]/.test(char);
}

function isWordPart(char: string): boolean {
  return /[A-Za-z0-9_$]/.test(char);
}

function isHashLineCommentStart(sql: string, index: number): boolean {
  if (sql[index] !== "#") {
    return false;
  }

  if (index === 0) {
    return true;
  }

  return isWhitespace(sql[index - 1]);
}

function readDollarQuoteTag(sql: string, index: number): string | null {
  if (sql[index] !== "$") {
    return null;
  }

  let cursor = index + 1;
  if (sql[cursor] === "$") {
    return "$$";
  }

  if (!/[A-Za-z_]/.test(sql[cursor] || "")) {
    return null;
  }

  cursor += 1;
  while (cursor < sql.length && /[A-Za-z0-9_]/.test(sql[cursor] || "")) {
    cursor += 1;
  }

  return sql[cursor] === "$" ? sql.slice(index, cursor + 1) : null;
}

function skipDelimited(
  sql: string,
  index: number,
  delimiter: "'" | '"' | "`",
): number {
  let cursor = index + 1;
  while (cursor < sql.length) {
    const char = sql[cursor];
    if (char === "\\") {
      cursor += 2;
      continue;
    }

    if (char === delimiter) {
      if (sql[cursor + 1] === delimiter) {
        cursor += 2;
        continue;
      }
      return cursor + 1;
    }

    cursor += 1;
  }

  return sql.length;
}

function skipDollarQuoted(sql: string, index: number, tag: string): number {
  const closeIndex = sql.indexOf(tag, index + tag.length);
  return closeIndex === -1 ? sql.length : closeIndex + tag.length;
}

function skipQuoted(sql: string, index: number): number {
  const char = sql[index];
  if (char === "'" || char === '"' || char === "`") {
    return skipDelimited(sql, index, char);
  }

  const dollarTag = readDollarQuoteTag(sql, index);
  if (dollarTag) {
    return skipDollarQuoted(sql, index, dollarTag);
  }

  return index;
}

function skipNestedBlockComment(sql: string, index: number): number {
  let depth = 1;
  let cursor = index + 2;

  while (cursor < sql.length && depth > 0) {
    if (sql[cursor] === "'" || sql[cursor] === '"' || sql[cursor] === "`") {
      cursor = skipQuoted(sql, cursor);
      continue;
    }

    const dollarTag = readDollarQuoteTag(sql, cursor);
    if (dollarTag) {
      cursor = skipDollarQuoted(sql, cursor, dollarTag);
      continue;
    }

    if (sql[cursor] === "/" && sql[cursor + 1] === "*") {
      depth += 1;
      cursor += 2;
      continue;
    }

    if (sql[cursor] === "*" && sql[cursor + 1] === "/") {
      depth -= 1;
      cursor += 2;
      continue;
    }

    cursor += 1;
  }

  return cursor;
}

export function stripSQLComments(sql: string): string {
  let output = "";
  let index = 0;

  while (index < sql.length) {
    const char = sql[index];

    if (char === "'" || char === '"' || char === "`") {
      const nextIndex = skipQuoted(sql, index);
      output += sql.slice(index, nextIndex);
      index = nextIndex;
      continue;
    }

    const dollarTag = readDollarQuoteTag(sql, index);
    if (dollarTag) {
      const nextIndex = skipDollarQuoted(sql, index, dollarTag);
      output += sql.slice(index, nextIndex);
      index = nextIndex;
      continue;
    }

    if (char === "-" && sql[index + 1] === "-") {
      output += " ";
      index += 2;
      while (index < sql.length && sql[index] !== "\n") {
        index += 1;
      }
      continue;
    }

    if (isHashLineCommentStart(sql, index)) {
      output += " ";
      index += 1;
      while (index < sql.length && sql[index] !== "\n") {
        index += 1;
      }
      continue;
    }

    if (char === "/" && sql[index + 1] === "*") {
      output += " ";
      index = skipNestedBlockComment(sql, index);
      continue;
    }

    output += char;
    index += 1;
  }

  return output.trim();
}

export function splitSQLStatements(sql: string): string[] {
  const statements: string[] = [];
  let statementStart = 0;
  let index = 0;

  while (index < sql.length) {
    const nextIndex = skipQuoted(sql, index);
    if (nextIndex !== index) {
      index = nextIndex;
      continue;
    }

    if (sql[index] === ";") {
      const statement = sql.slice(statementStart, index).trim();
      if (statement) {
        statements.push(statement);
      }
      statementStart = index + 1;
    }

    index += 1;
  }

  const tail = sql.slice(statementStart).trim();
  if (tail) {
    statements.push(tail);
  }

  return statements;
}

function skipWhitespace(sql: string, index: number): number {
  let cursor = index;
  while (cursor < sql.length && isWhitespace(sql[cursor])) {
    cursor += 1;
  }
  return cursor;
}

function readWord(
  sql: string,
  index: number,
): { raw: string; keyword: string; end: number } | null {
  const cursor = skipWhitespace(sql, index);
  if (!isWordStart(sql[cursor] || "")) {
    return null;
  }

  let end = cursor + 1;
  while (end < sql.length && isWordPart(sql[end] || "")) {
    end += 1;
  }

  const raw = sql.slice(cursor, end);
  return {
    raw,
    keyword: raw.toUpperCase(),
    end,
  };
}

function consumeKeyword(
  sql: string,
  index: number,
  keyword: string,
): number | null {
  const word = readWord(sql, index);
  if (!word || word.keyword !== keyword) {
    return null;
  }
  return word.end;
}

function skipBalancedParentheses(sql: string, index: number): number {
  if (sql[index] !== "(") {
    return index;
  }

  let depth = 0;
  let cursor = index;

  while (cursor < sql.length) {
    const nextIndex = skipQuoted(sql, cursor);
    if (nextIndex !== cursor) {
      cursor = nextIndex;
      continue;
    }

    if (sql[cursor] === "(") {
      depth += 1;
      cursor += 1;
      continue;
    }

    if (sql[cursor] === ")") {
      depth -= 1;
      cursor += 1;
      if (depth === 0) {
        return cursor;
      }
      continue;
    }

    cursor += 1;
  }

  return sql.length;
}

function readIdentifierPart(
  sql: string,
  index: number,
): { value: string; end: number } | null {
  const cursor = skipWhitespace(sql, index);
  const char = sql[cursor];

  if (char === '"' || char === "`") {
    const end = skipQuoted(sql, cursor);
    return {
      value: sql.slice(cursor, end),
      end,
    };
  }

  if (!isWordStart(char || "")) {
    return null;
  }

  let end = cursor + 1;
  while (end < sql.length && /[A-Za-z0-9_$]/.test(sql[end] || "")) {
    end += 1;
  }

  return {
    value: sql.slice(cursor, end),
    end,
  };
}

function readObjectReference(
  sql: string,
  index: number,
): { value: string; end: number } | null {
  const firstPart = readIdentifierPart(sql, index);
  if (!firstPart) {
    return null;
  }

  const parts = [firstPart.value];
  let cursor = firstPart.end;

  while (true) {
    const gap = skipWhitespace(sql, cursor);
    if (sql[gap] !== ".") {
      break;
    }

    const nextPart = readIdentifierPart(sql, gap + 1);
    if (!nextPart) {
      break;
    }

    parts.push(nextPart.value);
    cursor = nextPart.end;
  }

  return {
    value: parts.join("."),
    end: cursor,
  };
}

function readTopLevelWords(sql: string): string[] {
  const words: string[] = [];
  let depth = 0;
  let index = 0;

  while (index < sql.length) {
    const nextIndex = skipQuoted(sql, index);
    if (nextIndex !== index) {
      index = nextIndex;
      continue;
    }

    const char = sql[index];
    if (char === "(") {
      depth += 1;
      index += 1;
      continue;
    }

    if (char === ")") {
      depth = Math.max(0, depth - 1);
      index += 1;
      continue;
    }

    if (depth === 0) {
      const word = readWord(sql, index);
      if (word && word.end > index) {
        words.push(word.keyword);
        index = word.end;
        continue;
      }
    }

    index += 1;
  }

  return words;
}

function dedupeTargets(values: string[]): string[] {
  const seen = new Set<string>();
  const targets: string[] = [];

  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    targets.push(trimmed);
  }

  return targets;
}

export function classifyStatementKind(
  statementKind: AgentSQLStatementKind,
): AgentSQLClassification {
  return statementKind === "read" ? "read" : "write";
}

function mergeStatementKinds(
  kinds: AgentSQLStatementKind[],
): AgentSQLStatementKind {
  if (kinds.includes("unknown")) {
    return "unknown";
  }
  if (kinds.includes("transaction_or_session")) {
    return "transaction_or_session";
  }
  if (kinds.includes("write_ddl")) {
    return "write_ddl";
  }
  if (kinds.includes("write_dml")) {
    return "write_dml";
  }
  return "read";
}

function hasTopLevelSelectInto(statement: string): boolean {
  const words = readTopLevelWords(statement);
  const selectIndex = words.indexOf("SELECT");
  if (selectIndex === -1) {
    return false;
  }

  const fromIndex = words.indexOf("FROM");
  const intoIndex = words.indexOf("INTO");
  if (intoIndex === -1) {
    return false;
  }

  if (fromIndex === -1) {
    return intoIndex > selectIndex;
  }

  return intoIndex > selectIndex && intoIndex < fromIndex;
}

function analyzeExplainStatement(statement: string): StatementAnalysis {
  let cursor = consumeKeyword(statement, 0, "EXPLAIN") ?? 0;
  let hasAnalyze = false;

  while (cursor < statement.length) {
    cursor = skipWhitespace(statement, cursor);
    if (cursor >= statement.length) {
      break;
    }

    if (statement[cursor] === "(") {
      const end = skipBalancedParentheses(statement, cursor);
      const options = statement.slice(cursor + 1, end - 1);
      if (/\bANALYZE\b/i.test(options)) {
        hasAnalyze = true;
      }
      cursor = end;
      break;
    }

    const word = readWord(statement, cursor);
    if (!word) {
      break;
    }

    if (EXPLAIN_OPTION_KEYWORDS.has(word.keyword)) {
      hasAnalyze ||= word.keyword === "ANALYZE";
      cursor = word.end;
      continue;
    }

    if (word.keyword === "FORMAT") {
      cursor = word.end;
      const maybeValue = readWord(statement, cursor);
      cursor = maybeValue ? maybeValue.end : cursor;
      continue;
    }

    break;
  }

  const innerStatement = statement.slice(cursor).trim();
  if (!innerStatement) {
    return {
      statementKind: "read",
      targets: [],
    };
  }

  const inner = analyzeStatement(innerStatement);
  return {
    statementKind: hasAnalyze ? inner.statementKind : "read",
    targets: inner.targets,
  };
}

function parseSingleTargetAfterKeyword(
  statement: string,
  index: number,
  options?: {
    allowInto?: boolean;
    allowFrom?: boolean;
    allowOnly?: boolean;
  },
): string[] {
  let cursor = index;

  if (options?.allowInto) {
    cursor = consumeKeyword(statement, cursor, "INTO") ?? cursor;
  }
  if (options?.allowFrom) {
    cursor = consumeKeyword(statement, cursor, "FROM") ?? cursor;
  }
  if (options?.allowOnly) {
    cursor = consumeKeyword(statement, cursor, "ONLY") ?? cursor;
  }

  const target = readObjectReference(statement, cursor);
  return target ? [target.value] : [];
}

function parseCreateTargets(statement: string, index: number): string[] {
  let cursor = index;

  while (true) {
    const word = readWord(statement, cursor);
    if (!word) {
      return [];
    }

    cursor = word.end;

    if (
      word.keyword === "OR" ||
      word.keyword === "REPLACE" ||
      word.keyword === "TEMP" ||
      word.keyword === "TEMPORARY" ||
      word.keyword === "UNIQUE" ||
      word.keyword === "UNLOGGED" ||
      word.keyword === "MATERIALIZED"
    ) {
      continue;
    }

    if (
      word.keyword === "TABLE" ||
      word.keyword === "VIEW" ||
      word.keyword === "INDEX" ||
      word.keyword === "SCHEMA" ||
      word.keyword === "DATABASE" ||
      word.keyword === "SEQUENCE" ||
      word.keyword === "TRIGGER" ||
      word.keyword === "FUNCTION" ||
      word.keyword === "PROCEDURE"
    ) {
      cursor = consumeKeyword(statement, cursor, "IF") ?? cursor;
      cursor = consumeKeyword(statement, cursor, "NOT") ?? cursor;
      cursor = consumeKeyword(statement, cursor, "EXISTS") ?? cursor;
      const target = readObjectReference(statement, cursor);
      return target ? [target.value] : [];
    }
  }
}

function parseObjectTargetsAfterTypeKeyword(
  statement: string,
  index: number,
): string[] {
  let cursor = index;

  while (true) {
    const word = readWord(statement, cursor);
    if (!word) {
      return [];
    }

    cursor = word.end;

    if (
      word.keyword === "TABLE" ||
      word.keyword === "VIEW" ||
      word.keyword === "INDEX" ||
      word.keyword === "SCHEMA" ||
      word.keyword === "DATABASE" ||
      word.keyword === "SEQUENCE" ||
      word.keyword === "TRIGGER" ||
      word.keyword === "FUNCTION" ||
      word.keyword === "PROCEDURE"
    ) {
      break;
    }
  }

  cursor = consumeKeyword(statement, cursor, "IF") ?? cursor;
  cursor = consumeKeyword(statement, cursor, "EXISTS") ?? cursor;
  cursor = consumeKeyword(statement, cursor, "ONLY") ?? cursor;

  const targets: string[] = [];
  while (true) {
    const target = readObjectReference(statement, cursor);
    if (!target) {
      break;
    }

    targets.push(target.value);
    cursor = skipWhitespace(statement, target.end);
    if (statement[cursor] !== ",") {
      break;
    }
    cursor += 1;
  }

  return targets;
}

function parseGrantOrRevokeTargets(statement: string, index: number): string[] {
  let cursor = index;

  while (cursor < statement.length) {
    const word = readWord(statement, cursor);
    if (!word) {
      return [];
    }

    cursor = word.end;
    if (word.keyword === "ON") {
      break;
    }
  }

  const word = readWord(statement, cursor);
  if (!word) {
    return [];
  }

  cursor = word.end;
  const targets: string[] = [];

  while (cursor < statement.length) {
    const target = readObjectReference(statement, cursor);
    if (!target) {
      break;
    }

    targets.push(target.value);
    cursor = skipWhitespace(statement, target.end);
    if (statement[cursor] !== ",") {
      break;
    }
    cursor += 1;
  }

  return targets;
}

function parseRenameTargets(statement: string, index: number): string[] {
  let cursor = index;
  const word = readWord(statement, cursor);
  if (!word) {
    return [];
  }

  cursor = word.end;
  const target = readObjectReference(statement, cursor);
  return target ? [target.value] : [];
}

function parseCommentTargets(statement: string, index: number): string[] {
  let cursor = index;

  while (cursor < statement.length) {
    const word = readWord(statement, cursor);
    if (!word) {
      return [];
    }

    cursor = word.end;
    if (word.keyword === "ON") {
      break;
    }
  }

  const objectType = readWord(statement, cursor);
  if (!objectType) {
    return [];
  }

  cursor = objectType.end;
  const target = readObjectReference(statement, cursor);
  return target ? [target.value] : [];
}

function parseMaintenanceTargets(statement: string, index: number): string[] {
  const target = readObjectReference(statement, index);
  return target ? [target.value] : [];
}

function analyzeLeadingKeywordStatement(statement: string): StatementAnalysis {
  const leadingWord = readWord(statement, 0);
  if (!leadingWord) {
    return {
      statementKind: "unknown",
      targets: [],
    };
  }

  switch (leadingWord.keyword) {
    case "WITH":
      return analyzeWithStatement(statement, leadingWord.end);
    case "SELECT":
      return {
        statementKind: hasTopLevelSelectInto(statement) ? "write_dml" : "read",
        targets: [],
      };
    case "SHOW":
    case "DESCRIBE":
    case "DESC":
    case "PRAGMA":
    case "VALUES":
    case "TABLE":
      return {
        statementKind: "read",
        targets: [],
      };
    case "EXPLAIN":
      return analyzeExplainStatement(statement);
    case "INSERT":
      return {
        statementKind: "write_dml",
        targets: parseSingleTargetAfterKeyword(statement, leadingWord.end, {
          allowInto: true,
        }),
      };
    case "UPDATE":
      return {
        statementKind: "write_dml",
        targets: parseSingleTargetAfterKeyword(statement, leadingWord.end, {
          allowOnly: true,
        }),
      };
    case "DELETE":
      return {
        statementKind: "write_dml",
        targets: parseSingleTargetAfterKeyword(statement, leadingWord.end, {
          allowFrom: true,
          allowOnly: true,
        }),
      };
    case "UPSERT":
      return {
        statementKind: "write_dml",
        targets: parseSingleTargetAfterKeyword(statement, leadingWord.end, {
          allowInto: true,
        }),
      };
    case "MERGE":
      return {
        statementKind: "write_dml",
        targets: parseSingleTargetAfterKeyword(statement, leadingWord.end, {
          allowInto: true,
        }),
      };
    case "REPLACE":
      return {
        statementKind: "write_dml",
        targets: parseSingleTargetAfterKeyword(statement, leadingWord.end, {
          allowInto: true,
        }),
      };
    case "CREATE":
      return {
        statementKind: "write_ddl",
        targets: parseCreateTargets(statement, leadingWord.end),
      };
    case "ALTER":
    case "DROP":
    case "TRUNCATE":
      return {
        statementKind: "write_ddl",
        targets: parseObjectTargetsAfterTypeKeyword(statement, leadingWord.end),
      };
    case "GRANT":
    case "REVOKE":
      return {
        statementKind: "write_ddl",
        targets: parseGrantOrRevokeTargets(statement, leadingWord.end),
      };
    case "COMMENT":
      return {
        statementKind: "write_ddl",
        targets: parseCommentTargets(statement, leadingWord.end),
      };
    case "RENAME":
      return {
        statementKind: "write_ddl",
        targets: parseRenameTargets(statement, leadingWord.end),
      };
    case "ANALYZE":
    case "OPTIMIZE":
    case "REINDEX":
    case "VACUUM":
    case "ATTACH":
    case "DETACH":
      return {
        statementKind: "write_ddl",
        targets: parseMaintenanceTargets(statement, leadingWord.end),
      };
    case "BEGIN":
    case "START":
    case "COMMIT":
    case "ROLLBACK":
    case "LOCK":
    case "UNLOCK":
    case "SET":
    case "USE":
    case "PREPARE":
    case "DEALLOCATE":
      return {
        statementKind: "transaction_or_session",
        targets: [],
      };
    case "CALL":
    case "COPY":
    case "DO":
    case "EXEC":
    case "EXECUTE":
      return {
        statementKind: "unknown",
        targets: [],
      };
    default:
      if (READ_KEYWORDS.has(leadingWord.keyword)) {
        return {
          statementKind: "read",
          targets: [],
        };
      }
      if (WRITE_DML_KEYWORDS.has(leadingWord.keyword)) {
        return {
          statementKind: "write_dml",
          targets: [],
        };
      }
      if (WRITE_DDL_KEYWORDS.has(leadingWord.keyword)) {
        return {
          statementKind: "write_ddl",
          targets: [],
        };
      }
      if (TRANSACTION_OR_SESSION_KEYWORDS.has(leadingWord.keyword)) {
        return {
          statementKind: "transaction_or_session",
          targets: [],
        };
      }
      if (UNKNOWN_SIDE_EFFECT_KEYWORDS.has(leadingWord.keyword)) {
        return {
          statementKind: "unknown",
          targets: [],
        };
      }
      return {
        statementKind: "unknown",
        targets: [],
      };
  }
}

function analyzeWithStatement(
  statement: string,
  startIndex: number,
): StatementAnalysis {
  let cursor = startIndex;
  const cteAnalyses: StatementAnalysis[] = [];

  cursor = consumeKeyword(statement, cursor, "RECURSIVE") ?? cursor;

  while (cursor < statement.length) {
    const cteName = readIdentifierPart(statement, cursor);
    if (!cteName) {
      return {
        statementKind: "unknown",
        targets: dedupeTargets(
          cteAnalyses.flatMap((analysis) => analysis.targets),
        ),
      };
    }

    cursor = cteName.end;
    cursor = skipWhitespace(statement, cursor);

    if (statement[cursor] === "(") {
      cursor = skipBalancedParentheses(statement, cursor);
      cursor = skipWhitespace(statement, cursor);
    }

    const asKeyword = consumeKeyword(statement, cursor, "AS");
    if (asKeyword === null) {
      return {
        statementKind: "unknown",
        targets: dedupeTargets(
          cteAnalyses.flatMap((analysis) => analysis.targets),
        ),
      };
    }
    cursor = asKeyword;

    cursor = consumeKeyword(statement, cursor, "NOT") ?? cursor;
    cursor = consumeKeyword(statement, cursor, "MATERIALIZED") ?? cursor;

    cursor = skipWhitespace(statement, cursor);
    if (statement[cursor] !== "(") {
      return {
        statementKind: "unknown",
        targets: dedupeTargets(
          cteAnalyses.flatMap((analysis) => analysis.targets),
        ),
      };
    }

    const bodyEnd = skipBalancedParentheses(statement, cursor);
    const body = statement.slice(cursor + 1, Math.max(cursor + 1, bodyEnd - 1));
    cteAnalyses.push(analyzeStatement(body));
    cursor = skipWhitespace(statement, bodyEnd);

    if (statement[cursor] !== ",") {
      break;
    }

    cursor += 1;
  }

  const mainStatement = statement.slice(cursor).trim();
  if (!mainStatement) {
    return {
      statementKind: mergeStatementKinds(
        cteAnalyses.map((analysis) => analysis.statementKind),
      ),
      targets: dedupeTargets(
        cteAnalyses.flatMap((analysis) => analysis.targets),
      ),
    };
  }

  const mainAnalysis = analyzeStatement(mainStatement);
  return {
    statementKind: mergeStatementKinds([
      mainAnalysis.statementKind,
      ...cteAnalyses.map((analysis) => analysis.statementKind),
    ]),
    targets: dedupeTargets([
      ...mainAnalysis.targets,
      ...cteAnalyses.flatMap((analysis) => analysis.targets),
    ]),
  };
}

function analyzeStatement(statement: string): StatementAnalysis {
  return analyzeLeadingKeywordStatement(statement.trim());
}

export function analyzeSingleSQL(sql: string): SingleSQLAnalysis {
  const normalized = stripSQLComments(sql);
  if (!normalized) {
    throw new Error("query cannot be empty");
  }

  const statements = splitSQLStatements(normalized);
  if (statements.length !== 1) {
    throw new Error("only single-statement SQL is supported");
  }

  const statement = statements[0];
  const analysis = analyzeStatement(statement);

  return {
    normalized: statement,
    statementKind: analysis.statementKind,
    classification: classifyStatementKind(analysis.statementKind),
    targets: dedupeTargets(analysis.targets),
  };
}

export function classifySingleSQL(sql: string): SingleSQLAnalysis {
  return analyzeSingleSQL(sql);
}
