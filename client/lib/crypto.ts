import { db, supabase } from "@/lib/db";
import { getLocalSession } from "./localSession";
import {
  clearCategoryDataKeyCache,
  decryptCategoryField,
  encryptCategoryField,
  rewrapCategoryDataKeys,
} from "./encryptedApiCrypto";
import { ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX } from "@shared/encryptedApi";

/**
 * Cryptographic utilities for AES-256 master key generation, format conversion,
 * and AES-256-GCM client-side encryption and decryption.
 */

// 256-bit key = 32 bytes
export const AES_KEY_BYTES = 32;
export const AES_GCM_IV_BYTES = 12; // 96-bit standard nonce for AES-GCM

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

// Simple standard BIP-39 subset wordlist for 24-word passphrase representation
const WORDLIST = [
  "abandon",
  "ability",
  "able",
  "about",
  "above",
  "absent",
  "absorb",
  "abstract",
  "absurd",
  "abuse",
  "access",
  "accident",
  "account",
  "accuse",
  "achieve",
  "acid",
  "acoustic",
  "acquire",
  "across",
  "act",
  "action",
  "actor",
  "actress",
  "actual",
  "adapt",
  "add",
  "addict",
  "address",
  "adjust",
  "admit",
  "adult",
  "advance",
  "advice",
  "aerobic",
  "affair",
  "afford",
  "afraid",
  "again",
  "age",
  "agent",
  "agree",
  "ahead",
  "aim",
  "air",
  "airport",
  "aisle",
  "alarm",
  "album",
  "alcohol",
  "alert",
  "alien",
  "all",
  "alley",
  "allow",
  "almost",
  "alone",
  "alpha",
  "already",
  "also",
  "alter",
  "always",
  "amateur",
  "amazing",
  "among",
  "amount",
  "amused",
  "analyst",
  "anchor",
  "ancient",
  "anger",
  "angle",
  "angry",
  "animal",
  "ankle",
  "announce",
  "annual",
  "another",
  "answer",
  "antenna",
  "antique",
  "anxiety",
  "any",
  "apart",
  "apology",
  "appear",
  "apple",
  "approve",
  "april",
  "arch",
  "arctic",
  "area",
  "arena",
  "argue",
  "arm",
  "armed",
  "armor",
  "army",
  "around",
  "arrange",
  "arrest",
  "arrive",
  "arrow",
  "art",
  "artefact",
  "artist",
  "artwork",
  "ask",
  "aspect",
  "assault",
  "asset",
  "assist",
  "assume",
  "asthma",
  "athlete",
  "atom",
  "attack",
  "attend",
  "attitude",
  "attract",
  "auction",
  "audit",
  "august",
  "aunt",
  "author",
  "auto",
  "autumn",
  "average",
  "avocado",
  "avoid",
  "awake",
  "aware",
  "away",
  "awesome",
  "awful",
  "awkward",
  "axis",
  "baby",
  "bachelor",
  "bacon",
  "badge",
  "bag",
  "balance",
  "balcony",
  "ball",
  "bamboo",
  "banana",
  "banner",
  "bar",
  "barely",
  "bargain",
  "barrel",
  "base",
  "basic",
  "basket",
  "battle",
  "beach",
  "bean",
  "beauty",
  "because",
  "become",
  "beef",
  "before",
  "begin",
  "behave",
  "behind",
  "believe",
  "below",
  "belt",
  "bench",
  "benefit",
  "best",
  "betray",
  "better",
  "between",
  "beyond",
  "bicycle",
  "bid",
  "bike",
  "bind",
  "biology",
  "bird",
  "birth",
  "bitter",
  "black",
  "blade",
  "blame",
  "blanket",
  "blast",
  "bleak",
  "bless",
  "blind",
  "blood",
  "blossom",
  "blouse",
  "blue",
  "blur",
  "blush",
  "board",
  "boat",
  "body",
  "boil",
  "bomb",
  "bone",
  "bonus",
  "book",
  "boost",
  "border",
  "boring",
  "borrow",
  "boss",
  "bottom",
  "bounce",
  "box",
  "boy",
  "bracket",
  "brain",
  "brand",
  "brass",
  "brave",
  "bread",
  "breeze",
  "brick",
  "bridge",
  "brief",
  "bright",
  "bring",
  "brisk",
  "broccoli",
  "broken",
  "bronze",
  "broom",
  "brother",
  "brown",
  "brush",
  "bubble",
  "buddy",
  "budget",
  "buffalo",
  "build",
  "bulb",
  "bulk",
  "bullet",
  "bundle",
  "bunker",
  "burden",
  "burger",
  "burst",
  "bus",
  "business",
  "busy",
  "butter",
  "buyer",
  "buzz",
  "cabbage",
  "cabin",
  "cable",
  "cactus",
  "cage",
  "cake",
  "call",
  "calm",
  "camera",
  "camp",
  "can",
  "canal",
  "cancel",
  "candy",
  "cannon",
  "canoe",
  "canvas",
];

function getCrypto(): Crypto {
  if (
    typeof window !== "undefined" &&
    window.crypto &&
    typeof window.crypto.getRandomValues === "function"
  ) {
    return window.crypto;
  }
  if (
    typeof globalThis !== "undefined" &&
    globalThis.crypto &&
    typeof globalThis.crypto.getRandomValues === "function"
  ) {
    return globalThis.crypto;
  }
  throw new Error("Web Cryptography API is not available in this environment");
}

/**
 * Generate a cryptographically secure 256-bit (32-byte) master key.
 */
export function generateAes256Key(): Uint8Array {
  const cryptoObj = getCrypto();
  const keyBytes = new Uint8Array(AES_KEY_BYTES);
  cryptoObj.getRandomValues(keyBytes);
  return keyBytes;
}

/**
 * Convert bytes to hexadecimal string (64 characters for 256 bits).
 */
export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Convert hex string to Uint8Array.
 */
export function hexToBytes(hex: string): Uint8Array {
  const cleanHex = hex.trim().replace(/\s+/g, "").toLowerCase();
  if (cleanHex.length % 2 !== 0) {
    throw new Error("Invalid hex string length");
  }
  const bytes = new Uint8Array(cleanHex.length / 2);
  for (let i = 0; i < cleanHex.length; i += 2) {
    const byte = parseInt(cleanHex.substring(i, i + 2), 16);
    if (isNaN(byte)) throw new Error("Invalid hex character");
    bytes[i / 2] = byte;
  }
  return bytes;
}

/**
 * Convert bytes to standard Base64 string.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Convert Base64 string to Uint8Array.
 */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Convert bytes to Base58 string.
 */
export function bytesToBase58(bytes: Uint8Array): string {
  const digits = [0];
  for (let i = 0; i < bytes.length; i++) {
    for (let j = 0; j < digits.length; j++) digits[j] <<= 8;
    digits[0] += bytes[i];
    let carry = 0;
    for (let j = 0; j < digits.length; ++j) {
      digits[j] += carry;
      carry = (digits[j] / 58) | 0;
      digits[j] %= 58;
    }
    while (carry) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let str = "";
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) str += "1";
  for (let i = digits.length - 1; i >= 0; i--)
    str += BASE58_ALPHABET[digits[i]];
  return str;
}

