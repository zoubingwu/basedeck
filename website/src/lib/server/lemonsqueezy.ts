import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import {
  addOneYear,
  normalizeEmail,
  toBoolean,
  toIsoString,
  toNumber,
  toObject,
  toOptionalString,
  type BillingConfig,
} from "./runtime";

export interface LemonWebhookPayload {
  meta: {
    event_name: string;
    test_mode: boolean;
  };
  data: {
    id: string;
    type: string;
    attributes: Record<string, unknown>;
  };
}

export interface LemonLicenseApiMeta {
  store_id: number | null;
  order_id: number | null;
  order_item_id: number | null;
  product_id: number | null;
  variant_id: number | null;
  customer_id: number | null;
  customer_name: string | null;
  customer_email: string | null;
}

export interface LemonLicenseApiLicenseKey {
  id: number;
  status: string;
  key: string;
  activation_limit: number;
  activation_usage: number;
  disabled: boolean;
  expires_at: string | null;
  created_at: string;
}

export interface LemonLicenseApiInstance {
  id: string;
  name: string | null;
  created_at: string | null;
}

export interface LemonLicenseApiResult {
  ok: boolean;
  valid: boolean;
  error: string | null;
  licenseKey: LemonLicenseApiLicenseKey | null;
  instance: LemonLicenseApiInstance | null;
  meta: LemonLicenseApiMeta | null;
  raw: Record<string, unknown>;
}

export interface BillingOrderInput {
  lemonOrderId: number;
  orderIdentifier: string;
  storeId: number | null;
  customerName: string | null;
  customerEmail: string;
  customerId: number | null;
  productId: number;
  variantId: number;
  status: string;
  refunded: boolean;
  purchasedAt: string;
  updatedAt: string;
  rawJson: string;
}

export interface BillingLicenseInput {
  lemonLicenseId: number;
  lemonOrderId: number | null;
  lemonOrderItemId: number | null;
  lemonProductId: number;
  lemonVariantId: number;
  customerEmail: string;
  customerId: number | null;
  licenseKey: string;
  activationLimit: number;
  instancesCount: number;
  lemonStatus: string;
  disabled: boolean;
  expiresAt: string | null;
  localStatus: string;
  purchasedAt: string;
  updatesUntil: string;
  updatedAt: string;
  rawJson: string;
}

export interface BillingInstanceInput {
  lemonInstanceId: string;
  instanceName: string | null;
  activatedAt: string;
  rawJson: string;
}

function safeJsonParse(rawText: string): Record<string, unknown> {
  const parsed = JSON.parse(rawText) as unknown;
  const object = toObject(parsed);
  if (!object) {
    throw new Error("Webhook payload must be a JSON object.");
  }
  return object;
}

function normalizeStatus(value: string | null): string {
  return value?.trim().toLowerCase() || "inactive";
}

export function hashPayload(rawText: string): string {
  return createHash("sha256").update(rawText).digest("hex");
}

export function verifyWebhookSignature(
  rawText: string,
  signature: string | null,
  secret: string,
): boolean {
  if (!signature) {
    return false;
  }

  const expected = createHmac("sha256", secret).update(rawText).digest("hex");
  const expectedBuffer = Buffer.from(expected, "utf8");
  const actualBuffer = Buffer.from(signature, "utf8");

  if (expectedBuffer.length !== actualBuffer.length) {
    return false;
  }

  return timingSafeEqual(expectedBuffer, actualBuffer);
}

export function parseWebhookPayload(rawText: string): LemonWebhookPayload {
  const payload = safeJsonParse(rawText);
  const meta = toObject(payload.meta);
  const data = toObject(payload.data);
  const attributes = toObject(data?.attributes);
  const eventName = toOptionalString(meta?.event_name);
  const resourceId = toOptionalString(data?.id);
  const resourceType = toOptionalString(data?.type);

  if (!meta || !data || !attributes || !eventName || !resourceId || !resourceType) {
    throw new Error("Webhook payload is missing required Lemon Squeezy fields.");
  }

  return {
    meta: {
      event_name: eventName,
      test_mode: toBoolean(meta.test_mode),
    },
    data: {
      id: resourceId,
      type: resourceType,
      attributes,
    },
  };
}

