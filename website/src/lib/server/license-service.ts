import type { APIContext } from "astro";

import {
  findLatestActiveFounderKeyActivationByFingerprint,
  getActiveFounderKeyActivationByInstanceId,
  getFounderKeyByLicenseKey,
  getLatestRelease,
  findLatestActiveLicenseInstanceByFingerprint,
  getLicenseByKey,
  getOrderRecord,
  getWebhookEvent,
  insertWebhookEvent,
  insertFounderKeyActivationIfAvailable,
  markFounderKeyActivationDeactivated,
  markLicenseInstanceDeactivated,
  markLicensesRefundedByOrder,
  markWebhookEventProcessed,
  touchFounderKeyActivationValidation,
  touchLicenseInstanceValidation,
  upsertLicenseInstance,
  upsertLicenseRecord,
  upsertOrderRecord,
  type FounderKeyRecord,
  type LicenseRecord,
  type LicenseInstanceRecord,
  type StoredRelease,
} from "./billing-db";
import {
  activateRemoteLicense,
  createHostedCheckout,
  deactivateRemoteLicense,
  hashPayload,
  parseWebhookPayload,
  toInstanceInputFromLicenseApi,
  toLicenseInputFromLicenseApi,
  toLicenseInputFromWebhook,
  toOrderInputFromLicenseApi,
  toOrderInputFromWebhook,
  validateRemoteLicense,
  verifyWebhookSignature,
  type BillingInstanceInput,
  type LemonLicenseApiResult,
} from "./lemonsqueezy";
import {
  findReleaseByVersion,
  getReleaseSnapshot,
  normalizeVersion,
  resolveUpdateManifestAsset,
} from "./releases";
import {
  HttpError,
  getBillingConfig,
  getBillingDb,
  readRuntimeFlag,
  toBoolean,
  toIsoString,
  toNumber,
} from "./runtime";

function buildInstanceName(input: {
  deviceName: string | null;
  platform: string;
}): string {
  return input.deviceName?.trim() || `BaseDeck ${input.platform}`;
}

function deriveLocalStatus(input: {
  refunded: boolean;
  lemonStatus: string;
  disabled: boolean;
}): "active" | "disabled" | "refunded" {
  if (input.refunded) {
    return "refunded";
  }

  if (input.disabled || input.lemonStatus === "disabled") {
    return "disabled";
  }

  return "active";
}

function assertMatchingProduct(
  productId: number,
  variantId: number,
  expected: { productId: number; variantId: number },
): void {
  if (productId !== expected.productId || variantId !== expected.variantId) {
    throw new HttpError(400, "unexpected_product", "License does not match the configured product.");
  }
}

function summarizeLicense(license: LicenseRecord) {
  return {
    source: "lemon" as const,
    lemonLicenseId: license.lemon_license_id,
    lemonOrderId: license.lemon_order_id,
    customerEmail: license.customer_email,
    activationLimit: license.activation_limit,
    instancesCount: license.instances_count,
    status: license.local_status,
    updatesUntil: license.updates_until,
    purchasedAt: license.purchased_at,
    isLifetime: false,
  };
}

function isReleaseAllowed(release: StoredRelease | null, updatesUntil: string): boolean | null {
  if (!release) {
    return null;
  }

  return new Date(release.publishedAt).getTime() <= new Date(updatesUntil).getTime();
}

function summarizeFounderKey(founderKey: FounderKeyRecord) {
  return {
    source: "founder" as const,
    status: founderKey.status,
    activationLimit: founderKey.activation_limit,
    updatesUntil: null,
    isLifetime: true,
  };
}

async function getFounderKey(
  context: APIContext,
  licenseKey: string,
): Promise<FounderKeyRecord | null> {
  return getFounderKeyByLicenseKey(getBillingDb(context), licenseKey);
}

function assertFounderKeyActive(founderKey: FounderKeyRecord): void {
  if (founderKey.status !== "active") {
    throw new HttpError(403, "license_blocked", "License is revoked.");
  }
}