/**
 * Convert bytes into a mnemonic passphrase (24 readable words).
 */
export function bytesToPassphraseWords(bytes: Uint8Array): string {
  const words: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const wordIndex = bytes[i] % WORDLIST.length;
    words.push(WORDLIST[wordIndex]);
  }
  return words.slice(0, 24).join(" ");
}

/**
 * Format hex string into grouped chunks for visual clarity (e.g. 8-char blocks).
 */
export function formatHexChunks(hex: string): string {
  return hex.match(/.{1,8}/g)?.join(" ") || hex;
}

export const ACTIVE_MASTER_KEY_STORAGE_KEY = "oxygen_active_master_key";

/**
 * Validate whether a string is a valid 256-bit (32-byte) key (Hex or Base64).
 */
export function isValidMasterKeyString(keyStr: string): boolean {
  if (!keyStr || typeof keyStr !== "string") return false;
  const clean = keyStr.trim().replace(/\s+/g, "");

  // Check 64-character hex
  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    return true;
  }

  // Check Base64 that decodes to 32 bytes
  try {
    const bytes = base64ToBytes(clean);
    return bytes.length === AES_KEY_BYTES;
  } catch {
    return false;
  }
}

/**
 * Parse a master key string (Hex or Base64) into a 32-byte Uint8Array.
 */
export function parseMasterKeyString(keyStr: string): Uint8Array {
  const clean = keyStr.trim().replace(/\s+/g, "");
  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    return hexToBytes(clean);
  }
  try {
    const bytes = base64ToBytes(clean);
    if (bytes.length === AES_KEY_BYTES) {
      return bytes;
    }
  } catch {}
  throw new Error(
    "Invalid master key: Must be a 64-character Hex string or 256-bit Base64 string.",
  );
}

/**
 * Parse a .key file content (or any exported key backup text / raw key string / JSON)
 * and return the 32-byte master key as a Uint8Array.
 */
export function parseKeyFileContent(content: string): Uint8Array {
  if (!content || typeof content !== "string") {
    throw new Error("File content is empty or invalid.");
  }

  // Strip BOM and normalize line breaks
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const trimmed = normalized.trim();

  // 1. Direct validation if user provided raw key string (hex or base64)
  if (isValidMasterKeyString(trimmed)) {
    return parseMasterKeyString(trimmed);
  }

  // 2. Check for JSON structure (e.g., exported settings or key backups in JSON)
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed);
      const possibleKeys = [
        parsed.masterKey,
        parsed.master_key,
        parsed.key,
        parsed.masterkey,
        parsed.hex,
        parsed.secret,
        parsed.aesKey,
        parsed.encryptionKey,
        parsed.data?.masterKey,
        parsed.data?.key,
      ];
      for (const candidate of possibleKeys) {
        if (
          typeof candidate === "string" &&
          isValidMasterKeyString(candidate.trim())
        ) {
          return parseMasterKeyString(candidate.trim());
        }
      }
    } catch {}
  }

  // 3. Check for explicit Hexadecimal masterkey section from backup format
  const hexSectionMatch = normalized.match(
    /\[HEXADECIMAL MASTERKEY[^\]]*\]\s*([0-9a-fA-F\s]{64,})/i,
  );
  if (hexSectionMatch && hexSectionMatch[1]) {
    const clean = hexSectionMatch[1].replace(/\s+/g, "").substring(0, 64);
    if (/^[0-9a-fA-F]{64}$/.test(clean)) {
      return hexToBytes(clean);
    }
  }

  // 4. Check for explicit Base64 masterkey section from backup format
  const base64SectionMatch = normalized.match(
    /\[BASE64 MASTERKEY[^\]]*\]\s*([A-Za-z0-9+/=]{43,})/i,
  );
  if (base64SectionMatch && base64SectionMatch[1]) {
    const clean = base64SectionMatch[1].trim();
    try {
      const bytes = base64ToBytes(clean);
      if (bytes.length === AES_KEY_BYTES) {
        return bytes;
      }
    } catch {}
  }

  // 5. Scan line by line for an exact 64-character hex string or 44-character base64 string
  const lines = normalized
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    const stripped = line
      .replace(/^(?:0x|[0-9a-fA-F]{2}:)/i, "")
      .replace(/\s+/g, "");
    if (/^[0-9a-fA-F]{64}$/.test(stripped)) {
      return hexToBytes(stripped);
    }
    if (/^[A-Za-z0-9+/]{43}=$/.test(line)) {
      try {
        const bytes = base64ToBytes(line);
        if (bytes.length === AES_KEY_BYTES) {
          return bytes;
        }
      } catch {}
    }
  }

  // 6. Check if stripping all formatting / non-hex characters yields a 64-hex key
  const onlyHex = trimmed.replace(/^0x/i, "").replace(/[^0-9a-fA-F]/g, "");
  if (onlyHex.length === 64) {
    return hexToBytes(onlyHex);
  }

  // 7. Scan whole text for 64-char hex word match
  const anyHexMatch = normalized.match(/\b([0-9a-fA-F]{64})\b/);
  if (anyHexMatch && anyHexMatch[1]) {
    return hexToBytes(anyHexMatch[1]);
  }

  // 8. Scan whole text for base64 32-byte key pattern
  const anyB64Match = normalized.match(/\b([A-Za-z0-9+/]{43}=)\b/);
  if (anyB64Match && anyB64Match[1]) {
    try {
      const bytes = base64ToBytes(anyB64Match[1]);
      if (bytes.length === AES_KEY_BYTES) {
        return bytes;
      }
    } catch {}
  }

  throw new Error(
    "No valid 256-bit AES masterkey found in the provided .key file.",
  );
}

let inMemoryMasterKeyHex: string | null = null;
let inMemoryKeyBytes: Uint8Array | null = null;
let cachedCryptoKey: CryptoKey | null = null;
let cachedCryptoKeyHex: string | null = null;



/**
 * Securely zeroize a Uint8Array buffer in memory.
 */
export function zeroizeBytes(bytes: Uint8Array | null | undefined): void {
  if (bytes && bytes instanceof Uint8Array) {
    bytes.fill(0);
  }
}

/**
 * Import a 256-bit key into a Web Cryptography CryptoKey object.
 * By default, extractable is set to false to prevent runtime exfiltration of raw bytes.
 */
export async function importAes256GcmCryptoKey(
  keyBytes: Uint8Array,
  extractable = false,
): Promise<CryptoKey> {
  const cryptoObj = getCrypto();
  return await cryptoObj.subtle.importKey(
    "raw",
    keyBytes as BufferSource,
    { name: "AES-GCM" },
    extractable,
    ["encrypt", "decrypt"],
  );
}

/**
 * Get the cached active CryptoKey or import it from active master key bytes.
 */
export async function getActiveCryptoKey(): Promise<CryptoKey | null> {
  const activeBytes = getActiveMasterKey();
  if (!activeBytes) {
    cachedCryptoKey = null;
    cachedCryptoKeyHex = null;
    return null;
  }
  const hex = bytesToHex(activeBytes);
  if (cachedCryptoKey && cachedCryptoKeyHex === hex) {
    return cachedCryptoKey;
  }
  cachedCryptoKey = await importAes256GcmCryptoKey(activeBytes, false);
  cachedCryptoKeyHex = hex;
  return cachedCryptoKey;
}

