import { describe, expect, it } from "bun:test";
import {
  isSystemExplorerNamespace,
  shouldPreloadRootExplorerNode,
} from "./explorer-root-preload";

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

describe("shouldPreloadRootExplorerNode", () => {
  it("skips known system namespaces", () => {
    expect(
      shouldPreloadRootExplorerNode("mysql", "ns:information_schema"),
    ).toBe(false);
    expect(shouldPreloadRootExplorerNode("sqlite", "ns:temp")).toBe(false);
  });

  it("keeps regular namespaces eligible for preload", () => {
    expect(shouldPreloadRootExplorerNode("mysql", "ns:sakila")).toBe(true);
    expect(shouldPreloadRootExplorerNode("bigquery", "ns:analytics")).toBe(
      true,
    );
  });
});
