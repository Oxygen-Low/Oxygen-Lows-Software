import crypto from "node:crypto";
import { getServerEncryptionKey } from "./userApiKeys.ts";
import {
  getTableRows,
  insertTable,
  updateTable,
} from "./dataStore.ts";
import { ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX } from "../../shared/encryptedApi.ts";

/**
 * Server-managed encryption for a signed-in user's private data.
 *
 * Historically the browser derived an AES key from the account password and
 * decrypted everything locally (zero-knowledge). This module moves custody of
 * the per-category data keys to the server so that simply being authenticated
 * is enough to read or write encrypted data.
 *
 * Each category has a random 256-bit data-encryption key (DEK). The DEK is
 * wrapped with a per-user key derived from the server's encryption secret and
 * the user's id, and stored in the existing `encrypted_api_category_keys`
 * table (`server_wrapped_key`). Field values are stored with the existing
 * `ENC:v2:aes-256-gcm:` envelope, which keeps grant-token access compatible.
 */

export const SERVER_DATA_CATEGORIES = [
  "characters",
  "data_save",
  "chatbot",
  "passwords",
] as const;

export type ServerDataCategory = (typeof SERVER_DATA_CATEGORIES)[number];

export function isServerDataCategory(
  value: unknown,
): value is ServerDataCategory {
  return (
    typeof value === "string" &&
    (SERVER_DATA_CATEGORIES as readonly string[]).includes(value)
  );
}

/** Table -> owning encryption category. */
export const TABLE_CATEGORY: Record<string, ServerDataCategory> = {
  characters: "characters",
  universes: "characters",
  races: "characters",
  data_saves: "data_save",
  data_save_categories: "data_save",
  chats: "chatbot",
  chatbot_messages: "chatbot",
  user_passwords: "passwords",
};

/** Field inventory per table, matching the client-side transformers. */
export const TABLE_ENCRYPTED_FIELDS: Record<string, string[]> = {
  characters: [
    "name",
    "short_description",
    "display_name",
    "appearance",
    "personality",
    "backstory",
    "situation",
    "hidden_description",
    "stats",
  ],
  universes: ["name", "short_description", "display_name", "description", "lore"],
  races: ["name", "short_description", "display_name", "description", "traits"],
  data_saves: ["key_name", "content"],
  data_save_categories: ["name"],
  chats: ["title", "system_prompt"],
  chatbot_messages: ["content", "reasoning"],
  user_passwords: ["title", "url", "password", "notes", "otp_secret"],
};

const CATEGORY_TABLES: Record<ServerDataCategory, string[]> = {
  characters: ["characters", "universes", "races"],
  data_save: ["data_saves", "data_save_categories"],
  chatbot: ["chats", "chatbot_messages"],
  passwords: ["user_passwords"],
};

const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const DEK_BYTES = 32;

/** Derive a stable per-user wrapping key from the server's encryption secret. */
function deriveUserWrappingKey(userId: string): Buffer {
  const information = `oxygen-lows-software/data-key/v1/user:${userId}`;
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      getServerEncryptionKey(),
      Buffer.from("oxygen-lows-software/data-key/v1"),
      Buffer.from(information),
      DEK_BYTES,
    ),
  );
}

/** AES-256-GCM encrypt to the browser-compatible `iv || ciphertext || tag` base64 format. */
function encryptRaw(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, ciphertext, tag]).toString("base64");
}

/** Decrypt the browser-compatible `iv || ciphertext || tag` base64 format. */
function decryptRaw(payload: string, key: Buffer): string {
  const combined = Buffer.from(payload, "base64");
  if (combined.length < IV_BYTES + AUTH_TAG_BYTES) {
    throw new Error("Ciphertext too short");
  }
  const iv = combined.subarray(0, IV_BYTES);
  const tag = combined.subarray(combined.length - AUTH_TAG_BYTES);
  const ciphertext = combined.subarray(
    IV_BYTES,
    combined.length - AUTH_TAG_BYTES,
  );
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}

/** Wrap a DEK so only the server can unwrap it for this user. */
function wrapDataKey(dek: Buffer, userId: string): string {
  return `v1:${encryptRaw(dek.toString("base64"), deriveUserWrappingKey(userId))}`;
}

