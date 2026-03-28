import { afterEach, describe, expect, it } from "bun:test";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BundledSkillService } from "./bundled-skill-service";

describe("BundledSkillService", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("copies bundled skills and creates Claude symlinks", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "basedeck-skills-"));
    const bundledSkillsDir = join(rootDir, "Resources", "skills");
    const appConfigDir = join(rootDir, ".basedeck");
    tempDirs.push(rootDir);

    mkdirSync(join(bundledSkillsDir, "infographic", "references"), {
      recursive: true,
    });
    writeFileSync(
      join(bundledSkillsDir, "infographic", "SKILL.md"),
      "# Infographic Creator\n",
    );
    writeFileSync(
      join(bundledSkillsDir, "infographic", "references", "workflow.md"),
      "# Workflow\n",
    );

    const service = new BundledSkillService({
      appConfigDir,
      bundledSkillsDir,
    });

    service.installBundledSkills();

    expect(
      readFileSync(
        join(
          appConfigDir,
          ".agents",
          "skills",
          "infographic",
          "SKILL.md",
        ),
        "utf8",
      ),
    ).toContain("Infographic Creator");

    const claudeLinkPath = join(
      appConfigDir,
      ".claude",
      "skills",
      "infographic",
    );

    expect(lstatSync(claudeLinkPath).isSymbolicLink()).toBe(true);
    expect(readlinkSync(claudeLinkPath)).toBe(
      join(appConfigDir, ".agents", "skills", "infographic"),
    );
  });
});
