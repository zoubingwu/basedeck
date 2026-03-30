export interface WebhookEventRecord {
  id: string;
  event_name: string;
  resource_type: string;
  resource_id: string;
  received_at: string;
  processed_at: string | null;
  processing_error: string | null;
  payload_json: string;
}

export interface OrderRecord {
  lemon_order_id: number;
  order_identifier: string;
  store_id: number | null;
  customer_name: string | null;
  customer_email: string;
  customer_id: number | null;
  product_id: number;
  variant_id: number;
  status: string;
  refunded: number;
  purchased_at: string;
  updated_at: string;
  raw_json: string;
}

export interface LicenseRecord {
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
}

export interface LicenseInstanceRecord {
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
}

export interface FounderKeyRecord {
  id: string;
  license_key: string;
  status: string;
  activation_limit: number;
  granted_to: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  revoked_at: string | null;
}

export interface FounderKeyActivationRecord {
  id: string;
  founder_key_id: string;
  instance_id: string;
  device_fingerprint: string;
  device_name: string | null;
  platform: string;
  activated_at: string;
  last_validated_at: string | null;
  deactivated_at: string | null;
}

export interface ReleaseAssetRecord {
  name: string;
  downloadUrl: string;
  size: number | null;
  contentType: string | null;
}

export interface AppReleaseRecord {
  tag_name: string;
  version: string;
  channel: string;
  is_prerelease: number;
  published_at: string;
  release_url: string;
  title: string | null;
  notes: string | null;
  assets_json: string;
  source_created_at: string;
  source_updated_at: string;
  last_synced_at: string;
}

export interface StoredRelease {
  tagName: string;
  version: string;
  channel: string;
  isPrerelease: boolean;
  publishedAt: string;
  releaseUrl: string;
  title: string | null;
  notes: string | null;
  assets: ReleaseAssetRecord[];
  sourceCreatedAt: string;
  sourceUpdatedAt: string;
  lastSyncedAt: string;
}

function parseReleaseRecord(row: AppReleaseRecord | null): StoredRelease | null {
  if (!row) {
    return null;
  }

  return {
    tagName: row.tag_name,
    version: row.version,
    channel: row.channel,
    isPrerelease: row.is_prerelease !== 0,
    publishedAt: row.published_at,
    releaseUrl: row.release_url,
    title: row.title,
    notes: row.notes,
    assets: JSON.parse(row.assets_json) as ReleaseAssetRecord[],
    sourceCreatedAt: row.source_created_at,
    sourceUpdatedAt: row.source_updated_at,
    lastSyncedAt: row.last_synced_at,
  };
}

export async function insertWebhookEvent(
  db: D1Database,
  event: Pick<
    WebhookEventRecord,
    "id" | "event_name" | "resource_type" | "resource_id" | "received_at" | "payload_json"
  >,
): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO billing_webhook_events (
        id,
        event_name,
        resource_type,
        resource_id,
        received_at,
        payload_json
      ) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      event.id,
      event.event_name,
      event.resource_type,
      event.resource_id,
      event.received_at,
      event.payload_json,
    )
    .run();
}

export async function getWebhookEvent(
  db: D1Database,
  id: string,
): Promise<WebhookEventRecord | null> {
  return (
    (await db
      .prepare(
        `SELECT
          id,
          event_name,
          resource_type,
          resource_id,
          received_at,
          processed_at,
          processing_error,
          payload_json
        FROM billing_webhook_events
        WHERE id = ?`,
      )
      .bind(id)
      .first<WebhookEventRecord>()) ?? null
  );
}

export async function markWebhookEventProcessed(
  db: D1Database,
  id: string,
  processedAt: string,
  processingError: string | null,
): Promise<void> {
  await db
    .prepare(
      `UPDATE billing_webhook_events
      SET processed_at = ?, processing_error = ?
      WHERE id = ?`,
    )
    .bind(processedAt, processingError, id)
    .run();
}