async function ensureLocalLicenseFromRemote(
  context: APIContext,
  remote: LemonLicenseApiResult,
): Promise<LicenseRecord | null> {
  const db = getBillingDb(context);
  const config = getBillingConfig(context);
  const remoteOrder = toOrderInputFromLicenseApi(remote);
  const existingLicense = remote.licenseKey
    ? await getLicenseByKey(db, remote.licenseKey.key)
    : null;
  const existingOrder =
    remoteOrder?.lemonOrderId !== undefined
      ? await getOrderRecord(db, remoteOrder.lemonOrderId)
      : null;
  const remoteLicense = toLicenseInputFromLicenseApi(
    remote,
    deriveLocalStatus({
      refunded:
        existingLicense?.local_status === "refunded" ||
        existingOrder?.refunded === 1,
      lemonStatus: remote.licenseKey?.status ?? "inactive",
      disabled: remote.licenseKey?.disabled ?? false,
    }),
  );

  if (!remoteLicense) {
    return null;
  }

  assertMatchingProduct(remoteLicense.lemonProductId, remoteLicense.lemonVariantId, {
    productId: config.productId,
    variantId: config.variantId,
  });

  if (remoteOrder) {
    await upsertOrderRecord(db, {
      lemon_order_id: remoteOrder.lemonOrderId,
      order_identifier: remoteOrder.orderIdentifier,
      store_id: remoteOrder.storeId,
      customer_name: remoteOrder.customerName,
      customer_email: remoteOrder.customerEmail,
      customer_id: remoteOrder.customerId,
      product_id: remoteOrder.productId,
      variant_id: remoteOrder.variantId,
      status: remoteOrder.status,
      refunded: remoteOrder.refunded ? 1 : 0,
      purchased_at: remoteOrder.purchasedAt,
      updated_at: remoteOrder.updatedAt,
      raw_json: remoteOrder.rawJson,
    });
  }

  await upsertLicenseRecord(db, {
    lemon_license_id: remoteLicense.lemonLicenseId,
    lemon_order_id: remoteLicense.lemonOrderId,
    lemon_order_item_id: remoteLicense.lemonOrderItemId,
    lemon_product_id: remoteLicense.lemonProductId,
    lemon_variant_id: remoteLicense.lemonVariantId,
    customer_email: remoteLicense.customerEmail,
    customer_id: remoteLicense.customerId,
    license_key: remoteLicense.licenseKey,
    activation_limit: remoteLicense.activationLimit,
    instances_count: remoteLicense.instancesCount,
    lemon_status: remoteLicense.lemonStatus,
    disabled: remoteLicense.disabled ? 1 : 0,
    expires_at: remoteLicense.expiresAt,
    local_status: remoteLicense.localStatus,
    purchased_at: remoteLicense.purchasedAt,
    updates_until: remoteLicense.updatesUntil,
    updated_at: remoteLicense.updatedAt,
    raw_json: remoteLicense.rawJson,
  });

  return getLicenseByKey(db, remoteLicense.licenseKey);
}

async function getValidatedLicense(
  context: APIContext,
  input: {
    licenseKey: string;
    instanceId?: string;
  },
): Promise<{
  license: LicenseRecord;
  remote: LemonLicenseApiResult;
}> {
  const db = getBillingDb(context);
  const localDevMode = readRuntimeFlag(context, "BASEDECK_LOCAL_LICENSE_DEV_MODE");

  if (localDevMode) {
    const license = await getLicenseByKey(db, input.licenseKey);
    if (!license) {
      throw new HttpError(
        404,
        "license_not_found",
        "License is not seeded in local dev mode.",
      );
    }

    return {
      license,
      remote: {
        ok: true,
        valid: true,
        error: null,
        licenseKey: null,
        instance: input.instanceId
          ? {
              id: input.instanceId,
              name: null,
              created_at: null,
            }
          : null,
        meta: null,
        raw: {
          devMode: true,
          licenseKey: license.license_key,
        },
      },
    };
  }

  const config = getBillingConfig(context);
  const remote = await validateRemoteLicense(config, {
    licenseKey: input.licenseKey,
    instanceId: input.instanceId,
  });

  if (!remote.ok || !remote.valid) {
    throw new HttpError(403, "license_invalid", remote.error ?? "License validation failed.");
  }

  const license = await ensureLocalLicenseFromRemote(context, remote);
  if (!license) {
    throw new HttpError(
      404,
      "license_not_ready",
      "License exists remotely but is not ready locally yet.",
    );
  }

  return { license, remote };
}