/**
 * Retrieve the active master key from session storage (or in-memory fallback), if set.
 */
export function getActiveMasterKey(): Uint8Array | null {
  try {
    if (typeof sessionStorage !== "undefined") {
      const storedHex = sessionStorage.getItem(ACTIVE_MASTER_KEY_STORAGE_KEY);
      if (storedHex && isValidMasterKeyString(storedHex)) {
        return hexToBytes(storedHex);
      }
    }
  } catch {}
  if (inMemoryKeyBytes && inMemoryKeyBytes.length === AES_KEY_BYTES) {
    return new Uint8Array(inMemoryKeyBytes);
  }
  if (inMemoryMasterKeyHex && isValidMasterKeyString(inMemoryMasterKeyHex)) {
    return hexToBytes(inMemoryMasterKeyHex);
  }
  return null;
}

/**
 * Store or clear the active master key in session storage (and in-memory fallback).
 */
export function setActiveMasterKey(key: Uint8Array | string | null): void {
  clearCategoryDataKeyCache();
  if (inMemoryKeyBytes) {
    zeroizeBytes(inMemoryKeyBytes);
    inMemoryKeyBytes = null;
  }
  cachedCryptoKey = null;
  cachedCryptoKeyHex = null;

  if (!key) {
    inMemoryMasterKeyHex = null;
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem(ACTIVE_MASTER_KEY_STORAGE_KEY);
      }
    } catch {}
    return;
  }

  let bytes: Uint8Array;
  if (typeof key === "string") {
    bytes = parseMasterKeyString(key);
  } else {
    bytes = new Uint8Array(key);
  }

  const hex = bytesToHex(bytes);
  inMemoryKeyBytes = new Uint8Array(bytes);
  inMemoryMasterKeyHex = hex;

  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(ACTIVE_MASTER_KEY_STORAGE_KEY, hex);
    }
  } catch {}
}

/**
 * Clear and zeroize the active master key from session storage, in-memory buffers, and crypto caches.
 */
export function clearActiveMasterKey(): void {
  clearCategoryDataKeyCache();
  if (inMemoryKeyBytes) {
    zeroizeBytes(inMemoryKeyBytes);
    inMemoryKeyBytes = null;
  }
  inMemoryMasterKeyHex = null;
  cachedCryptoKey = null;
  cachedCryptoKeyHex = null;
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem(ACTIVE_MASTER_KEY_STORAGE_KEY);
    }
  } catch {}
}

export type EncryptionCategory =
  | "characters"
  | "data_save"
  | "chatbot"
  | "passwords"
  | "api_keys";

/** Account-level preference fields that back the category encryption toggles. */
export const CATEGORY_ENCRYPTION_PREFERENCE_KEYS: Record<
  EncryptionCategory,
  string
> = {
  characters: "encrypt_characters",
  data_save: "encrypt_data_save",
  chatbot: "encrypt_chatbot",
  passwords: "encrypt_passwords",
  api_keys: "encrypt_api_keys",
};

const CATEGORY_ENCRYPTION_CATEGORIES: EncryptionCategory[] = [
  "characters",
  "data_save",
  "chatbot",
  "passwords",
];

/** Legacy browser-only keys, used only to migrate existing settings to the account. */
const LEGACY_CATEGORY_ENCRYPTION_STORAGE_KEYS: Record<
  EncryptionCategory,
  string
> = {
  characters: "oxygen_encrypt_characters",
  data_save: "oxygen_encrypt_data_save",
  chatbot: "oxygen_encrypt_chatbot",
  passwords: "oxygen_encrypt_passwords",
  api_keys: "oxygen_encrypt_api_keys",
};

const categoryEncryptionState: Record<EncryptionCategory, boolean> = {
  characters: false,
  data_save: false,
  chatbot: false,
  passwords: false,
  api_keys: false,
};

let categoryEncryptionOwnerId: string | null = null;
let categoryEncryptionLoadToken = 0;
let inFlightCategoryEncryptionLoad: {
  userId: string;
  promise: Promise<Record<EncryptionCategory, boolean>>;
} | null = null;

function categoryEncryptionSnapshot(): Record<EncryptionCategory, boolean> {
  return { ...categoryEncryptionState };
}

/**
 * Check if encryption is enabled for a given data category.
 * Values are hydrated from the signed-in account's preferences via
 * `loadCategoryEncryptionSettings()`.
 */
export function isCategoryEncryptionEnabled(
  category: EncryptionCategory,
): boolean {
  if (category === "api_keys") return false; // API keys use server-side encryption for autonomous tasks
  return categoryEncryptionState[category];
}

/**
 * Encrypts an API key with the active or provided AES-256 master key (legacy/fallback).
 */
export async function encryptApiKey(
  apiKey: string,
  masterKey?: Uint8Array | null,
): Promise<string> {
  const clean = apiKey.trim();
  if (!clean) return "";
  const key = masterKey ?? getActiveMasterKey();
  if (!key) return clean;
  return encryptAes256Gcm(clean, key);
}

/**
 * Decrypts an encrypted API key with the active or provided AES-256 master key (legacy/fallback).
 */
export async function decryptApiKey(
  encryptedKey: string,
  masterKey?: Uint8Array | null,
): Promise<string> {
  if (!encryptedKey) return "";
  if (!isEncrypted(encryptedKey)) return encryptedKey;
  const key = masterKey ?? getActiveMasterKey();
  if (!key) return encryptedKey;
  return decryptAes256Gcm(encryptedKey, key);
}

/**
 * Set the in-memory encryption enabled state for a category.
 * Call `persistCategoryEncryptionSettings()` to save it to the account.
 */
export function setCategoryEncryptionEnabled(
  category: EncryptionCategory,
  enabled: boolean,
): void {
  if (category === "api_keys") return;
  categoryEncryptionState[category] = enabled;
}

/** Clear cached category flags, e.g. on sign-out or when switching accounts. */
export function clearCategoryEncryptionSettings(): void {
  categoryEncryptionLoadToken += 1;
  categoryEncryptionOwnerId = null;
  for (const category of CATEGORY_ENCRYPTION_CATEGORIES) {
    categoryEncryptionState[category] = false;
  }
}

/**
 * Persist category encryption flags in the signed-in account's preferences.
 * Ownership is enforced server-side from the auth token.
 */
export async function persistCategoryEncryptionSettings(
  userId: string,
  settings: Partial<Record<EncryptionCategory, boolean>>,
): Promise<void> {
  if (!userId) return;
  const args: Record<string, unknown> = { p_user_id: userId };
  let hasAny = false;
  for (const category of CATEGORY_ENCRYPTION_CATEGORIES) {
    const value = settings[category];
    if (typeof value !== "boolean") continue;
    args[`p_${CATEGORY_ENCRYPTION_PREFERENCE_KEYS[category]}`] = value;
    hasAny = true;
  }
  if (!hasAny) return;
  const { error } = await supabase.rpc("upsert_user_preferences", args);
  if (error) throw error;
}

function readLegacyCategorySetting(
  category: EncryptionCategory,
): boolean | undefined {
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(
        LEGACY_CATEGORY_ENCRYPTION_STORAGE_KEYS[category],
      );
      if (raw !== null) return raw === "true";
    }
  } catch {}
  return undefined;
}

