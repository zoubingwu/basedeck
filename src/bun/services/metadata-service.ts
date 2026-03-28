import { APP_ERROR_CODES, createAppError } from "../../shared/app-errors";
import type {
  ConnectionMetadata,
  ConnectionProfile,
  DataEntityRef,
  DescriptionTarget,
  MetadataDirtyReason,
} from "../../shared/contracts";
import { ConfigService } from "./config-service";
import { ConnectorGatewayService } from "./connector-gateway-service";
import { logger } from "./logger-service";

const ENTITY_INDEX_CAP = 500;

type MetadataCacheEntry = {
  metadata: ConnectionMetadata;
  dirty: boolean;
  dirtyReason?: MetadataDirtyReason;
  revision: number;
};

export type EnsureMetadataOptions = {
  force?: boolean;
  scopeNodeId?: string;
  profileOverride?: ConnectionProfile;
  reason?: MetadataDirtyReason;
};

function toEntityKey(entity: DataEntityRef): string {
  return [
    entity.connectorKind,
    entity.entityType,
    entity.namespace || "",
    entity.name,
  ].join("|");
}

/**
 * MetadataService owns the general connection metadata snapshot.
 *
 * Scope:
 * - explorer tree
 * - indexed entity schemas
 * - UI-facing metadata RPCs
 *
 * Non-goals:
 * - prompt-oriented shaping
 * - sampled row persistence
 * - encrypted long-lived AI context
 */
export class MetadataService {
  private readonly entries = new Map<string, MetadataCacheEntry>();
  private readonly inFlight = new Map<string, Promise<ConnectionMetadata>>();

  constructor(
    private readonly configService: ConfigService,
    private readonly connectorService: ConnectorGatewayService,
  ) {}

  private createEmptyMetadata(
    connectionId: string,
    connectionName: string,
  ): ConnectionMetadata {
    return {
      connectionId,
      connectionName,
      lastExtracted: "",
      indexStatus: {
        storage: "memory",
        state: "empty",
        entityCap: ENTITY_INDEX_CAP,
        indexedEntityCount: 0,
        discoveredEntityCount: 0,
      },
      explorer: [],
      entities: {},
    };
  }

  private resolveProfile(
    connectionId: string,
    profileOverride?: ConnectionProfile,
  ): ConnectionProfile {
    const profile =
      profileOverride || this.configService.getConnection(connectionId);
    if (!profile) {
      throw createAppError(
        APP_ERROR_CODES.METADATA_CONNECTION_NOT_FOUND,
        `connection not found: ${connectionId}`,
      );
    }
    return profile;
  }

  private ensureEntry(
    connectionId: string,
    connectionName: string,
  ): MetadataCacheEntry {
    const existing = this.entries.get(connectionId);
    if (existing) {
      existing.metadata.connectionName = connectionName;
      return existing;
    }

    const created: MetadataCacheEntry = {
      metadata: this.createEmptyMetadata(connectionId, connectionName),
      dirty: true,
      revision: 0,
    };
    this.entries.set(connectionId, created);
    return created;
  }

  private hasUsableMetadata(entry: MetadataCacheEntry): boolean {
    return !entry.dirty && entry.metadata.indexStatus.state !== "empty";
  }

  private markEntryStale(
    entry: MetadataCacheEntry,
    reason: MetadataDirtyReason,
  ): void {
    entry.dirty = true;
    entry.dirtyReason = reason;
    entry.revision += 1;
    entry.metadata.indexStatus = {
      ...entry.metadata.indexStatus,
      state: "stale",
      dirtyReason: reason,
    };
  }

  async ensureMetadata(
    connectionId: string,
    options: EnsureMetadataOptions = {},
  ): Promise<ConnectionMetadata> {
    const profile = this.resolveProfile(connectionId, options.profileOverride);
    const entry = this.ensureEntry(connectionId, profile.name || connectionId);

    if (options.force) {
      this.markEntryStale(entry, options.reason || "manual_force");
    }

    if (this.hasUsableMetadata(entry)) {
      return entry.metadata;
    }

    const activeRun = this.inFlight.get(connectionId);
    if (activeRun) {
      if (!options.force) {
        return activeRun;
      }

      const scopeNodeId = options.scopeNodeId;
      return activeRun.then(() =>
        this.ensureMetadata(connectionId, {
          force: false,
          scopeNodeId,
          profileOverride: profile,
        }),
      );
    }

    const expectedRevision = entry.revision;
    const scopeNodeId = options.scopeNodeId?.trim() || "";

    const run = this.buildMetadataSnapshot(connectionId, scopeNodeId, profile)
      .then((metadata) => {
        const latest = this.entries.get(connectionId);
        if (!latest) {
          return metadata;
        }

        if (latest.revision !== expectedRevision) {
          return latest.metadata;
        }

        latest.metadata = metadata;
        latest.dirty = false;
        latest.dirtyReason = undefined;
        latest.metadata.indexStatus.dirtyReason = undefined;
        return latest.metadata;
      })
      .finally(() => {
        if (this.inFlight.get(connectionId) === run) {
          this.inFlight.delete(connectionId);
        }
      });

    this.inFlight.set(connectionId, run);
    return run;
  }

