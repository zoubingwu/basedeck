import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  AGENT_DIR_NAME,
  AGENT_SKILLS_DIR_NAME,
  CONFIG_DIR_NAME,
} from "../../shared/contracts";

type BundledSkillServiceOptions = {
  appConfigDir?: string;
  bundledSkillsDir?: string;
};

function defaultAppConfigDir(): string {
  return join(homedir(), CONFIG_DIR_NAME);
}

function candidateBundledSkillDirs(): string[] {
  const execDir = dirname(process.execPath);

  return Array.from(
    new Set(
      [
        join(execDir, "..", "Resources", "skills"),
        join(execDir, "..", "Resources", "app", "Resources", "skills"),
        join(import.meta.dir, "..", "..", "..", "resources", "skills"),
        join(import.meta.dir, "..", "..", "..", "build", "Resources", "skills"),
      ].map((path) => resolve(path)),
    ),
  );
}

function resolveBundledSkillsDir(override?: string): string {
  if (override) {
    return resolve(override);
  }

  for (const candidate of candidateBundledSkillDirs()) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return "";
}

function linkType(): "dir" | "junction" {
  return process.platform === "win32" ? "junction" : "dir";
}

export class BundledSkillService {
  private readonly appConfigDir: string;
  private readonly bundledSkillsDir: string;

  constructor(options: BundledSkillServiceOptions = {}) {
    this.appConfigDir = options.appConfigDir || defaultAppConfigDir();
    this.bundledSkillsDir = resolveBundledSkillsDir(options.bundledSkillsDir);
  }

  installBundledSkills(): void {
    if (!this.bundledSkillsDir || !existsSync(this.bundledSkillsDir)) {
      return;
    }

    const installedRoot = join(
      this.appConfigDir,
      AGENT_DIR_NAME,
      AGENT_SKILLS_DIR_NAME,
    );
    const claudeRoot = join(
      this.appConfigDir,
      ".claude",
      AGENT_SKILLS_DIR_NAME,
    );

    mkdirSync(installedRoot, { recursive: true, mode: 0o750 });
    mkdirSync(claudeRoot, { recursive: true, mode: 0o750 });

    for (const entry of readdirSync(this.bundledSkillsDir, {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory()) {
        continue;
      }

      const sourceDir = join(this.bundledSkillsDir, entry.name);
      const targetDir = join(installedRoot, entry.name);
      const claudeLinkPath = join(claudeRoot, entry.name);

      rmSync(targetDir, { recursive: true, force: true });
      cpSync(sourceDir, targetDir, {
        recursive: true,
        force: true,
      });

      rmSync(claudeLinkPath, { recursive: true, force: true });
      symlinkSync(targetDir, claudeLinkPath, linkType());
    }
  }
}
