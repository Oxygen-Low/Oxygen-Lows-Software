import {
  bytesToBase64,
  decryptAes256Gcm,
  generateAes256Key,
  isCategoryEncryptionEnabled,
  isEncrypted,
  loadCategoryEncryptionSettings,
  zeroizeBytes,
} from "./crypto";
import {
  ensureCategoryDataKey,
  migrateCategoryToDataKey,
} from "./encryptedApiCrypto";
import { getLocalSession } from "./localSession";
import { supabase } from "./db";
import { ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX } from "@shared/encryptedApi";

/** Categories whose data keys are managed for the signed-in account. */
const CONTENT_CATEGORIES = ["characters", "data_save", "chatbot"] as const;

const PASSWORD_FIELDS = ["title", "url", "password", "notes", "otp_secret"];
const LEGACY_PREFIX = "ENC:aes-256-gcm:";

export interface ServerEncryptionSyncResult {
  status: Record<string, boolean>;
  needsPassword: string[];
}

function authHeaders(): Record<string, string> {
  const token = getLocalSession()?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function requestJson<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...authHeaders(),
      ...(init.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error: any = new Error(
      (body && typeof body.error === "string" && body.error) ||
        `Request failed (${response.status})`,
    );
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return body as T;
}

/** Fetch which categories currently have a server-managed key. */
export async function getServerEncryptionStatus(): Promise<
  Record<string, boolean>
> {
  const response = await requestJson<{ status?: Record<string, boolean> }>(
    "/api/encrypted-access/session-keys",
  );
  return response.status || {};
}

/** Upload data keys / ask the server to provision keys for enabled categories. */
async function syncKeys(
  keys: Record<string, string>,
): Promise<ServerEncryptionSyncResult> {
  return requestJson<ServerEncryptionSyncResult>(
    "/api/encrypted-access/session-keys/sync",
    { method: "POST", body: JSON.stringify({ keys }) },
  );
}

/**
 * Rewrite legacy password-vault fields (encrypted with the old password key)
 * as plaintext so the server can re-encrypt them with the account data key.
 */
async function migrateLegacyPasswordRows(
  masterKey: Uint8Array,
  userId: string,
): Promise<void> {
  const { data, error } = await supabase
    .from("user_passwords")
    .select("*")
    .eq("user_id", userId);
  if (error) throw error;
  for (const row of data || []) {
    const updates: Record<string, string> = {};
    for (const field of PASSWORD_FIELDS) {
      const value = row?.[field];
      if (typeof value !== "string" || !value.startsWith(LEGACY_PREFIX)) {
        continue;
      }
      try {
        updates[field] = await decryptAes256Gcm(
          value.slice(LEGACY_PREFIX.length),
          masterKey,
        );
      } catch {
        // Leave unreadable values untouched rather than destroying them.
      }
    }
    if (Object.keys(updates).length === 0) continue;
    const { error: updateError } = await supabase
      .from("user_passwords")
      .update(updates)
      .eq("id", row.id);
    if (updateError) throw updateError;
  }
}

/**
 * Ensure every enabled category is readable with only the account session.
 *
 * When the caller still has the password-derived key (a password login), this
 * also migrates legacy client ciphertext to the shared category data key so
 * the server can decrypt it from now on. The key is never persisted.
 */
export async function syncServerManagedEncryption(
  masterKey: Uint8Array | null,
  userId: string,
): Promise<ServerEncryptionSyncResult> {
  if (!userId) return { status: {}, needsPassword: [] };

  await loadCategoryEncryptionSettings(userId);
  const existing: Record<string, boolean> = await getServerEncryptionStatus().catch(
    () => ({}),
  );
  const keys: Record<string, string> = {};

  if (masterKey) {
    for (const category of CONTENT_CATEGORIES) {
      if (!isCategoryEncryptionEnabled(category)) continue;
      if (existing[category]) continue;
      try {
        const dataKey = await ensureCategoryDataKey(category, masterKey);
        await migrateCategoryToDataKey(category, masterKey, userId);
        keys[category] = bytesToBase64(dataKey);
        zeroizeBytes(dataKey);
      } catch (error) {
        console.warn(
          `Unable to migrate ${category} encryption to server keys:`,
          error,
        );
      }
    }

    if (isCategoryEncryptionEnabled("passwords") && !existing.passwords) {
      const passwordKey = generateAes256Key();
      keys.passwords = bytesToBase64(passwordKey);
      zeroizeBytes(passwordKey);
    }
  }

  const result = await syncKeys(keys).catch((error) => {
    console.warn("Unable to provision server-managed encryption keys:", error);
    return { status: existing, needsPassword: [] };
  });

  if (masterKey && isCategoryEncryptionEnabled("passwords")) {
    try {
      await migrateLegacyPasswordRows(masterKey, userId);
    } catch (error) {
      console.warn("Unable to migrate legacy password vault records:", error);
    }
  }

  return result;
}

/** Enable or disable server-managed encryption for one category. */
export async function setServerCategoryEncryption(
  category: string,
  enabled: boolean,
  dataKey?: Uint8Array | null,
): Promise<{ updatedCount: number }> {
  const body: Record<string, unknown> = { enabled };
  if (enabled && dataKey) body.key = bytesToBase64(dataKey);
  return requestJson<{ updatedCount: number }>(
    `/api/encrypted-access/session-keys/${encodeURIComponent(category)}`,
    { method: "PUT", body: JSON.stringify(body) },
  );
}

/** True when a value still uses a legacy client-only envelope. */
export function isLegacyClientEnvelope(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.startsWith(LEGACY_PREFIX) &&
    !value.startsWith(ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX)
  );
}

export { isEncrypted };