function parseLicenseApiMeta(raw: Record<string, unknown>): LemonLicenseApiMeta | null {
  const meta = toObject(raw.meta);
  if (!meta) {
    return null;
  }

  return {
    store_id: toNumber(meta.store_id),
    order_id: toNumber(meta.order_id),
    order_item_id: toNumber(meta.order_item_id),
    product_id: toNumber(meta.product_id),
    variant_id: toNumber(meta.variant_id),
    customer_id: toNumber(meta.customer_id),
    customer_name: toOptionalString(meta.customer_name),
    customer_email: toOptionalString(meta.customer_email),
  };
}

function parseLicenseApiLicenseKey(
  raw: Record<string, unknown>,
): LemonLicenseApiLicenseKey | null {
  const licenseKey = toObject(raw.license_key);
  if (!licenseKey) {
    return null;
  }

  const id = toNumber(licenseKey.id);
  const key = toOptionalString(licenseKey.key);
  const createdAt =
    toIsoString(licenseKey.created_at) ?? new Date().toISOString();

  if (!id || !key) {
    return null;
  }

  return {
    id,
    status: normalizeStatus(toOptionalString(licenseKey.status)),
    key,
    activation_limit: toNumber(licenseKey.activation_limit) ?? 1,
    activation_usage:
      toNumber(licenseKey.activation_usage) ??
      toNumber(licenseKey.instances_count) ??
      0,
    disabled: toBoolean(licenseKey.disabled),
    expires_at: toIsoString(licenseKey.expires_at),
    created_at: createdAt,
  };
}

function parseLicenseApiInstance(
  raw: Record<string, unknown>,
): LemonLicenseApiInstance | null {
  const instance = toObject(raw.instance);
  if (!instance) {
    return null;
  }

  const id = toOptionalString(instance.id) ?? String(toNumber(instance.id) ?? "");
  if (!id) {
    return null;
  }

  return {
    id,
    name: toOptionalString(instance.name),
    created_at: toIsoString(instance.created_at),
  };
}

function buildLicenseApiResult(raw: Record<string, unknown>): LemonLicenseApiResult {
  const error = toOptionalString(raw.error);
  const activated = toBoolean(raw.activated);
  const valid =
    toBoolean(raw.valid) ||
    activated ||
    (toBoolean(raw.success) && !error) ||
    false;

  return {
    ok: !error,
    valid,
    error,
    licenseKey: parseLicenseApiLicenseKey(raw),
    instance: parseLicenseApiInstance(raw),
    meta: parseLicenseApiMeta(raw),
    raw,
  };
}

