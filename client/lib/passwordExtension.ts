import { supabase } from "@/lib/db";
import { getLocalSession } from "@/lib/localSession";
import {
  clearActiveMasterKey,
  decryptPasswordData,
  encryptPasswordData,
  getActiveMasterKey,
  isCategoryEncryptionEnabled,
  isEncrypted,
} from "@/lib/crypto";

/**
 * Password Manager Extension
 * --------------------------
 * A desktop-only companion to the Password Manager app. The extension is a
 * compact overlay that can be summoned from anywhere in the desktop client so
 * a user can sign in, view the vault, copy passwords and live 2FA codes, filter
 * by the site they are on, and quick-save a login.
 *
 * Security model (kept deliberately small):
 *  - Vault data is encrypted at rest by the server for the signed-in account.
 *    No separate vault key or password prompt is required.
 *  - Decrypted records are held by React state only and are hidden from view on
 *    idle timeout, explicit hide, sign-out, or unmount.
 *  - Copied secrets are wiped from the clipboard on a timer, but only when the
 *    clipboard still holds the value we put there.
 *  - No secret is ever logged or sent anywhere except the existing `/api/data`
 *    endpoints that already back the Password Manager.
 */

export interface PasswordExtensionSettings {
  /** Whether the quick-access overlay is turned on (desktop only). */
  enabled: boolean;
  /** Global keyboard shortcut that opens the overlay, e.g. "Ctrl+Shift+L". */
  shortcut: string;
  /** Minutes of inactivity before the vault hides its secrets. 0 disables this. */
  autoLockMinutes: number;
  /** Seconds before a copied secret is cleared from the clipboard. 0 disables. */
  clipboardClearSeconds: number;
  /** Whether the vault list masks secrets until the user reveals them. */
  maskSecrets: boolean;
}

export const DEFAULT_PASSWORD_EXTENSION_SHORTCUT = "Ctrl+Shift+L";

export const DEFAULT_PASSWORD_EXTENSION_SETTINGS: PasswordExtensionSettings = {
  enabled: false,
  shortcut: DEFAULT_PASSWORD_EXTENSION_SHORTCUT,
  autoLockMinutes: 5,
  clipboardClearSeconds: 30,
  maskSecrets: true,
};

export const PASSWORD_EXTENSION_SETTINGS_KEY = "oxygen_pm_extension_settings";
export const PASSWORD_EXTENSION_SITE_KEY = "oxygen_pm_extension_site";
export const PASSWORD_EXTENSION_ACTIVITY_KEY = "oxygen_pm_extension_activity";

/** Fired on `window` whenever the overlay settings change. */
export const PASSWORD_EXTENSION_CHANGE_EVENT = "oxygen:pm-extension-changed";

/** Fired on `window` to ask the enabled overlay to open its panel. */
export const PASSWORD_EXTENSION_OPEN_EVENT = "oxygen:pm-extension-open";

/** Ask the floating overlay panel to open (no-op when the overlay is off). */
export function openPasswordExtensionPanel(): void {
  try {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new Event(PASSWORD_EXTENSION_OPEN_EVENT));
  } catch {}
}

export interface VaultEntry {
  id: string;
  user_id: string;
  title: string | null;
  url: string | null;
  password: string;
  notes: string | null;
  otp_secret: string | null;
  created_at: string;
  updated_at: string;
}

export interface VaultEntryInput {
  title?: string | null;
  url?: string | null;
  password: string;
  notes?: string | null;
  otp_secret?: string | null;
}

// ─── Storage helpers (never touch secrets) ────────────────────────────────────

function readLocal(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, value);
  } catch {
    /* storage disabled – feature degrades to in-memory only */
  }
}

function readSession(key: string): string | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(key, value);
  } catch {}
}

function removeSession(key: string): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.removeItem(key);
  } catch {}
}

function emitChange(): void {
  try {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new Event(PASSWORD_EXTENSION_CHANGE_EVENT));
  } catch {}
}

