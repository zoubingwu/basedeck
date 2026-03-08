import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { APP_BUNDLE_IDENTIFIER } from "../../shared/app-identity";
import type {
  ConnectionMetadata,
  DataEntityRef,
  EntityDataPage,
  EntityField,
  EntitySchema,
  RelationalTraits,
} from "../../shared/contracts";
import { CONFIG_DIR_NAME } from "../../shared/contracts";
import { classifySingleSQL } from "./agent-mcp-tooling";
import { logger } from "./logger-service";
import { MacOSKeychainSecretStore } from "./macos-keychain-secret-store";
import type { SecretStore } from "./secret-store";
import { SecretStoreError } from "./secret-store";

const CACHE_DIR_NAME = "schema-context";
const CACHE_FILE_VERSION = 1;
const CACHE_FLUSH_DELAY_MS = 750;
const CACHE_ENTITY_LIMIT = 5;
const CACHE_SAMPLE_ROW_LIMIT = 5;
const CACHE_SAMPLE_CELL_CHAR_LIMIT = 120;
const CACHE_KEY_SERVICE = APP_BUNDLE_IDENTIFIER;
const CACHE_KEY_ACCOUNT = "cache:schema-context:v1";
const CACHE_KEY_REASON = "access schema context cache encryption key";
const ENCRYPTION_ALGORITHM = "aes-256-gcm";
const ENCRYPTION_IV_BYTES = 12;

const SENSITIVE_COLUMN_RE =
  /(^|[_-])(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|refresh[_-]?token|authorization|auth|cookie|session|credential|private[_-]?key|client[_-]?secret|email|phone|mobile|ssn)([_-]|$)/i;
const SCHEMA_MUTATION_RE =
  /^(CREATE|ALTER|DROP|RENAME|COMMENT|ANALYZE|OPTIMIZE|REINDEX|VACUUM|ATTACH|DETACH)\b/i;

type CachedSample = {
  columns: string[];
  rows: string[][];
  updatedAt: string;
};

type CachedEntityContext = {
  entity: DataEntityRef;
  fields: EntityField[];
  relationalTraits?: RelationalTraits;
  sample?: CachedSample;
  lastAccessedAt: string;
  updatedAt: string;
};

type ConnectionSchemaContextSnapshot = {
  version: number;
  connectionId: string;
  updatedAt: string;
  entities: Record<string, CachedEntityContext>;
};

type EncryptedSnapshotEnvelope = {
  version: number;
  iv: string;
  tag: string;
  ciphertext: string;
};

type ConnectionSchemaContextEntry = {
  snapshot: ConnectionSchemaContextSnapshot;
  dirty: boolean;
};

type SchemaContextRenderOptions = {
  activeEntity?: DataEntityRef;
  maxEntities?: number;
};

type SchemaContextCacheServiceOptions = {
  baseDir?: string;
  secretStore?: SecretStore | null;
  registerProcessHandlers?: boolean;
  flushDelayMs?: number;
};

function toEntityKey(entity: DataEntityRef): string {
  return [
    entity.connectorKind,
    entity.entityType,
    entity.namespace || "",
    entity.name,
  ].join("|");
}

function cloneEntity(entity: DataEntityRef): DataEntityRef {
  return { ...entity };
}

function cloneFields(fields: EntityField[]): EntityField[] {
  return fields.map((field) => ({ ...field }));
}

function cloneRelationalTraits(
  relationalTraits?: RelationalTraits,
): RelationalTraits | undefined {
  if (!relationalTraits) {
    return undefined;
  }

  return {
    ...relationalTraits,
    primaryKey: relationalTraits.primaryKey
      ? [...relationalTraits.primaryKey]
      : undefined,
    foreignKeys: relationalTraits.foreignKeys?.map((foreignKey) => ({
      ...foreignKey,
      columnNames: [...foreignKey.columnNames],
      refColumnNames: [...foreignKey.refColumnNames],
    })),
    indexes: relationalTraits.indexes?.map((index) => ({
      ...index,
      columnNames: [...index.columnNames],
    })),
  };
}