async function getCachedLicense(
  context: APIContext,
  input: {
    licenseKey: string;
    instanceId?: string;
  },
): Promise<LicenseRecord> {
  const db = getBillingDb(context);
  const localDevMode = readRuntimeFlag(context, "BASEDECK_LOCAL_LICENSE_DEV_MODE");

  if (localDevMode) {
    const { license } = await getValidatedLicense(context, input);
    return license;
  }

  const license = await getLicenseByKey(db, input.licenseKey);
  if (!license) {
    throw new HttpError(404, "license_not_found", "License is not cached locally.");
  }

  return license;
}

async function getCachedOrValidatedLicense(
  context: APIContext,
  input: {
    licenseKey: string;
    instanceId?: string;
  },
): Promise<LicenseRecord> {
  try {
    return await getCachedLicense(context, input);
  } catch (error) {
    if (
      error instanceof HttpError &&
      error.status === 404 &&
      error.code === "license_not_found"
    ) {
      const { license } = await getValidatedLicense(context, input);
      return license;
    }

    throw error;
  }
}

async function resolveCurrentVersionEligibility(
  context: APIContext,
  currentVersion: string | null,
  updatesUntil: string,
): Promise<{
  release: StoredRelease | null;
  allowed: boolean | null;
}> {
  if (!currentVersion) {
    return {
      release: null,
      allowed: null,
    };
  }

  const db = getBillingDb(context);
  const release = await findReleaseByVersion(db, currentVersion);

  return {
    release,
    allowed: isReleaseAllowed(release, updatesUntil),
  };
}

async function activateFounderKey(
  context: APIContext,
  founderKey: FounderKeyRecord,
  input: {
    deviceFingerprint: string;
    deviceName: string | null;
    platform: string;
  },
): Promise<unknown> {
  assertFounderKeyActive(founderKey);
  const db = getBillingDb(context);
  const now = new Date().toISOString();
  const reusableActivation =
    await findLatestActiveFounderKeyActivationByFingerprint(db, {
      founderKeyId: founderKey.id,
      deviceFingerprint: input.deviceFingerprint,
      platform: input.platform,
    });

  if (reusableActivation) {
    await touchFounderKeyActivationValidation(
      db,
      reusableActivation.instance_id,
      now,
    );

    return {
      activated: true,
      canRun: true,
      currentVersionAllowed: true,
      instance: {
        id: reusableActivation.instance_id,
      },
      license: summarizeFounderKey(founderKey),
    };
  }

  const instanceId = crypto.randomUUID();
  const inserted = await insertFounderKeyActivationIfAvailable(db, {
    id: crypto.randomUUID(),
    founder_key_id: founderKey.id,
    instance_id: instanceId,
    device_fingerprint: input.deviceFingerprint,
    device_name: input.deviceName,
    platform: input.platform,
    activated_at: now,
    last_validated_at: now,
    deactivated_at: null,
  });

  if (!inserted) {
    const concurrentReusableActivation =
      await findLatestActiveFounderKeyActivationByFingerprint(db, {
        founderKeyId: founderKey.id,
        deviceFingerprint: input.deviceFingerprint,
        platform: input.platform,
      });

    if (concurrentReusableActivation) {
      await touchFounderKeyActivationValidation(
        db,
        concurrentReusableActivation.instance_id,
        now,
      );

      return {
        activated: true,
        canRun: true,
        currentVersionAllowed: true,
        instance: {
          id: concurrentReusableActivation.instance_id,
        },
        license: summarizeFounderKey(founderKey),
      };
    }

    throw new HttpError(
      403,
      "activation_failed",
      "This key is already active on another device. Deactivate the previous device first.",
    );
  }

  return {
    activated: true,
    canRun: true,
    currentVersionAllowed: true,
    instance: {
      id: instanceId,
    },
    license: summarizeFounderKey(founderKey),
  };
}

