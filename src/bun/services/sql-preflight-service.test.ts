import { describe, expect, it, mock } from "bun:test";
import type { ConnectionProfile, SQLResult } from "../../shared/contracts";
import { SQLPreflightService } from "./sql-preflight-service";

function createProfile(kind: ConnectionProfile["kind"]): ConnectionProfile {
  return {
    kind,
    options: {},
  };
}

describe("SQLPreflightService", () => {
  it("returns static preview for BigQuery without running connector EXPLAIN", async () => {
    const executeSQL = mock(
      async (): Promise<SQLResult> => ({
        rows: [],
      }),
    );
    const service = new SQLPreflightService({
      executeSQL,
    } as any);

    const preview = await service.previewSQLImpact(
      createProfile("bigquery"),
      "UPDATE analytics.users SET active = true WHERE disabled = false",
    );

    expect(executeSQL).not.toHaveBeenCalled();
    expect(preview).toMatchObject({
      connectorKind: "bigquery",
      classification: "write",
      statementKind: "write_dml",
      riskLevel: "medium",
      targets: ["analytics.users"],
    });
    expect(preview.planSummary).toBeUndefined();
  });

  it("raises write_dml risk when MySQL EXPLAIN shows a full table scan", async () => {
    const executeSQL = mock(
      async (): Promise<SQLResult> => ({
        rows: [
          {
            table: "users",
            type: "ALL",
            rows: 1200,
            Extra: "Using where",
          },
        ],
      }),
    );
    const service = new SQLPreflightService({
      executeSQL,
    } as any);

    const preview = await service.previewSQLImpact(
      createProfile("mysql"),
      "UPDATE users SET active = true WHERE last_login < '2025-01-01'",
    );

    expect(executeSQL).toHaveBeenCalledTimes(1);
    expect(preview).toMatchObject({
      connectorKind: "mysql",
      statementKind: "write_dml",
      riskLevel: "high",
      targets: ["users"],
      estimatedRows: 1200,
    });
    expect(preview.planSummary).toContain(
      "ALL on users ~1200 rows Using where",
    );
    expect(preview.warnings).toContain(
      "Execution plan indicates a full table scan.",
    );
  });

  it("parses Postgres JSON plans into targets and row estimates", async () => {
    const executeSQL = mock(
      async (): Promise<SQLResult> => ({
        rows: [
          {
            "QUERY PLAN": [
              {
                Plan: {
                  "Node Type": "Index Scan",
                  "Relation Name": "users",
                  "Plan Rows": 42,
                },
              },
            ],
          },
        ],
      }),
    );
    const service = new SQLPreflightService({
      executeSQL,
    } as any);

    const preview = await service.previewSQLImpact(
      createProfile("postgres"),
      "UPDATE users SET disabled = true WHERE id = 42",
    );

    expect(preview).toMatchObject({
      connectorKind: "postgres",
      statementKind: "write_dml",
      riskLevel: "medium",
      targets: ["users"],
      estimatedRows: 42,
    });
    expect(preview.planSummary).toContain("Index Scan on users ~42 rows");
  });
});