function createEmptySnapshot(
  connectionId: string,
): ConnectionSchemaContextSnapshot {
  return {
    version: CACHE_FILE_VERSION,
    connectionId,
    updatedAt: "",
    entities: {},
  };
}

function normalizeConnectionId(connectionId: string): string {
  return encodeURIComponent(connectionId);
}

function csvEscapeCell(value: string): string {
  if (!/[",\n]/.test(value)) {
    return value;
  }
  return `"${value.replace(/"/g, '""')}"`;
}

function normalizePrimitiveValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }

  if (
    value instanceof Uint8Array ||
    value instanceof ArrayBuffer ||
    ArrayBuffer.isView(value)
  ) {
    return "[binary]";
  }

  if (typeof value === "string") {
    return value;
  }

  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    return String(value);
  }

  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function clipValue(value: string): string {
  if (value.length <= CACHE_SAMPLE_CELL_CHAR_LIMIT) {
    return value;
  }
  return `${value.slice(0, CACHE_SAMPLE_CELL_CHAR_LIMIT)}...`;
}

function isSensitiveColumn(columnName: string): boolean {
  return SENSITIVE_COLUMN_RE.test(columnName);
}

function formatQualifiedEntityName(entity: DataEntityRef): string {
  const namespace = entity.namespaceDisplayName || entity.namespace;
  return namespace ? `${namespace}.${entity.name}` : entity.name;
}

function formatFieldSummary(
  field: EntityField,
  primaryKeys: Set<string>,
): string {
  const parts = [field.name, field.type];
  if (field.nullable === false) {
    parts.push("not null");
  }
  if (field.primaryKey || primaryKeys.has(field.name)) {
    parts.push("pk");
  }
  return parts.join(" ");
}

function formatForeignKeySummary(relationalTraits?: RelationalTraits): string {
  const foreignKeys = relationalTraits?.foreignKeys || [];
  if (foreignKeys.length === 0) {
    return "";
  }

  return foreignKeys
    .map((foreignKey) => {
      const source = foreignKey.columnNames.join("+");
      const targetTable = relationalTraits?.namespace
        ? `${relationalTraits.namespace}.${foreignKey.refTableName}`
        : foreignKey.refTableName;
      const target = foreignKey.refColumnNames.join("+");
      return `${source} -> ${targetTable}.${target}`;
    })
    .join("; ");
}

function formatIndexSummary(relationalTraits?: RelationalTraits): string {
  const indexes = relationalTraits?.indexes || [];
  if (indexes.length === 0) {
    return "";
  }

  return indexes
    .map((index) => {
      const kind = index.isUnique ? "unique" : "index";
      return `${kind} ${index.name}(${index.columnNames.join(",")})`;
    })
    .join("; ");
}

function sortEntitiesForPrompt(
  entities: CachedEntityContext[],
  activeEntity?: DataEntityRef,
  maxEntities = CACHE_ENTITY_LIMIT,
): CachedEntityContext[] {
  const activeKey = activeEntity ? toEntityKey(activeEntity) : "";
  return [...entities]
    .sort((left, right) => {
      const leftIsActive =
        activeKey !== "" && toEntityKey(left.entity) === activeKey;
      const rightIsActive =
        activeKey !== "" && toEntityKey(right.entity) === activeKey;

      if (leftIsActive !== rightIsActive) {
        return leftIsActive ? -1 : 1;
      }

      return right.lastAccessedAt.localeCompare(left.lastAccessedAt);
    })
    .slice(0, Math.max(1, maxEntities));
}

function createEntry(
  snapshot: ConnectionSchemaContextSnapshot,
): ConnectionSchemaContextEntry {
  return {
    snapshot,
    dirty: false,
  };
}

/**
 * SchemaContextCacheService owns prompt-oriented schema memory.
 *
 * Scope:
 * - incremental schema capture from agent tool calls
 * - redacted sampled rows
 * - encrypted persistence across app restarts
 * - Markdown rendering for agent prompt injection
 *
 * Non-goals:
 * - explorer snapshot building
 * - general metadata RPCs
 * - UI-facing metadata indexing
 */
