import { describe, expect, it } from "bun:test";
import type {
  ConnectionProfile,
  EntitySchema,
  ExplorerNode,
} from "../../shared/contracts";
import { MetadataService } from "./metadata-service";

describe("MetadataService", () => {
  it("returns partial metadata when one entity schema lookup fails", async () => {
    const profile: ConnectionProfile = {
      name: "BigQuery",
      kind: "bigquery",
      options: {},
    };

    const rootNodes: ExplorerNode[] = [
      {
        nodeId: "dataset:analytics",
        parentNodeId: null,
        kind: "namespace",
        label: "analytics",
        expandable: true,
      },
    ];

    const childNodes: ExplorerNode[] = [
      {
        nodeId: "entity:events",
        parentNodeId: "dataset:analytics",
        kind: "entity",
        label: "events",
        expandable: false,
        entityRef: {
          connectorKind: "bigquery",
          entityType: "table",
          namespace: "analytics",
          name: "events",
        },
      },
      {
        nodeId: "entity:slowlogs",
        parentNodeId: "dataset:analytics",
        kind: "entity",
        label: "slowlogs",
        expandable: false,
        entityRef: {
          connectorKind: "bigquery",
          entityType: "table",
          namespace: "analytics",
          name: "slowlogs",
        },
      },
    ];

    const configService = {
      getConnection: () => profile,
    } as any;

    const connectorService = {
      listExplorerNodes: async (
        _profile: ConnectionProfile,
        parentNodeId: string | null,
      ) => {
        if (parentNodeId === null) {
          return rootNodes;
        }

        if (parentNodeId === "dataset:analytics") {
          return childNodes;
        }

        return [];
      },
      getEntitySchema: async (
        _profile: ConnectionProfile,
        entity: NonNullable<ExplorerNode["entityRef"]>,
      ): Promise<EntitySchema> => {
        if (entity.name === "slowlogs") {
          throw new Error("Permission denied");
        }

        return {
          entity,
          fields: [{ name: "id", type: "INT64", nullable: false }],
          relationalTraits: {
            namespace: "analytics",
            tableType: "table",
          },
        };
      },
    } as any;

    const service = new MetadataService(configService, connectorService);
    const metadata = await service.ensureMetadata("conn-1");

    expect(metadata.indexStatus.state).toBe("partial");
    expect(metadata.indexStatus.discoveredEntityCount).toBe(2);
    expect(metadata.indexStatus.indexedEntityCount).toBe(1);
    expect(Object.keys(metadata.entities)).toEqual([
      "bigquery|table|analytics|events",
    ]);
  });

  it("skips external entities during metadata indexing", async () => {
    const profile: ConnectionProfile = {
      name: "BigQuery",
      kind: "bigquery",
      options: {},
    };

    const rootNodes: ExplorerNode[] = [
      {
        nodeId: "dataset:analytics",
        parentNodeId: null,
        kind: "namespace",
        label: "analytics",
        expandable: true,
      },
    ];

    const childNodes: ExplorerNode[] = [
      {
        nodeId: "entity:events",
        parentNodeId: "dataset:analytics",
        kind: "entity",
        label: "events",
        expandable: false,
        entityRef: {
          connectorKind: "bigquery",
          entityType: "table",
          namespace: "analytics",
          name: "events",
        },
      },
      {
        nodeId: "entity:slowlogs_external",
        parentNodeId: "dataset:analytics",
        kind: "entity",
        label: "slowlogs_external",
        expandable: false,
        description: "external",
        entityRef: {
          connectorKind: "bigquery",
          entityType: "external",
          namespace: "analytics",
          name: "slowlogs_external",
        },
      },
    ];

    let schemaLookupCount = 0;

    const configService = {
      getConnection: () => profile,
    } as any;

    const connectorService = {
      listExplorerNodes: async (
        _profile: ConnectionProfile,
        parentNodeId: string | null,
      ) => {
        if (parentNodeId === null) {
          return rootNodes;
        }

        if (parentNodeId === "dataset:analytics") {
          return childNodes;
        }

        return [];
      },
      getEntitySchema: async (
        _profile: ConnectionProfile,
        entity: NonNullable<ExplorerNode["entityRef"]>,
      ): Promise<EntitySchema> => {
        schemaLookupCount += 1;
        return {
          entity,
          fields: [{ name: "id", type: "INT64", nullable: false }],
          relationalTraits: {
            namespace: "analytics",
            tableType: "table",
          },
        };
      },
    } as any;

    const service = new MetadataService(configService, connectorService);
    const metadata = await service.ensureMetadata("conn-2");

    expect(schemaLookupCount).toBe(1);
    expect(metadata.indexStatus.state).toBe("ready");
    expect(metadata.indexStatus.discoveredEntityCount).toBe(1);
    expect(metadata.indexStatus.indexedEntityCount).toBe(1);
    expect(Object.keys(metadata.entities)).toEqual([
      "bigquery|table|analytics|events",
    ]);
  });
});