async function validateFounderKey(
  context: APIContext,
  founderKey: FounderKeyRecord,
  instanceId: string | null,
): Promise<unknown> {
  assertFounderKeyActive(founderKey);
  const db = getBillingDb(context);

  if (!instanceId) {
    throw new HttpError(
      403,
      "license_invalid",
      "Activate this device before validating the founder key.",
    );
  }

  const activation = await getActiveFounderKeyActivationByInstanceId(
    db,
    instanceId,
  );
  if (!activation || activation.founder_key_id !== founderKey.id) {
    throw new HttpError(
      403,
      "license_invalid",
      "Device activation is not valid for this key.",
    );
  }

  await touchFounderKeyActivationValidation(
    db,
    instanceId,
    new Date().toISOString(),
  );

  return {
    valid: true,
    canRun: true,
    currentVersionAllowed: true,
    currentReleaseDate: null,
    license: summarizeFounderKey(founderKey),
  };
}

async function deactivateFounderKey(
  context: APIContext,
  founderKey: FounderKeyRecord,
  instanceId: string,
): Promise<unknown> {
  assertFounderKeyActive(founderKey);
  const db = getBillingDb(context);
  const activation = await getActiveFounderKeyActivationByInstanceId(
    db,
    instanceId,
  );

  if (!activation || activation.founder_key_id !== founderKey.id) {
    throw new HttpError(
      403,
      "license_invalid",
      "Device activation is not valid for this key.",
    );
  }

  await markFounderKeyActivationDeactivated(
    db,
    instanceId,
    new Date().toISOString(),
  );

  return {
    deactivated: true,
    license: summarizeFounderKey(founderKey),
  };
}

async function checkFounderKeyForUpdates(
  context: APIContext,
  founderKey: FounderKeyRecord,
  input: {
    instanceId: string | null;
    currentVersion: string;
    platform: string;
    arch: string;
    channel: string;
  },
): Promise<unknown> {
  await validateFounderKey(context, founderKey, input.instanceId);

  const db = getBillingDb(context);
  const latestOverall = await getLatestRelease(db, input.channel);
  const latestManifest = latestOverall
    ? resolveUpdateManifestAsset(latestOverall, {
        channel: input.channel,
        platform: input.platform,
        arch: input.arch,
      })
    : null;

  return {
    currentVersionAllowed: true,
    updatesUntil: null,
    latestVersion: latestOverall?.version ?? null,
    latestManifestUrl: latestManifest?.downloadUrl ?? null,
    latestPublicVersion: latestOverall?.version ?? null,
    license: summarizeFounderKey(founderKey),
  };
}

async function persistRemoteInstance(
  context: APIContext,
  license: LicenseRecord,
  remoteInstance: BillingInstanceInput | null,
  input: {
    deviceFingerprint: string;
    deviceName: string | null;
    platform: string;
  },
): Promise<void> {
  if (!remoteInstance) {
    return;
  }

  const db = getBillingDb(context);
  await upsertLicenseInstance(db, {
    id: crypto.randomUUID(),
    lemon_instance_id: remoteInstance.lemonInstanceId,
    lemon_license_id: license.lemon_license_id,
    instance_name: remoteInstance.instanceName,
    device_name: input.deviceName,
    device_fingerprint: input.deviceFingerprint,
    platform: input.platform,
    activated_at: remoteInstance.activatedAt,
    last_validated_at: remoteInstance.activatedAt,
    deactivated_at: null,
    raw_json: remoteInstance.rawJson,
  });
}

function toBillingInstanceInput(
  instance: LicenseInstanceRecord,
): BillingInstanceInput {
  return {
    lemonInstanceId: instance.lemon_instance_id,
    instanceName: instance.instance_name,
    activatedAt: instance.activated_at,
    rawJson: instance.raw_json,
  };
}

