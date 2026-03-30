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

type MockFounderKeyRecord = {
  id: string;
  license_key: string;
  status: string;
  activation_limit: number;
  granted_to: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  revoked_at: string | null;
};

type MockFounderKeyActivationRecord = {
  id: string;
  founder_key_id: string;
  instance_id: string;
  device_fingerprint: string;
  device_name: string | null;
  platform: string;
  activated_at: string;
  last_validated_at: string | null;
  deactivated_at: string | null;
};

let mockLicense: MockLicenseRecord;
let mockReusableInstance: MockLicenseInstanceRecord | null;
let mockFounderKey: MockFounderKeyRecord | null;
let mockFounderReusableActivation: MockFounderKeyActivationRecord | null;
let founderActivations: MockFounderKeyActivationRecord[];
let mockFounderInsertSucceeds: boolean;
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
  countActiveFounderKeyActivations: async () =>
    founderActivations.filter((item) => item.deactivated_at === null).length,
  findLatestActiveFounderKeyActivationByFingerprint: async () =>
    mockFounderReusableActivation,
  findLatestActiveLicenseInstanceByFingerprint: async () => mockReusableInstance,
  getActiveFounderKeyActivationByInstanceId: async (
    _db: unknown,
    instanceId: string,
  ) =>
    founderActivations.find(
      (item) => item.instance_id === instanceId && item.deactivated_at === null,
    ) ?? null,
  getFounderKeyByLicenseKey: async () => mockFounderKey,
  getLicenseByKey: async () => mockLicense,
  getLatestRelease: async () =>
    ({
      tagName: "v1.2.0",
      version: "1.2.0",
      channel: "stable",
      isPrerelease: false,
      publishedAt: "2026-03-30T00:00:00.000Z",
      releaseUrl: "https://example.com/releases/v1.2.0",
      title: "BaseDeck 1.2.0",
      notes: null,
      assets: [
        {
          name: "stable-macos-arm64-update.json",
          downloadUrl:
            "https://example.com/releases/download/v1.2.0/stable-macos-arm64-update.json",
          size: null,
          contentType: null,
        },
      ],
      sourceCreatedAt: "2026-03-30T00:00:00.000Z",
      sourceUpdatedAt: "2026-03-30T00:00:00.000Z",
      lastSyncedAt: "2026-03-30T00:00:00.000Z",
    }) as const,
  getOrderRecord: async () => null,
  getWebhookEvent: async () => null,
  insertFounderKeyActivation: async (
    _db: unknown,
    activation: MockFounderKeyActivationRecord,
  ) => {
    founderActivations.push(activation);
  },
  insertFounderKeyActivationIfAvailable: async (
    _db: unknown,
    activation: MockFounderKeyActivationRecord,
  ) => {
    if (!mockFounderInsertSucceeds) {
      return false;
    }

    founderActivations.push(activation);
    return true;
  },
  insertWebhookEvent: async () => {},
  markFounderKeyActivationDeactivated: async (
    _db: unknown,
    instanceId: string,
    deactivatedAt: string,
  ) => {
    founderActivations = founderActivations.map((item) =>
      item.instance_id === instanceId
        ? { ...item, deactivated_at: deactivatedAt }
        : item,
    );
  },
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
  touchFounderKeyActivationValidation: async (
    _db: unknown,
    instanceId: string,
    lastValidatedAt: string,
  ) => {
    founderActivations = founderActivations.map((item) =>
      item.instance_id === instanceId
        ? { ...item, last_validated_at: lastValidatedAt }
        : item,
    );
  },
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

const {
  activateLicense,
  checkForUpdates,
  deactivateLicense,
  validateLicense,
} = await import("./license-service");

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

function createMockFounderKey(
  input: Partial<MockFounderKeyRecord> = {},
): MockFounderKeyRecord {
  return {
    id: "founder-1",
    license_key: "founder-key",
    status: "active",
    activation_limit: 1,
    granted_to: null,
    notes: null,
    created_at: "2026-03-30T00:00:00.000Z",
    updated_at: "2026-03-30T00:00:00.000Z",
    revoked_at: null,
    ...input,
  };
}

function createMockFounderActivation(
  input: Partial<MockFounderKeyActivationRecord> = {},
): MockFounderKeyActivationRecord {
  return {
    id: "founder-activation-1",
    founder_key_id: "founder-1",
    instance_id: "founder-instance-1",
    device_fingerprint: "device-1",
    device_name: "work-mac",
    platform: "macos",
    activated_at: "2026-03-30T00:00:00.000Z",
    last_validated_at: "2026-03-30T00:00:00.000Z",
    deactivated_at: null,
    ...input,
  };
}

