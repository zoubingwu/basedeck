import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { CONFIG_DIR_NAME } from "../../shared/contracts";

const PREPARED_UPDATE_FILE_NAME = "prepared-update.json";

const preparedUpdateStateSchema = z.object({
  channel: z.string().min(1),
  version: z.string(),
  hash: z.string().min(1),
  preparedAt: z.string().min(1),
});

export type PreparedUpdateState = z.infer<typeof preparedUpdateStateSchema>;

export class PreparedUpdateStateService {
  private readonly filePath = join(
    homedir(),
    CONFIG_DIR_NAME,
    PREPARED_UPDATE_FILE_NAME,
  );

  get(): PreparedUpdateState | null {
    if (!existsSync(this.filePath)) {
      return null;
    }

    try {
      const raw = readFileSync(this.filePath, "utf8").trim();
      if (!raw) {
        this.clear();
        return null;
      }

      return preparedUpdateStateSchema.parse(JSON.parse(raw));
    } catch {
      this.clear();
      return null;
    }
  }

  save(input: { channel: string; version: string; hash: string }): void {
    const state = preparedUpdateStateSchema.parse({
      ...input,
      preparedAt: new Date().toISOString(),
    });

    mkdirSync(dirname(this.filePath), { recursive: true, mode: 0o750 });
    writeFileSync(this.filePath, JSON.stringify(state, null, 2), {
      mode: 0o600,
    });
  }

  clear(): void {
    if (!existsSync(this.filePath)) {
      return;
    }

    try {
      unlinkSync(this.filePath);
    } catch {
      // Best effort only.
    }
  }
}