async function findReusableLicenseInstance(
  context: APIContext,
  license: LicenseRecord,
  input: {
    deviceFingerprint: string;
    platform: string;
  },
): Promise<LicenseInstanceRecord | null> {
  const db = getBillingDb(context);
  return findLatestActiveLicenseInstanceByFingerprint(db, {
    lemonLicenseId: license.lemon_license_id,
    deviceFingerprint: input.deviceFingerprint,
    platform: input.platform,
  });
}

export async function createCheckoutRedirect(
  context: APIContext,
  input: {
    email: string | null;
    name: string | null;
  },
): Promise<string> {
  const config = getBillingConfig(context);
  return createHostedCheckout(config, input);
}

export async function processWebhook(
  context: APIContext,
  rawBody: string,
  signature: string | null,
): Promise<{
  duplicate: boolean;
  eventName: string;
}> {
  const config = getBillingConfig(context);
  const db = getBillingDb(context);

  if (!verifyWebhookSignature(rawBody, signature, config.webhookSecret)) {
    throw new HttpError(401, "invalid_signature", "Invalid Lemon webhook signature.");
  }

  const payload = parseWebhookPayload(rawBody);
  const eventId = hashPayload(rawBody);
  const receivedAt = new Date().toISOString();

  await insertWebhookEvent(db, {
    id: eventId,
    event_name: payload.meta.event_name,
    resource_type: payload.data.type,
    resource_id: payload.data.id,
    received_at: receivedAt,
    payload_json: rawBody,
  });

  const event = await getWebhookEvent(db, eventId);

  if (event?.processed_at && !event.processing_error) {
    return {
      duplicate: true,
      eventName: payload.meta.event_name,
    };
  }

  try {
    const attributes = payload.data.attributes;
    const processedAt = new Date().toISOString();

    if (payload.meta.event_name === "order_created" || payload.meta.event_name === "order_refunded") {
      const order = toOrderInputFromWebhook(attributes, payload.data.id);
      if (order && order.productId === config.productId && order.variantId === config.variantId) {
        await upsertOrderRecord(db, {
          lemon_order_id: order.lemonOrderId,
          order_identifier: order.orderIdentifier,
          store_id: order.storeId,
          customer_name: order.customerName,
          customer_email: order.customerEmail,
          customer_id: order.customerId,
          product_id: order.productId,
          variant_id: order.variantId,
          status: order.status,
          refunded: payload.meta.event_name === "order_refunded" || order.refunded ? 1 : 0,
          purchased_at: order.purchasedAt,
          updated_at: processedAt,
          raw_json: order.rawJson,
        });

        if (payload.meta.event_name === "order_refunded") {
          await markLicensesRefundedByOrder(db, order.lemonOrderId, processedAt);
        }
      }
    }

    if (
      payload.meta.event_name === "license_key_created" ||
      payload.meta.event_name === "license_key_updated"
    ) {
      const orderId = toNumber(attributes.order_id);
      const relatedOrder = orderId !== null ? await getOrderRecord(db, orderId) : null;
      const purchasedAt =
        relatedOrder?.purchased_at ??
        toIsoString(attributes.created_at) ??
        toIsoString(attributes.updated_at) ??
        new Date().toISOString();
      const localStatus = deriveLocalStatus({
        refunded: relatedOrder?.refunded === 1,
        lemonStatus: String(attributes.status ?? "inactive"),
        disabled: toBoolean(attributes.disabled),
      });
      const license = toLicenseInputFromWebhook(
        attributes,
        payload.data.id,
        purchasedAt,
        localStatus,
      );

      if (
        license &&
        license.lemonProductId === config.productId &&
        license.lemonVariantId === config.variantId
      ) {
        await upsertLicenseRecord(db, {
          lemon_license_id: license.lemonLicenseId,
          lemon_order_id: license.lemonOrderId,
          lemon_order_item_id: license.lemonOrderItemId,
          lemon_product_id: license.lemonProductId,
          lemon_variant_id: license.lemonVariantId,
          customer_email: license.customerEmail,
          customer_id: license.customerId,
          license_key: license.licenseKey,
          activation_limit: license.activationLimit,
          instances_count: license.instancesCount,
          lemon_status: license.lemonStatus,
          disabled: license.disabled ? 1 : 0,
          expires_at: license.expiresAt,
          local_status: license.localStatus,
          purchased_at: license.purchasedAt,
          updates_until: license.updatesUntil,
          updated_at: processedAt,
          raw_json: license.rawJson,
        });
      }
    }

    await markWebhookEventProcessed(db, eventId, processedAt, null);

    return {
      duplicate: false,
      eventName: payload.meta.event_name,
    };
  } catch (error) {
    await markWebhookEventProcessed(
      db,
      eventId,
      new Date().toISOString(),
      error instanceof Error ? error.message : "unknown webhook error",
    );
    throw error;
  }
}