function clearLegacyCategorySettings(): void {
  try {
    if (typeof localStorage === "undefined") return;
    for (const category of CATEGORY_ENCRYPTION_CATEGORIES) {
      localStorage.removeItem(
        LEGACY_CATEGORY_ENCRYPTION_STORAGE_KEYS[category],
      );
    }
  } catch {}
}

/**
 * Load the category encryption flags from the account preferences into memory,
 * so every client consumer reads the same account-level state. Existing
 * browser-only flags are migrated once for accounts that have no stored values.
 */
export async function loadCategoryEncryptionSettings(
  userId: string,
): Promise<Record<EncryptionCategory, boolean>> {
  if (!userId) return categoryEncryptionSnapshot();
  if (inFlightCategoryEncryptionLoad?.userId === userId) {
    return inFlightCategoryEncryptionLoad.promise;
  }

  const loadToken = ++categoryEncryptionLoadToken;
  if (categoryEncryptionOwnerId !== userId) {
    for (const category of CATEGORY_ENCRYPTION_CATEGORIES) {
      categoryEncryptionState[category] = false;
    }
    categoryEncryptionOwnerId = userId;
  }

  const load = (async () => {
    let stored: Record<string, any> = {};
    try {
      const { data, error } = await supabase
        .from("user_preferences")
        .select(
          "encrypt_characters, encrypt_data_save, encrypt_chatbot, encrypt_passwords",
        )
        .eq("user_id", userId)
        .single();
      if (error && (error as any).code !== "PGRST116") throw error;
      if (data && typeof data === "object") {
        stored = data as Record<string, any>;
      }
    } catch (err) {
      console.error("Failed to load category encryption settings:", err);
      return categoryEncryptionSnapshot();
    }

    // A different account (or sign-out) became active while we were loading.
    if (loadToken !== categoryEncryptionLoadToken) {
      return categoryEncryptionSnapshot();
    }

    const next = {} as Record<EncryptionCategory, boolean>;
    let needsMigration = false;
    for (const category of CATEGORY_ENCRYPTION_CATEGORIES) {
      const value = stored[CATEGORY_ENCRYPTION_PREFERENCE_KEYS[category]];
      if (typeof value === "boolean") {
        next[category] = value;
      } else {
        next[category] = readLegacyCategorySetting(category) ?? false;
        needsMigration = true;
      }
      categoryEncryptionState[category] = next[category];
    }

    if (needsMigration) {
      try {
        await persistCategoryEncryptionSettings(userId, next);
      } catch (err) {
        console.error("Failed to migrate category encryption settings:", err);
        return categoryEncryptionSnapshot();
      }
    }
    clearLegacyCategorySettings();
    return categoryEncryptionSnapshot();
  })();

  inFlightCategoryEncryptionLoad = { userId, promise: load };
  try {
    return await load;
  } finally {
    if (inFlightCategoryEncryptionLoad?.promise === load) {
      inFlightCategoryEncryptionLoad = null;
    }
  }
}

/**
 * Check if a category is locked (i.e. encryption is enabled, but no active master key is present in session).
 */
export function isCategoryLocked(category: EncryptionCategory): boolean {
  if (!isCategoryEncryptionEnabled(category)) {
    return false;
  }
  // Server-managed encryption: a valid account session is enough to decrypt.
  // A local master key is only needed for offline/legacy operation.
  if (getLocalSession()?.access_token) {
    return false;
  }
  return getActiveMasterKey() === null;
}

/**
 * Encrypt plaintext using AES-256-GCM.
 * Returns Base64 string containing: [12-byte IV + Ciphertext with 16-byte Auth Tag].
 */
export async function encryptAes256Gcm(
  plaintext: string,
  keyOrBytes: Uint8Array | CryptoKey,
): Promise<string> {
  const cryptoObj = getCrypto();
  let cryptoKey: CryptoKey;

  if (keyOrBytes instanceof Uint8Array) {
    if (keyOrBytes.length !== AES_KEY_BYTES) {
      throw new Error(
        `Invalid key length: expected ${AES_KEY_BYTES} bytes (256 bits), got ${keyOrBytes.length}`,
      );
    }
    const hex = bytesToHex(keyOrBytes);
    if (cachedCryptoKey && cachedCryptoKeyHex === hex) {
      cryptoKey = cachedCryptoKey;
    } else {
      cryptoKey = await importAes256GcmCryptoKey(keyOrBytes, false);
      if (inMemoryMasterKeyHex === hex) {
        cachedCryptoKey = cryptoKey;
        cachedCryptoKeyHex = hex;
      }
    }
  } else {
    cryptoKey = keyOrBytes;
  }

  const iv = new Uint8Array(AES_GCM_IV_BYTES);
  cryptoObj.getRandomValues(iv);

  const encoder = new TextEncoder();
  const encodedPlaintext = encoder.encode(plaintext);

  const encryptedBuffer = await cryptoObj.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: iv,
    },
    cryptoKey,
    encodedPlaintext,
  );

  const encryptedBytes = new Uint8Array(encryptedBuffer);
  const combined = new Uint8Array(iv.length + encryptedBytes.length);
  combined.set(iv, 0);
  combined.set(encryptedBytes, iv.length);

  return bytesToBase64(combined);
}

/**
 * Decrypt ciphertext using AES-256-GCM.
 * Input: Base64 string containing [12-byte IV + Ciphertext with 16-byte Auth Tag].
 */
export async function decryptAes256Gcm(
  ciphertextBase64: string,
  keyOrBytes: Uint8Array | CryptoKey,
): Promise<string> {
  const cryptoObj = getCrypto();
  let cryptoKey: CryptoKey;

  if (keyOrBytes instanceof Uint8Array) {
    if (keyOrBytes.length !== AES_KEY_BYTES) {
      throw new Error(
        `Invalid key length: expected ${AES_KEY_BYTES} bytes (256 bits), got ${keyOrBytes.length}`,
      );
    }
    const hex = bytesToHex(keyOrBytes);
    if (cachedCryptoKey && cachedCryptoKeyHex === hex) {
      cryptoKey = cachedCryptoKey;
    } else {
      cryptoKey = await importAes256GcmCryptoKey(keyOrBytes, false);
      if (inMemoryMasterKeyHex === hex) {
        cachedCryptoKey = cryptoKey;
        cachedCryptoKeyHex = hex;
      }
    }
  } else {
    cryptoKey = keyOrBytes;
  }

  const combined = base64ToBytes(ciphertextBase64);

  if (combined.length < AES_GCM_IV_BYTES + 16) {
    throw new Error("Ciphertext is too short or invalid");
  }

  const iv = combined.slice(0, AES_GCM_IV_BYTES);
  const encryptedData = combined.slice(AES_GCM_IV_BYTES);

  const decryptedBuffer = await cryptoObj.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: iv,
    },
    cryptoKey,
    encryptedData,
  );

  const decoder = new TextDecoder();
  return decoder.decode(decryptedBuffer);
}

export const ENCRYPTED_PREFIX = "ENC:aes-256-gcm:";

/**
 * Check if a string value is an encrypted AES-256-GCM envelope.
 */
