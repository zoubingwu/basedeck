import type { ConnectionProfile } from "../../shared/contracts";
import {
  classifySingleSQL,
  type SingleSQLAnalysis,
} from "../../shared/sql-analysis";
import { logger } from "./logger-service";
import type { MetadataService } from "./metadata-service";
import type { SchemaContextCacheService } from "./schema-context-cache-service";
import type { SchemaRefreshService } from "./schema-refresh-service";

type ApplyExecutedSQLWriteEffectsInput = {
  connectionId: string | null;
  profileOverride?: ConnectionProfile | null;
  query: string;
  metadataService: MetadataService;
  schemaContextCacheService: SchemaContextCacheService;
  schemaRefreshService: SchemaRefreshService;
  onWrite?: () => void;
  analysis?: SingleSQLAnalysis;
};

function fallbackWriteAnalysis(
  query: string,
  error: unknown,
): SingleSQLAnalysis {
  logger.warn(
    `failed to classify executed SQL, treating it as write: ${
      error instanceof Error ? error.message : String(error)
    }`,
  );

  return {
    normalized: query.trim(),
    classification: "write",
    statementKind: "unknown",
    targets: [],
  };
}

async function runBestEffortEffect(
  description: string,
  effect: () => Promise<void> | void,
): Promise<void> {
  try {
    await effect();
  } catch (error) {
    logger.warn(
      `${description}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export async function applyExecutedSQLWriteEffects(
  input: ApplyExecutedSQLWriteEffectsInput,
): Promise<SingleSQLAnalysis> {
  const analysis =
    input.analysis ||
    (() => {
      try {
        return classifySingleSQL(input.query);
      } catch (error) {
        return fallbackWriteAnalysis(input.query, error);
      }
    })();

  if (analysis.classification !== "write" || !input.connectionId) {
    return analysis;
  }

  await runBestEffortEffect("post-write callback failed", () => {
    input.onWrite?.();
  });

  await runBestEffortEffect("schema context invalidation failed", () =>
    input.schemaContextCacheService.invalidateForExecutedSQL(
      input.connectionId!,
      input.query,
    ),
  );
  await runBestEffortEffect("metadata dirty mark failed", () => {
    input.metadataService.markDirty(input.connectionId!, "write_invalidated");
  });

  if (analysis.statementKind === "write_ddl") {
    void input.schemaRefreshService
      .refreshConnectionSchema(
        input.connectionId,
        input.profileOverride || undefined,
      )
      .catch((error) => {
        logger.warn(
          `background schema refresh failed for connection '${input.connectionId}': ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
  }

  return analysis;
}