export async function activateLicense(
  context: APIContext,
  input: {
    licenseKey: string;
    deviceFingerprint: string;
    deviceName: string | null;
    platform: string;
    currentVersion: string | null;
  },
): Promise<unknown> {
  const founderKey = await getFounderKey(context, input.licenseKey);
  if (founderKey) {
    return activateFounderKey(context, founderKey, {
      deviceFingerprint: input.deviceFingerprint,
      deviceName: input.deviceName,
      platform: input.platform,
    });
  }

  const config = getBillingConfig(context);
  const license = await getCachedOrValidatedLicense(context, {
    licenseKey: input.licenseKey,
  });

  const reusableInstance = await findReusableLicenseInstance(context, license, {
    deviceFingerprint: input.deviceFingerprint,
    platform: input.platform,
  });

  let remoteActivation = reusableInstance
    ? await validateRemoteLicense(config, {
        licenseKey: input.licenseKey,
        instanceId: reusableInstance.lemon_instance_id,
      })
    : null;

  if (!remoteActivation?.ok || !remoteActivation.valid) {
    remoteActivation = await activateRemoteLicense(config, {
      licenseKey: input.licenseKey,
      instanceName: buildInstanceName({
        deviceName: input.deviceName,
        platform: input.platform,
      }),
    });
  }

  if (!remoteActivation.ok || !remoteActivation.valid) {
    throw new HttpError(
      403,
      "activation_failed",
      remoteActivation.error ?? "Remote activation failed.",
    );
  }

  const refreshedLicense = await ensureLocalLicenseFromRemote(context, remoteActivation);
  const activeLicense = refreshedLicense ?? license;
  const remoteInstance =
    toInstanceInputFromLicenseApi(remoteActivation) ??
    (reusableInstance ? toBillingInstanceInput(reusableInstance) : null);

  if (activeLicense.local_status !== "active") {
    throw new HttpError(
      403,
      "license_blocked",
      `License is ${activeLicense.local_status}.`,
    );
  }

  await persistRemoteInstance(context, activeLicense, remoteInstance, {
    deviceFingerprint: input.deviceFingerprint,
    deviceName: input.deviceName,
    platform: input.platform,
  });

  const currentVersionStatus = await resolveCurrentVersionEligibility(
    context,
    input.currentVersion,
    activeLicense.updates_until,
  );

  return {
    activated: true,
    canRun: true,
    currentVersionAllowed: currentVersionStatus.allowed,
    instance: remoteInstance
      ? {
          id: remoteInstance.lemonInstanceId,
          name: remoteInstance.instanceName,
          activatedAt: remoteInstance.activatedAt,
        }
      : null,
    license: summarizeLicense(activeLicense),
  };
}

