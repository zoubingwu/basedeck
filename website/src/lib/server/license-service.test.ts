import { beforeEach, describe, expect, it, mock } from "bun:test";

type MockLicenseRecord = {
  lemon_license_id: number;
  lemon_order_id: number | null;
  lemon_order_item_id: number | null;
  lemon_product_id: number;
  lemon_variant_id: number;
  customer_email: string;
  customer_id: number | null;
  license_key: string;
  activation_limit: number;
  instances_count: number;
  lemon_status: string;
  disabled: number;
  expires_at: string | null;
  local_status: string;
  purchased_at: string;
  updates_until: string;
  updated_at: string;
  raw_json: string;
};

type MockLicenseInstanceRecord = {
  id: string;
  lemon_instance_id: string;
  lemon_license_id: number;
  instance_name: string | null;
  device_name: string | null;
  device_fingerprint: string;
  platform: string;
  activated_at: string;
  last_validated_at: string | null;
  deactivated_at: string | null;
  raw_json: string;
};

type MockLicenseApiResult = {
  ok: boolean;
  valid: boolean;
  error: string | null;
  licenseKey: null;
  instance: {
    id: string;
    name: string | null;
    created_at: string | null;
  } | null;
  meta: null;
  raw: Record<string, unknown>;
};

let mockLicense: MockLicenseRecord;
let mockReusableInstance: MockLicenseInstanceRecord | null;
let mockValidateResult: MockLicenseApiResult;
let mockActivateResult: MockLicenseApiResult;
let mockDeactivateResult: MockLicenseApiResult;
let validateCalls: Array<{ licenseKey: string; instanceId?: string }>;
let activateCalls: Array<{ licenseKey: string; instanceName: string }>;
let deactivateCalls: Array<{ licenseKey: string; instanceId: string }>;
let persistedInstances: MockLicenseInstanceRecord[];
let deactivatedInstances: Array<{
  lemonInstanceId: string;
  deactivatedAt: string;
  rawJson: string;
}>;

class MockHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

mock.module("./billing-db", () => ({
  findLatestActiveLicenseInstanceByFingerprint: async () => mockReusableInstance,
  getLicenseByKey: async () => mockLicense,
  getOrderRecord: async () => null,
  getWebhookEvent: async () => null,
  insertWebhookEvent: async () => {},
  markLicenseInstanceDeactivated: async (
    _db: unknown,
    lemonInstanceId: string,
    deactivatedAt: string,
    rawJson: string,
  ) => {
    deactivatedInstances.push({
      lemonInstanceId,
      deactivatedAt,
      rawJson,
    });
  },
  markWebhookEventProcessed: async () => {},
  markLicensesRefundedByOrder: async () => {},
  touchLicenseInstanceValidation: async () => {},
  upsertLicenseInstance: async (_db: unknown, instance: MockLicenseInstanceRecord) => {
    persistedInstances.push(instance);
  },
  upsertOrderRecord: async () => {},
  upsertLicenseRecord: async () => {},
}));

mock.module("./lemonsqueezy", () => ({
  activateRemoteLicense: async (config: unknown, input: { licenseKey: string; instanceName: string }) => {
    void config;
    activateCalls.push(input);
    return mockActivateResult;
  },
  createHostedCheckout: async () => "",
  deactivateRemoteLicense: async (
    config: unknown,
    input: { licenseKey: string; instanceId: string },
  ) => {
    void config;
    deactivateCalls.push(input);
    return mockDeactivateResult;
  },
  hashPayload: async () => "",
  parseWebhookPayload: async () => null,
  toInstanceInputFromLicenseApi: (result: MockLicenseApiResult) =>
    result.instance
      ? {
          lemonInstanceId: result.instance.id,
          instanceName: result.instance.name,
          activatedAt: result.instance.created_at ?? "2026-03-20T00:00:00.000Z",
          rawJson: JSON.stringify(result.raw),
        }
      : null,
  toLicenseInputFromLicenseApi: () => null,
  toLicenseInputFromWebhook: () => null,
  toOrderInputFromLicenseApi: () => null,
  toOrderInputFromWebhook: () => null,
  validateRemoteLicense: async (
    config: unknown,
    input: { licenseKey: string; instanceId?: string },
  ) => {
    void config;
    validateCalls.push(input);
    return mockValidateResult;
  },
  verifyWebhookSignature: async () => true,
}));

mock.module("./releases", () => ({
  findReleaseByVersion: async () => null,
  getReleaseSnapshot: async () => ({
    latestAllowed: null,
    latestOverall: null,
  }),
  normalizeVersion: (value: string | null | undefined) => value?.trim() ?? "",
  resolveUpdateManifestAsset: () => null,
}));