export function isEncrypted(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (value.startsWith(ENCRYPTED_PREFIX) ||
      value.startsWith(ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX))
  );
}

/**
 * Encrypt a string field using AES-256-GCM.
 * Handles null/undefined, empty strings, and skips values that are already encrypted.
 */
export async function encryptField(
  value: string | null | undefined,
  keyBytes: Uint8Array | null | undefined,
): Promise<string | null | undefined> {
  if (value === null || value === undefined || value === "") {
    return value;
  }
  if (!keyBytes) {
    return value;
  }
  if (isEncrypted(value)) {
    return value;
  }
  const ciphertext = await encryptAes256Gcm(value, keyBytes);
  return `${ENCRYPTED_PREFIX}${ciphertext}`;
}

/**
 * Decrypt a string field.
 * Handles null/undefined, plaintext strings, and missing or failed keys gracefully.
 */
export async function decryptField(
  value: string | null | undefined,
  keyBytes: Uint8Array | null | undefined,
): Promise<string | null | undefined> {
  if (value === null || value === undefined || value === "") {
    return value;
  }
  if (!isEncrypted(value)) {
    return value;
  }
  if (!keyBytes) {
    return value;
  }
  try {
    const rawCiphertext = value.slice(ENCRYPTED_PREFIX.length);
    return await decryptAes256Gcm(rawCiphertext, keyBytes);
  } catch (err) {
    console.warn("Failed to decrypt field:", err);
    return value;
  }
}

export interface CharacterStats {
  str?: number | null;
  dex?: number | null;
  con?: number | null;
  int?: number | null;
  wis?: number | null;
  cha?: number | null;
}

export interface CharacterData {
  id?: string;
  user_id?: string;
  name?: string;
  short_description?: string | null;
  display_name?: string | null;
  image_path?: string | null;
  image_url?: string | null;
  appearance?: string | null;
  personality?: string | null;
  backstory?: string | null;
  situation?: string | null;
  hidden_description?: string | null;
  is_universe?: boolean;
  is_race?: boolean;
  race_id?: string | null;
  universe_id?: string | null;
  stats_enabled?: boolean;
  stats?: CharacterStats | string | null;
  [key: string]: any;
}

async function legacyEncryptCharacterData<T extends CharacterData>(
  char: T,
  keyBytes: Uint8Array,
): Promise<T> {
  const result: any = { ...char };
  if (char.name !== undefined)
    result.name = (await encryptField(char.name, keyBytes)) ?? char.name;
  if (char.short_description !== undefined)
    result.short_description = await encryptField(
      char.short_description,
      keyBytes,
    );
  if (char.display_name !== undefined)
    result.display_name = await encryptField(char.display_name, keyBytes);
  if (char.appearance !== undefined)
    result.appearance = await encryptField(char.appearance, keyBytes);
  if (char.personality !== undefined)
    result.personality = await encryptField(char.personality, keyBytes);
  if (char.backstory !== undefined)
    result.backstory = await encryptField(char.backstory, keyBytes);
  if (char.situation !== undefined)
    result.situation = await encryptField(char.situation, keyBytes);
  if (char.hidden_description !== undefined)
    result.hidden_description = await encryptField(
      char.hidden_description,
      keyBytes,
    );
  if (char.stats !== undefined && char.stats !== null) {
    const rawVal =
      typeof char.stats === "object"
        ? JSON.stringify(char.stats)
        : String(char.stats);
    result.stats = await encryptField(rawVal, keyBytes);
  }
  return result;
}

async function legacyDecryptCharacterData<T extends CharacterData>(
  char: T,
  keyBytes: Uint8Array | null,
): Promise<T> {
  const result: any = { ...char };
  if (char.name !== undefined)
    result.name = (await decryptField(char.name, keyBytes)) ?? char.name;
  if (char.short_description !== undefined)
    result.short_description = await decryptField(
      char.short_description,
      keyBytes,
    );
  if (char.display_name !== undefined)
    result.display_name = await decryptField(char.display_name, keyBytes);
  if (char.appearance !== undefined)
    result.appearance = await decryptField(char.appearance, keyBytes);
  if (char.personality !== undefined)
    result.personality = await decryptField(char.personality, keyBytes);
  if (char.backstory !== undefined)
    result.backstory = await decryptField(char.backstory, keyBytes);
  if (char.situation !== undefined)
    result.situation = await decryptField(char.situation, keyBytes);
  if (char.hidden_description !== undefined)
    result.hidden_description = await decryptField(
      char.hidden_description,
      keyBytes,
    );
  if (char.stats !== undefined && char.stats !== null) {
    if (typeof char.stats === "string") {
      const decrypted = await decryptField(char.stats, keyBytes);
      if (decrypted && typeof decrypted === "string") {
        try {
          result.stats = JSON.parse(decrypted);
        } catch {
          result.stats = decrypted;
        }
      } else {
        result.stats = decrypted;
      }
    }
  }
  return result;
}

export interface DataSaveData {
  id?: string;
  user_id?: string;
  key_name?: string;
  content?: string;
  category_id?: string | null;
  [key: string]: any;
}

async function legacyEncryptDataSaveData<T extends DataSaveData>(
  item: T,
  keyBytes: Uint8Array,
): Promise<T> {
  const result: any = { ...item };
  if (item.key_name !== undefined)
    result.key_name =
      (await encryptField(item.key_name, keyBytes)) ?? item.key_name;
  if (item.content !== undefined)
    result.content =
      (await encryptField(item.content, keyBytes)) ?? item.content;
  return result;
}

async function legacyDecryptDataSaveData<T extends DataSaveData>(
  item: T,
  keyBytes: Uint8Array | null,
): Promise<T> {
  const result: any = { ...item };
  if (item.key_name !== undefined)
    result.key_name =
      (await decryptField(item.key_name, keyBytes)) ?? item.key_name;
  if (item.content !== undefined)
    result.content =
      (await decryptField(item.content, keyBytes)) ?? item.content;
  return result;
}

export interface DataSaveCategoryData {
  id?: string;
  user_id?: string;
  name?: string;
  [key: string]: any;
}

async function legacyEncryptDataSaveCategoryData<
  T extends DataSaveCategoryData,
>(cat: T, keyBytes: Uint8Array): Promise<T> {
  const result: any = { ...cat };
  if (cat.name !== undefined)
    result.name = (await encryptField(cat.name, keyBytes)) ?? cat.name;
  return result;
}

async function legacyDecryptDataSaveCategoryData<
  T extends DataSaveCategoryData,
>(cat: T, keyBytes: Uint8Array | null): Promise<T> {
  const result: any = { ...cat };
  if (cat.name !== undefined)
    result.name = (await decryptField(cat.name, keyBytes)) ?? cat.name;
  return result;
}

export interface ChatData {
  id?: string;
  user_id?: string;
  title?: string;
  system_prompt?: string | null;
  [key: string]: any;
}

async function legacyEncryptChatData<T extends ChatData>(
  chat: T,
  keyBytes: Uint8Array,
): Promise<T> {
  const result: any = { ...chat };
  if (chat.title !== undefined)
    result.title = (await encryptField(chat.title, keyBytes)) ?? chat.title;
  if (chat.system_prompt !== undefined)
    result.system_prompt = await encryptField(chat.system_prompt, keyBytes);
  return result;
}