export async function upsertOrderRecord(
  db: D1Database,
  order: OrderRecord,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO billing_orders (
        lemon_order_id,
        order_identifier,
        store_id,
        customer_name,
        customer_email,
        customer_id,
        product_id,
        variant_id,
        status,
        refunded,
        purchased_at,
        updated_at,
        raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(lemon_order_id) DO UPDATE SET
        order_identifier = excluded.order_identifier,
        store_id = excluded.store_id,
        customer_name = excluded.customer_name,
        customer_email = excluded.customer_email,
        customer_id = excluded.customer_id,
        product_id = excluded.product_id,
        variant_id = excluded.variant_id,
        status = excluded.status,
        refunded = excluded.refunded,
        purchased_at = excluded.purchased_at,
        updated_at = excluded.updated_at,
        raw_json = excluded.raw_json`,
    )
    .bind(
      order.lemon_order_id,
      order.order_identifier,
      order.store_id,
      order.customer_name,
      order.customer_email,
      order.customer_id,
      order.product_id,
      order.variant_id,
      order.status,
      order.refunded,
      order.purchased_at,
      order.updated_at,
      order.raw_json,
    )
    .run();
}

export async function getOrderRecord(
  db: D1Database,
  lemonOrderId: number,
): Promise<OrderRecord | null> {
  return (
    (await db
      .prepare(
        `SELECT
          lemon_order_id,
          order_identifier,
          store_id,
          customer_name,
          customer_email,
          customer_id,
          product_id,
          variant_id,
          status,
          refunded,
          purchased_at,
          updated_at,
          raw_json
        FROM billing_orders
        WHERE lemon_order_id = ?`,
      )
      .bind(lemonOrderId)
      .first<OrderRecord>()) ?? null
  );
}

export async function upsertLicenseRecord(
  db: D1Database,
  license: LicenseRecord,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO licenses (
        lemon_license_id,
        lemon_order_id,
        lemon_order_item_id,
        lemon_product_id,
        lemon_variant_id,
        customer_email,
        customer_id,
        license_key,
        activation_limit,
        instances_count,
        lemon_status,
        disabled,
        expires_at,
        local_status,
        purchased_at,
        updates_until,
        updated_at,
        raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(lemon_license_id) DO UPDATE SET
        lemon_order_id = excluded.lemon_order_id,
        lemon_order_item_id = excluded.lemon_order_item_id,
        lemon_product_id = excluded.lemon_product_id,
        lemon_variant_id = excluded.lemon_variant_id,
        customer_email = excluded.customer_email,
        customer_id = excluded.customer_id,
        license_key = excluded.license_key,
        activation_limit = excluded.activation_limit,
        instances_count = excluded.instances_count,
        lemon_status = excluded.lemon_status,
        disabled = excluded.disabled,
        expires_at = excluded.expires_at,
        local_status = excluded.local_status,
        purchased_at = excluded.purchased_at,
        updates_until = excluded.updates_until,
        updated_at = excluded.updated_at,
        raw_json = excluded.raw_json`,
    )
    .bind(
      license.lemon_license_id,
      license.lemon_order_id,
      license.lemon_order_item_id,
      license.lemon_product_id,
      license.lemon_variant_id,
      license.customer_email,
      license.customer_id,
      license.license_key,
      license.activation_limit,
      license.instances_count,
      license.lemon_status,
      license.disabled,
      license.expires_at,
      license.local_status,
      license.purchased_at,
      license.updates_until,
      license.updated_at,
      license.raw_json,
    )
    .run();
}

export async function getLicenseByKey(
  db: D1Database,
  licenseKey: string,
): Promise<LicenseRecord | null> {
  return (
    (await db
      .prepare(
        `SELECT
          lemon_license_id,
          lemon_order_id,
          lemon_order_item_id,
          lemon_product_id,
          lemon_variant_id,
          customer_email,
          customer_id,
          license_key,
          activation_limit,
          instances_count,
          lemon_status,
          disabled,
          expires_at,
          local_status,
          purchased_at,
          updates_until,
          updated_at,
          raw_json
        FROM licenses
        WHERE license_key = ?`,
      )
      .bind(licenseKey)
      .first<LicenseRecord>()) ?? null
  );
}

export async function markLicensesRefundedByOrder(
  db: D1Database,
  lemonOrderId: number,
  updatedAt: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE licenses
      SET local_status = 'refunded', updated_at = ?
      WHERE lemon_order_id = ?`,
    )
    .bind(updatedAt, lemonOrderId)
    .run();
}

export async function upsertLicenseInstance(
  db: D1Database,
  instance: LicenseInstanceRecord,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO license_instances (
        id,
        lemon_instance_id,
        lemon_license_id,
        instance_name,
        device_name,
        device_fingerprint,
        platform,
        activated_at,
        last_validated_at,
        deactivated_at,
        raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(lemon_instance_id) DO UPDATE SET
        lemon_license_id = excluded.lemon_license_id,
        instance_name = excluded.instance_name,
        device_name = excluded.device_name,
        device_fingerprint = excluded.device_fingerprint,
        platform = excluded.platform,
        activated_at = excluded.activated_at,
        last_validated_at = excluded.last_validated_at,
        deactivated_at = excluded.deactivated_at,
        raw_json = excluded.raw_json`,
    )
    .bind(
      instance.id,
      instance.lemon_instance_id,
      instance.lemon_license_id,
      instance.instance_name,
      instance.device_name,
      instance.device_fingerprint,
      instance.platform,
      instance.activated_at,
      instance.last_validated_at,
      instance.deactivated_at,
      instance.raw_json,
    )
    .run();
}

