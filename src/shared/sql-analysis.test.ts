import { describe, expect, it } from "bun:test";
import { analyzeSingleSQL, classifySingleSQL } from "./sql-analysis";

describe("sql-analysis", () => {
  it("treats WITH ... SELECT as read", () => {
    expect(
      analyzeSingleSQL(`
        WITH recent_orders AS (
          SELECT *
          FROM orders
        )
        SELECT * FROM recent_orders
      `),
    ).toMatchObject({
      classification: "read",
      statementKind: "read",
      targets: [],
    });
  });

  it("treats WITH ... UPDATE as write_dml", () => {
    expect(
      analyzeSingleSQL(`
        WITH changed AS (
          SELECT id
          FROM users
          WHERE disabled = false
        )
        UPDATE users
        SET disabled = true
        WHERE id IN (SELECT id FROM changed)
      `),
    ).toMatchObject({
      classification: "write",
      statementKind: "write_dml",
      targets: ["users"],
    });
  });

  it("treats CTE DELETE ... RETURNING as write_dml even when the outer query is SELECT", () => {
    expect(
      analyzeSingleSQL(`
        WITH moved AS (
          DELETE FROM orders
          WHERE archived = true
          RETURNING *
        )
        SELECT COUNT(*) FROM moved
      `),
    ).toMatchObject({
      classification: "write",
      statementKind: "write_dml",
      targets: ["orders"],
    });
  });

  it("ignores semicolons inside quoted strings", () => {
    expect(
      classifySingleSQL(`SELECT ';still one statement' AS example;`),
    ).toMatchObject({
      classification: "read",
      statementKind: "read",
    });
  });

  it("handles nested block comments", () => {
    expect(
      analyzeSingleSQL(`
        /* outer
          /* inner */
        */
        UPDATE accounts
        SET status = 'locked'
      `),
    ).toMatchObject({
      classification: "write",
      statementKind: "write_dml",
      targets: ["accounts"],
    });
  });

  it("classifies SELECT INTO as write_dml", () => {
    expect(
      analyzeSingleSQL(
        "SELECT id, email INTO archived_users FROM users WHERE deleted_at IS NOT NULL",
      ),
    ).toMatchObject({
      classification: "write",
      statementKind: "write_dml",
    });
  });

  it("treats EXPLAIN ANALYZE UPDATE as write_dml", () => {
    expect(
      analyzeSingleSQL(
        "EXPLAIN ANALYZE UPDATE users SET disabled = true WHERE id = 42",
      ),
    ).toMatchObject({
      classification: "write",
      statementKind: "write_dml",
      targets: ["users"],
    });
  });

  it("treats CALL as unknown high-risk write", () => {
    expect(analyzeSingleSQL("CALL rotate_keys()")).toMatchObject({
      classification: "write",
      statementKind: "unknown",
    });
  });

  it("classifies representative DDL statements as write_ddl", () => {
    expect(
      classifySingleSQL("CREATE TABLE users (id integer primary key)"),
    ).toMatchObject({
      classification: "write",
      statementKind: "write_ddl",
    });

    expect(
      classifySingleSQL("ALTER TABLE users ADD COLUMN email text"),
    ).toMatchObject({
      classification: "write",
      statementKind: "write_ddl",
    });

    expect(classifySingleSQL("DROP TABLE users")).toMatchObject({
      classification: "write",
      statementKind: "write_ddl",
    });

    expect(classifySingleSQL("RENAME TABLE users TO app_users")).toMatchObject({
      classification: "write",
      statementKind: "write_ddl",
    });
  });

  it("rejects multi-statement SQL", () => {
    expect(() => analyzeSingleSQL("SELECT 1; SELECT 2")).toThrow(
      "only single-statement SQL is supported",
    );
  });
});