describe("website license activation", () => {
  beforeEach(() => {
    mockLicense = createMockLicense();
    mockReusableInstance = createMockInstance();
    mockFounderKey = null;
    mockFounderReusableActivation = null;
    founderActivations = [];
    mockFounderInsertSucceeds = true;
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

  it("activates a founder key without calling Lemon", async () => {
    mockFounderKey = createMockFounderKey();

    const result = await activateLicense({} as never, {
      licenseKey: "founder-key",
      deviceFingerprint: "device-1",
      deviceName: "work-mac",
      platform: "macos",
      currentVersion: "1.0.0",
    });

    expect(activateCalls).toHaveLength(0);
    expect(validateCalls).toHaveLength(0);
    expect(
      (result as {
        instance: { id: string } | null;
        license: { source: string; isLifetime: boolean };
      }).license,
    ).toMatchObject({
      source: "founder",
      isLifetime: true,
    });
    expect(
      (result as { instance: { id: string } | null }).instance?.id,
    ).toBeTruthy();
  });

  it("reuses an existing founder activation for the same fingerprint", async () => {
    mockFounderKey = createMockFounderKey();
    mockFounderReusableActivation = createMockFounderActivation();

    const result = await activateLicense({} as never, {
      licenseKey: "founder-key",
      deviceFingerprint: "device-1",
      deviceName: "work-mac",
      platform: "macos",
      currentVersion: "1.0.0",
    });

    expect(activateCalls).toHaveLength(0);
    expect(validateCalls).toHaveLength(0);
    expect(
      (result as { instance: { id: string } | null }).instance?.id,
    ).toBe("founder-instance-1");
  });

  it("rejects a second founder activation while another device is active", async () => {
    mockFounderKey = createMockFounderKey();
    founderActivations = [
      createMockFounderActivation({
        device_fingerprint: "other-device",
        instance_id: "founder-instance-other",
      }),
    ];
    mockFounderInsertSucceeds = false;

    await expect(
      activateLicense({} as never, {
        licenseKey: "founder-key",
        deviceFingerprint: "device-1",
        deviceName: "work-mac",
        platform: "macos",
        currentVersion: "1.0.0",
      }),
    ).rejects.toMatchObject({
      code: "activation_failed",
    });
  });

  it("rejects revoked founder keys during validation", async () => {
    mockFounderKey = createMockFounderKey({
      status: "revoked",
      revoked_at: "2026-03-31T00:00:00.000Z",
    });

    await expect(
      validateLicense({} as never, {
        licenseKey: "founder-key",
        instanceId: null,
        currentVersion: "1.0.0",
      }),
    ).rejects.toMatchObject({
      code: "license_blocked",
    });
  });

  it("rejects founder validation when no instance is provided", async () => {
    mockFounderKey = createMockFounderKey();

    await expect(
      validateLicense({} as never, {
        licenseKey: "founder-key",
        instanceId: null,
        currentVersion: "1.0.0",
      }),
    ).rejects.toMatchObject({
      code: "license_invalid",
    });
  });

  it("deactivates and reactivates founder keys on a new device", async () => {
    mockFounderKey = createMockFounderKey();
    founderActivations = [
      createMockFounderActivation({
        instance_id: "founder-instance-1",
        device_fingerprint: "device-1",
      }),
    ];

    const deactivated = await deactivateLicense({} as never, {
      licenseKey: "founder-key",
      instanceId: "founder-instance-1",
    });

    expect((deactivated as { deactivated: boolean }).deactivated).toBe(true);
    expect(founderActivations[0]?.deactivated_at).toBeTruthy();

    const reactivated = await activateLicense({} as never, {
      licenseKey: "founder-key",
      deviceFingerprint: "device-2",
      deviceName: "travel-mac",
      platform: "macos",
      currentVersion: "1.0.0",
    });

    expect(
      (reactivated as { instance: { id: string } | null }).instance?.id,
    ).toBeTruthy();
    expect(
      founderActivations.some(
        (item) =>
          item.device_fingerprint === "device-2" &&
          item.deactivated_at === null,
      ),
    ).toBe(true);
  });

  it("returns lifetime updates for founder keys", async () => {
    mockFounderKey = createMockFounderKey();
    founderActivations = [createMockFounderActivation()];

    const result = await checkForUpdates({} as never, {
      licenseKey: "founder-key",
      instanceId: "founder-instance-1",
      currentVersion: "1.0.0",
      platform: "macos",
      arch: "arm64",
      channel: "stable",
    });

    expect(
      (result as {
        currentVersionAllowed: boolean;
        updatesUntil: string | null;
        latestVersion: string | null;
      }).currentVersionAllowed,
    ).toBe(true);
    expect((result as { updatesUntil: string | null }).updatesUntil).toBeNull();
    expect((result as { latestVersion: string | null }).latestVersion).toBe(
      "1.2.0",
    );
  });

  it("rejects founder update checks when no instance is provided", async () => {
    mockFounderKey = createMockFounderKey();

    await expect(
      checkForUpdates({} as never, {
        licenseKey: "founder-key",
        instanceId: null,
        currentVersion: "1.0.0",
        platform: "macos",
        arch: "arm64",
        channel: "stable",
      }),
    ).rejects.toMatchObject({
      code: "license_invalid",
    });
  });

  it("fails founder activation when an atomic insert cannot claim a slot", async () => {
    mockFounderKey = createMockFounderKey();
    mockFounderInsertSucceeds = false;

    await expect(
      activateLicense({} as never, {
        licenseKey: "founder-key",
        deviceFingerprint: "device-1",
        deviceName: "work-mac",
        platform: "macos",
        currentVersion: "1.0.0",
      }),
    ).rejects.toMatchObject({
      code: "activation_failed",
    });
  });
});