mock.module("./runtime", () => ({
  HttpError: MockHttpError,
  getBillingConfig: () => ({
    apiKey: "test-key",
    storeId: 1,
    webhookSecret: "test-secret",
    productId: 100,
    variantId: 200,
    successUrl: "https://example.com/billing/success",
  }),
  getBillingDb: () => ({}),
  normalizeEmail: (email: string) => email.trim().toLowerCase(),
  readRuntimeFlag: () => false,
  toBoolean: (value: unknown) => value === true,
  toIsoString: (value: unknown) => (typeof value === "string" ? value : null),
  toNumber: (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : null,
}));

const { activateLicense, deactivateLicense } = await import("./license-service");

function createMockLicense(): MockLicenseRecord {
  return {
    lemon_license_id: 1,
    lemon_order_id: 2,
    lemon_order_item_id: 3,
    lemon_product_id: 100,
    lemon_variant_id: 200,
    customer_email: "pro@example.com",
    customer_id: 4,
    license_key: "license-key",
    activation_limit: 1,
    instances_count: 1,
    lemon_status: "active",
    disabled: 0,
    expires_at: null,
    local_status: "active",
    purchased_at: "2026-03-20T00:00:00.000Z",
    updates_until: "2027-03-20T00:00:00.000Z",
    updated_at: "2026-03-20T00:00:00.000Z",
    raw_json: "{}",
  };
}

function createMockInstance(id = "instance-1"): MockLicenseInstanceRecord {
  return {
    id: "local-instance-1",
    lemon_instance_id: id,
    lemon_license_id: 1,
    instance_name: "BaseDeck macos",
    device_name: "work-mac",
    device_fingerprint: "fingerprint-1",
    platform: "macos",
    activated_at: "2026-03-20T00:00:00.000Z",
    last_validated_at: "2026-03-21T00:00:00.000Z",
    deactivated_at: null,
    raw_json: "{}",
  };
}

function createApiResult(
  input: Partial<MockLicenseApiResult> & {
    instance?: MockLicenseApiResult["instance"];
  } = {},
): MockLicenseApiResult {
  return {
    ok: true,
    valid: true,
    error: null,
    licenseKey: null,
    instance: {
      id: "instance-1",
      name: "BaseDeck macos",
      created_at: "2026-03-20T00:00:00.000Z",
    },
    meta: null,
    raw: {},
    ...input,
  };
}

describe("website license activation", () => {
  beforeEach(() => {
    mockLicense = createMockLicense();
    mockReusableInstance = createMockInstance();
    mockValidateResult = createApiResult();
    mockActivateResult = createApiResult({
      instance: {
        id: "instance-2",
        name: "BaseDeck macos",
        created_at: "2026-03-22T00:00:00.000Z",
      },
    });
    validateCalls = [];
    activateCalls = [];
    deactivateCalls = [];
    persistedInstances = [];
    deactivatedInstances = [];
    mockDeactivateResult = createApiResult({
      raw: {
        deactivated: true,
      },
    });
  });

  it("reuses an existing instance for the same fingerprint", async () => {
    const result = await activateLicense({} as never, {
      licenseKey: "license-key",
      deviceFingerprint: "fingerprint-1",
      deviceName: "work-mac",
      platform: "macos",
      currentVersion: "1.0.0",
    });

    expect(validateCalls).toEqual([
      {
        licenseKey: "license-key",
        instanceId: "instance-1",
      },
    ]);
    expect(activateCalls).toHaveLength(0);
    expect((result as { instance: { id: string } | null }).instance?.id).toBe(
      "instance-1",
    );
    expect(persistedInstances).toHaveLength(1);
    expect(persistedInstances[0]?.lemon_instance_id).toBe("instance-1");
  });

  it("falls back to a fresh activation when the reused instance is no longer valid", async () => {
    mockValidateResult = createApiResult({
      ok: false,
      valid: false,
      error: "Instance is no longer valid.",
      instance: null,
    });

    const result = await activateLicense({} as never, {
      licenseKey: "license-key",
      deviceFingerprint: "fingerprint-1",
      deviceName: "work-mac",
      platform: "macos",
      currentVersion: "1.0.0",
    });

    expect(validateCalls).toEqual([
      {
        licenseKey: "license-key",
        instanceId: "instance-1",
      },
    ]);
    expect(activateCalls).toEqual([
      {
        licenseKey: "license-key",
        instanceName: "work-mac",
      },
    ]);
    expect((result as { instance: { id: string } | null }).instance?.id).toBe(
      "instance-2",
    );
  });

  it("deactivates the saved instance and marks it locally", async () => {
    const result = await deactivateLicense({} as never, {
      licenseKey: "license-key",
      instanceId: "instance-1",
    });

    expect(validateCalls).toEqual([
      {
        licenseKey: "license-key",
        instanceId: "instance-1",
      },
    ]);
    expect(deactivateCalls).toEqual([
      {
        licenseKey: "license-key",
        instanceId: "instance-1",
      },
    ]);
    expect(deactivatedInstances).toHaveLength(1);
    expect(deactivatedInstances[0]?.lemonInstanceId).toBe("instance-1");
    expect((result as { deactivated: boolean }).deactivated).toBe(true);
  });
});