// ─── Keyboard shortcut ────────────────────────────────────────────────────────

export interface ParsedShortcut {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  /** Normalised, lowercase non-modifier key, e.g. "l", "f5", "arrowup". */
  key: string;
}

const MODIFIER_ALIASES: Record<string, "ctrl" | "shift" | "alt" | "meta"> = {
  ctrl: "ctrl",
  control: "ctrl",
  shift: "shift",
  alt: "alt",
  option: "alt",
  opt: "alt",
  meta: "meta",
  cmd: "meta",
  command: "meta",
  win: "meta",
  super: "meta",
};

function normaliseEventKey(key: string): string {
  if (key === " " || key === "Spacebar") return "space";
  if (key === "Esc") return "escape";
  return key.toLowerCase();
}

/**
 * Parse a shortcut string such as "Ctrl+Shift+L" into its parts.
 * Returns `null` for anything that is not a modifier + single key combo.
 */
export function parseShortcut(shortcut: string): ParsedShortcut | null {
  if (!shortcut || typeof shortcut !== "string") return null;
  const parts = shortcut
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;

  const parsed: ParsedShortcut = {
    ctrl: false,
    shift: false,
    alt: false,
    meta: false,
    key: "",
  };

  for (const part of parts) {
    const modifier = MODIFIER_ALIASES[part.toLowerCase()];
    if (modifier) {
      parsed[modifier] = true;
      continue;
    }
    if (parsed.key) return null; // two non-modifier keys
    parsed.key = normaliseEventKey(part);
  }

  if (!parsed.key) return null;
  if (!parsed.ctrl && !parsed.shift && !parsed.alt && !parsed.meta) return null;
  return parsed;
}

export function isValidShortcut(shortcut: string): boolean {
  return parseShortcut(shortcut) !== null;
}

/** Render a stored shortcut for display, e.g. "Ctrl + Shift + L". */
export function formatShortcutDisplay(shortcut: string): string {
  const parsed = parseShortcut(shortcut);
  if (!parsed) return shortcut;
  const parts: string[] = [];
  if (parsed.ctrl) parts.push("Ctrl");
  if (parsed.alt) parts.push("Alt");
  if (parsed.shift) parts.push("Shift");
  if (parsed.meta) parts.push("Meta");
  parts.push(displayKey(parsed.key));
  return parts.join(" + ");
}

const NAMED_KEY_DISPLAY: Record<string, string> = {
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
  space: "Space",
  enter: "Enter",
  escape: "Escape",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
};

function displayKey(normalised: string): string {
  if (normalised.length === 1) return normalised.toUpperCase();
  return (
    NAMED_KEY_DISPLAY[normalised] ||
    normalised.charAt(0).toUpperCase() + normalised.slice(1)
  );
}

/**
 * Turn a keydown event into a shortcut string, or `null` when the combination
 * is unusable (no modifier, or a lone modifier press).
 */
export function shortcutFromKeyboardEvent(
  event: Pick<
    KeyboardEvent,
    "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey"
  >,
): string | null {
  const key = event.key;
  if (!key) return null;
  if (["Control", "Shift", "Alt", "Meta", "OS", "AltGraph"].includes(key)) {
    return null;
  }
  if (key === "Escape" || key === "Tab") return null;

  const ctrl = event.ctrlKey || event.metaKey;
  const alt = event.altKey;
  const shift = event.shiftKey;
  if (!ctrl && !alt && !shift) return null;

  const parts: string[] = [];
  if (ctrl) parts.push("Ctrl");
  if (alt) parts.push("Alt");
  if (shift) parts.push("Shift");

  const normalised = normaliseEventKey(key);
  parts.push(displayKey(normalised));
  return parts.join("+");
}