/** Unwrap a server-wrapped DEK. Returns null for malformed/foreign envelopes. */
function unwrapDataKey(wrapped: string, userId: string): Buffer | null {
  if (typeof wrapped !== "string" || !wrapped.startsWith("v1:")) return null;
  try {
    const encoded = decryptRaw(wrapped.slice(3), deriveUserWrappingKey(userId));
    const dek = Buffer.from(encoded, "base64");
    if (dek.length !== DEK_BYTES) return null;
    return dek;
  } catch {
    return null;
  }
}

function findCategoryRow(userId: string, category: ServerDataCategory): any | null {
  return (
    getTableRows("encrypted_api_category_keys", userId).find(
      (row: any) => row.category === category,
    ) || null
  );
}

/** Return the unwrapped server-managed DEK for a category, or null if absent. */
export function getServerDataKey(
  userId: string,
  category: ServerDataCategory,
): Buffer | null {
  const row = findCategoryRow(userId, category);
  if (!row || typeof row.server_wrapped_key !== "string") return null;
  return unwrapDataKey(row.server_wrapped_key, userId);
}

/** True when a category has a server-managed key. */
export function hasServerDataKey(
  userId: string,
  category: ServerDataCategory,
): boolean {
  return getServerDataKey(userId, category) !== null;
}

/** Store (or replace) the server-wrapped copy of a category DEK. */
export function setServerDataKey(
  userId: string,
  category: ServerDataCategory,
  dek: Buffer,
): void {
  if (!Buffer.isBuffer(dek) || dek.length !== DEK_BYTES) {
    throw new Error("A 32-byte data key is required");
  }
  const now = new Date().toISOString();
  const serverWrapped = wrapDataKey(dek, userId);
  const existing = findCategoryRow(userId, category);
  if (existing) {
    updateTable(
      "encrypted_api_category_keys",
      [{ field: "id", operator: "eq", value: existing.id }],
      { server_wrapped_key: serverWrapped, updated_at: now },
      userId,
    );
    return;
  }
  insertTable(
    "encrypted_api_category_keys",
    {
      id: category,
      user_id: userId,
      category,
      version: 1,
      server_wrapped_key: serverWrapped,
      created_at: now,
      updated_at: now,
    },
    userId,
  );
}

/** Remove the server-managed key (data must already be decrypted). */
export function removeServerDataKey(
  userId: string,
  category: ServerDataCategory,
): void {
  const existing = findCategoryRow(userId, category);
  if (!existing) return;
  updateTable(
    "encrypted_api_category_keys",
    [{ field: "id", operator: "eq", value: existing.id }],
    { server_wrapped_key: null, updated_at: new Date().toISOString() },
    userId,
  );
}

/** Generate a fresh random 256-bit DEK. */
export function generateDataKey(): Buffer {
  return crypto.randomBytes(DEK_BYTES);
}

/** Decode a base64/base64url DEK supplied by an authenticated client. */
export function parseDataKey(value: unknown): Buffer | null {
  if (typeof value !== "string" || value.length === 0) return null;
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const dek = Buffer.from(padded, "base64");
    return dek.length === DEK_BYTES ? dek : null;
  } catch {
    return null;
  }
}

/** True when a stored value is an encrypted envelope we understand. */
function isEnvelope(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (value.startsWith(ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX) ||
      value.startsWith("ENC:aes-256-gcm:"))
  );
}

function isServerEnvelope(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith(ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX)
  );
}

/** Encrypt a single field with the category DEK. Already-encrypted values pass through. */
export function encryptFieldValue(
  value: unknown,
  key: Buffer,
): unknown {
  if (value === null || value === undefined || value === "") return value;
  if (isEnvelope(value)) return value;
  const plaintext = typeof value === "string" ? value : JSON.stringify(value);
  return `${ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX}${encryptRaw(plaintext, key)}`;
}

/** Decrypt a single field with the category DEK. Unreadable values pass through. */
export function decryptFieldValue(
  value: unknown,
  key: Buffer,
): unknown {
  if (value === null || value === undefined || value === "") return value;
  if (!isServerEnvelope(value)) return value;
  try {
    return decryptRaw(
      value.slice(ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX.length),
      key,
    );
  } catch {
    return value;
  }
}

function tableFields(table: string): string[] {
  return TABLE_ENCRYPTED_FIELDS[table] || [];
}