export async function validateLicense(
  context: APIContext,
  input: {
    licenseKey: string;
    instanceId: string | null;
    currentVersion: string | null;
  },
): Promise<unknown> {
  const founderKey = await getFounderKey(context, input.licenseKey);
  if (founderKey) {
    return validateFounderKey(context, founderKey, input.instanceId);
  }

  const db = getBillingDb(context);
  const licenseLookup = await getValidatedLicense(context, {
    licenseKey: input.licenseKey,
    instanceId: input.instanceId ?? undefined,
  });

  if (licenseLookup.license.local_status !== "active") {
    throw new HttpError(
      403,
      "license_blocked",
      `License is ${licenseLookup.license.local_status}.`,
    );
  }

  if (input.instanceId) {
    await touchLicenseInstanceValidation(
      db,
      input.instanceId,
      new Date().toISOString(),
      JSON.stringify(licenseLookup.remote.raw),
    );
  }

  const currentVersionStatus = await resolveCurrentVersionEligibility(
    context,
    input.currentVersion,
    licenseLookup.license.updates_until,
  );

  return {
    valid: true,
    canRun: true,
    currentVersionAllowed: currentVersionStatus.allowed,
    currentReleaseDate: currentVersionStatus.release?.publishedAt ?? null,
    license: summarizeLicense(licenseLookup.license),
  };
}

export async function deactivateLicense(
  context: APIContext,
  input: {
    licenseKey: string;
    instanceId: string;
  },
): Promise<unknown> {
  const founderKey = await getFounderKey(context, input.licenseKey);
  if (founderKey) {
    return deactivateFounderKey(context, founderKey, input.instanceId);
  }

  const db = getBillingDb(context);
  const config = getBillingConfig(context);
  const license = await getCachedOrValidatedLicense(context, {
    licenseKey: input.licenseKey,
    instanceId: input.instanceId,
  });

  if (license.local_status !== "active") {
    throw new HttpError(
      403,
      "license_blocked",
      `License is ${license.local_status}.`,
    );
  }

  const remoteValidation = await validateRemoteLicense(config, {
    licenseKey: input.licenseKey,
    instanceId: input.instanceId,
  });

  if (!remoteValidation.ok || !remoteValidation.valid) {
    throw new HttpError(
      403,
      "license_invalid",
      remoteValidation.error ?? "License validation failed.",
    );
  }

  const remote = await deactivateRemoteLicense(config, {
    licenseKey: input.licenseKey,
    instanceId: input.instanceId,
  });

  if (!remote.ok || !toBoolean(remote.raw.deactivated)) {
    throw new HttpError(
      502,
      "deactivation_failed",
      remote.error ?? "Remote deactivation failed.",
    );
  }

  const refreshedLicense = await ensureLocalLicenseFromRemote(context, remote);
  await markLicenseInstanceDeactivated(
    db,
    input.instanceId,
    new Date().toISOString(),
    JSON.stringify(remote.raw),
  );

  return {
    deactivated: true,
    license: summarizeLicense(refreshedLicense ?? license),
  };
}

export async function checkForUpdates(
  context: APIContext,
  input: {
    licenseKey: string;
    instanceId: string | null;
    currentVersion: string;
    platform: string;
    arch: string;
    channel: string;
  },
): Promise<unknown> {
  const founderKey = await getFounderKey(context, input.licenseKey);
  if (founderKey) {
    return checkFounderKeyForUpdates(context, founderKey, input);
  }

  const db = getBillingDb(context);
  const license = await getCachedOrValidatedLicense(context, {
    licenseKey: input.licenseKey,
    instanceId: input.instanceId ?? undefined,
  });

  if (license.local_status !== "active") {
    throw new HttpError(
      403,
      "license_blocked",
      `License is ${license.local_status}.`,
    );
  }

  const currentRelease = await findReleaseByVersion(db, input.currentVersion);
  const { latestAllowed, latestOverall } = await getReleaseSnapshot(
    db,
    input.channel,
    license.updates_until,
  );

  const latestAllowedManifest = latestAllowed
    ? resolveUpdateManifestAsset(latestAllowed, {
        channel: input.channel,
        platform: input.platform,
        arch: input.arch,
      })
    : null;

  return {
    currentVersionAllowed: isReleaseAllowed(
      currentRelease,
      license.updates_until,
    ),
    updatesUntil: license.updates_until,
    latestVersion: latestAllowed?.version ?? null,
    latestManifestUrl: latestAllowedManifest?.downloadUrl ?? null,
    latestPublicVersion: latestOverall?.version ?? null,
    license: summarizeLicense(license),
  };
}