  async getMetadata(connectionId: string): Promise<ConnectionMetadata> {
    return this.ensureMetadata(connectionId);
  }

  async extractMetadata(
    connectionId: string,
    optionalScopeNodeId?: string,
    profileOverride?: ConnectionProfile,
  ): Promise<ConnectionMetadata> {
    return this.ensureMetadata(connectionId, {
      force: true,
      scopeNodeId: optionalScopeNodeId,
      profileOverride,
      reason: "manual_force",
    });
  }

  private async buildMetadataSnapshot(
    connectionId: string,
    scopeNodeId: string,
    profile: ConnectionProfile,
  ): Promise<ConnectionMetadata> {
    const metadata = this.createEmptyMetadata(
      connectionId,
      profile.name || connectionId,
    );
    let encounteredErrors = false;

    const visitedParents = new Set<string>();
    const queue: Array<string | null> = scopeNodeId ? [scopeNodeId] : [null];

    while (queue.length > 0) {
      const parentNodeId = queue.shift() ?? null;
      const parentKey = parentNodeId || "";
      if (visitedParents.has(parentKey)) {
        continue;
      }
      visitedParents.add(parentKey);

      let nodes;
      try {
        nodes = await this.connectorService.listExplorerNodes(
          profile,
          parentNodeId,
        );
      } catch (error) {
        encounteredErrors = true;
        logger.warn(
          `metadata namespace listing skipped for connection '${connectionId}' parent '${parentNodeId || "<root>"}': ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        continue;
      }

      for (const node of nodes) {
        metadata.explorer.push(node);
        if (node.expandable) {
          queue.push(node.nodeId);
        }
      }
    }

    const entityNodes = metadata.explorer.filter(
      (node) =>
        Boolean(node.entityRef) && node.entityRef?.entityType !== "external",
    );
    const discoveredEntityCount = entityNodes.length;
    const entityNodesToIndex = entityNodes.slice(0, ENTITY_INDEX_CAP);

    for (const node of entityNodesToIndex) {
      const entityRef = node.entityRef as DataEntityRef;
      let schema;
      try {
        schema = await this.connectorService.getEntitySchema(
          profile,
          entityRef,
        );
      } catch (error) {
        encounteredErrors = true;
        logger.warn(
          `metadata entity schema skipped for connection '${connectionId}' entity '${entityRef.namespace || ""}.${entityRef.name}': ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        continue;
      }
      const key = toEntityKey(schema.entity);

      metadata.entities[key] = {
        key,
        label: node.label,
        entity: schema.entity,
        fields: schema.fields,
        relationalTraits: schema.relationalTraits,
      };
    }

    const indexedEntityCount = Object.keys(metadata.entities).length;
    metadata.lastExtracted = new Date().toISOString();
    metadata.indexStatus = {
      storage: "memory",
      state:
        encounteredErrors || discoveredEntityCount > indexedEntityCount
          ? "partial"
          : "ready",
      entityCap: ENTITY_INDEX_CAP,
      indexedEntityCount,
      discoveredEntityCount,
    };

    return metadata;
  }

  markDirty(connectionId: string, reason: MetadataDirtyReason): void {
    const entry = this.entries.get(connectionId);
    if (!entry) {
      return;
    }

    this.markEntryStale(entry, reason);
  }

  updateAIDescription(
    connectionId: string,
    _scopeNodeId: string,
    target: DescriptionTarget,
    description: string,
  ): void {
    const entry = this.entries.get(connectionId);
    if (!entry) {
      throw createAppError(
        APP_ERROR_CODES.METADATA_NOT_FOUND_IN_MEMORY,
        `metadata not found in memory for connection: ${connectionId}`,
      );
    }

    const entity = entry.metadata.entities[target.entityKey];
    if (!entity) {
      throw createAppError(
        APP_ERROR_CODES.METADATA_ENTITY_NOT_FOUND,
        `entity ${target.entityKey} not found in metadata`,
      );
    }

    if (target.type === "entity") {
      entity.aiDescription = description;
      return;
    }

    const field = entity.fields.find((item) => item.name === target.fieldName);
    if (!field) {
      throw createAppError(
        APP_ERROR_CODES.METADATA_FIELD_NOT_FOUND,
        `field ${target.fieldName} not found in entity ${target.entityKey}`,
      );
    }

    field.description = description;
  }

  deleteConnectionMetadata(connectionId: string): void {
    this.entries.delete(connectionId);
    this.inFlight.delete(connectionId);
  }
}

export { toEntityKey };
