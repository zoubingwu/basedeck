import type { APIContext } from "astro";

import {
  getLicenseByKey,
  getOrderRecord,
  getWebhookEvent,
  insertWebhookEvent,
  markLicensesRefundedByOrder,
  markWebhookEventProcessed,
  touchLicenseInstanceValidation,
  upsertLicenseInstance,
  upsertLicenseRecord,
  upsertOrderRecord,
  type LicenseRecord,
  type StoredRelease,
} from "./billing-db";
import {
  activateRemoteLicense,
  createHostedCheckout,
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
  ensureReleasesSynced,
  findReleaseByVersion,
  getReleaseSnapshot,
  normalizeVersion,
  resolveReleaseAsset,
  type ReleaseAssetKind,
} from "./releases";
import {
  HttpError,
  getBillingConfig,
  getBillingDb,
  normalizeEmail,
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

function compareEmails(actual: string, expected: string | null): void {
  if (!expected) {
    return;
  }

  if (normalizeEmail(actual) !== normalizeEmail(expected)) {
    throw new HttpError(403, "email_mismatch", "License email does not match this purchase.");
  }
}

function summarizeLicense(license: LicenseRecord) {
  return {
    lemonLicenseId: license.lemon_license_id,
    lemonOrderId: license.lemon_order_id,
    customerEmail: license.customer_email,
    activationLimit: license.activation_limit,
    instancesCount: license.instances_count,
    status: license.local_status,
    updatesUntil: license.updates_until,
    purchasedAt: license.purchased_at,
  };
}

function isReleaseAllowed(release: StoredRelease | null, updatesUntil: string): boolean | null {
  if (!release) {
    return null;
  }

  return new Date(release.publishedAt).getTime() <= new Date(updatesUntil).getTime();
}

async function ensureLocalLicenseFromRemote(
  context: APIContext,
  remote: LemonLicenseApiResult,
): Promise<LicenseRecord | null> {
  const db = getBillingDb(context);
  const config = getBillingConfig(context);
  const remoteLicense = toLicenseInputFromLicenseApi(
    remote,
    deriveLocalStatus({
      refunded: false,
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

  const remoteOrder = toOrderInputFromLicenseApi(remote);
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

async function getRequiredLicense(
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
  const config = getBillingConfig(context);
  let license = await getLicenseByKey(db, input.licenseKey);

  if (!license) {
    const remote = await validateRemoteLicense(config, {
      licenseKey: input.licenseKey,
      instanceId: input.instanceId,
    });

    if (!remote.ok || !remote.valid) {
      throw new HttpError(404, "license_not_found", remote.error ?? "License is not valid.");
    }

    license = await ensureLocalLicenseFromRemote(context, remote);
    if (!license) {
      throw new HttpError(404, "license_not_ready", "License exists remotely but is not ready locally yet.");
    }

    return { license, remote };
  }

  const remote = await validateRemoteLicense(config, {
    licenseKey: input.licenseKey,
    instanceId: input.instanceId,
  });

  if (!remote.ok || !remote.valid) {
    throw new HttpError(403, "license_invalid", remote.error ?? "License validation failed.");
  }

  const refreshed = await ensureLocalLicenseFromRemote(context, remote);
  if (refreshed) {
    license = refreshed;
  }

  return { license, remote };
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
  const config = getBillingConfig(context);
  await ensureReleasesSynced(db, config.releaseSyncWindowMs);
  const release = await findReleaseByVersion(db, currentVersion);

  return {
    release,
    allowed: isReleaseAllowed(release, updatesUntil),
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
    email: string;
    licenseKey: string;
    deviceFingerprint: string;
    deviceName: string | null;
    platform: string;
    currentVersion: string | null;
  },
): Promise<unknown> {
  const config = getBillingConfig(context);
  const licenseLookup = await getRequiredLicense(context, {
    licenseKey: input.licenseKey,
  });

  compareEmails(licenseLookup.license.customer_email, input.email);

  if (licenseLookup.license.local_status !== "active") {
    throw new HttpError(
      403,
      "license_blocked",
      `License is ${licenseLookup.license.local_status}.`,
    );
  }

  const remoteActivation = await activateRemoteLicense(config, {
    licenseKey: input.licenseKey,
    instanceName: buildInstanceName({
      deviceName: input.deviceName,
      platform: input.platform,
    }),
  });

  if (!remoteActivation.ok || !remoteActivation.valid || !remoteActivation.instance) {
    throw new HttpError(
      403,
      "activation_failed",
      remoteActivation.error ?? "Remote activation failed.",
    );
  }

  const refreshedLicense = await ensureLocalLicenseFromRemote(context, remoteActivation);
  const activeLicense = refreshedLicense ?? licenseLookup.license;
  const remoteInstance = toInstanceInputFromLicenseApi(remoteActivation);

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
    email: string | null;
    currentVersion: string | null;
  },
): Promise<unknown> {
  const db = getBillingDb(context);
  const licenseLookup = await getRequiredLicense(context, {
    licenseKey: input.licenseKey,
    instanceId: input.instanceId ?? undefined,
  });

  compareEmails(licenseLookup.license.customer_email, input.email);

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

export async function checkForUpdates(
  context: APIContext,
  input: {
    licenseKey: string;
    instanceId: string | null;
    email: string | null;
    currentVersion: string;
    platform: string;
    arch: string;
    channel: string;
  },
): Promise<unknown> {
  const db = getBillingDb(context);
  const config = getBillingConfig(context);
  const licenseLookup = await getRequiredLicense(context, {
    licenseKey: input.licenseKey,
    instanceId: input.instanceId ?? undefined,
  });

  compareEmails(licenseLookup.license.customer_email, input.email);

  if (licenseLookup.license.local_status !== "active") {
    throw new HttpError(
      403,
      "license_blocked",
      `License is ${licenseLookup.license.local_status}.`,
    );
  }

  await ensureReleasesSynced(db, config.releaseSyncWindowMs);

  const currentRelease = await findReleaseByVersion(db, input.currentVersion);
  const { latestAllowed, latestOverall } = await getReleaseSnapshot(
    db,
    input.channel,
    licenseLookup.license.updates_until,
  );

  const latestAllowedInstaller = latestAllowed
    ? resolveReleaseAsset(latestAllowed, {
        assetKind: "installer",
        channel: input.channel,
        platform: input.platform,
        arch: input.arch,
      })
    : null;
  const latestAllowedManifest = latestAllowed
    ? resolveReleaseAsset(latestAllowed, {
        assetKind: "update-manifest",
        channel: input.channel,
        platform: input.platform,
        arch: input.arch,
      })
    : null;

  return {
    valid: true,
    canRun: true,
    currentVersion: normalizeVersion(input.currentVersion),
    currentVersionAllowed: isReleaseAllowed(
      currentRelease,
      licenseLookup.license.updates_until,
    ),
    currentReleaseDate: currentRelease?.publishedAt ?? null,
    updatesUntil: licenseLookup.license.updates_until,
    latestAllowedVersion: latestAllowed?.version ?? null,
    latestAllowedReleaseDate: latestAllowed?.publishedAt ?? null,
    latestAllowedInstallerUrl: latestAllowedInstaller?.downloadUrl ?? null,
    latestAllowedManifestUrl: latestAllowedManifest?.downloadUrl ?? null,
    latestOverallVersion: latestOverall?.version ?? null,
    latestOverallReleaseDate: latestOverall?.publishedAt ?? null,
    license: summarizeLicense(licenseLookup.license),
  };
}

export async function authorizeDownload(
  context: APIContext,
  input: {
    version: string;
    assetKind: ReleaseAssetKind;
    licenseKey: string;
    instanceId: string | null;
    email: string | null;
    platform: string;
    arch: string;
    channel: string;
  },
): Promise<unknown> {
  const db = getBillingDb(context);
  const config = getBillingConfig(context);
  const licenseLookup = await getRequiredLicense(context, {
    licenseKey: input.licenseKey,
    instanceId: input.instanceId ?? undefined,
  });

  compareEmails(licenseLookup.license.customer_email, input.email);

  if (licenseLookup.license.local_status !== "active") {
    throw new HttpError(
      403,
      "license_blocked",
      `License is ${licenseLookup.license.local_status}.`,
    );
  }

  await ensureReleasesSynced(db, config.releaseSyncWindowMs);

  const release = await findReleaseByVersion(db, input.version);
  if (!release) {
    throw new HttpError(404, "release_not_found", "Release version was not found.");
  }

  if (!isReleaseAllowed(release, licenseLookup.license.updates_until)) {
    throw new HttpError(
      403,
      "release_not_entitled",
      "This license is not entitled to download that release.",
    );
  }

  const asset = resolveReleaseAsset(release, {
    assetKind: input.assetKind,
    channel: input.channel,
    platform: input.platform,
    arch: input.arch,
  });

  if (!asset) {
    throw new HttpError(404, "asset_not_found", "No matching release asset was found.");
  }

  return {
    authorized: true,
    version: release.version,
    releaseDate: release.publishedAt,
    assetKind: asset.assetKind,
    assetName: asset.name,
    downloadUrl: asset.downloadUrl,
    updatesUntil: licenseLookup.license.updates_until,
  };
}
