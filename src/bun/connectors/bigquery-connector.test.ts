import { describe, expect, it } from "bun:test";
import { BigQueryConnector } from "./bigquery-connector";

function createFetchStub(
  originalFetch: typeof fetch,
  implementation: (
    input: string | URL | Request,
    init?: RequestInit | BunFetchRequestInit,
  ) => Promise<Response>,
): typeof fetch {
  return Object.assign(implementation, {
    preconnect: originalFetch.preconnect.bind(originalFetch),
  }) as typeof fetch;
}

describe("BigQueryConnector", () => {
  it("exposes only projectId, defaultDataset, and serviceAccountJson fields", () => {
    const connector = new BigQueryConnector();

    expect(connector.manifest.formFields.map((field) => field.key)).toEqual([
      "projectId",
      "defaultDataset",
      "serviceAccountJson",
    ]);
  });

  it("requires projectId and serviceAccountJson", () => {
    const connector = new BigQueryConnector();

    expect(() =>
      connector.validateOptions({
        serviceAccountJson:
          '{"type":"service_account","client_email":"svc@example.com","private_key":"key"}',
      }),
    ).toThrow("projectId");

    expect(() =>
      connector.validateOptions({
        projectId: "analytics-prod",
      }),
    ).toThrow("serviceAccountJson");
  });

  it("uses defaultDataset and omits location in jobs.query", async () => {
    const connector = new BigQueryConnector();
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const originalFetch = globalThis.fetch;

    (connector as any).getAccessToken = async () => "test-token";

    globalThis.fetch = createFetchStub(originalFetch, async (input, init) => {
      requests.push({ url: String(input), init });

      return new Response(
        JSON.stringify({
          jobComplete: true,
          schema: { fields: [] },
          rows: [],
          jobReference: { projectId: "analytics-prod", jobId: "job-1" },
        }),
        { status: 200 },
      );
    });

    try {
      await connector.executeSQL(
        {
          kind: "bigquery",
          options: {
            projectId: "analytics-prod",
            defaultDataset: "warehouse",
            serviceAccountJson:
              '{"type":"service_account","client_email":"svc@example.com","private_key":"key"}',
          },
        },
        "select 1",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }

    const body = JSON.parse(String(requests[0].init?.body));

    expect(body.defaultDataset).toEqual({
      projectId: "analytics-prod",
      datasetId: "warehouse",
    });
    expect("location" in body).toBe(false);
  });

  it("checks the configured default dataset and runs a probe query during testConnection", async () => {
    const connector = new BigQueryConnector();
    const requests: string[] = [];
    const requestBodies: string[] = [];
    const originalFetch = globalThis.fetch;

    (connector as any).getAccessToken = async () => "test-token";

    globalThis.fetch = createFetchStub(originalFetch, async (input, init) => {
      requests.push(String(input));
      requestBodies.push(String(init?.body || ""));

      if (String(input).endsWith("/datasets/warehouse")) {
        return new Response(JSON.stringify({}), { status: 200 });
      }

      return new Response(
        JSON.stringify({
          jobComplete: true,
          schema: { fields: [] },
          rows: [],
          jobReference: { projectId: "analytics-prod", jobId: "job-1" },
        }),
        { status: 200 },
      );
    });

    try {
      await connector.testConnection({
        kind: "bigquery",
        options: {
          projectId: "analytics-prod",
          defaultDataset: "warehouse",
          serviceAccountJson:
            '{"type":"service_account","client_email":"svc@example.com","private_key":"key"}',
        },
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(requests).toContain(
      "https://bigquery.googleapis.com/bigquery/v2/projects/analytics-prod/datasets/warehouse",
    );
    expect(requests).toContain(
      "https://bigquery.googleapis.com/bigquery/v2/projects/analytics-prod/queries",
    );
    expect(
      requestBodies.some((body) => body.includes('"query":"SELECT 1 AS ok"')),
    ).toBe(true);
  });

  it("continues async query polling when job location is missing", async () => {
    const connector = new BigQueryConnector();
    const originalFetch = globalThis.fetch;
    const requests: string[] = [];
    let pollCount = 0;

    (connector as any).getAccessToken = async () => "test-token";

    globalThis.fetch = createFetchStub(originalFetch, async (input) => {
      requests.push(String(input));

      if (pollCount === 0) {
        pollCount += 1;
        return new Response(
          JSON.stringify({
            jobComplete: false,
            jobReference: { projectId: "analytics-prod", jobId: "job-1" },
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          jobComplete: true,
          schema: { fields: [] },
          rows: [],
          jobReference: { projectId: "analytics-prod", jobId: "job-1" },
        }),
        { status: 200 },
      );
    });

    try {
      await connector.executeSQL(
        {
          kind: "bigquery",
          options: {
            projectId: "analytics-prod",
            serviceAccountJson:
              '{"type":"service_account","client_email":"svc@example.com","private_key":"key"}',
          },
        },
        "select 1",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(requests[1]).toContain(
      "https://bigquery.googleapis.com/bigquery/v2/projects/analytics-prod/queries/job-1?",
    );
    expect(requests[1]).not.toContain("location=");
  });
});