/** Encrypt the configured fields of a record for the owning user. */
export function encryptRecordForUser<T extends Record<string, any>>(
  userId: string,
  table: string,
  record: T,
): T {
  const category = TABLE_CATEGORY[table];
  if (!category || !record || typeof record !== "object") return record;
  const key = getServerDataKey(userId, category);
  if (!key) return record;
  const result: Record<string, any> = { ...record };
  for (const field of tableFields(table)) {
    if (result[field] !== undefined && result[field] !== null) {
      result[field] = encryptFieldValue(result[field], key);
    }
  }
  return result as T;
}

/** Decrypt the configured fields of a record for the owning user. */
export function decryptRecordForUser<T extends Record<string, any>>(
  userId: string,
  table: string,
  record: T,
): T {
  const category = TABLE_CATEGORY[table];
  if (!category || !record || typeof record !== "object") return record;
  const key = getServerDataKey(userId, category);
  if (!key) return record;
  const result: Record<string, any> = { ...record };
  for (const field of tableFields(table)) {
    if (result[field] !== undefined && result[field] !== null) {
      result[field] = decryptFieldValue(result[field], key);
    }
  }
  return result as T;
}

/** Apply encryption/decryption to a single record or array of records. */
export function transformRecordPayload<T>(
  userId: string | undefined,
  table: string,
  payload: T,
  operation: "encrypt" | "decrypt",
): T {
  if (!userId) return payload;
  const fn =
    operation === "encrypt" ? encryptRecordForUser : decryptRecordForUser;
  if (Array.isArray(payload)) {
    return payload.map((record) => fn(userId, table, record)) as unknown as T;
  }
  if (payload && typeof payload === "object") {
    return fn(userId, table, payload as Record<string, any>) as T;
  }
  return payload;
}

/** True when any row in a category already holds an encrypted envelope. */
export function categoryHasEncryptedRows(
  userId: string,
  category: ServerDataCategory,
): boolean {
  for (const table of CATEGORY_TABLES[category]) {
    const fields = tableFields(table);
    for (const row of getTableRows(table, userId)) {
      for (const field of fields) {
        if (isEnvelope(row?.[field])) return true;
      }
    }
  }
  return false;
}

/**
 * Encrypt every plaintext field in a category using the server key.
 * Returns the number of rows touched. Legacy envelopes are left untouched
 * because only the client migration holds the old password-derived key.
 */
export function encryptCategoryRows(
  userId: string,
  category: ServerDataCategory,
  key: Buffer,
): number {
  let updated = 0;
  const now = new Date().toISOString();
  for (const table of CATEGORY_TABLES[category]) {
    const fields = tableFields(table);
    for (const row of getTableRows(table, userId)) {
      const updates: Record<string, any> = {};
      for (const field of fields) {
        const value = row?.[field];
        if (value === null || value === undefined || value === "") continue;
        if (isEnvelope(value)) continue;
        updates[field] = encryptFieldValue(value, key);
      }
      if (Object.keys(updates).length === 0) continue;
      if (row.updated_at !== undefined) updates.updated_at = now;
      updateTable(
        table,
        [{ field: "id", operator: "eq", value: row.id }],
        updates,
        userId,
      );
      updated++;
    }
  }
  return updated;
}

/**
 * Decrypt every server-managed field in a category back to plaintext.
 * Returns the number of rows touched.
 */
export function decryptCategoryRows(
  userId: string,
  category: ServerDataCategory,
  key: Buffer,
): number {
  let updated = 0;
  const now = new Date().toISOString();
  for (const table of CATEGORY_TABLES[category]) {
    const fields = tableFields(table);
    for (const row of getTableRows(table, userId)) {
      const updates: Record<string, any> = {};
      for (const field of fields) {
        const value = row?.[field];
        if (!isServerEnvelope(value)) continue;
        const decrypted = decryptFieldValue(value, key);
        if (isServerEnvelope(decrypted)) continue;
        updates[field] = decrypted;
      }
      if (Object.keys(updates).length === 0) continue;
      if (row.updated_at !== undefined) updates.updated_at = now;
      updateTable(
        table,
        [{ field: "id", operator: "eq", value: row.id }],
        updates,
        userId,
      );
      updated++;
    }
  }
  return updated;
}