export class SchemaContextCacheService {
  private readonly entries = new Map<string, ConnectionSchemaContextEntry>();
  private readonly loadInFlight = new Map<
    string,
    Promise<ConnectionSchemaContextEntry>
  >();
  private readonly dirtyConnectionIds = new Set<string>();
  private readonly cacheDir: string;
  private readonly secretStore: SecretStore | null;
  private readonly flushDelayMs: number;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushPromise: Promise<void> | null = null;
  private masterKey: Buffer | null | undefined = undefined;
  private masterKeyPromise: Promise<Buffer | null> | null = null;
  private persistenceWarningLogged = false;

  constructor(options: SchemaContextCacheServiceOptions = {}) {
    this.cacheDir = join(
      options.baseDir || join(homedir(), CONFIG_DIR_NAME),
      CACHE_DIR_NAME,
    );
    this.flushDelayMs = options.flushDelayMs ?? CACHE_FLUSH_DELAY_MS;
    this.secretStore =
      options.secretStore !== undefined
        ? options.secretStore
        : process.platform === "darwin"
          ? new MacOSKeychainSecretStore()
          : null;

    if (options.registerProcessHandlers !== false) {
      process.once("beforeExit", () => {
        void this.flushNow();
      });
      process.once("exit", () => {
        this.flushSyncBestEffort();
      });
    }
  }

  async recordEntitySchema(
    connectionId: string,
    schema: EntitySchema,
  ): Promise<void> {
    const entry = await this.getEntry(connectionId);
    const entityKey = toEntityKey(schema.entity);
    const now = new Date().toISOString();
    const previous = entry.snapshot.entities[entityKey];

    entry.snapshot.entities[entityKey] = {
      entity: cloneEntity(schema.entity),
      fields: cloneFields(schema.fields),
      relationalTraits: cloneRelationalTraits(schema.relationalTraits),
      sample: previous?.sample,
      lastAccessedAt: now,
      updatedAt: now,
    };

    this.markDirty(entry, connectionId, now);
  }

  async hasEntityContext(connectionId: string): Promise<boolean> {
    const entry = await this.getEntry(connectionId);
    return Object.keys(entry.snapshot.entities).length > 0;
  }

  async ensureSeededFromMetadata(
    connectionId: string,
    metadata: ConnectionMetadata,
  ): Promise<boolean> {
    const entry = await this.getEntry(connectionId);
    if (Object.keys(entry.snapshot.entities).length > 0) {
      return false;
    }

    const metadataEntities = Object.values(metadata.entities);
    if (metadataEntities.length === 0) {
      return false;
    }

    const seededAt = metadata.lastExtracted || new Date().toISOString();
    entry.snapshot.entities = Object.fromEntries(
      metadataEntities.map((entityMetadata) => [
        entityMetadata.key,
        {
          entity: cloneEntity(entityMetadata.entity),
          fields: cloneFields(entityMetadata.fields),
          relationalTraits: cloneRelationalTraits(
            entityMetadata.relationalTraits,
          ),
          sample: undefined,
          lastAccessedAt: seededAt,
          updatedAt: seededAt,
        },
      ]),
    );

    this.markDirty(entry, connectionId, seededAt);
    return true;
  }

  async recordEntityPage(
    connectionId: string,
    page: EntityDataPage,
  ): Promise<void> {
    const entry = await this.getEntry(connectionId);
    const entityKey = toEntityKey(page.entity);
    const now = new Date().toISOString();
    const previous = entry.snapshot.entities[entityKey];
    const fields =
      page.fields.length > 0
        ? cloneFields(page.fields)
        : previous?.fields || [];
    const columns =
      fields.length > 0
        ? fields.map((field) => field.name)
        : Object.keys(page.rows[0] || {});
    const rows = page.rows.slice(0, CACHE_SAMPLE_ROW_LIMIT).map((row) =>
      columns.map((columnName) => {
        if (isSensitiveColumn(columnName)) {
          return "***";
        }

        return clipValue(normalizePrimitiveValue(row[columnName]));
      }),
    );

    entry.snapshot.entities[entityKey] = {
      entity: cloneEntity(page.entity),
      fields,
      relationalTraits: cloneRelationalTraits(previous?.relationalTraits),
      sample: {
        columns,
        rows,
        updatedAt: now,
      },
      lastAccessedAt: now,
      updatedAt: now,
    };

    this.markDirty(entry, connectionId, now);
  }