async function postLicenseAction(
  config: BillingConfig,
  action: "activate" | "validate" | "deactivate",
  body: Record<string, string>,
): Promise<LemonLicenseApiResult> {
  const response = await fetch(`https://api.lemonsqueezy.com/v1/licenses/${action}`, {
    method: "POST",
    headers: {
      accept: "application/json",
      authorization: `Bearer ${config.apiKey}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(body).toString(),
  });

  const raw = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    const error = toOptionalString(raw.error) ?? `Lemon API error ${response.status}`;
    return {
      ok: false,
      valid: false,
      error,
      licenseKey: parseLicenseApiLicenseKey(raw),
      instance: parseLicenseApiInstance(raw),
      meta: parseLicenseApiMeta(raw),
      raw,
    };
  }

  return buildLicenseApiResult(raw);
}

export async function activateRemoteLicense(
  config: BillingConfig,
  input: {
    licenseKey: string;
    instanceName: string;
  },
): Promise<LemonLicenseApiResult> {
  return postLicenseAction(config, "activate", {
    license_key: input.licenseKey,
    instance_name: input.instanceName,
  });
}

export async function validateRemoteLicense(
  config: BillingConfig,
  input: {
    licenseKey: string;
    instanceId?: string;
  },
): Promise<LemonLicenseApiResult> {
  const body: Record<string, string> = {
    license_key: input.licenseKey,
  };

  if (input.instanceId) {
    body.instance_id = input.instanceId;
  }

  return postLicenseAction(config, "validate", body);
}

export async function deactivateRemoteLicense(
  config: BillingConfig,
  input: {
    licenseKey: string;
    instanceId: string;
  },
): Promise<LemonLicenseApiResult> {
  return postLicenseAction(config, "deactivate", {
    license_key: input.licenseKey,
    instance_id: input.instanceId,
  });
}

export async function createHostedCheckout(
  config: BillingConfig,
  input: {
    email: string | null;
    name: string | null;
  },
): Promise<string> {
  const checkoutData: Record<string, unknown> = {};
  if (input.email) {
    checkoutData.email = input.email;
  }
  if (input.name) {
    checkoutData.name = input.name;
  }

  const response = await fetch("https://api.lemonsqueezy.com/v1/checkouts", {
    method: "POST",
    headers: {
      accept: "application/vnd.api+json",
      authorization: `Bearer ${config.apiKey}`,
      "content-type": "application/vnd.api+json",
    },
    body: JSON.stringify({
      data: {
        type: "checkouts",
        attributes: {
          ...(Object.keys(checkoutData).length > 0
            ? {
                checkout_data: checkoutData,
              }
            : {}),
          product_options: {
            redirect_url: config.successUrl,
            receipt_button_text: "Open BaseDeck",
            receipt_link_url: config.successUrl,
            enabled_variants: [config.variantId],
          },
          checkout_options: {
            embed: false,
            media: true,
            logo: true,
          },
        },
        relationships: {
          store: {
            data: {
              type: "stores",
              id: String(config.storeId),
            },
          },
          variant: {
            data: {
              type: "variants",
              id: String(config.variantId),
            },
          },
        },
      },
    }),
  });

  const payload = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    const errorBody = JSON.stringify(payload);
    throw new Error(`Failed to create Lemon checkout: ${errorBody}`);
  }

  const data = toObject(payload.data);
  const attributes = toObject(data?.attributes);
  const checkoutUrl = toOptionalString(attributes?.url);

  if (!checkoutUrl) {
    throw new Error("Lemon checkout response did not include a checkout URL.");
  }

  return checkoutUrl;
}

export function toOrderInputFromWebhook(
  attributes: Record<string, unknown>,
  fallbackOrderId: string,
): BillingOrderInput | null {
  const lemonOrderId = toNumber(attributes.id) ?? toNumber(fallbackOrderId);
  const customerEmail = toOptionalString(attributes.user_email);
  const productId =
    toNumber(attributes.product_id) ??
    toNumber(toObject(attributes.first_order_item)?.product_id);
  const variantId =
    toNumber(attributes.variant_id) ??
    toNumber(toObject(attributes.first_order_item)?.variant_id);
  const purchasedAt =
    toIsoString(attributes.created_at) ?? new Date().toISOString();

  if (!lemonOrderId || !customerEmail || !productId || !variantId) {
    return null;
  }

  return {
    lemonOrderId,
    orderIdentifier:
      toOptionalString(attributes.identifier) ?? `order-${lemonOrderId}`,
    storeId: toNumber(attributes.store_id),
    customerName: toOptionalString(attributes.user_name),
    customerEmail: normalizeEmail(customerEmail),
    customerId: toNumber(attributes.customer_id),
    productId,
    variantId,
    status: normalizeStatus(toOptionalString(attributes.status)),
    refunded:
      toBoolean(attributes.refunded) || toBoolean(attributes.refunded_amount),
    purchasedAt,
    updatedAt: purchasedAt,
    rawJson: JSON.stringify(attributes),
  };
}

export function toLicenseInputFromWebhook(
  attributes: Record<string, unknown>,
  fallbackLicenseId: string,
  purchasedAt: string,
  localStatus: string,
): BillingLicenseInput | null {
  const lemonLicenseId = toNumber(attributes.id) ?? toNumber(fallbackLicenseId);
  const customerEmail = toOptionalString(attributes.user_email);
  const productId = toNumber(attributes.product_id);
  const variantId = toNumber(attributes.variant_id);
  const licenseKey = toOptionalString(attributes.key);

  if (!lemonLicenseId || !customerEmail || !productId || !variantId || !licenseKey) {
    return null;
  }

  return {
    lemonLicenseId,
    lemonOrderId: toNumber(attributes.order_id),
    lemonOrderItemId: toNumber(attributes.order_item_id),
    lemonProductId: productId,
    lemonVariantId: variantId,
    customerEmail: normalizeEmail(customerEmail),
    customerId: toNumber(attributes.customer_id),
    licenseKey,
    activationLimit: toNumber(attributes.activation_limit) ?? 1,
    instancesCount: toNumber(attributes.instances_count) ?? 0,
    lemonStatus: normalizeStatus(toOptionalString(attributes.status)),
    disabled: toBoolean(attributes.disabled),
    expiresAt: toIsoString(attributes.expires_at),
    localStatus,
    purchasedAt,
    updatesUntil: addOneYear(purchasedAt),
    updatedAt: toIsoString(attributes.updated_at) ?? new Date().toISOString(),
    rawJson: JSON.stringify(attributes),
  };
}

export function toOrderInputFromLicenseApi(
  result: LemonLicenseApiResult,
): BillingOrderInput | null {
  const licenseKey = result.licenseKey;
  const meta = result.meta;
  if (!licenseKey || !meta?.order_id || !meta.product_id || !meta.variant_id) {
    return null;
  }

  const purchasedAt = licenseKey.created_at;
  return {
    lemonOrderId: meta.order_id,
    orderIdentifier: `order-${meta.order_id}`,
    storeId: meta.store_id,
    customerName: meta.customer_name,
    customerEmail: normalizeEmail(
      meta.customer_email ?? "unknown@example.invalid",
    ),
    customerId: meta.customer_id,
    productId: meta.product_id,
    variantId: meta.variant_id,
    status: licenseKey.status,
    refunded: false,
    purchasedAt,
    updatedAt: purchasedAt,
    rawJson: JSON.stringify(result.raw),
  };
}

export function toLicenseInputFromLicenseApi(
  result: LemonLicenseApiResult,
  localStatus: string,
): BillingLicenseInput | null {
  const licenseKey = result.licenseKey;
  const meta = result.meta;
  if (!licenseKey || !meta?.product_id || !meta.variant_id || !meta.customer_email) {
    return null;
  }

  return {
    lemonLicenseId: licenseKey.id,
    lemonOrderId: meta.order_id,
    lemonOrderItemId: meta.order_item_id,
    lemonProductId: meta.product_id,
    lemonVariantId: meta.variant_id,
    customerEmail: normalizeEmail(meta.customer_email),
    customerId: meta.customer_id,
    licenseKey: licenseKey.key,
    activationLimit: licenseKey.activation_limit,
    instancesCount: licenseKey.activation_usage,
    lemonStatus: licenseKey.status,
    disabled: licenseKey.disabled,
    expiresAt: licenseKey.expires_at,
    localStatus,
    purchasedAt: licenseKey.created_at,
    updatesUntil: addOneYear(licenseKey.created_at),
    updatedAt: new Date().toISOString(),
    rawJson: JSON.stringify(result.raw),
  };
}

export function toInstanceInputFromLicenseApi(
  result: LemonLicenseApiResult,
): BillingInstanceInput | null {
  const instance = result.instance;
  if (!instance) {
    return null;
  }

  return {
    lemonInstanceId: instance.id,
    instanceName: instance.name,
    activatedAt: instance.created_at ?? new Date().toISOString(),
    rawJson: JSON.stringify(result.raw),
  };
}