export async function findLatestActiveLicenseInstanceByFingerprint(
  db: D1Database,
  input: {
    lemonLicenseId: number;
    deviceFingerprint: string;
    platform: string;
  },
): Promise<LicenseInstanceRecord | null> {
  return (
    (await db
      .prepare(
        `SELECT
          id,
          lemon_instance_id,
          lemon_license_id,
          instance_name,
          device_name,
          device_fingerprint,
          platform,
          activated_at,
          last_validated_at,
          deactivated_at,
          raw_json
        FROM license_instances
        WHERE lemon_license_id = ?
          AND device_fingerprint = ?
          AND platform = ?
          AND deactivated_at IS NULL
        ORDER BY COALESCE(last_validated_at, activated_at) DESC
        LIMIT 1`,
      )
      .bind(
        input.lemonLicenseId,
        input.deviceFingerprint,
        input.platform,
      )
      .first<LicenseInstanceRecord>()) ?? null
  );
}

export async function touchLicenseInstanceValidation(
  db: D1Database,
  lemonInstanceId: string,
  lastValidatedAt: string,
  rawJson: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE license_instances
      SET last_validated_at = ?, raw_json = ?
      WHERE lemon_instance_id = ?`,
    )
    .bind(lastValidatedAt, rawJson, lemonInstanceId)
    .run();
}

export async function markLicenseInstanceDeactivated(
  db: D1Database,
  lemonInstanceId: string,
  deactivatedAt: string,
  rawJson: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE license_instances
      SET deactivated_at = ?, raw_json = ?
      WHERE lemon_instance_id = ?`,
    )
    .bind(deactivatedAt, rawJson, lemonInstanceId)
    .run();
}

export async function getFounderKeyByLicenseKey(
  db: D1Database,
  licenseKey: string,
): Promise<FounderKeyRecord | null> {
  return (
    (await db
      .prepare(
        `SELECT
          id,
          license_key,
          status,
          activation_limit,
          granted_to,
          notes,
          created_at,
          updated_at,
          revoked_at
        FROM founder_keys
        WHERE license_key = ?`,
      )
      .bind(licenseKey)
      .first<FounderKeyRecord>()) ?? null
  );
}

export async function findLatestActiveFounderKeyActivationByFingerprint(
  db: D1Database,
  input: {
    founderKeyId: string;
    deviceFingerprint: string;
    platform: string;
  },
): Promise<FounderKeyActivationRecord | null> {
  return (
    (await db
      .prepare(
        `SELECT
          id,
          founder_key_id,
          instance_id,
          device_fingerprint,
          device_name,
          platform,
          activated_at,
          last_validated_at,
          deactivated_at
        FROM founder_key_activations
        WHERE founder_key_id = ?
          AND device_fingerprint = ?
          AND platform = ?
          AND deactivated_at IS NULL
        ORDER BY COALESCE(last_validated_at, activated_at) DESC
        LIMIT 1`,
      )
      .bind(
        input.founderKeyId,
        input.deviceFingerprint,
        input.platform,
      )
      .first<FounderKeyActivationRecord>()) ?? null
  );
}

export async function countActiveFounderKeyActivations(
  db: D1Database,
  founderKeyId: string,
): Promise<number> {
  const row =
    (await db
      .prepare(
        `SELECT COUNT(*) AS count
        FROM founder_key_activations
        WHERE founder_key_id = ?
          AND deactivated_at IS NULL`,
      )
      .bind(founderKeyId)
      .first<{ count: number | string }>()) ?? null;

  return Number(row?.count ?? 0);
}

export async function insertFounderKeyActivation(
  db: D1Database,
  activation: FounderKeyActivationRecord,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO founder_key_activations (
        id,
        founder_key_id,
        instance_id,
        device_fingerprint,
        device_name,
        platform,
        activated_at,
        last_validated_at,
        deactivated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      activation.id,
      activation.founder_key_id,
      activation.instance_id,
      activation.device_fingerprint,
      activation.device_name,
      activation.platform,
      activation.activated_at,
      activation.last_validated_at,
      activation.deactivated_at,
    )
    .run();
}