/** True when a keydown event matches the stored shortcut. */
export function matchesShortcut(
  event: Pick<
    KeyboardEvent,
    "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey"
  >,
  shortcut: string,
): boolean {
  const parsed = parseShortcut(shortcut);
  if (!parsed) return false;

  if (parsed.shift !== event.shiftKey) return false;
  if (parsed.alt !== event.altKey) return false;

  if (parsed.ctrl) {
    if (!event.ctrlKey) return false;
  } else if (parsed.meta) {
    if (!event.metaKey) return false;
  } else if (event.ctrlKey || event.metaKey) {
    return false;
  }

  if (parsed.ctrl && parsed.meta) {
    if (!(event.ctrlKey && event.metaKey)) return false;
  }

  return normaliseEventKey(event.key) === parsed.key;
}

// ─── Feature toggle ───────────────────────────────────────────────────────────

export function isPasswordExtensionEnabled(): boolean {
  return getPasswordExtensionSettings().enabled;
}

/**
 * Turn the overlay on or off. Disabling only hides the launcher — it never
 * touches the session master key, so the rest of the app keeps working.
 */
export function setPasswordExtensionEnabled(enabled: boolean): void {
  savePasswordExtensionSettings({ enabled });
  if (!enabled) removeSession(PASSWORD_EXTENSION_ACTIVITY_KEY);
}

// ─── Settings ─────────────────────────────────────────────────────────────────

function clampNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
) {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function getPasswordExtensionSettings(): PasswordExtensionSettings {
  const raw = readLocal(PASSWORD_EXTENSION_SETTINGS_KEY);
  if (!raw) return { ...DEFAULT_PASSWORD_EXTENSION_SETTINGS };
  try {
    const parsed = JSON.parse(raw);
    const shortcut =
      typeof parsed?.shortcut === "string" && isValidShortcut(parsed.shortcut)
        ? parsed.shortcut
        : DEFAULT_PASSWORD_EXTENSION_SETTINGS.shortcut;
    return {
      enabled:
        typeof parsed?.enabled === "boolean"
          ? parsed.enabled
          : DEFAULT_PASSWORD_EXTENSION_SETTINGS.enabled,
      shortcut,
      autoLockMinutes: clampNumber(
        parsed?.autoLockMinutes,
        0,
        120,
        DEFAULT_PASSWORD_EXTENSION_SETTINGS.autoLockMinutes,
      ),
      clipboardClearSeconds: clampNumber(
        parsed?.clipboardClearSeconds,
        0,
        300,
        DEFAULT_PASSWORD_EXTENSION_SETTINGS.clipboardClearSeconds,
      ),
      maskSecrets:
        typeof parsed?.maskSecrets === "boolean"
          ? parsed.maskSecrets
          : DEFAULT_PASSWORD_EXTENSION_SETTINGS.maskSecrets,
    };
  } catch {
    return { ...DEFAULT_PASSWORD_EXTENSION_SETTINGS };
  }
}

export function savePasswordExtensionSettings(
  patch: Partial<PasswordExtensionSettings>,
): PasswordExtensionSettings {
  const next = {
    ...getPasswordExtensionSettings(),
    ...patch,
  };
  next.autoLockMinutes = clampNumber(next.autoLockMinutes, 0, 120, 5);
  next.clipboardClearSeconds = clampNumber(
    next.clipboardClearSeconds,
    0,
    300,
    30,
  );
  if (!isValidShortcut(next.shortcut)) {
    next.shortcut = DEFAULT_PASSWORD_EXTENSION_SETTINGS.shortcut;
  }
  next.enabled = !!next.enabled;
  writeLocal(PASSWORD_EXTENSION_SETTINGS_KEY, JSON.stringify(next));
  emitChange();
  return next;
}

// ─── Site matching ("Saved to this site") ─────────────────────────────────────

/**
 * Public suffixes that occupy two labels. Kept intentionally small: this is a
 * grouping heuristic for the site filter, never a security boundary.
 */
const MULTI_PART_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "co.jp",
  "or.jp",
  "ne.jp",
  "co.kr",
  "or.kr",
  "com.br",
  "com.mx",
  "com.ar",
  "co.in",
  "co.za",
  "com.cn",
  "com.hk",
  "com.tw",
  "com.sg",
  "com.tr",
  "com.ua",
]);

