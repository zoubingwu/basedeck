import type { ConnectionProfile } from "../../shared/contracts";
import type { MetadataService } from "./metadata-service";
import type { SchemaContextCacheService } from "./schema-context-cache-service";

export class SchemaRefreshService {
  constructor(
    private readonly metadataService: MetadataService,
    private readonly schemaContextCacheService: SchemaContextCacheService,
  ) {}

  async refreshConnectionSchema(
    connectionId: string,
    profileOverride?: ConnectionProfile,
  ): Promise<void> {
    const metadata = await this.metadataService.ensureMetadata(connectionId, {
      force: true,
      reason: "manual_force",
      profileOverride,
    });

    await this.schemaContextCacheService.ensureSeededFromMetadata(
      connectionId,
      metadata,
    );
    await this.schemaContextCacheService.flushNow();
  }
}