  async invalidateForExecutedSQL(
    connectionId: string,
    query: string,
  ): Promise<void> {
    const entry = await this.getEntry(connectionId);
    if (Object.keys(entry.snapshot.entities).length === 0) {
      return;
    }

    const now = new Date().toISOString();
    let clearAll = false;

    try {
      const { normalized } = classifySingleSQL(query);
      clearAll = SCHEMA_MUTATION_RE.test(normalized);
    } catch {
      clearAll = false;
    }

    if (clearAll) {
      entry.snapshot.entities = {};
      this.markDirty(entry, connectionId, now);
      return;
    }

    let changed = false;
    for (const cachedEntity of Object.values(entry.snapshot.entities)) {
      if (!cachedEntity.sample) {
        continue;
      }

      cachedEntity.sample = undefined;
      cachedEntity.updatedAt = now;
      changed = true;
    }

    if (changed) {
      this.markDirty(entry, connectionId, now);
    }
  }

  async renderPromptMarkdown(
    connectionId: string,
    options: SchemaContextRenderOptions = {},
  ): Promise<string> {
    const entry = await this.getEntry(connectionId);
    const cachedEntities = Object.values(entry.snapshot.entities);
    if (cachedEntities.length === 0) {
      return "";
    }

    const selected = sortEntitiesForPrompt(
      cachedEntities,
      options.activeEntity,
      options.maxEntities ?? CACHE_ENTITY_LIMIT,
    );

    const lines = ["## Cached schema context", ""];

    for (const cachedEntity of selected) {
      const primaryKeys = new Set(
        cachedEntity.relationalTraits?.primaryKey || [],
      );
      const columns = cachedEntity.fields
        .map((field) => formatFieldSummary(field, primaryKeys))
        .join(", ");

      lines.push(`### ${formatQualifiedEntityName(cachedEntity.entity)}`);
      lines.push(`columns: ${columns || "unknown"}`);

      if (primaryKeys.size > 0) {
        lines.push(`pk: ${Array.from(primaryKeys).join(", ")}`);
      }

      const foreignKeys = formatForeignKeySummary(
        cachedEntity.relationalTraits,
      );
      if (foreignKeys) {
        lines.push(`fks: ${foreignKeys}`);
      }

      const indexes = formatIndexSummary(cachedEntity.relationalTraits);
      if (indexes) {
        lines.push(`indexes: ${indexes}`);
      }

      if (cachedEntity.sample && cachedEntity.sample.columns.length > 0) {
        lines.push("sample:");
        lines.push(cachedEntity.sample.columns.map(csvEscapeCell).join(","));
        for (const row of cachedEntity.sample.rows) {
          lines.push(row.map(csvEscapeCell).join(","));
        }
      }

      lines.push("");
    }

    while (lines.at(-1) === "") {
      lines.pop();
    }

    return lines.join("\n");
  }

  async deleteConnectionCache(connectionId: string): Promise<void> {
    this.entries.delete(connectionId);
    this.loadInFlight.delete(connectionId);
    this.dirtyConnectionIds.delete(connectionId);
    this.removeCacheFile(connectionId);
  }

  async flushNow(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    if (this.flushPromise) {
      await this.flushPromise;
    }

    if (this.dirtyConnectionIds.size === 0) {
      return;
    }

    const flush = this.flushDirtyEntries();
    this.flushPromise = flush;

    try {
      await flush;
    } finally {
      if (this.flushPromise === flush) {
        this.flushPromise = null;
      }
    }
  }