/**
 * Reduce a URL, hostname, or pasted address to a bare lowercase hostname.
 * Returns an empty string when there is nothing usable.
 */
export function normalizeSite(input: string | null | undefined): string {
  if (!input) return "";
  let value = String(input).trim().toLowerCase();
  if (!value) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(value)) value = `https://${value}`;
  try {
    const host = new URL(value).hostname;
    return host.replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return value
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
      .split("/")[0]
      .split("?")[0]
      .split("#")[0]
      .replace(/^www\./, "")
      .replace(/:\d+$/, "");
  }
}

/** Best-effort registrable domain (eTLD+1) for grouping subdomains. */
export function registrableDomain(host: string): string {
  const labels = host.split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const lastTwo = labels.slice(-2).join(".");
  if (MULTI_PART_SUFFIXES.has(lastTwo) && labels.length >= 3) {
    return labels.slice(-3).join(".");
  }
  return lastTwo;
}

/** True when two URLs/hostnames belong to the same site (subdomain aware). */
export function isSameSite(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const hostA = normalizeSite(a);
  const hostB = normalizeSite(b);
  if (!hostA || !hostB) return false;
  if (hostA === hostB) return true;
  return registrableDomain(hostA) === registrableDomain(hostB);
}

export function getStoredSite(): string {
  return readSession(PASSWORD_EXTENSION_SITE_KEY) || "";
}

export function setStoredSite(site: string): void {
  const normalized = normalizeSite(site);
  if (!normalized) {
    removeSession(PASSWORD_EXTENSION_SITE_KEY);
    return;
  }
  writeSession(PASSWORD_EXTENSION_SITE_KEY, normalized);
}

/**
 * Hosts that belong to the app shell itself. The desktop client runs the SPA on
 * the production domain, so that hostname is never a meaningful "current site".
 */
const BUILT_IN_APP_HOSTS = [
  "oxygenlow.com",
  "www.oxygenlow.com",
  "localhost",
  "127.0.0.1",
  "::1",
];

/**
 * Resolve the site the user is currently working with.
 * Priority: explicit `?site=` param → stored session site → page hostname.
 * The desktop shell itself is never treated as a meaningful site.
 */
export function resolveCurrentSite(appHosts: string[] = []): string {
  try {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const fromQuery = params.get("site");
      if (fromQuery) return normalizeSite(fromQuery);

      const stored = getStoredSite();
      if (stored) return stored;

      const host = normalizeSite(window.location.hostname);
      const ignored = [...BUILT_IN_APP_HOSTS, ...appHosts]
        .map((entry) => normalizeSite(entry))
        .filter(Boolean);
      if (host && !ignored.includes(host)) return host;
    }
  } catch {}
  return "";
}

// ─── Clipboard with auto-clear ────────────────────────────────────────────────

const clipboardTimers = new Set<ReturnType<typeof setTimeout>>();

/** Last secret written by the extension, so a lock can wipe it immediately. */
let lastCopiedSecret: string | null = null;

/** Cancel every pending clipboard wipe (used on lock and in tests). */
export function clearPendingClipboardTimers(): void {
  for (const timer of clipboardTimers) clearTimeout(timer);
  clipboardTimers.clear();
}

async function writeClipboard(text: string): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    throw new Error("Clipboard unavailable");
  }
  await navigator.clipboard.writeText(text);
}

/**
 * Wipe the clipboard only when it still holds `expected`, so we never destroy
 * something the user copied afterwards. Read permission failures leave the
 * clipboard untouched.
 */
