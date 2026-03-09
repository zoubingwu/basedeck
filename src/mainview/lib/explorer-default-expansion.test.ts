import { describe, expect, it } from "bun:test";
import {
  isSystemExplorerNamespace,
  shouldAutoExpandRootExplorerNode,
} from "./explorer-default-expansion";

describe("isSystemExplorerNamespace", () => {
  it("matches known mysql and tidb system namespaces", () => {
    expect(isSystemExplorerNamespace("mysql", "information_schema")).toBe(true);
    expect(isSystemExplorerNamespace("mysql", "sakila")).toBe(false);
    expect(isSystemExplorerNamespace("tidb", "METRICS_SCHEMA")).toBe(true);
    expect(isSystemExplorerNamespace("tidb", "app")).toBe(false);
  });

  it("matches postgres system namespace prefixes", () => {
    expect(isSystemExplorerNamespace("postgres", "pg_catalog")).toBe(true);
    expect(isSystemExplorerNamespace("postgres", "pg_toast_12345")).toBe(true);
    expect(isSystemExplorerNamespace("postgres", "pg_temp_3")).toBe(true);
    expect(isSystemExplorerNamespace("postgres", "public")).toBe(false);
  });

  it("keeps user-facing sqlite, d1, and bigquery roots visible", () => {
    expect(isSystemExplorerNamespace("sqlite", "temp")).toBe(true);
    expect(isSystemExplorerNamespace("sqlite", "main")).toBe(false);
    expect(isSystemExplorerNamespace("d1", "prod-db")).toBe(false);
    expect(isSystemExplorerNamespace("bigquery", "analytics")).toBe(false);
  });
});

describe("shouldAutoExpandRootExplorerNode", () => {
  it("collapses known system namespaces by default", () => {
    expect(
      shouldAutoExpandRootExplorerNode("mysql", "ns:information_schema"),
    ).toBe(false);
    expect(shouldAutoExpandRootExplorerNode("sqlite", "ns:temp")).toBe(false);
  });

  it("keeps regular namespaces expanded by default", () => {
    expect(shouldAutoExpandRootExplorerNode("mysql", "ns:sakila")).toBe(true);
    expect(shouldAutoExpandRootExplorerNode("bigquery", "ns:analytics")).toBe(
      true,
    );
  });
});