  private async getEntry(
    connectionId: string,
  ): Promise<ConnectionSchemaContextEntry> {
    const existing = this.entries.get(connectionId);
    if (existing) {
      return existing;
    }

    const inFlight = this.loadInFlight.get(connectionId);
    if (inFlight) {
      return inFlight;
    }

    const load = Promise.resolve()
      .then(async () => {
        const snapshot = await this.loadSnapshot(connectionId);
        const created = createEntry(snapshot);
        this.entries.set(connectionId, created);
        return created;
      })
      .finally(() => {
        this.loadInFlight.delete(connectionId);
      });

    this.loadInFlight.set(connectionId, load);
    return load;
  }

  private async loadSnapshot(
    connectionId: string,
  ): Promise<ConnectionSchemaContextSnapshot> {
    const filePath = this.getCacheFilePath(connectionId);
    if (!existsSync(filePath)) {
      return createEmptySnapshot(connectionId);
    }

    const key = await this.getMasterKey();
    if (!key) {
      return createEmptySnapshot(connectionId);
    }

    try {
      const raw = readFileSync(filePath, "utf8").trim();
      if (!raw) {
        return createEmptySnapshot(connectionId);
      }

      const envelope = JSON.parse(raw) as EncryptedSnapshotEnvelope;
      const snapshot = this.decryptSnapshot(connectionId, envelope, key);
      return snapshot;
    } catch (error) {
      logger.warn(
        `failed to load schema context cache for connection '${connectionId}': ${String(error)}`,
      );
      return createEmptySnapshot(connectionId);
    }
  }