async function legacyDecryptChatData<T extends ChatData>(
  chat: T,
  keyBytes: Uint8Array | null,
): Promise<T> {
  const result: any = { ...chat };
  if (chat.title !== undefined)
    result.title = (await decryptField(chat.title, keyBytes)) ?? chat.title;
  if (chat.system_prompt !== undefined)
    result.system_prompt = await decryptField(chat.system_prompt, keyBytes);
  return result;
}

export interface ChatMessageData {
  id?: string;
  chat_id?: string;
  role?: string;
  content?: string;
  reasoning?: string | null;
  is_web_search?: boolean | null;
  [key: string]: any;
}

async function legacyEncryptChatMessageData<T extends ChatMessageData>(
  msg: T,
  keyBytes: Uint8Array,
): Promise<T> {
  const result: any = { ...msg };
  if (msg.content !== undefined)
    result.content = (await encryptField(msg.content, keyBytes)) ?? msg.content;
  if (msg.reasoning !== undefined)
    result.reasoning = await encryptField(msg.reasoning, keyBytes);
  return result;
}

async function legacyDecryptChatMessageData<T extends ChatMessageData>(
  msg: T,
  keyBytes: Uint8Array | null,
): Promise<T> {
  const result: any = { ...msg };
  if (msg.content !== undefined)
    result.content = (await decryptField(msg.content, keyBytes)) ?? msg.content;
  if (msg.reasoning !== undefined)
    result.reasoning = await decryptField(msg.reasoning, keyBytes);
  return result;
}

type SupportedRecord = CharacterData | DataSaveData | DataSaveCategoryData | ChatData | ChatMessageData;

async function applyCategoryFields<T extends SupportedRecord>(
  data: T,
  keyBytes: Uint8Array | null,
  category: "characters" | "data_save" | "chatbot",
  fields: string[],
  decrypt = false,
): Promise<T> {
  const result: any = { ...data };
  const operation = decrypt ? decryptCategoryField : encryptCategoryField;
  for (const field of fields) {
    if (data[field] !== undefined) {
      result[field] = await operation(data[field], keyBytes, category);
    }
  }
  if (category === "characters" && data.stats !== undefined && data.stats !== null) {
    const raw = typeof data.stats === "object" ? JSON.stringify(data.stats) : String(data.stats);
    let value = await operation(raw, keyBytes, category);
    if (decrypt && typeof value === "string") {
      try {
        value = JSON.parse(value);
      } catch {}
    }
    result.stats = value;
  }
  return result;
}

export async function encryptCharacterData<T extends CharacterData>(char: T, keyBytes: Uint8Array): Promise<T> {
  return applyCategoryFields(char, keyBytes, "characters", [
    "name", "short_description", "display_name", "appearance", "personality",
    "backstory", "situation", "hidden_description",
  ]);
}

export async function decryptCharacterData<T extends CharacterData>(char: T, keyBytes: Uint8Array | null): Promise<T> {
  return applyCategoryFields(char, keyBytes, "characters", [
    "name", "short_description", "display_name", "appearance", "personality",
    "backstory", "situation", "hidden_description",
  ], true);
}

export async function encryptDataSaveData<T extends DataSaveData>(item: T, keyBytes: Uint8Array): Promise<T> {
  return applyCategoryFields(item, keyBytes, "data_save", ["key_name", "content"]);
}

export async function decryptDataSaveData<T extends DataSaveData>(item: T, keyBytes: Uint8Array | null): Promise<T> {
  return applyCategoryFields(item, keyBytes, "data_save", ["key_name", "content"], true);
}

export async function encryptDataSaveCategoryData<T extends DataSaveCategoryData>(cat: T, keyBytes: Uint8Array): Promise<T> {
  return applyCategoryFields(cat, keyBytes, "data_save", ["name"]);
}

export async function decryptDataSaveCategoryData<T extends DataSaveCategoryData>(cat: T, keyBytes: Uint8Array | null): Promise<T> {
  return applyCategoryFields(cat, keyBytes, "data_save", ["name"], true);
}

export async function encryptChatData<T extends ChatData>(chat: T, keyBytes: Uint8Array): Promise<T> {
  return applyCategoryFields(chat, keyBytes, "chatbot", ["title", "system_prompt"]);
}

export async function decryptChatData<T extends ChatData>(chat: T, keyBytes: Uint8Array | null): Promise<T> {
  return applyCategoryFields(chat, keyBytes, "chatbot", ["title", "system_prompt"], true);
}

export async function encryptChatMessageData<T extends ChatMessageData>(msg: T, keyBytes: Uint8Array): Promise<T> {
  return applyCategoryFields(msg, keyBytes, "chatbot", ["content", "reasoning"]);
}

export async function decryptChatMessageData<T extends ChatMessageData>(msg: T, keyBytes: Uint8Array | null): Promise<T> {
  return applyCategoryFields(msg, keyBytes, "chatbot", ["content", "reasoning"], true);
}

export interface PasswordData {
  id?: string;
  user_id?: string;
  title?: string | null;
  url?: string | null;
  password?: string;
  notes?: string | null;
  otp_secret?: string | null;
  created_at?: string;
  updated_at?: string;
  [key: string]: any;
}

export async function encryptPasswordData<T extends PasswordData>(
  data: T,
  keyBytes: Uint8Array,
): Promise<T> {
  const result: any = { ...data };
  if (data.title !== undefined)
    result.title = await encryptField(data.title, keyBytes);
  if (data.url !== undefined)
    result.url = await encryptField(data.url, keyBytes);
  if (data.password !== undefined)
    result.password =
      (await encryptField(data.password, keyBytes)) ?? data.password;
  if (data.notes !== undefined)
    result.notes = await encryptField(data.notes, keyBytes);
  if (data.otp_secret !== undefined)
    result.otp_secret = await encryptField(data.otp_secret, keyBytes);
  return result;
}

export async function decryptPasswordData<T extends PasswordData>(
  data: T,
  keyBytes: Uint8Array | null,
): Promise<T> {
  const result: any = { ...data };
  if (data.title !== undefined)
    result.title = await decryptField(data.title, keyBytes);
  if (data.url !== undefined)
    result.url = await decryptField(data.url, keyBytes);
  if (data.password !== undefined)
    result.password =
      (await decryptField(data.password, keyBytes)) ?? data.password;
  if (data.notes !== undefined)
    result.notes = await decryptField(data.notes, keyBytes);
  if (data.otp_secret !== undefined)
    result.otp_secret = await decryptField(data.otp_secret, keyBytes);
  return result;
}

export interface MigrateOptions {
  category: EncryptionCategory;
  enable: boolean;
  keyBytes: Uint8Array;
  userId?: string;
  client?: any;
}

/**
 * Migrate all user data in Supabase for a given category:
 * When enabling: encrypts all unencrypted fields in Supabase.
 * When disabling: decrypts all encrypted fields in Supabase back to plaintext.
 */
