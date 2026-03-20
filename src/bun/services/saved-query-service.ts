import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import { APP_ERROR_CODES, createAppError } from "../../shared/app-errors";
import { CONFIG_DIR_NAME, SAVED_SQL_DIR_NAME } from "../../shared/app-identity";
import type {
  AgentSQLClassification,
  SavedQueryDetail,
  SavedQuerySummary,
  SaveSavedQueryInput,
} from "../../shared/contracts";
import { classifySingleSQL } from "./agent-mcp-tooling";

const FILE_EXTENSION = ".sql";
const INVALID_FILE_CHAR_RE = /[<>:"/\\|?*\u0000-\u001f]/g;
const TIMESTAMP_PREFIX_RE = /^\d{8}-\d{6}-\d{3}\s+/;

function toTimestamp(date = new Date()): string {
  const pad = (value: number, size = 2) => String(value).padStart(size, "0");

  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "-",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
    "-",
    pad(date.getMilliseconds(), 3),
  ].join("");
}

function collapseWhitespace(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

function sanitizeTitle(input: string): string {
  const normalized = collapseWhitespace(
    input.replace(INVALID_FILE_CHAR_RE, " "),
  );

  if (!normalized) {
    return "SQL";
  }

  return normalized.slice(0, 96).trim() || "SQL";
}

function fallbackTitleFromSQL(sql: string): string {
  const flattened = collapseWhitespace(sql);
  if (!flattened) {
    return "SQL";
  }

  return flattened.slice(0, 96).trim() || "SQL";
}

function resolveTitle(inputTitle: string | undefined, sql: string): string {
  const preferred = sanitizeTitle(inputTitle || "");
  if (preferred !== "SQL" || collapseWhitespace(inputTitle || "")) {
    return preferred;
  }

  return sanitizeTitle(fallbackTitleFromSQL(sql));
}

function toDisplayTitle(fileName: string): string {
  const baseName = basename(
    fileName.endsWith(FILE_EXTENSION)
      ? fileName.slice(0, -FILE_EXTENSION.length)
      : fileName,
  );
  const title = baseName.replace(TIMESTAMP_PREFIX_RE, "").trim();
  return title || "SQL";
}

function summarizeQuery(fileName: string, updatedAt: Date): SavedQuerySummary {
  return {
    id: fileName,
    fileName: basename(fileName),
    title: toDisplayTitle(fileName),
    updatedAt: updatedAt.toISOString(),
  };
}

function classifyQuery(sql: string): AgentSQLClassification {
  return classifySingleSQL(sql).classification;
}

export class SavedQueryService {
  private readonly baseDir: string;

  constructor(baseDir?: string) {
    this.baseDir =
      baseDir || join(homedir(), CONFIG_DIR_NAME, SAVED_SQL_DIR_NAME);
  }

  private getConnectionDir(connectionId: string): string {
    return resolve(this.baseDir, connectionId);
  }

  private normalizeSavedQueryId(savedQueryId: string): string {
    const normalized = savedQueryId.trim().replaceAll("\\", "/");
    if (!normalized) {
      throw createAppError(
        APP_ERROR_CODES.SAVED_QUERY_ID_REQUIRED,
        "saved query ID cannot be empty",
      );
    }

    const parts = normalized.split("/").filter((part) => part.length > 0);
    if (
      parts.length === 0 ||
      parts.some((part) => part === "." || part === "..") ||
      !parts.at(-1)?.endsWith(FILE_EXTENSION)
    ) {
      throw createAppError(
        APP_ERROR_CODES.SAVED_QUERY_NOT_FOUND,
        `saved query '${normalized}' was not found`,
      );
    }

    return parts.join("/");
  }

  private toSavedQueryId(connectionDir: string, filePath: string): string {
    return relative(connectionDir, filePath).split(sep).join("/");
  }

  private async readStatSafe(filePath: string) {
    try {
      return await stat(filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  private async ensureConnectionDir(connectionId: string): Promise<string> {
    const dir = this.getConnectionDir(connectionId);
    await mkdir(dir, { recursive: true, mode: 0o750 });
    return dir;
  }

  private async resolveExistingPath(
    connectionId: string,
    savedQueryId: string,
  ): Promise<string> {
    const connectionDir = this.getConnectionDir(connectionId);
    const id = this.normalizeSavedQueryId(savedQueryId);
    const filePath = resolve(connectionDir, id);
    const rootPrefix = `${connectionDir}${sep}`;

    if (filePath !== connectionDir && !filePath.startsWith(rootPrefix)) {
      throw createAppError(
        APP_ERROR_CODES.SAVED_QUERY_NOT_FOUND,
        `saved query '${id}' was not found`,
      );
    }

    const fileStat = await this.readStatSafe(filePath);

    if (!fileStat?.isFile()) {
      throw createAppError(
        APP_ERROR_CODES.SAVED_QUERY_NOT_FOUND,
        `saved query '${id}' was not found`,
      );
    }

    return filePath;
  }

  private async nextFileName(
    connectionId: string,
    title: string,
  ): Promise<string> {
    const dir = await this.ensureConnectionDir(connectionId);
    const timestamp = toTimestamp();
    let attempt = 0;

    while (true) {
      const suffix = attempt === 0 ? "" : ` ${attempt + 1}`;
      const fileName = `${timestamp} ${title}${suffix}${FILE_EXTENSION}`;
      const filePath = join(dir, fileName);
      const existing = await this.readStatSafe(filePath);

      if (!existing) {
        return fileName;
      }

      attempt += 1;
    }
  }

  private async walkSavedQueries(
    connectionDir: string,
    currentDir: string,
  ): Promise<SavedQuerySummary[]> {
    const entries = await readdir(currentDir, { withFileTypes: true });
    const sortedEntries = [...entries].sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) {
        return -1;
      }
      if (!a.isDirectory() && b.isDirectory()) {
        return 1;
      }
      return a.name.localeCompare(b.name);
    });
    const summaries: SavedQuerySummary[] = [];

    for (const entry of sortedEntries) {
      const entryPath = join(currentDir, entry.name);
      if (entry.isDirectory()) {
        summaries.push(
          ...(await this.walkSavedQueries(connectionDir, entryPath)),
        );
        continue;
      }

      if (!entry.isFile() || !entry.name.endsWith(FILE_EXTENSION)) {
        continue;
      }

      const fileStat = await stat(entryPath);
      const savedQueryId = this.toSavedQueryId(connectionDir, entryPath);
      summaries.push(summarizeQuery(savedQueryId, fileStat.mtime));
    }

    return summaries;
  }

  async list(connectionId: string): Promise<SavedQuerySummary[]> {
    const connectionDir = this.getConnectionDir(connectionId);

    try {
      await stat(connectionDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        return [];
      }
      throw error;
    }

    return this.walkSavedQueries(connectionDir, connectionDir);
  }

  async read(
    connectionId: string,
    savedQueryId: string,
  ): Promise<SavedQueryDetail> {
    const filePath = await this.resolveExistingPath(connectionId, savedQueryId);
    const [sql, fileStat] = await Promise.all([
      readFile(filePath, "utf8"),
      stat(filePath),
    ]);
    const connectionDir = this.getConnectionDir(connectionId);
    const savedQueryPath = this.toSavedQueryId(connectionDir, filePath);

    return {
      ...summarizeQuery(savedQueryPath, fileStat.mtime),
      sql,
      classification: classifyQuery(sql),
    };
  }

  async save(
    connectionId: string,
    input: SaveSavedQueryInput,
  ): Promise<SavedQueryDetail> {
    const sql = input.sql.trim();
    if (!sql) {
      throw new Error("SQL cannot be empty");
    }

    const title = resolveTitle(input.title, sql);
    const fileName = await this.nextFileName(connectionId, title);
    const dir = this.getConnectionDir(connectionId);
    const filePath = join(dir, fileName);

    await writeFile(filePath, `${sql}\n`, {
      mode: 0o600,
    });

    return this.read(connectionId, fileName);
  }

  async delete(connectionId: string, savedQueryId: string): Promise<void> {
    const filePath = await this.resolveExistingPath(connectionId, savedQueryId);
    await rm(filePath);
  }
}
