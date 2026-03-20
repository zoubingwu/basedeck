import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import {
  type LicenseSettings,
  licenseSettingsSchema,
} from "../../shared/contracts";

export const BUNDLED_SMOKE_CONFIG_FILE_NAME = "basedeck-smoke.json";

const bundledSmokeConfigSchema = z.object({
  websiteUrl: z.string().url().optional(),
  license: licenseSettingsSchema.optional(),
});

export type BundledSmokeConfig = {
  websiteUrl?: string;
  license?: LicenseSettings;
};

let bundledSmokeConfigCache: BundledSmokeConfig | null | undefined;

function candidateBundledSmokeConfigPaths(): string[] {
  const execDir = dirname(process.execPath);

  return Array.from(
    new Set(
      [
        join("..", "Resources", BUNDLED_SMOKE_CONFIG_FILE_NAME),
        join(execDir, "..", "Resources", BUNDLED_SMOKE_CONFIG_FILE_NAME),
        join(
          execDir,
          "..",
          "Resources",
          "app",
          "Resources",
          BUNDLED_SMOKE_CONFIG_FILE_NAME,
        ),
        join(
          import.meta.dir,
          "..",
          "..",
          "..",
          "build",
          "Resources",
          BUNDLED_SMOKE_CONFIG_FILE_NAME,
        ),
      ].map((path) => resolve(path)),
    ),
  );
}

export function readBundledSmokeConfig(): BundledSmokeConfig | null {
  if (bundledSmokeConfigCache !== undefined) {
    return bundledSmokeConfigCache;
  }

  for (const candidatePath of candidateBundledSmokeConfigPaths()) {
    if (!existsSync(candidatePath)) {
      continue;
    }

    try {
      const parsed = bundledSmokeConfigSchema.safeParse(
        JSON.parse(readFileSync(candidatePath, "utf8")),
      );
      bundledSmokeConfigCache = parsed.success ? parsed.data : null;
      return bundledSmokeConfigCache;
    } catch {
      bundledSmokeConfigCache = null;
      return bundledSmokeConfigCache;
    }
  }

  bundledSmokeConfigCache = null;
  return bundledSmokeConfigCache;
}