export async function migrateCategoryEncryption({
  category,
  enable,
  keyBytes,
  userId,
  client,
}: MigrateOptions): Promise<{ updatedCount: number }> {
  const db = client || supabase;
  let updatedCount = 0;

  if (category === "characters") {
    let query = db.from("characters").select("*");
    if (userId) query = query.eq("user_id", userId);
    const { data: chars, error } = await query;
    if (error) throw error;

    if (chars && chars.length > 0) {
      for (const char of chars) {
        if (enable) {
          const enc = await encryptCharacterData(char, keyBytes);
          const { error: updateError } = await db
            .from("characters")
            .update({
              name: enc.name,
              short_description: enc.short_description,
              display_name: enc.display_name,
              appearance: enc.appearance,
              personality: enc.personality,
              backstory: enc.backstory,
              situation: enc.situation,
              hidden_description: enc.hidden_description,
            })
            .eq("id", char.id);
          if (updateError) throw updateError;
          updatedCount++;
        } else {
          const dec = await decryptCharacterData(char, keyBytes);
          const { error: updateError } = await db
            .from("characters")
            .update({
              name: dec.name,
              short_description: dec.short_description,
              display_name: dec.display_name,
              appearance: dec.appearance,
              personality: dec.personality,
              backstory: dec.backstory,
              situation: dec.situation,
              hidden_description: dec.hidden_description,
            })
            .eq("id", char.id);
          if (updateError) throw updateError;
          updatedCount++;
        }
      }
    }
  } else if (category === "data_save") {
    let querySaves = db.from("data_saves").select("*");
    if (userId) querySaves = querySaves.eq("user_id", userId);
    const { data: saves, error: savesError } = await querySaves;
    if (savesError) throw savesError;

    if (saves && saves.length > 0) {
      for (const save of saves) {
        if (enable) {
          const enc = await encryptDataSaveData(save, keyBytes);
          const { error: updateError } = await db
            .from("data_saves")
            .update({
              key_name: enc.key_name,
              content: enc.content,
            })
            .eq("id", save.id);
          if (updateError) throw updateError;
          updatedCount++;
        } else {
          const dec = await decryptDataSaveData(save, keyBytes);
          const { error: updateError } = await db
            .from("data_saves")
            .update({
              key_name: dec.key_name,
              content: dec.content,
            })
            .eq("id", save.id);
          if (updateError) throw updateError;
          updatedCount++;
        }
      }
    }

    let queryCats = db.from("data_save_categories").select("*");
    if (userId) queryCats = queryCats.eq("user_id", userId);
    const { data: cats, error: catsError } = await queryCats;
    if (catsError) throw catsError;

    if (cats && cats.length > 0) {
      for (const cat of cats) {
        if (enable) {
          const enc = await encryptDataSaveCategoryData(cat, keyBytes);
          const { error: updateError } = await db
            .from("data_save_categories")
            .update({ name: enc.name })
            .eq("id", cat.id);
          if (updateError) throw updateError;
          updatedCount++;
        } else {
          const dec = await decryptDataSaveCategoryData(cat, keyBytes);
          const { error: updateError } = await db
            .from("data_save_categories")
            .update({ name: dec.name })
            .eq("id", cat.id);
          if (updateError) throw updateError;
          updatedCount++;
        }
      }
    }
  } else if (category === "chatbot") {
    let queryChats = db.from("chats").select("*");
    if (userId) queryChats = queryChats.eq("user_id", userId);
    const { data: chats, error: chatsError } = await queryChats;
    if (chatsError) throw chatsError;

    if (chats && chats.length > 0) {
      const chatIds = chats.map((c: any) => c.id);
      for (const chat of chats) {
        if (enable) {
          const enc = await encryptChatData(chat, keyBytes);
          const { error: updateError } = await db
            .from("chats")
            .update({
              title: enc.title,
              system_prompt: enc.system_prompt,
            })
            .eq("id", chat.id);
          if (updateError) throw updateError;
          updatedCount++;
        } else {
          const dec = await decryptChatData(chat, keyBytes);
          const { error: updateError } = await db
            .from("chats")
            .update({
              title: dec.title,
              system_prompt: dec.system_prompt,
            })
            .eq("id", chat.id);
          if (updateError) throw updateError;
          updatedCount++;
        }
      }

      if (chatIds.length > 0) {
        const { data: msgs, error: msgsError } = await db
          .from("chatbot_messages")
          .select("*")
          .in("chat_id", chatIds);
        if (msgsError) throw msgsError;

        if (msgs && msgs.length > 0) {
          for (const msg of msgs) {
            if (enable) {
              const enc = await encryptChatMessageData(msg, keyBytes);
              const { error: updateError } = await db
                .from("chatbot_messages")
                .update({
                  content: enc.content,
                  reasoning: enc.reasoning,
                })
                .eq("id", msg.id);
              if (updateError) throw updateError;
              updatedCount++;
            } else {
              const dec = await decryptChatMessageData(msg, keyBytes);
              const { error: updateError } = await db
                .from("chatbot_messages")
                .update({
                  content: dec.content,
                  reasoning: dec.reasoning,
                })
                .eq("id", msg.id);
              if (updateError) throw updateError;
              updatedCount++;
            }
          }
        }
      }
    }
  } else if (category === "passwords") {
    let queryPasswords = db.from("user_passwords").select("*");
    if (userId) queryPasswords = queryPasswords.eq("user_id", userId);
    const { data: passwords, error: passwordsError } = await queryPasswords;
    if (passwordsError) throw passwordsError;

    if (passwords && passwords.length > 0) {
      for (const item of passwords) {
        if (enable) {
          const enc = await encryptPasswordData(item, keyBytes);
          const { error: updateError } = await db
            .from("user_passwords")
            .update({
              title: enc.title,
              url: enc.url,
              password: enc.password,
              notes: enc.notes,
              otp_secret: enc.otp_secret,
            })
            .eq("id", item.id);
          if (updateError) throw updateError;
          updatedCount++;
        } else {
          const dec = await decryptPasswordData(item, keyBytes);
          const { error: updateError } = await db
            .from("user_passwords")
            .update({
              title: dec.title,
              url: dec.url,
              password: dec.password,
              notes: dec.notes,
              otp_secret: dec.otp_secret,
            })
            .eq("id", item.id);
          if (updateError) throw updateError;
          updatedCount++;
        }
      }
    }
  }

  return { updatedCount };
}

export interface RotateKeyOptions {
  oldKeyBytes: Uint8Array;
  newKeyBytes: Uint8Array;
  userId?: string;
  client?: any;
}

/**
 * Rotate the master key: decrypt all data across all enabled categories using the old key,
 * and then immediately re-encrypt using the new key.
 */
