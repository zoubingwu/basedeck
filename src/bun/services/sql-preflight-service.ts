import { asRecord, asString } from "../../shared/coercion";
import type {
  AgentSQLApprovalPreview,
  AgentSQLRiskLevel,
  AgentSQLStatementKind,
  ConnectionProfile,
  SQLResult,
} from "../../shared/contracts";
import { analyzeSingleSQL } from "../../shared/sql-analysis";
import type { ConnectorGatewayService } from "./connector-gateway-service";

type SQLPreflightOptions = {
  namespace?: string;
};

type PreviewEnhancement = {
  targets?: string[];
  warnings?: string[];
  planSummary?: string[];
  estimatedRows?: number;
  fullScan?: boolean;
};

type PostgresPlanNode = {
  "Node Type"?: unknown;
  "Relation Name"?: unknown;
  "Plan Rows"?: unknown;
  Plans?: unknown;
};

function dedupe(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }

    seen.add(trimmed);
    result.push(trimmed);
  }

  return result;
}

function coerceFiniteNumber(value: unknown): number | undefined {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function buildStaticSummary(
  statementKind: AgentSQLStatementKind,
  targets: string[],
): string {
  const targetSummary =
    targets.length > 0 ? ` Targets: ${targets.join(", ")}.` : "";

  switch (statementKind) {
    case "read":
      return `This statement appears read-only.${targetSummary}`;
    case "write_dml":
      return `This statement modifies existing data.${targetSummary}`;
    case "write_ddl":
      return `This statement changes database structure or permissions.${targetSummary}`;
    case "transaction_or_session":
      return `This statement changes transaction or session state.${targetSummary}`;
    case "unknown":
    default:
      return `BaseDeck could not reliably classify this statement beyond treating it as a write.${targetSummary}`;
  }
}

function baseWarnings(
  statementKind: AgentSQLStatementKind,
  targets: string[],
): string[] {
  const warnings: string[] = [];

  if (statementKind === "transaction_or_session") {
    warnings.push(
      "Transaction or session commands can change the behavior of later statements.",
    );
  }

  if (statementKind === "unknown") {
    warnings.push(
      "This statement may have hidden side effects. Review it as high risk.",
    );
  }

  if (
    statementKind !== "read" &&
    statementKind !== "transaction_or_session" &&
    targets.length === 0
  ) {
    warnings.push("BaseDeck could not determine the target objects.");
  }

  return warnings;
}

function buildRiskLevel(
  statementKind: AgentSQLStatementKind,
  fullScan: boolean,
): AgentSQLRiskLevel {
  if (statementKind === "read") {
    return "low";
  }

  if (
    statementKind === "write_ddl" ||
    statementKind === "transaction_or_session" ||
    statementKind === "unknown" ||
    fullScan
  ) {
    return "high";
  }

  return "medium";
}

function buildExplainQuery(
  profile: ConnectionProfile,
  query: string,
): string | null {
  switch (profile.kind) {
    case "postgres":
      return `EXPLAIN (FORMAT JSON) ${query}`;
    case "mysql":
    case "tidb":
      return `EXPLAIN ${query}`;
    case "sqlite":
    case "d1":
      return `EXPLAIN QUERY PLAN ${query}`;
    case "bigquery":
    default:
      return null;
  }
}

function summarizePlanEntry(
  label: string,
  rows?: number,
  extra?: string,
): string {
  const pieces = [label];
  if (typeof rows === "number") {
    pieces.push(`~${rows} rows`);
  }
  if (extra) {
    pieces.push(extra);
  }
  return pieces.join(" ");
}

function parsePostgresPlan(result: SQLResult): PreviewEnhancement {
  const rawPlan =
    result.rows?.[0]?.["QUERY PLAN"] ?? result.rows?.[0]?.query_plan ?? null;

  let parsedPlan = rawPlan;
  if (typeof parsedPlan === "string") {
    try {
      parsedPlan = JSON.parse(parsedPlan);
    } catch {
      parsedPlan = null;
    }
  }

  const planRoot = Array.isArray(parsedPlan) ? parsedPlan[0] : parsedPlan;
  const rootRecord = asRecord(planRoot);
  const planNode = asRecord(rootRecord?.Plan) as PostgresPlanNode | null;
  if (!planNode) {
    return {};
  }

  const targets: string[] = [];
  const planSummary: string[] = [];
  let estimatedRows = coerceFiniteNumber(planNode["Plan Rows"]);
  let fullScan = false;

  const visit = (node: PostgresPlanNode) => {
    const nodeType = asString(node["Node Type"]);
    const relationName = asString(node["Relation Name"]);
    const nodeRows = coerceFiniteNumber(node["Plan Rows"]);

    if (!estimatedRows && typeof nodeRows === "number") {
      estimatedRows = nodeRows;
    }

    if (relationName) {
      targets.push(relationName);
    }

    if (
      nodeType === "Seq Scan" ||
      nodeType === "Parallel Seq Scan" ||
      nodeType === "CTE Scan"
    ) {
      fullScan = true;
    }

    if (nodeType && planSummary.length < 4) {
      const label = relationName ? `${nodeType} on ${relationName}` : nodeType;
      planSummary.push(summarizePlanEntry(label, nodeRows));
    }

    const children = Array.isArray(node.Plans) ? node.Plans : [];
    for (const child of children) {
      const childNode = asRecord(child) as PostgresPlanNode | null;
      if (childNode) {
        visit(childNode);
      }
    }
  };

  visit(planNode);

  const warnings = fullScan
    ? ["Execution plan indicates a full scan on at least one relation."]
    : [];

  return {
    targets: dedupe(targets),
    warnings,
    planSummary: dedupe(planSummary),
    estimatedRows,
    fullScan,
  };
}

function parseMySQLExplain(result: SQLResult): PreviewEnhancement {
  const targets: string[] = [];
  const planSummary: string[] = [];
  const warnings: string[] = [];
  let estimatedRows = 0;
  let sawEstimate = false;
  let fullScan = false;

  for (const row of result.rows || []) {
    const tableName = asString(row.table) || asString(row.table_name);
    const accessType = asString(row.type) || asString(row.access_type);
    const extra = asString(row.Extra) || asString(row.extra);
    const rowsExamined =
      coerceFiniteNumber(row.rows) ??
      coerceFiniteNumber(row.filtered) ??
      undefined;

    if (tableName) {
      targets.push(tableName);
    }

    if (typeof rowsExamined === "number") {
      estimatedRows += rowsExamined;
      sawEstimate = true;
    }

    if (accessType === "ALL") {
      fullScan = true;
    }

    if (tableName && planSummary.length < 4) {
      const label = accessType ? `${accessType} on ${tableName}` : tableName;
      planSummary.push(summarizePlanEntry(label, rowsExamined, extra));
    }
  }

  if (fullScan) {
    warnings.push("Execution plan indicates a full table scan.");
  }

  return {
    targets: dedupe(targets),
    warnings,
    planSummary: dedupe(planSummary),
    estimatedRows: sawEstimate ? estimatedRows : undefined,
    fullScan,
  };
}

function parseSQLiteExplain(result: SQLResult): PreviewEnhancement {
  const targets: string[] = [];
  const planSummary: string[] = [];
  const warnings: string[] = [];
  let fullScan = false;

  for (const row of result.rows || []) {
    const detail = asString(row.detail);
    if (!detail) {
      continue;
    }

    if (planSummary.length < 4) {
      planSummary.push(detail);
    }

    const relationMatch = detail.match(/\b(?:SCAN|SEARCH)\s+([^\s]+)/i);
    if (relationMatch?.[1]) {
      targets.push(relationMatch[1]);
    }

    if (/^\s*SCAN\b/i.test(detail)) {
      fullScan = true;
    }
  }

  if (fullScan) {
    warnings.push("Query plan indicates a full scan.");
  }

  return {
    targets: dedupe(targets),
    warnings,
    planSummary: dedupe(planSummary),
    fullScan,
  };
}

function parseExplainResult(
  profile: ConnectionProfile,
  result: SQLResult,
): PreviewEnhancement {
  switch (profile.kind) {
    case "postgres":
      return parsePostgresPlan(result);
    case "mysql":
    case "tidb":
      return parseMySQLExplain(result);
    case "sqlite":
    case "d1":
      return parseSQLiteExplain(result);
    case "bigquery":
    default:
      return {};
  }
}

export class SQLPreflightService {
  constructor(private readonly connectorService: ConnectorGatewayService) {}

  async previewSQLImpact(
    profile: ConnectionProfile,
    query: string,
    options?: SQLPreflightOptions,
  ): Promise<AgentSQLApprovalPreview> {
    const analysis = analyzeSingleSQL(query);
    const targets = [...analysis.targets];
    const warnings = baseWarnings(analysis.statementKind, targets);
    let estimatedRows: number | undefined;
    let planSummary: string[] | undefined;
    let fullScan = false;

    const explainQuery =
      analysis.statementKind === "write_dml"
        ? buildExplainQuery(profile, analysis.normalized)
        : null;

    if (explainQuery) {
      try {
        const result = await this.connectorService.executeSQL(
          profile,
          explainQuery,
          {
            namespace: options?.namespace,
          },
        );
        const enhancement = parseExplainResult(profile, result);
        targets.push(...(enhancement.targets || []));
        warnings.push(...(enhancement.warnings || []));
        planSummary = enhancement.planSummary?.length
          ? enhancement.planSummary
          : undefined;
        estimatedRows = enhancement.estimatedRows;
        fullScan = enhancement.fullScan === true;
      } catch (error) {
        warnings.push(
          error instanceof Error
            ? `Could not collect extra execution details: ${error.message}`
            : "Could not collect extra execution details.",
        );
      }
    }

    const finalTargets = dedupe(targets);

    return {
      connectorKind: profile.kind,
      classification: analysis.classification,
      statementKind: analysis.statementKind,
      riskLevel: buildRiskLevel(analysis.statementKind, fullScan),
      summary: buildStaticSummary(analysis.statementKind, finalTargets),
      targets: finalTargets,
      warnings: dedupe(warnings),
      estimatedRows,
      planSummary,
    };
  }
}