export async function insertFounderKeyActivationIfAvailable(
  db: D1Database,
  activation: FounderKeyActivationRecord,
): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO founder_key_activations (
        id,
        founder_key_id,
        instance_id,
        device_fingerprint,
        device_name,
        platform,
        activated_at,
        last_validated_at,
        deactivated_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
      FROM founder_keys
      WHERE id = ?
        AND status = 'active'
        AND (
          SELECT COUNT(*)
          FROM founder_key_activations
          WHERE founder_key_id = founder_keys.id
            AND deactivated_at IS NULL
        ) < founder_keys.activation_limit
        AND NOT EXISTS (
          SELECT 1
          FROM founder_key_activations
          WHERE founder_key_id = founder_keys.id
            AND device_fingerprint = ?
            AND platform = ?
            AND deactivated_at IS NULL
        )`,
    )
    .bind(
      activation.id,
      activation.founder_key_id,
      activation.instance_id,
      activation.device_fingerprint,
      activation.device_name,
      activation.platform,
      activation.activated_at,
      activation.last_validated_at,
      activation.deactivated_at,
      activation.founder_key_id,
      activation.device_fingerprint,
      activation.platform,
    )
    .run();

  return Number(result.meta.changes ?? 0) > 0;
}

export async function getActiveFounderKeyActivationByInstanceId(
  db: D1Database,
  instanceId: string,
): Promise<FounderKeyActivationRecord | null> {
  return (
    (await db
      .prepare(
        `SELECT
          id,
          founder_key_id,
          instance_id,
          device_fingerprint,
          device_name,
          platform,
          activated_at,
          last_validated_at,
          deactivated_at
        FROM founder_key_activations
        WHERE instance_id = ?
          AND deactivated_at IS NULL`,
      )
      .bind(instanceId)
      .first<FounderKeyActivationRecord>()) ?? null
  );
}

export async function touchFounderKeyActivationValidation(
  db: D1Database,
  instanceId: string,
  lastValidatedAt: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE founder_key_activations
      SET last_validated_at = ?
      WHERE instance_id = ?`,
    )
    .bind(lastValidatedAt, instanceId)
    .run();
}

export async function markFounderKeyActivationDeactivated(
  db: D1Database,
  instanceId: string,
  deactivatedAt: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE founder_key_activations
      SET deactivated_at = ?
      WHERE instance_id = ?`,
    )
    .bind(deactivatedAt, instanceId)
    .run();
}

export function buildUpsertAppReleaseStatement(
  db: D1Database,
  release: AppReleaseRecord,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO app_releases (
        tag_name,
        version,
        channel,
        is_prerelease,
        published_at,
        release_url,
        title,
        notes,
        assets_json,
        source_created_at,
        source_updated_at,
        last_synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tag_name) DO UPDATE SET
        version = excluded.version,
        channel = excluded.channel,
        is_prerelease = excluded.is_prerelease,
        published_at = excluded.published_at,
        release_url = excluded.release_url,
        title = excluded.title,
        notes = excluded.notes,
        assets_json = excluded.assets_json,
        source_created_at = excluded.source_created_at,
        source_updated_at = excluded.source_updated_at,
        last_synced_at = excluded.last_synced_at`,
    )
    .bind(
      release.tag_name,
      release.version,
      release.channel,
      release.is_prerelease,
      release.published_at,
      release.release_url,
      release.title,
      release.notes,
      release.assets_json,
      release.source_created_at,
      release.source_updated_at,
      release.last_synced_at,
    );
}

export async function upsertAppReleases(
  db: D1Database,
  releases: AppReleaseRecord[],
): Promise<void> {
  if (releases.length === 0) {
    return;
  }

  await db.batch(
    releases.map((release) => buildUpsertAppReleaseStatement(db, release)),
  );
}

export async function getReleaseByVersion(
  db: D1Database,
  version: string,
): Promise<StoredRelease | null> {
  const row =
    (await db
      .prepare(
        `SELECT
          tag_name,
          version,
          channel,
          is_prerelease,
          published_at,
          release_url,
          title,
          notes,
          assets_json,
          source_created_at,
          source_updated_at,
          last_synced_at
        FROM app_releases
        WHERE version = ?`,
      )
      .bind(version)
      .first<AppReleaseRecord>()) ?? null;

  return parseReleaseRecord(row);
}

export async function getLatestRelease(
  db: D1Database,
  channel: string,
): Promise<StoredRelease | null> {
  const row =
    (await db
      .prepare(
        `SELECT
          tag_name,
          version,
          channel,
          is_prerelease,
          published_at,
          release_url,
          title,
          notes,
          assets_json,
          source_created_at,
          source_updated_at,
          last_synced_at
        FROM app_releases
        WHERE channel = ?
        ORDER BY published_at DESC
        LIMIT 1`,
      )
      .bind(channel)
      .first<AppReleaseRecord>()) ?? null;

  return parseReleaseRecord(row);
}

export async function getLatestAllowedRelease(
  db: D1Database,
  channel: string,
  updatesUntil: string,
): Promise<StoredRelease | null> {
  const row =
    (await db
      .prepare(
        `SELECT
          tag_name,
          version,
          channel,
          is_prerelease,
          published_at,
          release_url,
          title,
          notes,
          assets_json,
          source_created_at,
          source_updated_at,
          last_synced_at
        FROM app_releases
        WHERE channel = ? AND published_at <= ?
        ORDER BY published_at DESC
        LIMIT 1`,
      )
      .bind(channel, updatesUntil)
      .first<AppReleaseRecord>()) ?? null;

  return parseReleaseRecord(row);
}