export async function rotateMasterKey({
  oldKeyBytes,
  newKeyBytes,
  userId,
  client,
}: RotateKeyOptions): Promise<{ updatedCount: number }> {
  const db = client || supabase;
  let updatedCount = 0;

  // V2 payloads do not depend on the master key; only their key ring is rewrapped.
  await rewrapCategoryDataKeys(oldKeyBytes, newKeyBytes);

  const categories: EncryptionCategory[] = [
    "characters",
    "data_save",
    "chatbot",
    "passwords",
  ];

  for (const category of categories) {
    if (!isCategoryEncryptionEnabled(category)) continue;

    if (category === "characters") {
      let query = db.from("characters").select("*");
      if (userId) query = query.eq("user_id", userId);
      const { data: chars, error } = await query;
      if (error) throw error;

      if (chars && chars.length > 0) {
        for (const char of chars) {
          const dec = await decryptCharacterData(char, oldKeyBytes);
          const enc = await encryptCharacterData(dec, newKeyBytes);
          const { error: updateError } = await db
            .from("characters")
            .update({
              name: enc.name,
              short_description: enc.short_description,
              display_name: enc.display_name,
              appearance: enc.appearance,
              personality: enc.personality,
              backstory: enc.backstory,
              situation: enc.situation,
              hidden_description: enc.hidden_description,
            })
            .eq("id", char.id);
          if (updateError) throw updateError;
          updatedCount++;
        }
      }
    } else if (category === "data_save") {
      let querySaves = db.from("data_saves").select("*");
      if (userId) querySaves = querySaves.eq("user_id", userId);
      const { data: saves, error: savesError } = await querySaves;
      if (savesError) throw savesError;

      if (saves && saves.length > 0) {
        for (const save of saves) {
          const dec = await decryptDataSaveData(save, oldKeyBytes);
          const enc = await encryptDataSaveData(dec, newKeyBytes);
          const { error: updateError } = await db
            .from("data_saves")
            .update({
              key_name: enc.key_name,
              content: enc.content,
            })
            .eq("id", save.id);
          if (updateError) throw updateError;
          updatedCount++;
        }
      }

      let queryCats = db.from("data_save_categories").select("*");
      if (userId) queryCats = queryCats.eq("user_id", userId);
      const { data: cats, error: catsError } = await queryCats;
      if (catsError) throw catsError;

      if (cats && cats.length > 0) {
        for (const cat of cats) {
          const dec = await decryptDataSaveCategoryData(cat, oldKeyBytes);
          const enc = await encryptDataSaveCategoryData(dec, newKeyBytes);
          const { error: updateError } = await db
            .from("data_save_categories")
            .update({ name: enc.name })
            .eq("id", cat.id);
          if (updateError) throw updateError;
          updatedCount++;
        }
      }
    } else if (category === "chatbot") {
      let queryChats = db.from("chats").select("*");
      if (userId) queryChats = queryChats.eq("user_id", userId);
      const { data: chats, error: chatsError } = await queryChats;
      if (chatsError) throw chatsError;

      if (chats && chats.length > 0) {
        const chatIds = chats.map((c: any) => c.id);
        for (const chat of chats) {
          const dec = await decryptChatData(chat, oldKeyBytes);
          const enc = await encryptChatData(dec, newKeyBytes);
          const { error: updateError } = await db
            .from("chats")
            .update({
              title: enc.title,
              system_prompt: enc.system_prompt,
            })
            .eq("id", chat.id);
          if (updateError) throw updateError;
          updatedCount++;
        }

        if (chatIds.length > 0) {
          const { data: msgs, error: msgsError } = await db
            .from("chatbot_messages")
            .select("*")
            .in("chat_id", chatIds);
          if (msgsError) throw msgsError;

          if (msgs && msgs.length > 0) {
            for (const msg of msgs) {
              const dec = await decryptChatMessageData(msg, oldKeyBytes);
              const enc = await encryptChatMessageData(dec, newKeyBytes);
              const { error: updateError } = await db
                .from("chatbot_messages")
                .update({
                  content: enc.content,
                  reasoning: enc.reasoning,
                })
                .eq("id", msg.id);
              if (updateError) throw updateError;
              updatedCount++;
            }
          }
        }
      }
    } else if (category === "passwords") {
      let queryPasswords = db.from("user_passwords").select("*");
      if (userId) queryPasswords = queryPasswords.eq("user_id", userId);
      const { data: pwList, error: passwordsError } = await queryPasswords;
      if (passwordsError) throw passwordsError;

      if (pwList && pwList.length > 0) {
        for (const item of pwList) {
          const dec = await decryptPasswordData(item, oldKeyBytes);
          const enc = await encryptPasswordData(dec, newKeyBytes);
          const { error: updateError } = await db
            .from("user_passwords")
            .update({
              title: enc.title,
              url: enc.url,
              password: enc.password,
              notes: enc.notes,
              otp_secret: enc.otp_secret,
            })
            .eq("id", item.id);
          if (updateError) throw updateError;
          updatedCount++;
        }
      }
    }
  }

  return { updatedCount };
}

/**
 * Derive a 256-bit (32-byte) AES encryption key from a user password using PBKDF2 with SHA-256.
 */
export async function deriveEncryptionKeyFromPassword(
  password: string,
  saltStr?: string,
): Promise<Uint8Array> {
  const cryptoObj = getCrypto();
  const encoder = new TextEncoder();
  const passwordBytes = encoder.encode(password);
  const salt = encoder.encode(saltStr || "oxygen_lows_software_encryption_salt_v1");

  const baseKey = await cryptoObj.subtle.importKey(
    "raw",
    passwordBytes,
    { name: "PBKDF2" },
    false,
    ["deriveBits", "deriveKey"],
  );

  const derivedKeyBuffer = await cryptoObj.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: salt,
      iterations: 200000,
      hash: "SHA-256",
    },
    baseKey,
    256,
  );

  return new Uint8Array(derivedKeyBuffer);
}

/**
 * Derive a zero-knowledge authentication token from a user password and login/email.
 * This token is sent to the server for authentication; the raw password is never sent.
 */
export async function deriveAuthTokenFromPassword(
  password: string,
  emailOrLogin: string,
): Promise<string> {
  const cryptoObj = getCrypto();
  const encoder = new TextEncoder();
  const passwordBytes = encoder.encode(password);
  const cleanSalt =
    (emailOrLogin || "").trim().toLowerCase() + ":oxygen_auth_salt_v1";
  const salt = encoder.encode(cleanSalt);

  const baseKey = await cryptoObj.subtle.importKey(
    "raw",
    passwordBytes,
    { name: "PBKDF2" },
    false,
    ["deriveBits"],
  );

  const derivedBits = await cryptoObj.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: salt,
      iterations: 100000,
      hash: "SHA-256",
    },
    baseKey,
    256,
  );

  return bytesToHex(new Uint8Array(derivedBits));
}

export interface MigrateMasterKeyToPasswordOptions {
  oldKeyBytes: Uint8Array;
  password: string;
  saltStr?: string;
  userId?: string;
  client?: any;
}

/**
 * Migrate all user data from a previous masterkey to a new password-derived key:
 * 1. Derives the new 256-bit AES key from the user's password.
 * 2. Decrypts all data across enabled categories using the old masterkey.
 * 3. Re-encrypts all data with the new password-derived key.
 * 4. Activates the new key in memory and session.
 */
export async function migrateMasterKeyDataToPassword({
  oldKeyBytes,
  password,
  saltStr,
  userId,
  client,
}: MigrateMasterKeyToPasswordOptions): Promise<{
  updatedCount: number;
  newKeyBytes: Uint8Array;
}> {
  const newKeyBytes = await deriveEncryptionKeyFromPassword(password, saltStr);
  const result = await rotateMasterKey({
    oldKeyBytes,
    newKeyBytes,
    userId,
    client,
  });

  setActiveMasterKey(newKeyBytes);
  return {
    updatedCount: result.updatedCount,
    newKeyBytes,
  };
}