async function wipeClipboardIfUnchanged(expected: string): Promise<void> {
  try {
    if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
      return;
    }
    const current = await navigator.clipboard.readText();
    if (current === expected) {
      await navigator.clipboard.writeText("");
    }
  } catch {
    // Read permission denied or the page lost focus – leave it alone.
  }
}

/**
 * Copy a secret and schedule a clipboard wipe. The wipe only happens when the
 * clipboard still contains the value we wrote.
 */
export async function copySecretToClipboard(
  text: string,
  clearAfterSeconds = DEFAULT_PASSWORD_EXTENSION_SETTINGS.clipboardClearSeconds,
): Promise<void> {
  if (!text) return;
  await writeClipboard(text);
  lastCopiedSecret = text;

  if (!Number.isFinite(clearAfterSeconds) || clearAfterSeconds <= 0) return;

  const expected = text;
  const timer = setTimeout(async () => {
    clipboardTimers.delete(timer);
    if (lastCopiedSecret === expected) lastCopiedSecret = null;
    await wipeClipboardIfUnchanged(expected);
  }, clearAfterSeconds * 1000);
  clipboardTimers.add(timer);
}

/**
 * Immediately wipe the last secret the extension put on the clipboard. Called
 * when the vault locks so a pending auto-clear can never be cancelled and
 * leave a password sitting in the clipboard.
 */
export async function clearCopiedSecretFromClipboard(): Promise<void> {
  const expected = lastCopiedSecret;
  if (!expected) return;
  lastCopiedSecret = null;
  await wipeClipboardIfUnchanged(expected);
}

// ─── Idle lock ────────────────────────────────────────────────────────────────

export function touchPasswordExtensionActivity(): void {
  writeSession(PASSWORD_EXTENSION_ACTIVITY_KEY, String(Date.now()));
}

export function getLastPasswordExtensionActivity(): number {
  const raw = readSession(PASSWORD_EXTENSION_ACTIVITY_KEY);
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isPasswordExtensionIdle(
  autoLockMinutes: number,
  now: number = Date.now(),
): boolean {
  if (!autoLockMinutes || autoLockMinutes <= 0) return false;
  const last = getLastPasswordExtensionActivity();
  if (!last) return false;
  return now - last >= autoLockMinutes * 60_000;
}

/** Drop the master key and any decrypted state held by the extension. */
export function lockPasswordExtension(): void {
  clearPendingClipboardTimers();
  void clearCopiedSecretFromClipboard();
  clearActiveMasterKey();
  removeSession(PASSWORD_EXTENSION_ACTIVITY_KEY);
  emitChange();
}

// ─── Password generation (quick save) ─────────────────────────────────────────

/**
 * Uniform random index in `[0, max)` using rejection sampling so that the
 * modulo bias of `value % max` never leaks into generated passwords.
 */
export function secureRandomIndex(max: number): number {
  if (!Number.isInteger(max) || max <= 0) {
    throw new Error("secureRandomIndex requires a positive integer bound");
  }
  const range = 0x1_0000_0000;
  const limit = Math.floor(range / max) * max;
  const buffer = new Uint32Array(1);
  let value: number;
  do {
    crypto.getRandomValues(buffer);
    value = buffer[0];
  } while (value >= limit);
  return value % max;
}

const STRONG_PASSWORD_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()-_=+[]{}|;:,.<>?";

/** Generate a strong random password for the quick-save form. */
export function generateStrongPassword(length = 20): string {
  const size = Math.min(128, Math.max(8, Math.round(length)));
  return Array.from(
    { length: size },
    () =>
      STRONG_PASSWORD_ALPHABET[
        secureRandomIndex(STRONG_PASSWORD_ALPHABET.length)
      ],
  ).join("");
}

// ─── Vault access ─────────────────────────────────────────────────────────────

/**
 * The overlay is usable as soon as a master key is held for this session.
 * Deliberately independent of the category-encryption preference so the panel
 * never flashes a false "encryption required" state while preferences load.
 */
export function isPasswordExtensionReady(): boolean {
  // Server-managed vaults only need a signed-in account; the legacy master-key
  // path is kept as a fallback for offline use.
  return getLocalSession()?.access_token != null || getActiveMasterKey() !== null;
}

export async function fetchVaultEntries(userId: string): Promise<VaultEntry[]> {
  if (!userId) return [];
  const { data, error } = await supabase
    .from("user_passwords")
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });
  if (error) throw error;

  const key = getActiveMasterKey();
  const decrypted = await Promise.all(
    (data || []).map((row: any) => decryptPasswordData(row, key)),
  );
  return decrypted as VaultEntry[];
}