  private markDirty(
    entry: ConnectionSchemaContextEntry,
    connectionId: string,
    updatedAt: string,
  ): void {
    entry.snapshot.updatedAt = updatedAt;
    entry.dirty = true;
    this.dirtyConnectionIds.add(connectionId);
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushTimer) {
      return;
    }

    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushNow();
    }, this.flushDelayMs);
  }

  private async flushDirtyEntries(): Promise<void> {
    const key = await this.getMasterKey();
    if (!key) {
      this.dirtyConnectionIds.clear();
      return;
    }

    mkdirSync(this.cacheDir, { recursive: true, mode: 0o750 });

    const connectionIds = Array.from(this.dirtyConnectionIds);
    for (const connectionId of connectionIds) {
      const entry = this.entries.get(connectionId);
      if (!entry || !entry.dirty) {
        this.dirtyConnectionIds.delete(connectionId);
        continue;
      }

      try {
        this.persistSnapshot(connectionId, entry.snapshot, key);
        entry.dirty = false;
        this.dirtyConnectionIds.delete(connectionId);
      } catch (error) {
        logger.warn(
          `failed to persist schema context cache for connection '${connectionId}': ${String(error)}`,
        );
      }
    }

    if (this.dirtyConnectionIds.size > 0) {
      this.scheduleFlush();
    }
  }

  private flushSyncBestEffort(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    if (
      !(this.masterKey instanceof Buffer) ||
      this.dirtyConnectionIds.size === 0
    ) {
      return;
    }

    mkdirSync(this.cacheDir, { recursive: true, mode: 0o750 });

    for (const connectionId of Array.from(this.dirtyConnectionIds)) {
      const entry = this.entries.get(connectionId);
      if (!entry || !entry.dirty) {
        this.dirtyConnectionIds.delete(connectionId);
        continue;
      }

      try {
        this.persistSnapshot(connectionId, entry.snapshot, this.masterKey);
        entry.dirty = false;
        this.dirtyConnectionIds.delete(connectionId);
      } catch (error) {
        logger.warn(
          `failed to synchronously persist schema context cache for connection '${connectionId}': ${String(error)}`,
        );
      }
    }
  }

  private getCacheFilePath(connectionId: string): string {
    return join(
      this.cacheDir,
      `${normalizeConnectionId(connectionId)}.json.enc`,
    );
  }

  private removeCacheFile(connectionId: string): void {
    const filePath = this.getCacheFilePath(connectionId);
    rmSync(filePath, { force: true });
  }

  private async getMasterKey(): Promise<Buffer | null> {
    if (this.masterKey !== undefined) {
      return this.masterKey;
    }

    if (this.masterKeyPromise) {
      return this.masterKeyPromise;
    }

    const load = this.resolveMasterKey().finally(() => {
      this.masterKeyPromise = null;
    });

    this.masterKeyPromise = load;
    return load;
  }

  private async resolveMasterKey(): Promise<Buffer | null> {
    if (!this.secretStore || !this.secretStore.isSupported()) {
      this.logPersistenceDisabled(
        "schema context cache persistence disabled because Keychain is unavailable",
      );
      this.masterKey = null;
      return null;
    }

    try {
      const stored = await this.secretStore.getSecret({
        service: CACHE_KEY_SERVICE,
        account: CACHE_KEY_ACCOUNT,
        reason: CACHE_KEY_REASON,
        requestAuthPrompt: false,
      });
      const decoded = this.decodeStoredKey(stored);
      this.masterKey = decoded;
      return decoded;
    } catch (error) {
      if (
        error instanceof SecretStoreError &&
        error.code === "SECRET_NOT_FOUND"
      ) {
        const created = randomBytes(32);
        await this.secretStore.setSecret({
          service: CACHE_KEY_SERVICE,
          account: CACHE_KEY_ACCOUNT,
          value: created.toString("base64"),
        });
        this.masterKey = created;
        return created;
      }

      this.logPersistenceDisabled(
        `schema context cache persistence disabled: ${String(error)}`,
      );
      this.masterKey = null;
      return null;
    }
  }

  private decodeStoredKey(value: string): Buffer {
    const decoded = Buffer.from(value, "base64");
    if (decoded.length !== 32) {
      throw new Error("invalid schema context cache key length");
    }
    return decoded;
  }

  private encryptSnapshot(
    snapshot: ConnectionSchemaContextSnapshot,
    key: Buffer,
  ): EncryptedSnapshotEnvelope {
    const iv = randomBytes(ENCRYPTION_IV_BYTES);
    const cipher = createCipheriv(ENCRYPTION_ALGORITHM, key, iv);
    const plaintext = JSON.stringify(snapshot);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();

    return {
      version: CACHE_FILE_VERSION,
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      ciphertext: ciphertext.toString("base64"),
    };
  }

  private decryptSnapshot(
    connectionId: string,
    envelope: EncryptedSnapshotEnvelope,
    key: Buffer,
  ): ConnectionSchemaContextSnapshot {
    if (envelope.version !== CACHE_FILE_VERSION) {
      throw new Error("unsupported schema context cache file version");
    }

    const decipher = createDecipheriv(
      ENCRYPTION_ALGORITHM,
      key,
      Buffer.from(envelope.iv, "base64"),
    );
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
    const parsed = JSON.parse(plaintext) as ConnectionSchemaContextSnapshot;

    if (
      parsed.connectionId !== connectionId ||
      typeof parsed.entities !== "object"
    ) {
      throw new Error("invalid schema context cache payload");
    }

    return {
      version: CACHE_FILE_VERSION,
      connectionId,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      entities: parsed.entities || {},
    };
  }

  private persistSnapshot(
    connectionId: string,
    snapshot: ConnectionSchemaContextSnapshot,
    key: Buffer,
  ): void {
    const filePath = this.getCacheFilePath(connectionId);
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    const encrypted = this.encryptSnapshot(snapshot, key);

    mkdirSync(dirname(filePath), { recursive: true, mode: 0o750 });
    writeFileSync(tempPath, JSON.stringify(encrypted), { mode: 0o600 });
    renameSync(tempPath, filePath);
  }

  private logPersistenceDisabled(message: string): void {
    if (this.persistenceWarningLogged) {
      return;
    }
    this.persistenceWarningLogged = true;
    logger.warn(message);
  }
}
