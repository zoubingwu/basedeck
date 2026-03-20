import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SavedQueryService } from "./saved-query-service";

let tempRootDir = "";

afterEach(() => {
  if (tempRootDir) {
    rmSync(tempRootDir, { force: true, recursive: true });
    tempRootDir = "";
  }
});

function createService(): SavedQueryService {
  tempRootDir = mkdtempSync(join(tmpdir(), "basedeck-saved-query-"));
  return new SavedQueryService(tempRootDir);
}

describe("saved query service", () => {
  it("saves, lists, reads, and deletes saved SQL files", async () => {
    const service = createService();

    const saved = await service.save("conn-main", {
      sql: "SELECT id, email FROM users ORDER BY id DESC;",
      title: "Recent users",
    });

    expect(saved.title).toBe("Recent users");
    expect(saved.fileName.endsWith("Recent users.sql")).toBe(true);
    expect(saved.classification).toBe("read");

    const listed = await service.list("conn-main");
    expect(listed).toEqual([
      {
        id: saved.id,
        fileName: saved.fileName,
        title: "Recent users",
        updatedAt: saved.updatedAt,
      },
    ]);

    const loaded = await service.read("conn-main", saved.id);
    expect(loaded.sql).toBe("SELECT id, email FROM users ORDER BY id DESC;\n");

    await service.delete("conn-main", saved.id);

    expect(await service.list("conn-main")).toEqual([]);
  });

  it("falls back to SQL text when title is empty and classifies writes", async () => {
    const service = createService();

    const saved = await service.save("conn-write", {
      sql: "UPDATE users SET active = true WHERE id = 1;",
      title: "   ",
    });

    expect(saved.title).toBe("UPDATE users SET active = true WHERE id = 1;");
    expect(saved.classification).toBe("write");
  });

  it("lists and reads nested SQL files from manual subdirectories", async () => {
    const service = createService();
    const nestedDir = join(tempRootDir, "conn-nested", "reports", "daily");
    mkdirSync(nestedDir, { recursive: true });
    writeFileSync(
      join(nestedDir, "active-users.sql"),
      "SELECT * FROM users WHERE active = true;\n",
    );

    const listed = await service.list("conn-nested");
    expect(listed).toEqual([
      {
        id: "reports/daily/active-users.sql",
        fileName: "active-users.sql",
        title: "active-users",
        updatedAt: listed[0]?.updatedAt,
      },
    ]);

    const loaded = await service.read(
      "conn-nested",
      "reports/daily/active-users.sql",
    );
    expect(loaded.title).toBe("active-users");
    expect(loaded.classification).toBe("read");
  });
});