/**
 * Confirm the active master key can actually open the vault. Returns `true`
 * when the vault is empty or when every encrypted field decrypts cleanly.
 */
export async function verifyVaultKey(userId: string): Promise<boolean> {
  // With a signed-in session the server has already decrypted the vault.
  if (getLocalSession()?.access_token) return true;

  const key = getActiveMasterKey();
  if (!key) return false;

  const { data, error } = await supabase
    .from("user_passwords")
    .select("*")
    .eq("user_id", userId)
    .limit(5);
  if (error) throw error;

  const rows = (data || []) as any[];
  if (rows.length === 0) return true;

  const fields = ["password", "title", "url", "notes", "otp_secret"];
  for (const row of rows) {
    const decrypted: any = await decryptPasswordData(row, key);
    for (const field of fields) {
      const original = row[field];
      if (typeof original === "string" && isEncrypted(original)) {
        const result = decrypted[field];
        if (typeof result === "string" && isEncrypted(result)) return false;
      }
    }
  }
  return true;
}

function buildPayload(input: VaultEntryInput): Record<string, any> {
  return {
    title: input.title?.trim() || null,
    url: input.url?.trim() || null,
    password: input.password,
    notes: input.notes?.trim() || null,
    otp_secret: input.otp_secret?.trim() || null,
    updated_at: new Date().toISOString(),
  };
}

async function maybeEncrypt(payload: Record<string, any>) {
  const key = getActiveMasterKey();
  if (isCategoryEncryptionEnabled("passwords") && key) {
    return encryptPasswordData(payload, key);
  }
  return payload;
}

export async function createVaultEntry(
  userId: string,
  input: VaultEntryInput,
): Promise<void> {
  if (!userId) throw new Error("Missing user");
  if (!input.password?.trim()) throw new Error("Password is required");
  const payload = await maybeEncrypt({
    ...buildPayload(input),
    user_id: userId,
  });
  const { error } = await supabase.from("user_passwords").insert(payload);
  if (error) throw error;
}

export async function updateVaultEntry(
  id: string,
  input: VaultEntryInput,
): Promise<void> {
  if (!id) throw new Error("Missing record id");
  if (!input.password?.trim()) throw new Error("Password is required");
  const payload = await maybeEncrypt(buildPayload(input));
  const { error } = await supabase
    .from("user_passwords")
    .update(payload)
    .eq("id", id);
  if (error) throw error;
}

export async function deleteVaultEntry(id: string): Promise<void> {
  if (!id) throw new Error("Missing record id");
  const { error } = await supabase.from("user_passwords").delete().eq("id", id);
  if (error) throw error;
}

// ─── Filtering helpers ────────────────────────────────────────────────────────

export function filterVaultEntries(
  entries: VaultEntry[],
  options: { search?: string; site?: string; onlyThisSite?: boolean } = {},
): VaultEntry[] {
  const search = (options.search || "").trim().toLowerCase();
  const site = options.site ? normalizeSite(options.site) : "";

  return entries.filter((entry) => {
    if (options.onlyThisSite && site && !isSameSite(entry.url, site)) {
      return false;
    }
    if (!search) return true;
    return (
      (entry.title || "").toLowerCase().includes(search) ||
      (entry.url || "").toLowerCase().includes(search) ||
      normalizeSite(entry.url).includes(search)
    );
  });
}
