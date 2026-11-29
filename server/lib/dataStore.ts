import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const DATA_DIR = process.env.OXYGEN_DATA_DIR
  ? path.resolve(process.env.OXYGEN_DATA_DIR)
  : path.join(process.cwd(), "Data");

// ---------------------------------------------------------------------------
// Real-time broadcast hook
// ---------------------------------------------------------------------------

/** Tables for which mutations are broadcast to SSE clients. */
const REALTIME_TABLES = new Set([
  "support_tickets",
  "support_messages",
  "notifications",
  "user_notification_state",
  "chat_dms",
  "chat_messages",
]);

/** Global tables stored in a single shared file rather than per-user directories. */
export const GLOBAL_TABLE_NAMES = new Set([
  "chat_servers",
  "chat_channels",
  "chat_dms",
  "chat_user_keys",
  "chat_messages",
  "agent_accounts",
  "agent_registrations",
  "agent_posts",
  "agent_post_likes",
  "agent_post_reposts",
  "agent_post_comments",
  "agent_messages",
  "agent_storage_files",
  "encrypted_api_grant_index",
]);

export function isGlobalTable(table: string): boolean {
  return GLOBAL_TABLE_NAMES.has(table.trim().toLowerCase());
}

const userCache = new Map<string, any>();

export function invalidateUserCache(userId?: string | number): void {
  if (userId !== undefined && userId !== null) {
    userCache.delete(String(userId));
  } else {
    userCache.clear();
  }
}

export function invalidateUserIdsCache(): void {
  cachedUserIds = null;
  lastCacheTime = 0;
  userCache.clear();
}

type BroadcastFn = (event: {
  table: string;
  event: "INSERT" | "UPDATE" | "DELETE";
  schema: "public";
  new: any | null;
  old: any | null;
  targetUserId?: string;
}) => void;

let _broadcast: BroadcastFn | null = null;

/**
 * Wire up the real-time broadcast function. Call this once at server startup
 * (e.g. in server/index.ts) to avoid a circular import between dataStore and
 * the realtime hub.
 */
export function setRealtimeBroadcast(fn: BroadcastFn): void {
  _broadcast = fn;
}

export interface DataFilter {
  field: string;
  operator:
    "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "like" | "ilike" | "is" | "in";
  value: any;
}

export interface QueryOptions {
  table: string;
  filters?: DataFilter[];
  orFilters?: string[];
  order?: { column: string; ascending?: boolean };
  limit?: number;
  offset?: number;
  single?: boolean;
  userId?: string;
  select?: string;
  head?: boolean;
}

export interface UserModelRecord {
  id: string;
  user_id: string;
  provider: string;
  model_id: string;
  name?: string;
  created_at: string;
  updated_at: string;
}

export interface UserPreferencesRecord {
  id: string;
  user_id: string;
  theme?: string;
  volume?: number;
  font?: string;
  use_gradient?: boolean;
  profile_picture_path?: string;
  chatbot_default_model?: string;
  chatbot_default_provider?: string;
  research_agent_default_model?: string;
  research_agent_default_provider?: string;
  research_summarizer_default_model?: string;
  research_summarizer_default_provider?: string;
  last_model_id?: string;
  last_provider?: string;
  encrypt_characters?: boolean;
  encrypt_data_save?: boolean;
  encrypt_chatbot?: boolean;
  encrypt_passwords?: boolean;
  share_game_activity?: boolean;
  show_online_status?: boolean;
  /** App ids the user has starred, pinned to the top of the apps catalogue. */
  starred_apps?: string[];
  created_at?: string;
  updated_at?: string;
  [key: string]: any;
}

export interface UserGameRecord {
  id: string;
  user_id: string;
  game_id: string;
  title: string;
  platform:
    "steam" | "epic" | "ea" | "xbox" | "gog" | "ubisoft" | "custom" | string;
  executable_path?: string;
  launch_url?: string;
  install_path?: string;
  icon_url?: string;
  banner_url?: string;
  is_custom: boolean;
  playtime_seconds: number;
  last_played_at?: string | null;
  created_at: string;
  updated_at: string;
  [key: string]: any;
}

export interface UserPlaytimeRecord {
  id: string;
  user_id: string;
  game_id: string;
  game_title?: string;
  platform?: string;
  total_seconds: number;
  last_played_at: string;
  created_at: string;
  updated_at: string;
}

export interface UserPresenceRecord {
  id: string;
  user_id: string;
  game_id: string | null;
  game_title: string | null;
  platform: string | null;
  is_playing: boolean;
  started_at?: string | null;
  updated_at: string;
  [key: string]: any;
}

// ---------------------------------------------------------------------------
// Game Sync, Snapshots, and Conflict Data Models
// ---------------------------------------------------------------------------

export type GameDataCategory =
  | "saves"
  | "mod_lists"
  | "custom_mods"
  | "ideologies"
  | "xenotypes"
  | "submarines"
  | "data";

export const VALID_GAME_DATA_CATEGORIES: readonly GameDataCategory[] = [
  "saves",
  "mod_lists",
  "custom_mods",
  "ideologies",
  "xenotypes",
  "submarines",
  "data",
] as const;

export interface GameSyncConfigRecord {
  id: string; // Typically matches game_id (e.g. rain_world, rimworld)
  user_id: string;
  game_id: string;
  enabled: boolean;
  categories: Record<string, boolean>;
  custom_paths?: {
    install_path?: string;
    save_path?: string;
    mods_path?: string;
    config_path?: string;
    [key: string]: string | undefined;
  };
  last_synced_at?: string | null;
  sync_status?: "idle" | "syncing" | "paused_conflict" | "error";
  created_at: string;
  updated_at: string;
  [key: string]: any;
}

export interface GameSnapshotRecord {
  id: string; // Unique snapshot UUID
  user_id: string;
  game_id: string;
  category: GameDataCategory;
  name: string;
  is_manual: boolean; // true = permanent manual snapshot; false = auto-synced version
  expires_at: string | null; // ISO timestamp (createdAt + 24h) if !is_manual, null if is_manual
  storage_path?: string; // e.g. Storage/<userId>/games/<gameId>/snapshots/<filename>.zip
  content_hash: string; // SHA-256 content checksum
  file_size: number; // File size in bytes
  item_count: number; // Number of files or mods in snapshot
  summary?: {
    files?: Array<{ path: string; size: number; hash: string }>;
    mods?: Array<{ id: string; name: string; version?: string; enabled?: boolean }>;
    save_info?: { colony_name?: string; ingame_date?: string; difficulty?: string; [key: string]: any };
    description?: string;
    [key: string]: any;
  };
  is_archived?: boolean;
  archive_reason?:
    | "conflict_alternate_local"
    | "conflict_alternate_cloud"
    | "manual_archive";
  created_at: string;
  updated_at: string;
  [key: string]: any;
}

export interface GameConflictVersion {
  timestamp: string;
  content_hash: string;
  file_size: number;
  item_count: number;
  summary?: any;
  snapshot_id?: string;
  storage_temp_path?: string;
  [key: string]: any;
}

export interface GameConflictRecord {
  id: string; // Unique conflict UUID
  user_id: string;
  game_id: string;
  category: GameDataCategory | string;
  status: "active" | "resolved";
  local_version: GameConflictVersion;
  cloud_version: GameConflictVersion;
  resolution?: "keep_local" | "keep_cloud" | "keep_both";
  resolved_at?: string | null;
  created_at: string;
  updated_at?: string;
  [key: string]: any;
}

export interface OAuthAppRecord {
  id: string;
  user_id: string;
  name: string;
  description?: string;
  client_id: string;
  api_key_hash: string;
  api_key_prefix: string;
  redirect_uris: string[];
  allowed_scopes: string[];
  website_url?: string;
  created_at: string;
  updated_at: string;
  [key: string]: any;
}

export interface OAuthCodeRecord {
  code: string;
  app_id: string;
  client_id: string;
  user_id: string;
  redirect_uri: string;
  scopes: string[];
  state?: string;
  expires_at: number;
  used: boolean;
  created_at: string;
  [key: string]: any;
}

export interface OAuthGrantRecord {
  id: string;
  app_id: string;
  client_id: string;
  user_id: string;
  scopes: string[];
  created_at: string;
  updated_at: string;
  [key: string]: any;
}

export interface OAuthTokenRecord {
  token: string;
  app_id: string;
  client_id: string;
  user_id: string;
  scopes: string[];
  expires_at: number;
  revoked: boolean;
  created_at: string;
  [key: string]: any;
}

// Ensure Data directory exists
function ensureDir(dirPath: string) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export function assertSafeDataPath(filePath: string): string {
  if (!filePath) {
    throw new Error("Path traversal attempt detected: empty path");
  }
  const base = path.resolve(DATA_DIR);

  if (/^[a-zA-Z]:/.test(filePath)) {
    const drive = filePath.slice(0, 2).toLowerCase();
    const baseDrive = base.slice(0, 2).toLowerCase();
    if (drive !== baseDrive) {
      throw new Error(`Path traversal attempt detected: ${filePath}`);
    }
  }

  const normalizedInput = filePath.replace(/[/\\]/g, path.sep);
  const resolved = path.resolve(base, normalizedInput);
  const rel = path.relative(base, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path traversal attempt detected: ${filePath}`);
  }
  return resolved;
}

export function readJsonFile<T = any>(filePath: string, defaultValue: T): T {
  try {
    const safePath = assertSafeDataPath(filePath);
    if (!fs.existsSync(safePath)) {
      return defaultValue;
    }
    const content = fs.readFileSync(safePath, "utf-8");
    return JSON.parse(content);
  } catch (err: any) {
    if (err?.message?.includes("Path traversal attempt detected")) {
      console.warn(`[Security] Blocked unauthorized file read attempt: ${filePath}`);
      return defaultValue;
    }
    console.error(`Error reading ${filePath}:`, err);
    return defaultValue;
  }
}

function writeJsonFile(filePath: string, data: any) {
  const safePath = assertSafeDataPath(filePath);
  ensureDir(path.dirname(safePath));
  const tempPath = `${safePath}.${Date.now()}.${Math.random().toString(36).substring(2, 8)}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), "utf-8");
  let renamed = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tempPath, safePath);
      renamed = true;
      break;
    } catch (err: any) {
      if (attempt === 4 || !["EPERM", "ENOENT", "EBUSY"].includes(err?.code)) {
        // Fallback to direct write if rename fails
        fs.writeFileSync(safePath, JSON.stringify(data, null, 2), "utf-8");
        try { fs.unlinkSync(tempPath); } catch {}
        renamed = true;
        break;
      }
      // Brief synchronous spin/sleep
      const start = Date.now();
      while (Date.now() - start < 15) {}
    }
  }

  if (path.basename(safePath) === "user.json") {
    const parentDir = path.basename(path.dirname(safePath));
    try {
      const stat = fs.statSync(safePath);
      userCache.set(parentDir, { user: data, mtime: stat.mtimeMs });
    } catch {
      userCache.delete(parentDir);
    }
  }
}

/**
 * Gets the next sequential user ID (1, 2, 3, ...).
 */
export function getNextUserId(): string {
  ensureDir(DATA_DIR);
  const metaPath = path.join(DATA_DIR, "meta.json");
  let nextId = 1;

  if (fs.existsSync(metaPath)) {
    const meta = readJsonFile(metaPath, { nextUserId: 1 });
    if (typeof meta.nextUserId === "number" && meta.nextUserId > 0) {
      nextId = meta.nextUserId;
    }
  }

  // Atomically claim the candidate directory so concurrent processes/workers never receive the same ID
  while (true) {
    const candidateDir = path.join(DATA_DIR, String(nextId));
    try {
      fs.mkdirSync(candidateDir);
      break;
    } catch (err: any) {
      if (err.code === "EEXIST") {
        nextId++;
      } else {
        throw err;
      }
    }
  }

  try {
    writeJsonFile(metaPath, { nextUserId: nextId + 1 });
  } catch {}
  return String(nextId);
}

/**
 * Initializes a new user folder and subfolders inside Data/<userId>/
 */
export function initUserFolder(
  userId: string,
  userInitialData: {
    username: string;
    email: string;
    passwordHash?: string;
    salt?: string;
    authVerifier?: string;
    authSalt?: string;
    role?: string;
  },
) {
  const resolvedBase = path.resolve(DATA_DIR);
  const resolvedTarget = path.resolve(DATA_DIR, userId);
  const relative = path.relative(resolvedBase, resolvedTarget);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Invalid user ID");
  }
  cachedUserIds = null;
  const userDir = resolvedTarget;
  ensureDir(userDir);
  ensureDir(path.join(userDir, "datastore"));
  ensureDir(path.join(userDir, "chatbot"));
  ensureDir(path.join(userDir, "passwords"));
  ensureDir(path.join(userDir, "storage"));
  ensureDir(path.join(userDir, "public_assets"));
  ensureDir(path.join(userDir, "vpn"));
  ensureDir(path.join(userDir, "support"));
  ensureDir(path.join(userDir, "friends"));
  ensureDir(path.join(userDir, "defender"));
  ensureDir(path.join(userDir, "models"));
  ensureDir(path.join(userDir, "games"));
  ensureDir(path.join(userDir, "oauth"));
  ensureDir(path.join(userDir, "encrypted_api"));

  // Also ensure upload directories exist
  ensureDir(path.join(process.cwd(), "uploads", "Storage", userId));
  ensureDir(path.join(process.cwd(), "uploads", "Storage", userId, "games"));
  ensureDir(path.join(process.cwd(), "uploads", "public-assets", userId));

  const now = new Date().toISOString();
  const role =
    userInitialData.role || (String(userId) === "1" ? "admin" : "user");
  const authVerifier =
    userInitialData.authVerifier || userInitialData.passwordHash || null;
  const authSalt = userInitialData.authSalt || userInitialData.salt || null;
  const userData = {
    id: userId,
    username: userInitialData.username,
    email: userInitialData.email,
    auth_verifier: authVerifier,
    auth_salt: authSalt,
    role,
    custom_models: [],
    oauth: {},
    created_at: now,
    updated_at: now,
  };
  writeJsonFile(path.join(userDir, "user.json"), userData);

  const profileData = {
    id: userId,
    user_id: userId,
    username: userInitialData.username,
    email: userInitialData.email,
    display_name: userInitialData.username,
    bio: "",
    language: "English",
    additional_languages: [],
    avatar_url: null,
    created_at: now,
    updated_at: now,
  };
  writeJsonFile(path.join(userDir, "profile.json"), profileData);

  const preferencesData = {
    id: userId,
    user_id: userId,
    theme: "dark",
    volume: 80,
    share_game_activity: true,
    show_online_status: true,
    chatbot_default_model: "Fast",
    chatbot_default_provider: "horde",
    research_agent_default_model: "koboldcpp/NVIDIA-Nemotron-3-Nano-4B-Q4_K_M",
    research_agent_default_provider: "horde",
    research_summarizer_default_model: "koboldcpp/NVIDIA-Nemotron-3-Nano-4B-Q4_K_M",
    research_summarizer_default_provider: "horde",
    last_model_id: "Fast",
    last_provider: "horde",
    encrypt_characters: false,
    encrypt_data_save: false,
    encrypt_chatbot: false,
    encrypt_passwords: false,
    created_at: now,
    updated_at: now,
  };
  writeJsonFile(path.join(userDir, "preferences.json"), preferencesData);

  // Initialize initial JSON arrays
  writeJsonFile(path.join(userDir, "datastore", "categories.json"), []);
  writeJsonFile(path.join(userDir, "datastore", "saves.json"), []);
  writeJsonFile(path.join(userDir, "chatbot", "chats.json"), []);
  writeJsonFile(path.join(userDir, "chatbot", "messages.json"), []);
  writeJsonFile(path.join(userDir, "chatbot", "characters.json"), []);
  writeJsonFile(path.join(userDir, "chatbot", "universes.json"), []);
  writeJsonFile(path.join(userDir, "chatbot", "races.json"), []);
  writeJsonFile(path.join(userDir, "chatbot", "character_likes.json"), []);
  writeJsonFile(path.join(userDir, "chatbot", "public_characters.json"), []);
  writeJsonFile(path.join(userDir, "passwords", "passwords.json"), []);
  writeJsonFile(path.join(userDir, "passkeys.json"), []);
  writeJsonFile(path.join(userDir, "vpn", "configs.json"), []);
  writeJsonFile(path.join(userDir, "encrypted_api", "category-keys.json"), []);
  writeJsonFile(path.join(userDir, "encrypted_api", "grants.json"), []);
  writeJsonFile(path.join(userDir, "support", "tickets.json"), []);
  writeJsonFile(path.join(userDir, "support", "messages.json"), []);
  writeJsonFile(path.join(userDir, "friends", "friends.json"), []);
  writeJsonFile(path.join(userDir, "friends", "follows.json"), []);
  writeJsonFile(path.join(userDir, "friends", "blocks.json"), []);
  writeJsonFile(path.join(userDir, "public_assets", "assets.json"), []);
  writeJsonFile(path.join(userDir, "public_assets", "verifications.json"), []);
  writeJsonFile(path.join(userDir, "public_assets", "likes.json"), []);
  writeJsonFile(path.join(userDir, "models", "models.json"), []);
  writeJsonFile(path.join(userDir, "games", "games.json"), []);
  writeJsonFile(path.join(userDir, "games", "playtime.json"), []);
  writeJsonFile(path.join(userDir, "games", "presence.json"), []);
  writeJsonFile(path.join(userDir, "games", "sync_config.json"), []);
  writeJsonFile(path.join(userDir, "games", "snapshots.json"), []);
  writeJsonFile(path.join(userDir, "games", "conflicts.json"), []);

  const userIdStr = String(userId);
  userCache.set(userIdStr, userData);
  if (cachedUserIds !== null && !cachedUserIds.includes(userIdStr)) {
    cachedUserIds.push(userIdStr);
  }

  return userData;
}

/**
 * Update a user's client-derived auth verifier and salt, ensuring raw passwords are never stored.
 */
export function updateUserAuthVerifier(
  userId: string | number,
  authVerifier: string,
  authSalt: string,
) {
  const userIdStr = String(userId);
  const userPath = path.join(DATA_DIR, userIdStr, "user.json");
  if (!fs.existsSync(userPath)) return null;
  const user = readJsonFile<Record<string, any>>(userPath, null);
  if (!user) return null;
  delete user.password_hash;
  delete user.salt;
  user.auth_verifier = authVerifier;
  user.auth_salt = authSalt;
  user.updated_at = new Date().toISOString();
  writeJsonFile(userPath, user);
  userCache.set(userIdStr, user);
  return user;
}

/**
 * Wipes all legacy password_hash and salt fields from server-stored user files,
 * ensuring passwords are never stored on the server.
 */
export function wipeServerPasswordsAndMigrateSchema(): {
  migratedCount: number;
  wipedCount: number;
} {
  if (!fs.existsSync(DATA_DIR)) return { migratedCount: 0, wipedCount: 0 };
  const userIds = getAllUserIds();
  let migratedCount = 0;
  let wipedCount = 0;

  for (const id of userIds) {
    const userPath = path.join(DATA_DIR, id, "user.json");
    if (fs.existsSync(userPath)) {
      const user = readJsonFile<Record<string, any>>(userPath, null);
      if (user) {
        let changed = false;
        if ("password_hash" in user || "salt" in user) {
          delete user.password_hash;
          delete user.salt;
          wipedCount++;
          changed = true;
        }
        if (!("auth_verifier" in user)) {
          user.auth_verifier = null;
          changed = true;
        }
        if (!("auth_salt" in user)) {
          user.auth_salt = null;
          changed = true;
        }
        if (changed) {
          writeJsonFile(userPath, user);
          migratedCount++;
        }
      }
    }
  }

  return { migratedCount, wipedCount };
}

let cachedUserIds: string[] | null = null;
let lastCacheTime = 0;
const CACHE_TTL =
  process.env.NODE_ENV === "test" || process.env.VITEST ? 5000 : 30000;

export function getAllUserIds(): string[] {
  const now = Date.now();
  if (cachedUserIds !== null && now - lastCacheTime < CACHE_TTL) {
    return cachedUserIds;
  }
  if (!fs.existsSync(DATA_DIR)) return [];
  const resolvedDataDir = path.resolve(DATA_DIR);
  try {
    cachedUserIds = fs
      .readdirSync(resolvedDataDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d+$/.test(d.name))
      .map((d) => d.name);
    lastCacheTime = now;
    return cachedUserIds;
  } catch {
    return [];
  }
}

export function getUserById(userId: string | number) {
  if (userId === undefined || userId === null || String(userId).trim() === "")
    return null;
  const userIdStr = String(userId);
  const base = path.resolve(DATA_DIR);
  const target = path.resolve(base, userIdStr, "user.json");
  const relative = path.relative(base, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }
  const userPath = target;
  try {
    if (!fs.existsSync(userPath)) {
      userCache.delete(userIdStr);
      return null;
    }
    const stat = fs.statSync(userPath);
    const cached = userCache.get(userIdStr);
    if (cached && cached.mtime === stat.mtimeMs) {
      return cached.user;
    }
    const user = readJsonFile(userPath, null);
    if (user && userIdStr === "1" && user.role !== "admin") {
      user.role = "admin";
    }
    if (user) {
      userCache.set(userIdStr, { user, mtime: stat.mtimeMs });
    }
    return user;
  } catch {
    return null;
  }
}

export function getUserByUsernameOrEmail(identifier: string) {
  if (!identifier) return null;
  const clean = identifier.trim().toLowerCase();
  const userIds = getAllUserIds();
  for (const id of userIds) {
    const user = getUserById(id);
    if (
      user &&
      (user.username?.toLowerCase() === clean ||
        user.email?.toLowerCase() === clean)
    ) {
      return user;
    }
  }
  return null;
}

export function getUserByOAuthProvider(
  provider: string,
  providerUserId: string,
) {
  if (!provider || !providerUserId) return null;
  const userIds = getAllUserIds();
  for (const id of userIds) {
    const user = getUserById(id);
    if (
      user &&
      user.oauth &&
      user.oauth[provider] &&
      String(user.oauth[provider].id) === String(providerUserId)
    ) {
      return user;
    }
  }
  return null;
}

export function linkUserOAuth(
  userId: string | number,
  provider: string,
  data: { id: string; email: string },
) {
  const existing = getUserByOAuthProvider(provider, data.id);
  if (existing && String(existing.id) !== String(userId)) {
    throw new Error("This account is already linked to another user");
  }

  const userPath = path.join(DATA_DIR, String(userId), "user.json");
  if (!fs.existsSync(userPath)) return null;
  const user = readJsonFile<Record<string, any>>(userPath, null);
  if (!user) return null;

  if (!user.oauth) {
    user.oauth = {};
  }
  user.oauth[provider] = {
    id: data.id,
    email: data.email,
    linked_at: new Date().toISOString(),
  };
  user.updated_at = new Date().toISOString();
  writeJsonFile(userPath, user);
  return user;
}

export function unlinkUserOAuth(userId: string | number, provider: string) {
  const userPath = path.join(DATA_DIR, String(userId), "user.json");
  if (!fs.existsSync(userPath)) return null;
  const user = readJsonFile<Record<string, any>>(userPath, null);
  if (!user) return null;

  if (user.oauth && user.oauth[provider]) {
    delete user.oauth[provider];
    user.updated_at = new Date().toISOString();
    writeJsonFile(userPath, user);
  }
  return user;
}

export function suspendUser(userId: string | number, reason: string) {
  const userPath = path.join(DATA_DIR, String(userId), "user.json");
  if (!fs.existsSync(userPath)) return null;
  const user = readJsonFile<Record<string, any>>(userPath, null);
  if (!user) return null;

  user.status = "suspended";
  user.suspended = true;
  user.suspended_at = new Date().toISOString();
  user.suspended_reason = reason;
  // Invalidate any active session tokens
  user.auth_verifier = null;
  user.updated_at = new Date().toISOString();

  writeJsonFile(userPath, user);
  return user;
}

export function getUserOAuthStatus(userId: string | number) {
  const user = getUserById(userId);
  if (!user || !user.oauth) {
    return {};
  }
  const result: Record<
    string,
    { linked: boolean; email?: string; linked_at?: string }
  > = {};
  for (const [provider, info] of Object.entries<any>(user.oauth)) {
    if (info && info.id) {
      result[provider] = {
        linked: true,
        email: info.email,
        linked_at: info.linked_at,
      };
    }
  }
  return result;
}

const profileCache = new Map<string, { data: any; timestamp: number }>();
const PROFILE_CACHE_TTL =
  process.env.NODE_ENV === "test" || process.env.VITEST ? 0 : 30000;

export function getProfileByUserId(userId: string | number) {
  if (userId === undefined || userId === null || String(userId).trim() === "")
    return null;
  const userIdStr = String(userId);
  const now = Date.now();

  const cached = profileCache.get(userIdStr);
  if (cached && now - cached.timestamp < PROFILE_CACHE_TTL) {
    return cached.data;
  }

  const profilePath = path.join(DATA_DIR, userIdStr, "profile.json");
  const base = path.resolve(DATA_DIR);
  const target = path.resolve(profilePath);
  const rel = path.relative(base, target);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;

  const data = readJsonFile(target, null);
  profileCache.set(userIdStr, { data, timestamp: now });
  return data;
}

export function invalidateProfileCache(userId: string | number) {
  profileCache.delete(String(userId));
}

/**
 * Returns the file path for a given table and userId.
 */
export function getTableFilePath(
  table: string,
  userId?: string | number,
): string | null {
  const normTable = table.toLowerCase();

  // Global chat tables stored under DATA_DIR/chat/
  if (normTable === "chat_servers") {
    return path.join(DATA_DIR, "chat", "servers.json");
  }
  if (normTable === "chat_channels") {
    return path.join(DATA_DIR, "chat", "channels.json");
  }
  if (normTable === "chat_dms") {
    return path.join(DATA_DIR, "chat", "dms.json");
  }
  if (normTable === "chat_user_keys") {
    return path.join(DATA_DIR, "chat", "keys.json");
  }
  if (normTable === "chat_messages") {
    return path.join(DATA_DIR, "chat", "messages.json");
  }

  // Global encrypted API grant index stored under DATA_DIR/encrypted_api/
  if (normTable === "encrypted_api_grant_index") {
    return path.join(DATA_DIR, "encrypted_api", "grant-index.json");
  }

  // Global agent tables stored under DATA_DIR/agents/
  if (normTable === "agent_accounts") {
    return path.join(DATA_DIR, "agents", "accounts.json");
  }
  if (normTable === "agent_registrations") {
    return path.join(DATA_DIR, "agents", "registrations.json");
  }
  if (normTable === "agent_posts") {
    return path.join(DATA_DIR, "agents", "posts.json");
  }
  if (normTable === "agent_post_likes") {
    return path.join(DATA_DIR, "agents", "post_likes.json");
  }
  if (normTable === "agent_post_reposts") {
    return path.join(DATA_DIR, "agents", "post_reposts.json");
  }
  if (normTable === "agent_post_comments") {
    return path.join(DATA_DIR, "agents", "post_comments.json");
  }
  if (normTable === "agent_messages") {
    return path.join(DATA_DIR, "agents", "messages.json");
  }
  if (normTable === "agent_storage_files") {
    return path.join(DATA_DIR, "agents", "storage_files.json");
  }

  // If userId is provided, map user-specific tables
  if (userId !== undefined && userId !== null && String(userId).trim() !== "") {
    const userDir = path.join(DATA_DIR, String(userId));
    let filePath: string | null = null;
    switch (normTable) {
      case "profiles":
        filePath = path.join(userDir, "profile.json");
        break;
      case "profile_pictures":
        filePath = path.join(userDir, "profile.json");
        break;
      case "user_preferences":
        filePath = path.join(userDir, "preferences.json");
        break;
      case "data_saves":
        filePath = path.join(userDir, "datastore", "saves.json");
        break;
      case "data_save_categories":
        filePath = path.join(userDir, "datastore", "categories.json");
        break;
      case "chats":
        filePath = path.join(userDir, "chatbot", "chats.json");
        break;
      case "chatbot_messages":
        filePath = path.join(userDir, "chatbot", "messages.json");
        break;
      case "characters":
        filePath = path.join(userDir, "chatbot", "characters.json");
        break;
      case "universes":
        filePath = path.join(userDir, "chatbot", "universes.json");
        break;
      case "races":
        filePath = path.join(userDir, "chatbot", "races.json");
        break;
      case "user_passwords":
        filePath = path.join(userDir, "passwords", "passwords.json");
        break;
      case "vpn_configs":
        filePath = path.join(userDir, "vpn", "configs.json");
        break;
      case "support_tickets":
        filePath = path.join(userDir, "support", "tickets.json");
        break;
      case "support_messages":
        filePath = path.join(userDir, "support", "messages.json");
        break;
      case "friendships":
      case "friends":
        filePath = path.join(userDir, "friends", "friends.json");
        break;
      case "follows":
        filePath = path.join(userDir, "friends", "follows.json");
        break;
      case "blocks":
        filePath = path.join(userDir, "friends", "blocks.json");
        break;
      case "public_assets":
        filePath = path.join(userDir, "public_assets", "assets.json");
        break;
      case "asset_verifications":
        filePath = path.join(userDir, "public_assets", "verifications.json");
        break;
      case "public_asset_likes":
        filePath = path.join(userDir, "public_assets", "likes.json");
        break;
      case "public_character_likes":
        filePath = path.join(userDir, "chatbot", "character_likes.json");
        break;
      case "public_characters":
        filePath = path.join(userDir, "chatbot", "public_characters.json");
        break;
      case "defender_events":
        filePath = path.join(userDir, "defender", "events.json");
        break;
      case "defender_apps":
        filePath = path.join(userDir, "defender", "apps.json");
        break;
      case "oauth_apps":
        filePath = path.join(userDir, "oauth", "apps.json");
        break;
      case "oauth_grants":
        filePath = path.join(userDir, "oauth", "grants.json");
        break;
      case "oauth_codes":
        filePath = path.join(userDir, "oauth", "codes.json");
        break;
      case "oauth_tokens":
        filePath = path.join(userDir, "oauth", "tokens.json");
        break;
      case "defender_config":
        filePath = path.join(userDir, "defender", "config.json");
        break;
      case "defender_routes":
        filePath = path.join(userDir, "defender", "routes.json");
        break;
      case "defender_outbound":
        filePath = path.join(userDir, "defender", "outbound.json");
        break;
      case "defender_threat_actors":
        filePath = path.join(userDir, "defender", "threat_actors.json");
        break;
      case "defender_ip_blocks":
        filePath = path.join(userDir, "defender", "ip_blocks.json");
        break;
      case "defender_banned_ips":
        filePath = path.join(userDir, "defender", "banned_ips.json");
        break;
      case "defender_vpn":
        filePath = path.join(userDir, "defender", "vpn.json");
        break;
      case "simplecookies_projects":
        filePath = path.join(userDir, "simplecookies", "projects.json");
        break;
      case "simplecookies_config":
        filePath = path.join(userDir, "simplecookies", "config.json");
        break;
      case "simplecookies_declaration":
        filePath = path.join(userDir, "simplecookies", "declaration.json");
        break;
      case "simplecookies_consents":
        filePath = path.join(userDir, "simplecookies", "consents.json");
        break;
      case "user_models":
        filePath = path.join(userDir, "models", "models.json");
        break;
      case "user_api_keys":
        filePath = path.join(userDir, "models", "api_keys.json");
        break;
      case "encrypted_api_category_keys":
        filePath = path.join(userDir, "encrypted_api", "category-keys.json");
        break;
      case "encrypted_api_grants":
        filePath = path.join(userDir, "encrypted_api", "grants.json");
        break;
      case "user_games":
      case "games":
      case "game_library":
      case "installed_games":
      case "custom_games":
        filePath = path.join(userDir, "games", "games.json");
        break;
      case "user_playtime":
      case "game_playtime":
      case "playtime":
      case "playtimes":
        filePath = path.join(userDir, "games", "playtime.json");
        break;
      case "user_presence":
      case "game_presence":
      case "presence":
      case "presences":
        filePath = path.join(userDir, "games", "presence.json");
        break;
      case "game_sync_configs":
      case "game_sync_config":
      case "game_sync_settings":
      case "game_sync_preferences":
        filePath = path.join(userDir, "games", "sync_config.json");
        break;
      case "game_snapshots":
      case "game_snapshot":
      case "game_sync_snapshots":
      case "game_sync_items":
      case "game_saves_snapshots":
        filePath = path.join(userDir, "games", "snapshots.json");
        break;
      case "game_conflicts":
      case "game_conflict":
      case "game_sync_conflicts":
        filePath = path.join(userDir, "games", "conflicts.json");
        break;
      default:
        return null;
    }
    if (filePath === null) return null;
    const base = path.resolve(DATA_DIR);
    const target = path.resolve(filePath);
    const rel = path.relative(base, target);
    if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return target;
  }

  return null;
}

const PRIVATE_GAME_TABLES = new Set([
  "game_sync_configs",
  "game_sync_config",
  "game_sync_settings",
  "game_sync_preferences",
  "game_snapshots",
  "game_snapshot",
  "game_sync_snapshots",
  "game_sync_items",
  "game_saves_snapshots",
  "game_conflicts",
  "game_conflict",
  "game_sync_conflicts",
  "user_games",
  "games",
  "game_library",
  "installed_games",
  "custom_games",
  "user_playtime",
  "game_playtime",
  "playtime",
  "playtimes",
  "user_presence",
  "game_presence",
  "presence",
  "presences",
]);

/**
 * Reads all rows from a table across either a specific user or all users.
 */
export function getTableRows(table: string, userId?: string | number): any[] {
  const normTable = table.trim().toLowerCase();
  const userIdStr =
    userId !== undefined && userId !== null && String(userId).trim() !== ""
      ? String(userId)
      : undefined;

  // Private game tables require explicit userId; never aggregate across all users
  if (!userIdStr && PRIVATE_GAME_TABLES.has(normTable)) {
    return [];
  }

  // Global chat and workspace tables
  if (isGlobalTable(normTable)) {
    const filePath = getTableFilePath(normTable);
    return filePath && fs.existsSync(filePath)
      ? readJsonFile<any[]>(filePath, [])
      : [];
  }

  // If table is a single object file (profile / preferences)
  if (normTable === "profiles" || normTable === "profile_pictures") {
    if (userIdStr) {
      const p = getProfileByUserId(userIdStr);
      return p ? [p] : [];
    }
    // All profiles
    const userIds = getAllUserIds();
    return userIds
      .map((id) => getProfileByUserId(id))
      .filter((p) => p !== null);
  }

function sanitizePreferences(pref: any): any {
  if (!pref || typeof pref !== "object") return pref;
  const updated = { ...pref };
  if (updated.chatbot_default_provider === "cloudflare") {
    updated.chatbot_default_provider = "horde";
    if (updated.chatbot_default_model?.startsWith("@cf/")) {
      updated.chatbot_default_model = "Fast";
    }
  }
  if (updated.research_agent_default_provider === "cloudflare") {
    updated.research_agent_default_provider = "horde";
    if (updated.research_agent_default_model?.startsWith("@cf/")) {
      updated.research_agent_default_model =
        "koboldcpp/NVIDIA-Nemotron-3-Nano-4B-Q4_K_M";
    }
  }
  if (updated.research_summarizer_default_provider === "cloudflare") {
    updated.research_summarizer_default_provider = "horde";
    if (updated.research_summarizer_default_model?.startsWith("@cf/")) {
      updated.research_summarizer_default_model =
        "koboldcpp/NVIDIA-Nemotron-3-Nano-4B-Q4_K_M";
    }
  }
  if (updated.last_provider === "cloudflare") {
    updated.last_provider = "horde";
    if (updated.last_model_id?.startsWith("@cf/")) {
      updated.last_model_id = "Fast";
    }
  }
  return updated;
}

  if (normTable === "user_preferences") {
    if (userIdStr) {
      const prefPath = path.join(DATA_DIR, userIdStr, "preferences.json");
      const pref = readJsonFile(prefPath, null);
      return pref ? [sanitizePreferences(pref)] : [];
    }
    const userIds = getAllUserIds();
    return userIds
      .map((id) =>
        readJsonFile(path.join(DATA_DIR, id, "preferences.json"), null),
      )
      .filter((p) => p !== null)
      .map((p) => sanitizePreferences(p));
  }

  // Global / public aggregation
  if (normTable === "public_characters") {
    const userIds = getAllUserIds();
    const allChars: any[] = [];
    for (const id of userIds) {
      const pubPath = path.join(
        DATA_DIR,
        id,
        "chatbot",
        "public_characters.json",
      );
      let chars: any[] = [];
      if (fs.existsSync(pubPath)) {
        chars = readJsonFile<any[]>(pubPath, []);
      } else {
        chars = readJsonFile<any[]>(
          path.join(DATA_DIR, id, "chatbot", "characters.json"),
          [],
        ).filter((c) => c.is_public);
      }
      const prof = getProfileByUserId(id);
      for (const char of chars) {
        const isAnon = Boolean(char.is_anonymous);
        allChars.push({
          ...char,
          is_anonymous: isAnon,
          author_username: isAnon ? "Anonymous" : prof?.username || "Unknown",
          author_avatar_url: isAnon ? null : prof?.avatar_url || null,
        });
      }
    }
    return allChars;
  }

  if (normTable === "public_assets") {
    const userIds = getAllUserIds();
    const allAssets: any[] = [];
    for (const id of userIds) {
      const base = path.resolve(DATA_DIR);
      const target = path.resolve(base, id, "public_assets", "assets.json");
      const relative = path.relative(base, target);
      if (relative.startsWith("..") || path.isAbsolute(relative)) {
        continue;
      }
      const assets = readJsonFile<any[]>(target, []);
      const prof = getProfileByUserId(id);
      for (const asset of assets) {
        const isAnon = Boolean(asset.is_anonymous);
        allAssets.push({
          ...asset,
          is_anonymous: isAnon,
          author_username: isAnon ? "Anonymous" : prof?.username || "Unknown",
          author_avatar_url: isAnon ? null : prof?.avatar_url || null,
        });
      }
    }
    return allAssets;
  }

  if (normTable === "support_tickets" && !userIdStr) {
    const userIds = getAllUserIds();
    const allTickets: any[] = [];
    for (const id of userIds) {
      const tickets = readJsonFile<any[]>(
        path.join(DATA_DIR, id, "support", "tickets.json"),
        [],
      );
      allTickets.push(
        ...tickets.map((t) => ({
          ...t,
          user_id: t.user_id || id,
          status: t.status || "Open",
        })),
      );
    }
    return allTickets;
  }

  if (normTable === "friendships" || normTable === "friends") {
    const userIds = getAllUserIds();
    const all: any[] = [];
    const seenIds = new Set<string>();

    if (userIdStr) {
      const seenOtherUsers = new Set<string>();
      const ownFilePath = getTableFilePath(table, userIdStr);
      if (ownFilePath && fs.existsSync(ownFilePath)) {
        const own = readJsonFile<any[]>(ownFilePath, []);
        for (const f of own) {
          if (f && f.id && !seenIds.has(String(f.id))) {
            const otherUser =
              String(f.friend_id) === userIdStr
                ? String(f.user_id)
                : String(f.friend_id);
            seenOtherUsers.add(otherUser);
            seenIds.add(String(f.id));
            all.push(f);
          }
        }
      }
      if (all.length === 0) {
        for (const id of userIds) {
          if (id === userIdStr) continue;
          const otherFilePath = getTableFilePath(table, id);
          if (otherFilePath && fs.existsSync(otherFilePath)) {
            const rows = readJsonFile<any[]>(otherFilePath, []);
            for (const f of rows) {
              if (f && f.id && !seenIds.has(String(f.id))) {
                if (
                  String(f.user_id) === userIdStr ||
                  String(f.friend_id) === userIdStr
                ) {
                  const otherUser =
                    String(f.friend_id) === userIdStr
                      ? String(f.user_id)
                      : String(f.friend_id);
                  if (!seenOtherUsers.has(otherUser)) {
                    seenOtherUsers.add(otherUser);
                    seenIds.add(String(f.id));
                    all.push(f);
                  }
                }
              }
            }
          }
        }
      }
      return all;
    }

    const seenPairs = new Set<string>();
    for (const id of userIds) {
      const filePath = getTableFilePath(table, id);
      if (filePath && fs.existsSync(filePath)) {
        const rows = readJsonFile<any[]>(filePath, []);
        for (const f of rows) {
          if (f && f.id && !seenIds.has(String(f.id))) {
            const pairKey = [String(f.user_id), String(f.friend_id)]
              .sort()
              .join(":");
            if (!seenPairs.has(pairKey)) {
              seenPairs.add(pairKey);
              seenIds.add(String(f.id));
              all.push(f);
            }
          }
        }
      }
    }
    return all;
  }

  // User-scoped table
  if (userIdStr) {
    const filePath = getTableFilePath(table, userIdStr);
    if (!filePath) return [];
    const rows = readJsonFile<any[]>(filePath, []);
    if (normTable === "support_tickets" && Array.isArray(rows)) {
      return rows.map((t) => ({ ...t, status: t.status || "Open" }));
    }
    return rows;
  }

  // If no userId, aggregate across all users
  const userIds = getAllUserIds();
  const allRows: any[] = [];
  for (const id of userIds) {
    const filePath = getTableFilePath(table, id);
    if (filePath && fs.existsSync(filePath)) {
      const rows = readJsonFile<any[]>(filePath, []);
      if (Array.isArray(rows)) {
        allRows.push(...rows);
      }
    }
  }
  return allRows;
}

/**
 * Saves rows for a table and specific userId.
 */
export function saveTableRows(
  table: string,
  userId: string | number | undefined,
  rows: any[],
) {
  const normTable = table.toLowerCase();
  if (isGlobalTable(normTable)) {
    const filePath = getTableFilePath(normTable);
    if (filePath) {
      writeJsonFile(filePath, rows);
    }
    return;
  }

  if (userId === undefined || userId === null || String(userId).trim() === "")
    return;
  const userIdStr = String(userId);
  if (normTable === "profiles" || normTable === "profile_pictures") {
    const profilePath = path.join(DATA_DIR, userIdStr, "profile.json");
    const existing = readJsonFile(profilePath, {});
    writeJsonFile(profilePath, { ...existing, ...(rows[0] || {}) });
    invalidateProfileCache(userIdStr);
    return;
  }

  if (normTable === "user_preferences") {
    const prefPath = path.join(DATA_DIR, userIdStr, "preferences.json");
    const existing = readJsonFile(prefPath, {});
    writeJsonFile(prefPath, { ...existing, ...(rows[0] || {}) });
    return;
  }

  const filePath = getTableFilePath(table, userIdStr);
  if (filePath) {
    writeJsonFile(filePath, rows);
  }
}

/**
 * Match a row against filters.
 */
export function matchesFilter(row: any, filter: DataFilter): boolean {
  const { field, operator, value } = filter;
  const rowVal = row[field];

  switch (operator) {
    case "eq":
      if (
        (field === "username" || field === "email") &&
        typeof rowVal === "string" &&
        typeof value === "string"
      ) {
        return rowVal.toLowerCase() === value.toLowerCase();
      }
      return String(rowVal) === String(value);
    case "neq":
      if (
        (field === "username" || field === "email") &&
        typeof rowVal === "string" &&
        typeof value === "string"
      ) {
        return rowVal.toLowerCase() !== value.toLowerCase();
      }
      return String(rowVal) !== String(value);
    case "gt":
      return rowVal > value;
    case "gte":
      return rowVal >= value;
    case "lt":
      return rowVal < value;
    case "lte":
      return rowVal <= value;
    case "is":
      return (
        rowVal === value ||
        (value === null && (rowVal === null || rowVal === undefined))
      );
    case "in":
      return Array.isArray(value) && value.map(String).includes(String(rowVal));
    case "like":
    case "ilike": {
      // SECURITY: `value` is attacker-controlled. Escape RegExp metacharacters
      // before translating SQL-LIKE wildcards (% -> .*, _ -> .) so a malicious
      // pattern like "(a+)+$" cannot cause ReDoS or change matching semantics.
      const escaped = String(value).replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
      const pattern = escaped.replace(/%/g, ".*").replace(/_/g, ".");
      if (pattern.length > 500) return false;
      return new RegExp(`^${pattern}$`, operator === "ilike" ? "i" : "").test(
        String(rowVal ?? ""),
      );
    }
    default:
      return true;
  }
}

function parseSingleCondition(cond: string): DataFilter | null {
  const parts = cond.trim().split(".");
  if (parts.length < 2) return null;
  const field = parts[0];
  const operator = parts[1] as DataFilter["operator"];
  const rawValue = parts.slice(2).join(".");
  let value: any = rawValue;
  if (rawValue === "null") value = null;
  else if (rawValue === "true") value = true;
  else if (rawValue === "false") value = false;
  return { field, operator, value };
}

function splitTopLevel(str: string): string[] {
  const result: string[] = [];
  let current = "";
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === ")") depth--;
    else if (char === "," && depth === 0) {
      result.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) {
    result.push(current.trim());
  }
  return result;
}

function evaluateClause(row: any, clause: string): boolean {
  clause = clause.trim();
  if (clause.startsWith("and(") && clause.endsWith(")")) {
    const inner = clause.substring(4, clause.length - 1);
    const subConds = splitTopLevel(inner);
    return subConds.every((c) => evaluateClause(row, c));
  }
  if (clause.startsWith("or(") && clause.endsWith(")")) {
    const inner = clause.substring(3, clause.length - 1);
    const subConds = splitTopLevel(inner);
    return subConds.some((c) => evaluateClause(row, c));
  }
  const filter = parseSingleCondition(clause);
  if (!filter) return true;
  return matchesFilter(row, filter);
}

export function matchesOrFilter(row: any, orExpr: string): boolean {
  const clauses = splitTopLevel(orExpr);
  if (clauses.length === 0) return true;
  return clauses.some((c) => evaluateClause(row, c));
}

/**
 * Execute a query on a table.
 */
export function queryTable(options: QueryOptions): any {
  const {
    table,
    filters = [],
    orFilters = [],
    order,
    limit,
    offset = 0,
    single = false,
    userId,
    select,
    head = false,
  } = options;

  const normTable = table.trim().toLowerCase();
  const isGlobalTable =
    normTable === "profiles" ||
    normTable === "profile_pictures" ||
    normTable === "follows";

  let rows: any[];
  if (isGlobalTable) {
    rows = getTableRows(table);
  } else {
    // SECURITY: always scope user tables (incl. friendships) to the requester.
    // Loading all users' rows when filters mention another user_id let any
    // authenticated caller enumerate other users' friendships by filtering.
    // getTableRows(table, userId) already merges rows where the user is a
    // participant, so cross-user filter values are correctly handled.
    rows = getTableRows(table, userId);
  }

  // Apply filters
  if (filters && filters.length > 0) {
    rows = rows.filter((row) =>
      filters.every((filter) => matchesFilter(row, filter)),
    );
  }

  // Apply orFilters
  if (orFilters && orFilters.length > 0) {
    rows = rows.filter((row) =>
      orFilters.every((orExpr) => matchesOrFilter(row, orExpr)),
    );
  }

  const totalCount = rows.length;

  if (head) {
    return { data: [], count: totalCount };
  }

  // For data_saves: expand category relation if requested (e.g., category:category_id(*))
  if (table === "data_saves" && select && select.includes("category")) {
    const cats = userId
      ? readJsonFile<any[]>(
          path.join(DATA_DIR, userId, "datastore", "categories.json"),
          [],
        )
      : [];
    const catMap = new Map<string, any>(cats.map((c) => [c.id, c]));
    rows = rows.map((r) => ({
      ...r,
      category: r.category_id ? catMap.get(r.category_id) || null : null,
    }));
  }

  // Apply sorting
  if (order) {
    const { column, ascending = true } = order;
    rows.sort((a, b) => {
      const valA = a[column];
      const valB = b[column];
      if (valA == null && valB == null) return 0;
      if (valA == null) return ascending ? -1 : 1;
      if (valB == null) return ascending ? 1 : -1;

      if (typeof valA === "number" && typeof valB === "number") {
        return ascending ? valA - valB : valB - valA;
      }
      return ascending
        ? String(valA).localeCompare(String(valB))
        : String(valB).localeCompare(String(valA));
    });
  }

  // Apply offset & limit
  if (offset > 0) {
    rows = rows.slice(offset);
  }
  if (typeof limit === "number" && limit >= 0) {
    rows = rows.slice(0, limit);
  }

  if (single) {
    return rows.length > 0 ? rows[0] : null;
  }
  return rows;
}

/**
 * Normalizes user preference keys, stripping 'p_' prefix and syncing model aliases.
 */
export function normalizeUserPreferences(
  args: Record<string, any>,
): Record<string, any> {
  if (!args || typeof args !== "object") return {};
  const normalized: Record<string, any> = {};
  for (const [rawKey, val] of Object.entries(args)) {
    if (val === undefined) continue;
    const key = rawKey.startsWith("p_") ? rawKey.substring(2) : rawKey;
    normalized[key] = val;
  }

  // Synchronize chatbot model and provider aliases
  if (normalized.chatbot_default_model && !normalized.last_model_id) {
    normalized.last_model_id = normalized.chatbot_default_model;
  } else if (normalized.last_model_id && !normalized.chatbot_default_model) {
    normalized.chatbot_default_model = normalized.last_model_id;
  }

  if (normalized.chatbot_default_provider && !normalized.last_provider) {
    normalized.last_provider = normalized.chatbot_default_provider;
  } else if (normalized.last_provider && !normalized.chatbot_default_provider) {
    normalized.chatbot_default_provider = normalized.last_provider;
  }

  return normalized;
}

/**
 * Insert a record or records into a table.
 */
export function insertTable(
  table: string,
  data: any | any[],
  userId: string | number,
): any {
  const userIdStr = String(userId);
  const normTable = table.toLowerCase();
  const items = Array.isArray(data) ? data : [data];
  const now = new Date().toISOString();

  const prepared = items.map((item) => ({
    id: item.id || crypto.randomUUID(),
    user_id: item.user_id || userIdStr,
    created_at: item.created_at || now,
    updated_at: item.updated_at || now,
    ...(normTable === "support_tickets" ? { status: "Open" } : {}),
    ...item,
  }));

  if (
    normTable === "profiles" ||
    normTable === "profile_pictures" ||
    normTable === "user_preferences"
  ) {
    const rowData =
      normTable === "user_preferences"
        ? prepared.map((r) => normalizeUserPreferences(r))
        : prepared;
    saveTableRows(table, userIdStr, rowData);
    return Array.isArray(data) ? rowData : rowData[0];
  }

  const existing = getTableRows(table, userIdStr);
  const updated = [...prepared, ...existing];
  saveTableRows(table, userIdStr, updated);

  if (normTable === "friendships" || normTable === "friends") {
    for (const item of prepared) {
      const otherId =
        String(item.friend_id) === userIdStr
          ? String(item.user_id)
          : String(item.friend_id);
      if (otherId && otherId !== userIdStr) {
        const otherFilePath = getTableFilePath(table, otherId);
        if (otherFilePath) {
          const otherExisting = readJsonFile<any[]>(otherFilePath, []);
          const otherUpdated = [
            item,
            ...otherExisting.filter((x: any) => String(x.id) !== String(item.id)),
          ];
          saveTableRows(table, otherId, otherUpdated);
        }
      }
      if (item.status === "accepted") {
        try {
          syncFriendDms(userIdStr);
          if (otherId && otherId !== userIdStr) {
            syncFriendDms(otherId);
          }
        } catch {}
      }
    }
  }

  if (normTable === "blocks") {
    for (const item of prepared) {
      // SECURITY: only the caller can block as themselves. Ignore any
      // caller-supplied blocker_id/user_id mismatch, to stop forging a
      // victim's block record that deletes the victim's friendships.
      const blockerId = userIdStr;
      const blockedId = String(
        item.blocked_id || item.blocked_user_id || item.target_id || "",
      );
      if (blockerId && blockedId) {
        try {
          // Remove any friendship between blocker and blocked user
          deleteTable(
            "friendships",
            [],
            blockerId,
            [
              `and(user_id.eq.${blockerId},friend_id.eq.${blockedId})`,
              `and(user_id.eq.${blockedId},friend_id.eq.${blockerId})`,
            ],
          );
          syncFriendDms(blockerId);
          syncFriendDms(blockedId);
        } catch {}
      }
    }
  }

  // Broadcast real-time events for support tables
  if (_broadcast && REALTIME_TABLES.has(normTable)) {
    for (const item of prepared) {
      _broadcast({
        table: normTable,
        event: "INSERT",
        schema: "public",
        new: item,
        old: null,
        targetUserId: userIdStr,
      });
    }
  }

  return Array.isArray(data) ? prepared : prepared[0];
}

/**
 * Update records matching filters.
 */
export function updateTable(
  table: string,
  filters: DataFilter[] = [],
  data: any,
  userId?: string | number,
  orFilters: string[] = [],
): any {
  const normTable = table.toLowerCase();
  const now = new Date().toISOString();

  if (isGlobalTable(normTable)) {
    const existing = getTableRows(table);
    const matched: any[] = [];
    const updated = existing.map((row) => {
      const matchesAnd =
        filters.length === 0 || filters.every((f) => matchesFilter(row, f));
      const matchesOr =
        orFilters.length === 0 ||
        orFilters.every((orExpr) => matchesOrFilter(row, orExpr));
      if (matchesAnd && matchesOr) {
        const modified = { ...row, ...data, updated_at: now };
        matched.push(modified);
        return modified;
      }
      return row;
    });

    saveTableRows(table, undefined, updated);

    if (_broadcast && REALTIME_TABLES.has(normTable)) {
      for (const item of matched) {
        _broadcast({
          table: normTable,
          event: "UPDATE",
          schema: "public",
          new: item,
          old: null,
        });
      }
    }

    return matched;
  }

  if (userId !== undefined && userId !== null && String(userId).trim() !== "") {
    const userIdStr = String(userId);
    if (
      normTable === "profiles" ||
      normTable === "profile_pictures" ||
      normTable === "user_preferences"
    ) {
      const existing = getTableRows(table, userIdStr)[0] || {};
      const patchData =
        normTable === "user_preferences"
          ? normalizeUserPreferences(data || {})
          : data || {};
      if (normTable === "profiles") {
        const user = getUserById(userIdStr);
        if (user && user.username) {
          patchData.username = user.username;
        } else if (
          patchData.username &&
          patchData.username.toLowerCase() === "oxygen-low"
        ) {
          delete patchData.username;
        }
      }
      const updated = { ...existing, ...patchData, updated_at: now };
      saveTableRows(table, userIdStr, [updated]);
      return [updated];
    }

    const existing = getTableRows(table, userIdStr);
    const matched: any[] = [];
    const updated = existing.map((row) => {
      const matchesAnd =
        filters.length === 0 || filters.every((f) => matchesFilter(row, f));
      const matchesOr =
        orFilters.length === 0 ||
        orFilters.every((orExpr) => matchesOrFilter(row, orExpr));
      if (matchesAnd && matchesOr) {
        const modified = { ...row, ...data, updated_at: now };
        matched.push(modified);
        return modified;
      }
      return row;
    });

    saveTableRows(table, userIdStr, updated);

    if (normTable === "friendships" || normTable === "friends") {
      for (const item of matched) {
        const otherId =
          String(item.friend_id) === userIdStr
            ? String(item.user_id)
            : String(item.friend_id);
        if (otherId && otherId !== userIdStr) {
          const otherFilePath = getTableFilePath(table, otherId);
          if (otherFilePath) {
            const otherExisting = readJsonFile<any[]>(otherFilePath, []);
            const otherUpdated = otherExisting.map((r: any) => {
              if (String(r.id) === String(item.id)) {
                return { ...r, ...data, updated_at: now };
              }
              return r;
            });
            saveTableRows(table, otherId, otherUpdated);
          }
        }
        try {
          syncFriendDms(userIdStr);
          if (otherId && otherId !== userIdStr) {
            syncFriendDms(otherId);
          }
        } catch {}
      }
    }

    // Broadcast real-time events for support tables
    if (_broadcast && REALTIME_TABLES.has(normTable)) {
      for (const item of matched) {
        _broadcast({
          table: normTable,
          event: "UPDATE",
          schema: "public",
          new: item,
          old: null,
          targetUserId: userIdStr,
        });
      }
    }

    return matched;
  }

  // If no userId provided, update across all user directories (e.g. admin update)
  const userIds = getAllUserIds();
  const allMatched: any[] = [];
  for (const id of userIds) {
    const matched = updateTable(table, filters, data, id, orFilters);
    if (Array.isArray(matched) && matched.length > 0) {
      allMatched.push(...matched);
    }
  }
  return allMatched;
}

/**
 * Upsert records.
 */
export function upsertTable(
  table: string,
  data: any | any[],
  userId: string | number,
  onConflict: string = "id",
): any {
  const userIdStr = String(userId);
  const normTable = table.toLowerCase();
  const items = Array.isArray(data) ? data : [data];
  const now = new Date().toISOString();

  if (
    normTable === "profiles" ||
    normTable === "profile_pictures" ||
    normTable === "user_preferences"
  ) {
    const existing = getTableRows(table, userIdStr)[0] || {};
    const patchData =
      normTable === "user_preferences"
        ? normalizeUserPreferences(items[0] || {})
        : items[0] || {};
    if (normTable === "profiles") {
      const user = getUserById(userIdStr);
      if (user && user.username) {
        patchData.username = user.username;
      } else if (
        patchData.username &&
        patchData.username.toLowerCase() === "oxygen-low"
      ) {
        delete patchData.username;
      }
    }
    const updated = { ...existing, ...patchData, updated_at: now };
    saveTableRows(table, userIdStr, [updated]);
    return Array.isArray(data) ? [updated] : updated;
  }

  const existing = getTableRows(table, userIdStr);
  const result: any[] = [];

  const existingMap = new Map<string, any>(
    existing.map((r) => [String(r[onConflict]), r]),
  );

  for (const item of items) {
    const key = item[onConflict] ? String(item[onConflict]) : null;
    if (key && existingMap.has(key)) {
      const prev = existingMap.get(key);
      const merged = { ...prev, ...item, updated_at: now };
      existingMap.set(key, merged);
      result.push(merged);
    } else {
      const newItem = {
        id: item.id || crypto.randomUUID(),
        user_id: item.user_id || userIdStr,
        created_at: item.created_at || now,
        updated_at: item.updated_at || now,
        ...item,
      };
      existingMap.set(String(newItem[onConflict] || newItem.id), newItem);
      result.push(newItem);
    }
  }

  const allRows = Array.from(existingMap.values());
  saveTableRows(table, userIdStr, allRows);

  if (normTable === "friendships" || normTable === "friends") {
    for (const item of result) {
      const otherId =
        String(item.friend_id) === userIdStr
          ? String(item.user_id)
          : String(item.friend_id);
      if (otherId && otherId !== userIdStr) {
        const otherFilePath = getTableFilePath(table, otherId);
        if (otherFilePath) {
          const otherExisting = readJsonFile<any[]>(otherFilePath, []);
          const existingItem = otherExisting.find(
            (x: any) => String(x[onConflict]) === String(item[onConflict]),
          );
          let otherUpdated: any[];
          if (existingItem) {
            otherUpdated = otherExisting.map((x: any) =>
              String(x[onConflict]) === String(item[onConflict])
                ? { ...x, ...item, updated_at: now }
                : x,
            );
          } else {
            otherUpdated = [item, ...otherExisting];
          }
          saveTableRows(table, otherId, otherUpdated);
        }
      }
    }
  }

  return Array.isArray(data) ? result : result[0];
}

/**
 * Delete records matching filters.
 */
export function deleteTable(
  table: string,
  filters: DataFilter[] = [],
  userId?: string | number,
  orFilters: string[] = [],
): any {
  const normTable = table.toLowerCase();

  if (isGlobalTable(normTable)) {
    const existing = getTableRows(table);
    const matched: any[] = [];
    const remaining = existing.filter((row) => {
      const matchesAnd =
        filters.length === 0 || filters.every((f) => matchesFilter(row, f));
      const matchesOr =
        orFilters.length === 0 ||
        orFilters.every((orExpr) => matchesOrFilter(row, orExpr));
      if (matchesAnd && matchesOr) {
        matched.push(row);
        return false;
      }
      return true;
    });

    saveTableRows(table, undefined, remaining);

    if (_broadcast && REALTIME_TABLES.has(normTable)) {
      for (const item of matched) {
        _broadcast({
          table: normTable,
          event: "DELETE",
          schema: "public",
          new: null,
          old: item,
        });
      }
    }

    return matched;
  }

  if (userId !== undefined && userId !== null && String(userId).trim() !== "") {
    const userIdStr = String(userId);
    const existing = getTableRows(table, userIdStr);
    const matched: any[] = [];
    const remaining = existing.filter((row) => {
      const matchesAnd =
        filters.length === 0 || filters.every((f) => matchesFilter(row, f));
      const matchesOr =
        orFilters.length === 0 ||
        orFilters.every((orExpr) => matchesOrFilter(row, orExpr));
      if (matchesAnd && matchesOr) {
        matched.push(row);
        return false;
      }
      return true;
    });

    saveTableRows(table, userIdStr, remaining);

    if (normTable === "friendships" || normTable === "friends") {
      for (const item of matched) {
        const otherId =
          String(item.friend_id) === userIdStr
            ? String(item.user_id)
            : String(item.friend_id);
        if (otherId && otherId !== userIdStr) {
          const otherFilePath = getTableFilePath(table, otherId);
          if (otherFilePath) {
            const otherExisting = readJsonFile<any[]>(otherFilePath, []);
            const otherUpdated = otherExisting.filter(
              (r: any) => String(r.id) !== String(item.id),
            );
            saveTableRows(table, otherId, otherUpdated);
          }
        }
        try {
          syncFriendDms(userIdStr);
          if (otherId && otherId !== userIdStr) {
            syncFriendDms(otherId);
          }
        } catch {}
      }
    }

    if (normTable === "blocks") {
      for (const item of matched) {
        const blockerId = String(item.blocker_id || item.user_id || userIdStr);
        const blockedId = String(
          item.blocked_id || item.blocked_user_id || item.target_id || "",
        );
        if (blockerId && blockedId) {
          try {
            syncFriendDms(blockerId);
            syncFriendDms(blockedId);
          } catch {}
        }
      }
    }

    // Broadcast real-time DELETE events for support tables
    if (_broadcast && REALTIME_TABLES.has(normTable)) {
      for (const item of matched) {
        _broadcast({
          table: normTable,
          event: "DELETE",
          schema: "public",
          new: null,
          old: item,
          targetUserId: userIdStr,
        });
      }
    }

    if (normTable === "support_tickets" && matched.length > 0) {
      for (const t of matched) {
        if (t && t.id) {
          deleteTable(
            "support_messages",
            [{ field: "ticket_id", operator: "eq", value: t.id }],
            userIdStr,
          );
        }
      }
    }

    return matched;
  }

  // If no userId provided, delete across all user directories (e.g. admin delete)
  const userIds = getAllUserIds();
  const allMatched: any[] = [];
  for (const id of userIds) {
    const matched = deleteTable(table, filters, id, orFilters);
    if (Array.isArray(matched) && matched.length > 0) {
      allMatched.push(...matched);
    }
  }
  return allMatched;
}

/**
 * Permanently cleans up closed support tickets (and their messages) that have been closed for more than 3 days.
 */
export function cleanupExpiredClosedTickets(
  maxAgeMs: number = 3 * 24 * 60 * 60 * 1000,
): number {
  const userIds = getAllUserIds();
  const now = Date.now();
  let totalCleaned = 0;

  for (const userId of userIds) {
    const ticketsPath = path.join(DATA_DIR, userId, "support", "tickets.json");
    if (!fs.existsSync(ticketsPath)) continue;
    const tickets = readJsonFile<any[]>(ticketsPath, []);
    if (!Array.isArray(tickets) || tickets.length === 0) continue;

    const expiredTicketIds = new Set<string>();
    const activeTickets = tickets.filter((t) => {
      if (t.status === "Closed") {
        const closedTimestamp = t.closed_at
          ? new Date(t.closed_at).getTime()
          : t.updated_at
            ? new Date(t.updated_at).getTime()
            : t.created_at
              ? new Date(t.created_at).getTime()
              : 0;

        if (closedTimestamp > 0 && now - closedTimestamp >= maxAgeMs) {
          if (t.id) expiredTicketIds.add(String(t.id));
          return false;
        }
      }
      return true;
    });

    if (expiredTicketIds.size > 0) {
      writeJsonFile(ticketsPath, activeTickets);
      totalCleaned += expiredTicketIds.size;

      // Clean up messages for the expired tickets
      const messagesPath = path.join(
        DATA_DIR,
        userId,
        "support",
        "messages.json",
      );
      if (fs.existsSync(messagesPath)) {
        const messages = readJsonFile<any[]>(messagesPath, []);
        if (Array.isArray(messages)) {
          const remainingMessages = messages.filter(
            (m) => !expiredTicketIds.has(String(m.ticket_id)),
          );
          writeJsonFile(messagesPath, remainingMessages);
        }
      }
    }
  }

  return totalCleaned;
}


/**
 * Prunes expired auto-sync game snapshots across a specific user or all users.
 * Permanent manual snapshots (is_manual: true or expires_at: null) are never pruned.
 */
export function pruneExpiredGameSnapshots(userId?: string | number): {
  prunedCount: number;
  freedBytes: number;
} {
  const targetUserIds =
    userId !== undefined && userId !== null && String(userId).trim() !== ""
      ? [String(userId)]
      : getAllUserIds();

  const nowMs = Date.now();
  let prunedCount = 0;
  let freedBytes = 0;

  for (const uid of targetUserIds) {
    const snapshots = getTableRows("game_snapshots", uid) as GameSnapshotRecord[];
    if (!snapshots || snapshots.length === 0) continue;

    const activeSnapshots: GameSnapshotRecord[] = [];
    let modified = false;

    for (const snap of snapshots) {
      // Manual snapshots are permanent and never expire
      if (snap.is_manual || !snap.expires_at) {
        activeSnapshots.push(snap);
        continue;
      }

      const expMs = new Date(snap.expires_at).getTime();
      if (!isNaN(expMs) && expMs <= nowMs) {
        prunedCount++;
        freedBytes += Number(snap.file_size) || 0;
        modified = true;

        // Clean up physical file if present
        if (snap.storage_path) {
          try {
            const storageRoot = path.resolve(process.cwd(), "uploads", "Storage");
            const userUploadsBase = path.resolve(storageRoot, String(uid));
            const baseRel = path.relative(storageRoot, userUploadsBase);
            const baseInsideRoot =
              baseRel !== "" &&
              baseRel !== ".." &&
              !baseRel.startsWith(`..${path.sep}`) &&
              !path.isAbsolute(baseRel);
            const absPath = path.resolve(
              process.cwd(),
              "uploads",
              snap.storage_path,
            );
            const rel = path.relative(userUploadsBase, absPath);
            if (
              baseInsideRoot &&
              rel !== "" &&
              !rel.startsWith("..") &&
              !path.isAbsolute(rel) &&
              fs.existsSync(absPath) &&
              fs.statSync(absPath).isFile()
            ) {
              fs.unlinkSync(absPath);
            }
          } catch (err) {
            console.error("Failed to delete expired snapshot file:", err);
          }
        }
        continue;
      }

      activeSnapshots.push(snap);
    }

    if (modified) {
      saveTableRows("game_snapshots", uid, activeSnapshots);
    }
  }

  return { prunedCount, freedBytes };
}

/**
 * RPC Function handlers.
 */
export function callRpc(name: string, param2?: any, param3?: any): any {
  let args: any = {};
  let userId: string | undefined = undefined;

  if (typeof param2 === "string" || typeof param2 === "number") {
    userId = String(param2);
    args =
      typeof param3 === "object" && param3 !== null ? param3 : (param3 ?? {});
  } else if (typeof param3 === "string" || typeof param3 === "number") {
    userId = String(param3);
    args =
      typeof param2 === "object" && param2 !== null ? param2 : (param2 ?? {});
  } else {
    if (param2 && typeof param2 === "object") {
      args = param2;
    } else if (param3 && typeof param3 === "object") {
      args = param3;
    }
  }

  switch (name) {
    case "upsert_user_preferences": {
      if (!userId) throw new Error("Unauthorized");
      const normalized = normalizeUserPreferences(args);
      return upsertTable("user_preferences", normalized, userId, "user_id");
    }
    case "get_my_friendships": {
      if (!userId) return [];
      const friends = getTableRows("friendships", userId);
      return friends.map((f) => {
        const friendId =
          String(f.friend_id) === String(userId) ? f.user_id : f.friend_id;
        const prof = getProfileByUserId(friendId);
        return {
          ...f,
          profile: prof,
        };
      });
    }
    case "get_my_follows": {
      if (!userId) return [];
      const follows = getTableRows("follows", userId);
      return follows.map((f) => {
        const targetId = f.following_id;
        const prof = getProfileByUserId(targetId);
        return {
          ...f,
          profile: prof,
        };
      });
    }
    case "get_my_followers": {
      if (!userId) return [];
      const userIds = getAllUserIds();
      const followers: any[] = [];
      const userIdStr = String(userId);
      for (const id of userIds) {
        const userFollows = getTableRows("follows", id);
        for (const f of userFollows) {
          if (String(f.following_id) === userIdStr) {
            const prof = getProfileByUserId(f.follower_id || id);
            followers.push({
              ...f,
              profile: prof,
            });
          }
        }
      }
      return followers;
    }
    case "get_my_blocks": {
      if (!userId) return [];
      return getTableRows("blocks", userId);
    }
    case "sync_user_games": {
      if (!userId) return { success: false, error: "Unauthorized" };
      const incomingGames: any[] =
        args?.games ??
        args?.p_games ??
        args?.user_games ??
        (Array.isArray(args) ? args : []);

      const now = new Date().toISOString();
      const existingGames = getTableRows(
        "user_games",
        userId,
      ) as UserGameRecord[];
      const existingPlaytimes = getTableRows(
        "user_playtime",
        userId,
      ) as UserPlaytimeRecord[];

      const playtimeMap = new Map<string, UserPlaytimeRecord>();
      for (const pt of existingPlaytimes) {
        if (pt.game_id) playtimeMap.set(pt.game_id, pt);
      }

      const existingMap = new Map<string, UserGameRecord>();
      for (const g of existingGames) {
        const key = g.game_id || g.id;
        if (key) existingMap.set(key, g);
      }

      for (const item of incomingGames) {
        const gameId = item.game_id || item.id || crypto.randomUUID();
        const existing =
          existingMap.get(gameId) ||
          (item.id ? existingMap.get(item.id) : undefined);
        const ptRecord = playtimeMap.get(gameId);

        const isCustom = Boolean(
          item.is_custom ?? existing?.is_custom ?? item.platform === "custom",
        );
        const playtimeSeconds = Math.max(
          Number(item.playtime_seconds) || 0,
          Number(existing?.playtime_seconds) || 0,
          Number(ptRecord?.total_seconds) || 0,
        );

        let lastPlayedAt =
          item.last_played_at ||
          existing?.last_played_at ||
          ptRecord?.last_played_at ||
          null;
        if (item.last_played_at && existing?.last_played_at) {
          lastPlayedAt =
            new Date(item.last_played_at).getTime() >=
            new Date(existing.last_played_at).getTime()
              ? item.last_played_at
              : existing.last_played_at;
        }

        const mergedRecord: UserGameRecord = {
          id: existing?.id || item.id || gameId,
          user_id: userId,
          game_id: gameId,
          title: item.title ?? existing?.title ?? "",
          platform:
            item.platform ??
            existing?.platform ??
            (isCustom ? "custom" : "unknown"),
          executable_path:
            item.executable_path ?? existing?.executable_path ?? undefined,
          launch_url: item.launch_url ?? existing?.launch_url ?? undefined,
          install_path:
            item.install_path ?? existing?.install_path ?? undefined,
          icon_url: item.icon_url ?? existing?.icon_url ?? undefined,
          banner_url: item.banner_url ?? existing?.banner_url ?? undefined,
          is_custom: isCustom,
          playtime_seconds: playtimeSeconds,
          last_played_at: lastPlayedAt,
          created_at: existing?.created_at || item.created_at || now,
          updated_at: now,
          ...(item.metadata ? { metadata: item.metadata } : {}),
        };

        existingMap.set(gameId, mergedRecord);
      }

      const allMergedGames = Array.from(existingMap.values());
      if (
        typeof userId === "string" &&
        (userId.includes("..") || userId.startsWith("/"))
      ) {
        return { success: false, error: "Invalid request" };
      }
      saveTableRows("user_games", userId, allMergedGames);
      return {
        success: true,
        count: allMergedGames.length,
        games: allMergedGames,
      };
    }
    case "add_custom_game": {
      if (!userId) return { success: false, error: "Unauthorized" };
      const now = new Date().toISOString();
      const title = String(args?.title ?? args?.p_title ?? "").trim();
      const executablePath = String(
        args?.executable_path ?? args?.p_executable_path ?? "",
      ).trim();
      const launchUrl = args?.launch_url ?? args?.p_launch_url ?? "";
      const iconUrl = args?.icon_url ?? args?.p_icon_url ?? "";
      const bannerUrl = args?.banner_url ?? args?.p_banner_url ?? "";
      const installPath =
        args?.install_path ??
        args?.p_install_path ??
        (executablePath ? path.dirname(executablePath) : "");
      const customId =
        args?.id ??
        args?.p_id ??
        args?.game_id ??
        args?.p_game_id ??
        `custom_${crypto.randomUUID()}`;

      if (
        userId.includes("..") ||
        path.win32.isAbsolute(userId) ||
        path.posix.isAbsolute(userId)
      ) {
        return { success: false, error: "Invalid input" };
      }
      const existingGames = getTableRows(
        "user_games",
        userId,
      ) as UserGameRecord[];
      const existingIndex = existingGames.findIndex(
        (g) =>
          g.id === customId ||
          g.game_id === customId ||
          (title &&
            g.title.toLowerCase() === title.toLowerCase() &&
            g.is_custom),
      );

      let gameRecord: UserGameRecord;
      if (existingIndex >= 0) {
        const prev = existingGames[existingIndex];
        gameRecord = {
          ...prev,
          title: title || prev.title,
          platform: "custom",
          is_custom: true,
          executable_path: executablePath || prev.executable_path,
          launch_url: launchUrl || prev.launch_url,
          install_path: installPath || prev.install_path,
          icon_url: iconUrl || prev.icon_url,
          banner_url: bannerUrl || prev.banner_url,
          updated_at: now,
        };
        existingGames[existingIndex] = gameRecord;
      } else {
        gameRecord = {
          id: customId,
          user_id: userId,
          game_id: customId,
          title: title || "Custom Game",
          platform: "custom",
          executable_path: executablePath || undefined,
          launch_url: launchUrl || undefined,
          install_path: installPath || undefined,
          icon_url: iconUrl || undefined,
          banner_url: bannerUrl || undefined,
          is_custom: true,
          playtime_seconds: Number(
            args?.playtime_seconds ?? args?.p_playtime_seconds ?? 0,
          ),
          last_played_at: null,
          created_at: now,
          updated_at: now,
        };
        existingGames.push(gameRecord);
      }

      saveTableRows("user_games", userId, existingGames);
      return {
        success: true,
        game: gameRecord,
        ...gameRecord,
      };
    }
    case "log_playtime": {
      if (!userId) return { success: false, error: "Unauthorized" };
      const gameId = String(
        args?.game_id ?? args?.p_game_id ?? args?.id ?? "",
      ).trim();
      if (!gameId) return { success: false, error: "Missing game_id" };

      const durationSeconds = Math.max(
        0,
        Number(
          args?.duration_seconds ??
            args?.p_duration_seconds ??
            args?.seconds ??
            args?.playtime_seconds ??
            0,
        ),
      );
      const gameTitle = args?.game_title ?? args?.p_game_title ?? args?.title;
      const platform = args?.platform ?? args?.p_platform;
      const now = new Date().toISOString();
      const lastPlayedAt =
        args?.last_played_at ?? args?.p_last_played_at ?? now;

      // 1. Update user_playtime table
      const playtimes = getTableRows(
        "user_playtime",
        userId,
      ) as UserPlaytimeRecord[];
      const ptIndex = playtimes.findIndex((p) => p.game_id === gameId);
      let totalSeconds = durationSeconds;
      let ptRecord: UserPlaytimeRecord;

      if (ptIndex >= 0) {
        ptRecord = playtimes[ptIndex];
        ptRecord.total_seconds =
          (Number(ptRecord.total_seconds) || 0) + durationSeconds;
        ptRecord.last_played_at = lastPlayedAt;
        ptRecord.updated_at = now;
        if (gameTitle && !ptRecord.game_title) ptRecord.game_title = gameTitle;
        if (platform && !ptRecord.platform) ptRecord.platform = platform;
        totalSeconds = ptRecord.total_seconds;
      } else {
        ptRecord = {
          id: crypto.randomUUID(),
          user_id: userId,
          game_id: gameId,
          game_title: gameTitle || gameId,
          platform: platform || "unknown",
          total_seconds: durationSeconds,
          last_played_at: lastPlayedAt,
          created_at: now,
          updated_at: now,
        };
        playtimes.push(ptRecord);
      }
      saveTableRows("user_playtime", userId, playtimes);

      // 2. Update user_games table
      const games = getTableRows("user_games", userId) as UserGameRecord[];
      const gIndex = games.findIndex(
        (g) => g.game_id === gameId || g.id === gameId,
      );
      if (gIndex >= 0) {
        games[gIndex].playtime_seconds =
          (Number(games[gIndex].playtime_seconds) || 0) + durationSeconds;
        games[gIndex].last_played_at = lastPlayedAt;
        games[gIndex].updated_at = now;
        saveTableRows("user_games", userId, games);
      } else {
        const newGame: UserGameRecord = {
          id: gameId,
          user_id: userId,
          game_id: gameId,
          title: gameTitle || gameId,
          platform: platform || "unknown",
          is_custom: platform === "custom",
          playtime_seconds: durationSeconds,
          last_played_at: lastPlayedAt,
          created_at: now,
          updated_at: now,
        };
        games.push(newGame);
        saveTableRows("user_games", userId, games);
      }

      return {
        success: true,
        game_id: gameId,
        duration_logged: durationSeconds,
        total_seconds: totalSeconds,
        playtime_seconds: totalSeconds,
        last_played_at: lastPlayedAt,
      };
    }
    case "get_user_playtime": {
      if (!userId) {
        return {
          success: false,
          total_seconds: 0,
          playtime_seconds: 0,
          games: {},
          playtime: {},
        };
      }
      const targetGameId = args?.game_id ?? args?.p_game_id ?? args?.id;

      const playtimes = getTableRows(
        "user_playtime",
        userId,
      ) as UserPlaytimeRecord[];
      const games = getTableRows("user_games", userId) as UserGameRecord[];

      const playtimeMap: Record<string, number> = {};
      for (const pt of playtimes) {
        if (pt.game_id) {
          playtimeMap[pt.game_id] = Number(pt.total_seconds) || 0;
        }
      }
      for (const g of games) {
        const key = g.game_id || g.id;
        if (key) {
          playtimeMap[key] = Math.max(
            playtimeMap[key] || 0,
            Number(g.playtime_seconds) || 0,
          );
        }
      }

      if (targetGameId) {
        const seconds = playtimeMap[targetGameId] || 0;
        return {
          success: true,
          game_id: targetGameId,
          total_seconds: seconds,
          playtime_seconds: seconds,
        };
      }

      return {
        success: true,
        games: playtimeMap,
        playtime: playtimeMap,
      };
    }
    case "set_game_presence": {
      if (!userId) return { success: false, error: "Unauthorized" };
      const isPlaying = Boolean(
        args?.is_playing ?? args?.p_is_playing ?? false,
      );
      const gameId = isPlaying
        ? (args?.game_id ?? args?.p_game_id ?? null)
        : null;
      const gameTitle = isPlaying
        ? (args?.game_title ?? args?.p_game_title ?? null)
        : null;
      const platform = isPlaying
        ? (args?.platform ?? args?.p_platform ?? null)
        : null;
      const now = new Date().toISOString();
      const startedAt = isPlaying
        ? (args?.started_at ?? args?.p_started_at ?? now)
        : null;

      const presenceRecord: UserPresenceRecord = {
        id: userId,
        user_id: userId,
        game_id: gameId,
        game_title: gameTitle,
        platform: platform,
        is_playing: isPlaying,
        started_at: startedAt,
        updated_at: now,
      };

      saveTableRows("user_presence", userId, [presenceRecord]);
      return {
        success: true,
        presence: presenceRecord,
        ...presenceRecord,
      };
    }
    case "get_game_friends": {
      if (!userId) return [];
      const targetGameId = args?.game_id ?? args?.p_game_id;
      let targetGameTitle = (args?.game_title ?? args?.p_game_title ?? "")
        .trim()
        .toLowerCase();

      // If no game title was provided, but targetGameId is provided, attempt to infer title from caller's games/playtime
      if (!targetGameTitle && targetGameId) {
        const callerGames = getTableRows(
          "user_games",
          userId,
        ) as UserGameRecord[];
        const callerGame = callerGames.find(
          (g) => g.game_id === targetGameId || g.id === targetGameId,
        );
        if (callerGame && callerGame.title) {
          targetGameTitle = callerGame.title.trim().toLowerCase();
        }
        if (!targetGameTitle) {
          const callerPlaytimes = getTableRows(
            "user_playtime",
            userId,
          ) as UserPlaytimeRecord[];
          const callerPt = callerPlaytimes.find(
            (p) => p.game_id === targetGameId,
          );
          if (callerPt && callerPt.game_title) {
            targetGameTitle = callerPt.game_title.trim().toLowerCase();
          }
        }
      }

      const friendIds = getAcceptedFriendIds(userId);
      const results: any[] = [];
      const THREE_MINUTES_MS = 3 * 60 * 1000;
      const nowMs = Date.now();

      const PLATFORM_PREFIX_REGEX = /^(steam_|epic_|gog_|ea_|xbox_|ubisoft_)/i;
      const cleanTargetGameId = targetGameId
        ? String(targetGameId).replace(PLATFORM_PREFIX_REGEX, "")
        : "";

      for (const friendId of friendIds) {
        const pref = readJsonFile<UserPreferencesRecord>(
          path.join(DATA_DIR, friendId, "preferences.json"),
          {} as any,
        );
        if (pref.share_game_activity === false) {
          continue;
        }

        const friendGames = readJsonFile<UserGameRecord[]>(
          path.join(DATA_DIR, friendId, "games", "games.json"),
          [],
        );
        const friendPlaytimes = readJsonFile<UserPlaytimeRecord[]>(
          path.join(DATA_DIR, friendId, "games", "playtime.json"),
          [],
        );
        const friendPresenceList = readJsonFile<UserPresenceRecord[]>(
          path.join(DATA_DIR, friendId, "games", "presence.json"),
          [],
        );
        const presenceRecord = Array.isArray(friendPresenceList)
          ? friendPresenceList[0]
          : friendPresenceList;

        let matchingGame;
        if (targetGameId) {
          const gamesById = new Map<string, UserGameRecord>();
          for (const g of friendGames) {
            if (g.game_id) gamesById.set(g.game_id, g);
            if (g.id) gamesById.set(g.id, g);
          }
          matchingGame = gamesById.get(targetGameId);

          if (!matchingGame && cleanTargetGameId) {
            const gamesByCleanId = new Map<string, UserGameRecord>();
            for (const g of friendGames) {
              const cleanGame = String(g.game_id || g.id).replace(
                PLATFORM_PREFIX_REGEX,
                "",
              );
              if (cleanGame) gamesByCleanId.set(cleanGame, g);
            }
            matchingGame = gamesByCleanId.get(cleanTargetGameId);
          }
        }

        if (!matchingGame && targetGameTitle) {
          const gamesByTitle = new Map<string, UserGameRecord>();
          for (const g of friendGames) {
            if (g.title) gamesByTitle.set(g.title.toLowerCase(), g);
          }
          matchingGame = gamesByTitle.get(targetGameTitle);
        }

        let matchingPlaytime;
        if (targetGameId) {
          const playtimesById = new Map<string, UserPlaytimeRecord>();
          for (const p of friendPlaytimes) {
            if (p.game_id) playtimesById.set(p.game_id, p);
          }
          matchingPlaytime = playtimesById.get(targetGameId);

          if (!matchingPlaytime && cleanTargetGameId) {
            const playtimesByCleanId = new Map<string, UserPlaytimeRecord>();
            for (const p of friendPlaytimes) {
              if (p.game_id) {
                const cleanPt = String(p.game_id).replace(
                  PLATFORM_PREFIX_REGEX,
                  "",
                );
                if (cleanPt) playtimesByCleanId.set(cleanPt, p);
              }
            }
            matchingPlaytime = playtimesByCleanId.get(cleanTargetGameId);
          }
        }

        if (!matchingPlaytime && targetGameTitle) {
          const playtimesByTitle = new Map<string, UserPlaytimeRecord>();
          for (const p of friendPlaytimes) {
            if (p.game_title)
              playtimesByTitle.set(p.game_title.toLowerCase(), p);
          }
          matchingPlaytime = playtimesByTitle.get(targetGameTitle);
        }

        let isPlaying = false;
        let isPlayingThisGame = false;
        if (presenceRecord && presenceRecord.is_playing) {
          const updatedAtMs = new Date(presenceRecord.updated_at).getTime();
          if (!isNaN(updatedAtMs) && nowMs - updatedAtMs <= THREE_MINUTES_MS) {
            isPlaying = true;
            const presGameId = String(presenceRecord.game_id || "");
            const presGameTitle = String(presenceRecord.game_title || "")
              .trim()
              .toLowerCase();
            const cleanPres = presGameId.replace(
              /^(steam_|epic_|gog_|ea_|xbox_|ubisoft_)/i,
              "",
            );
            const cleanTarget = targetGameId
              ? String(targetGameId).replace(
                  /^(steam_|epic_|gog_|ea_|xbox_|ubisoft_)/i,
                  "",
                )
              : "";

            if (!targetGameId && !targetGameTitle) {
              isPlayingThisGame = true;
            } else if (
              (targetGameId &&
                (presGameId === targetGameId ||
                  (cleanTarget && cleanTarget === cleanPres))) ||
              (targetGameTitle && presGameTitle === targetGameTitle) ||
              (matchingGame &&
                matchingGame.game_id &&
                presGameId === matchingGame.game_id) ||
              (matchingGame &&
                matchingGame.title &&
                presGameTitle === matchingGame.title.toLowerCase()) ||
              (matchingPlaytime &&
                matchingPlaytime.game_id &&
                presGameId === matchingPlaytime.game_id) ||
              (matchingPlaytime &&
                matchingPlaytime.game_title &&
                presGameTitle === matchingPlaytime.game_title.toLowerCase())
            ) {
              isPlayingThisGame = true;
            }
          }
        }

        if (
          (targetGameId || targetGameTitle) &&
          !matchingGame &&
          !matchingPlaytime &&
          !isPlayingThisGame
        ) {
          continue;
        }

        const playtimeSeconds = Math.max(
          Number(matchingGame?.playtime_seconds) || 0,
          Number(matchingPlaytime?.total_seconds) || 0,
        );
        const lastPlayedAt =
          matchingGame?.last_played_at ||
          matchingPlaytime?.last_played_at ||
          null;

        const profile = getProfileByUserId(friendId);

        results.push({
          user_id: friendId,
          friend_id: friendId,
          username: profile?.username || "Unknown",
          display_name: profile?.display_name || profile?.username || "Unknown",
          avatar_url: profile?.avatar_url || null,
          profile: profile,
          game_id:
            matchingGame?.game_id ||
            matchingPlaytime?.game_id ||
            presenceRecord?.game_id ||
            targetGameId ||
            null,
          game_title:
            matchingGame?.title ||
            matchingPlaytime?.game_title ||
            presenceRecord?.game_title ||
            targetGameTitle ||
            null,
          playtime_seconds: playtimeSeconds,
          last_played_at: lastPlayedAt,
          is_playing: isPlayingThisGame,
          is_online: isPlaying,
          current_presence: isPlaying ? presenceRecord : null,
        });
      }

      return results;
    }
    case "get_all_friends_presence":
    case "get_friends_game_activity": {
      if (!userId) return [];
      const friendIds = getAcceptedFriendIds(userId);
      const activities: any[] = [];
      const THREE_MINUTES_MS = 3 * 60 * 1000;
      const nowMs = Date.now();

      for (const friendId of friendIds) {
        const friendPref = readJsonFile<UserPreferencesRecord>(
          path.join(DATA_DIR, friendId, "preferences.json"),
          {} as any,
        );
        if (friendPref.share_game_activity === false) {
          continue;
        }

        const profile = getProfileByUserId(friendId);
        const friendPresenceList = readJsonFile<UserPresenceRecord[]>(
          path.join(DATA_DIR, friendId, "games", "presence.json"),
          [],
        );
        const presenceRecord = Array.isArray(friendPresenceList)
          ? friendPresenceList[0]
          : friendPresenceList;

        let isPlaying = false;
        if (presenceRecord && presenceRecord.is_playing) {
          const updatedAtMs = new Date(presenceRecord.updated_at).getTime();
          if (!isNaN(updatedAtMs) && nowMs - updatedAtMs <= THREE_MINUTES_MS) {
            isPlaying = true;
          }
        }

        const friendGames = readJsonFile<UserGameRecord[]>(
          path.join(DATA_DIR, friendId, "games", "games.json"),
          [],
        );
        const friendPlaytimes = readJsonFile<UserPlaytimeRecord[]>(
          path.join(DATA_DIR, friendId, "games", "playtime.json"),
          [],
        );

        // Find last played game
        let lastPlayedGame: string | null = null;
        let latestTime = 0;
        for (const g of friendGames) {
          if (g.last_played_at) {
            const t = new Date(g.last_played_at).getTime();
            if (t > latestTime) {
              latestTime = t;
              lastPlayedGame = g.title;
            }
          }
        }
        for (const pt of friendPlaytimes) {
          if (pt.last_played_at) {
            const t = new Date(pt.last_played_at).getTime();
            if (t > latestTime) {
              latestTime = t;
              lastPlayedGame = pt.game_title || pt.game_id;
            }
          }
        }

        activities.push({
          user_id: friendId,
          friend_id: friendId,
          username: profile?.username || "Unknown",
          display_name: profile?.display_name || profile?.username || "Unknown",
          avatar_url: profile?.avatar_url || null,
          profile: profile,
          is_playing: isPlaying,
          is_online: isPlaying,
          current_game:
            isPlaying && presenceRecord
              ? {
                  game_id: presenceRecord.game_id,
                  game_title: presenceRecord.game_title,
                  platform: presenceRecord.platform,
                  started_at: presenceRecord.started_at,
                }
              : null,
          current_game_id: isPlaying ? presenceRecord?.game_id : null,
          platform: isPlaying ? presenceRecord?.platform : null,
          last_played_game: lastPlayedGame,
          presence: isPlaying ? presenceRecord : null,
          total_games_count: friendGames.length,
        });
      }

      return activities;
    }

    // -----------------------------------------------------------------------
    // Game Cloud Sync, Snapshots, and Conflict RPCs
    // -----------------------------------------------------------------------
    case "get_game_sync_configs": {
      if (!userId) return { success: false, error: "Unauthorized" };
      const gameId = args?.game_id ?? args?.p_game_id ?? args?.id;
      const configs = getTableRows("game_sync_configs", userId) as GameSyncConfigRecord[];
      if (gameId) {
        const found = configs.find((c) => c.game_id === gameId || c.id === gameId);
        return { success: true, config: found || null };
      }
      return { success: true, configs };
    }

    case "upsert_game_sync_config": {
      if (!userId) return { success: false, error: "Unauthorized" };
      const gameId = String(args?.game_id ?? args?.p_game_id ?? args?.id ?? "").trim();
      if (!gameId) return { success: false, error: "game_id is required" };
      if (
        gameId.includes("..") ||
        path.win32.isAbsolute(gameId) ||
        path.posix.isAbsolute(gameId)
      ) {
        return { success: false, error: "Invalid game_id" };
      }

      const now = new Date().toISOString();
      const configs = getTableRows("game_sync_configs", userId) as GameSyncConfigRecord[];
      const existingIdx = configs.findIndex((c) => c.game_id === gameId || c.id === gameId);

      let updatedRecord: GameSyncConfigRecord;
      if (existingIdx >= 0) {
        const prev = configs[existingIdx];
        updatedRecord = {
          ...prev,
          enabled: typeof args.enabled === "boolean" ? args.enabled : prev.enabled,
          categories: args.categories
            ? { ...(prev.categories || {}), ...args.categories }
            : prev.categories,
          custom_paths: args.custom_paths
            ? { ...(prev.custom_paths || {}), ...args.custom_paths }
            : prev.custom_paths,
          last_synced_at: args.last_synced_at !== undefined ? args.last_synced_at : prev.last_synced_at,
          sync_status: args.sync_status ?? prev.sync_status ?? "idle",
          updated_at: now,
        };
        configs[existingIdx] = updatedRecord;
      } else {
        updatedRecord = {
          id: gameId,
          user_id: userId,
          game_id: gameId,
          enabled: typeof args.enabled === "boolean" ? args.enabled : true,
          categories: args.categories || {},
          custom_paths: args.custom_paths || {},
          last_synced_at: args.last_synced_at || null,
          sync_status: args.sync_status || "idle",
          created_at: now,
          updated_at: now,
        };
        configs.push(updatedRecord);
      }

      saveTableRows("game_sync_configs", userId, configs);
      return { success: true, config: updatedRecord };
    }

    case "get_game_snapshots": {
      if (!userId) return { success: false, error: "Unauthorized", snapshots: [] };
      const includeExpired = Boolean(args?.include_expired);
      if (!includeExpired) {
        pruneExpiredGameSnapshots(userId);
      }

      const gameId = args?.game_id ?? args?.p_game_id;
      const category = args?.category ?? args?.p_category;
      const includeArchived = Boolean(args?.include_archived);

      let snapshots = getTableRows("game_snapshots", userId) as GameSnapshotRecord[];

      if (gameId) {
        snapshots = snapshots.filter((s) => s.game_id === gameId);
      }
      if (category) {
        snapshots = snapshots.filter((s) => s.category === category);
      }
      if (!includeArchived) {
        snapshots = snapshots.filter((s) => !s.is_archived);
      }

      snapshots.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      return { success: true, count: snapshots.length, snapshots };
    }

    case "create_game_snapshot": {
      if (!userId) return { success: false, error: "Unauthorized" };
      const gameId = String(args?.game_id ?? args?.p_game_id ?? "").trim();
      const category = String(args?.category ?? args?.p_category ?? "").trim();
      if (!gameId || !category) {
        return { success: false, error: "game_id and category are required" };
      }

      if (
        gameId.includes("..") ||
        path.win32.isAbsolute(gameId) ||
        path.posix.isAbsolute(gameId)
      ) {
        return { success: false, error: "Invalid game_id" };
      }

      if (!VALID_GAME_DATA_CATEGORIES.includes(category as GameDataCategory)) {
        return { success: false, error: "Invalid category" };
      }

      let validatedStoragePath: string | undefined = undefined;
      if (args?.storage_path !== undefined && args?.storage_path !== null) {
        const sp = String(args.storage_path).trim();
        if (sp) {
          if (
            sp.includes("..") ||
            path.win32.isAbsolute(sp) ||
            path.posix.isAbsolute(sp)
          ) {
            return {
              success: false,
              error: "Invalid storage_path: path traversal detected",
            };
          }
          const userStorageBase = path.resolve(
            process.cwd(),
            "uploads",
            "Storage",
            String(userId),
          );
          const resolvedPath = path.resolve(process.cwd(), "uploads", sp);
          const rel = path.relative(userStorageBase, resolvedPath);
          if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
            return {
              success: false,
              error: "Invalid storage_path: path traversal detected",
            };
          }
          validatedStoragePath = sp;
        }
      }

      const isManual = Boolean(args?.is_manual);
      const now = new Date().toISOString();
      let expiresAt: string | null = null;

      if (isManual) {
        expiresAt = null;
      } else if (args?.expires_at) {
        expiresAt = args.expires_at;
      } else if (category === "mod_lists") {
        // 24-hour expiration for auto-synced mod lists
        const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
        expiresAt = new Date(Date.now() + TWENTY_FOUR_HOURS_MS).toISOString();
      }

      const defaultName = isManual
        ? `Manual Snapshot ${now.replace(/T/, " ").slice(0, 19)}`
        : `Auto-sync ${now.replace(/T/, " ").slice(0, 19)}`;

      const snapshot: GameSnapshotRecord = {
        id: args?.id || crypto.randomUUID(),
        user_id: userId,
        game_id: gameId,
        category: category as GameDataCategory,
        name: (args?.name || defaultName).trim(),
        is_manual: isManual,
        expires_at: expiresAt,
        storage_path: validatedStoragePath,
        content_hash: String(args?.content_hash || "").trim(),
        file_size: Number(args?.file_size) || 0,
        item_count: Number(args?.item_count) || 1,
        summary: args?.summary || {},
        is_archived: Boolean(args?.is_archived),
        archive_reason: args?.archive_reason || undefined,
        created_at: now,
        updated_at: now,
      };

      const snapshots = getTableRows("game_snapshots", userId) as GameSnapshotRecord[];
      snapshots.push(snapshot);
      saveTableRows("game_snapshots", userId, snapshots);

      // Update last_synced_at on game_sync_configs if present
      const configs = getTableRows("game_sync_configs", userId) as GameSyncConfigRecord[];
      const cfg = configs.find((c) => c.game_id === gameId);
      if (cfg) {
        cfg.last_synced_at = now;
        cfg.sync_status = "idle";
        cfg.updated_at = now;
        saveTableRows("game_sync_configs", userId, configs);
      }

      return { success: true, snapshot };
    }

    case "restore_game_snapshot": {
      if (!userId) return { success: false, error: "Unauthorized" };
      const snapshotId = String(args?.snapshot_id ?? args?.id ?? args?.p_snapshot_id ?? "").trim();
      if (!snapshotId) return { success: false, error: "snapshot_id is required" };

      const snapshots = getTableRows("game_snapshots", userId) as GameSnapshotRecord[];
      const snap = snapshots.find((s) => s.id === snapshotId);
      if (!snap) return { success: false, error: "Snapshot not found" };

      return {
        success: true,
        snapshot: snap,
        restore_target: {
          game_id: snap.game_id,
          category: snap.category,
          content_hash: snap.content_hash,
          file_size: snap.file_size,
          item_count: snap.item_count,
          storage_path: snap.storage_path,
          summary: snap.summary,
        },
      };
    }

    case "delete_game_snapshot": {
      if (!userId) return { success: false, error: "Unauthorized" };
      const snapshotId = String(args?.snapshot_id ?? args?.id ?? args?.p_snapshot_id ?? "").trim();
      if (!snapshotId) return { success: false, error: "snapshot_id is required" };

      const snapshots = getTableRows("game_snapshots", userId) as GameSnapshotRecord[];
      const idx = snapshots.findIndex((s) => s.id === snapshotId);
      if (idx === -1) return { success: false, error: "Snapshot not found" };

      const [removed] = snapshots.splice(idx, 1);
      saveTableRows("game_snapshots", userId, snapshots);

      if (removed.storage_path) {
        try {
          const userStorageBase = path.resolve(
            process.cwd(),
            "uploads",
            "Storage",
            String(userId),
          );
          const fullPath = path.resolve(
            process.cwd(),
            "uploads",
            removed.storage_path,
          );
          const rel = path.relative(userStorageBase, fullPath);
          if (
            rel !== "" &&
            !rel.startsWith("..") &&
            !path.isAbsolute(rel) &&
            fs.existsSync(fullPath) &&
            fs.statSync(fullPath).isFile()
          ) {
            fs.unlinkSync(fullPath);
          }
        } catch {}
      }

      return { success: true, deleted_id: snapshotId };
    }

    case "promote_game_snapshot": {
      if (!userId) return { success: false, error: "Unauthorized" };
      const snapshotId = String(args?.snapshot_id ?? args?.id ?? args?.p_snapshot_id ?? "").trim();
      if (!snapshotId) return { success: false, error: "snapshot_id is required" };

      const snapshots = getTableRows("game_snapshots", userId) as GameSnapshotRecord[];
      const snap = snapshots.find((s) => s.id === snapshotId);
      if (!snap) return { success: false, error: "Snapshot not found" };

      snap.is_manual = true;
      snap.expires_at = null;
      if (args?.name) {
        snap.name = String(args.name).trim();
      }
      snap.updated_at = new Date().toISOString();

      saveTableRows("game_snapshots", userId, snapshots);
      return { success: true, snapshot: snap };
    }

    case "get_game_conflicts": {
      if (!userId) return { success: false, error: "Unauthorized", conflicts: [] };
      const gameId = args?.game_id ?? args?.p_game_id;
      const status = args?.status || "active";

      let conflicts = getTableRows("game_conflicts", userId) as GameConflictRecord[];
      if (status !== "all") {
        conflicts = conflicts.filter((c) => c.status === status);
      }
      if (gameId) {
        conflicts = conflicts.filter((c) => c.game_id === gameId);
      }

      conflicts.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      return { success: true, count: conflicts.length, conflicts };
    }

    case "resolve_game_conflict": {
      if (!userId) return { success: false, error: "Unauthorized" };
      const conflictId = String(args?.conflict_id ?? args?.id ?? args?.p_conflict_id ?? "").trim();
      const resolution = String(args?.resolution ?? args?.p_resolution ?? "").trim();

      if (!conflictId) return { success: false, error: "conflict_id is required" };
      if (!["keep_local", "keep_cloud", "keep_both"].includes(resolution)) {
        return {
          success: false,
          error: 'Invalid resolution. Must be "keep_local", "keep_cloud", or "keep_both"',
        };
      }

      const conflicts = getTableRows("game_conflicts", userId) as GameConflictRecord[];
      const conflict = conflicts.find((c) => c.id === conflictId);
      if (!conflict) return { success: false, error: "Conflict not found" };
      if (conflict.status === "resolved") {
        return { success: false, error: "Conflict is already resolved" };
      }

      const now = new Date().toISOString();
      let activeSnapshot: GameSnapshotRecord | null = null;
      let archivedSnapshot: GameSnapshotRecord | null = null;

      const snapshots = getTableRows("game_snapshots", userId) as GameSnapshotRecord[];

      if (resolution === "keep_local") {
        // Local version wins and becomes the new active cloud snapshot
        activeSnapshot = {
          id: crypto.randomUUID(),
          user_id: userId,
          game_id: conflict.game_id,
          category: conflict.category as any,
          name: args?.archive_name || `Resolved (Local) ${now.replace(/T/, " ").slice(0, 19)}`,
          is_manual: true,
          expires_at: null,
          storage_path: conflict.local_version.storage_temp_path,
          content_hash: conflict.local_version.content_hash,
          file_size: conflict.local_version.file_size,
          item_count: conflict.local_version.item_count,
          summary: conflict.local_version.summary,
          created_at: now,
          updated_at: now,
        };
        snapshots.push(activeSnapshot);
      } else if (resolution === "keep_cloud") {
        // Cloud version wins
        activeSnapshot = snapshots.find((s) => s.id === conflict.cloud_version.snapshot_id) || null;
      } else if (resolution === "keep_both") {
        // Keep both: Archive local version safely as backup, cloud version stays active
        archivedSnapshot = {
          id: crypto.randomUUID(),
          user_id: userId,
          game_id: conflict.game_id,
          category: conflict.category as any,
          name: args?.archive_name || `Backup (Local Conflict) ${now.replace(/T/, " ").slice(0, 19)}`,
          is_manual: true,
          expires_at: null,
          storage_path: conflict.local_version.storage_temp_path,
          content_hash: conflict.local_version.content_hash,
          file_size: conflict.local_version.file_size,
          item_count: conflict.local_version.item_count,
          summary: conflict.local_version.summary,
          is_archived: true,
          archive_reason: "conflict_alternate_local",
          created_at: now,
          updated_at: now,
        };
        snapshots.push(archivedSnapshot);
        activeSnapshot = snapshots.find((s) => s.id === conflict.cloud_version.snapshot_id) || null;
      }

      saveTableRows("game_snapshots", userId, snapshots);

      // Mark conflict as resolved
      conflict.status = "resolved";
      conflict.resolution = resolution as any;
      conflict.resolved_at = now;
      saveTableRows("game_conflicts", userId, conflicts);

      // Resume normal sync in game_sync_configs
      const configs = getTableRows("game_sync_configs", userId) as GameSyncConfigRecord[];
      const cfg = configs.find((c) => c.game_id === conflict.game_id);
      if (cfg && cfg.sync_status === "paused_conflict") {
        cfg.sync_status = "idle";
        cfg.updated_at = now;
        saveTableRows("game_sync_configs", userId, configs);
      }

      return {
        success: true,
        resolution,
        conflict,
        active_snapshot: activeSnapshot,
        archived_snapshot: archivedSnapshot,
      };
    }
    default:
      return null;
  }
}

/**
 * Resolves bidirectional accepted friendships for a user, filtering out blocked relations.
 */
export function getAcceptedFriendIds(userId: string | number): string[] {
  if (userId === undefined || userId === null || String(userId).trim() === "")
    return [];
  const userIdStr = String(userId);
  const friendSet = new Set<string>();

  // 1. Check user's own friendships table (getTableRows already resolves friendships)
  const userFriends = getTableRows("friendships", userIdStr);
  const seenFriendIds = new Set<string>();
  for (const f of userFriends) {
    if (f && f.id && seenFriendIds.has(f.id)) continue;
    if (f && f.id) seenFriendIds.add(f.id);
    if (f && f.status === "accepted") {
      const otherId = String(
        f.friend_id === userIdStr ? f.user_id : f.friend_id,
      );
      if (otherId && otherId !== userIdStr) {
        friendSet.add(otherId);
      }
    }
  }

  // 2. Filter out any blocked users (bidirectional block check)
  const myBlocks = getTableRows("blocks", userIdStr);
  const blockedIds = new Set<string>();
  for (const b of myBlocks) {
    if (b.blocked_id) blockedIds.add(String(b.blocked_id));
    if (b.blocked_user_id) blockedIds.add(String(b.blocked_user_id));
    if (b.target_id) blockedIds.add(String(b.target_id));
  }

  for (const fid of Array.from(friendSet)) {
    const friendBlocks = getTableRows("blocks", fid);
    for (const b of friendBlocks) {
      if (
        String(b.blocked_id) === userIdStr ||
        String(b.blocked_user_id) === userIdStr ||
        String(b.target_id) === userIdStr
      ) {
        blockedIds.add(fid);
      }
    }
  }

  return Array.from(friendSet).filter(
    (id) => !blockedIds.has(id) && id !== userIdStr,
  );
}

/**
 * Checks if either user has blocked the other.
 */
export function isBlockedBidirectional(
  userAId: string | number,
  userBId: string | number,
): boolean {
  if (
    userAId === undefined ||
    userBId === undefined ||
    userAId === null ||
    userBId === null
  ) {
    return false;
  }
  const aStr = String(userAId);
  const bStr = String(userBId);
  if (!aStr || !bStr || aStr === bStr) return false;

  const aBlocks = getTableRows("blocks", aStr);
  for (const b of aBlocks) {
    const target = String(
      b.blocked_id || b.blocked_user_id || b.target_id || "",
    );
    if (target === bStr) return true;
  }

  const bBlocks = getTableRows("blocks", bStr);
  for (const b of bBlocks) {
    const target = String(
      b.blocked_id || b.blocked_user_id || b.target_id || "",
    );
    if (target === aStr) return true;
  }

  return false;
}

/**
 * Synchronizes direct chat channels (DMs) for a user with their accepted friends:
 * - Automatically creates a chat for any accepted friend who is not blocked.
 * - Automatically removes any chat for users who are no longer friends or who are blocked.
 */
export function syncFriendDms(userId: string | number): any[] {
  if (userId === undefined || userId === null || String(userId).trim() === "") {
    return [];
  }
  const userIdStr = String(userId);
  const currentUser = getUserById(userIdStr);
  const currentProfile = getProfileByUserId(userIdStr);
  const currentName =
    currentProfile?.display_name ||
    currentProfile?.username ||
    currentUser?.username ||
    "User";

  // 1. Get all accepted friend IDs (already filters out blocked users bidirectionally)
  const acceptedFriendIds = new Set(getAcceptedFriendIds(userIdStr));

  // 2. Load all current DMs from chat_dms
  const allDms: any[] = getTableRows("chat_dms") || [];
  let modified = false;

  // 3. Find and remove any invalid DMs involving userIdStr
  const remainingDms: any[] = [];
  const existingFriendDms = new Map<string, any>(); // friendId -> DM

  for (const dm of allDms) {
    if (!dm || !Array.isArray(dm.participants)) continue;
    const isUserParticipant = dm.participants.some(
      (p: any) => String(p) === userIdStr,
    );

    if (!isUserParticipant) {
      remainingDms.push(dm);
      continue;
    }

    const otherParticipant = dm.participants.find(
      (p: any) => String(p) !== userIdStr,
    );
    const otherIdStr = otherParticipant ? String(otherParticipant) : null;

    if (
      otherIdStr &&
      acceptedFriendIds.has(otherIdStr) &&
      !isBlockedBidirectional(userIdStr, otherIdStr)
    ) {
      // Keep valid DM and refresh recipient names
      const otherProfile = getProfileByUserId(otherIdStr);
      const otherUser = getUserById(otherIdStr);
      const otherName =
        otherProfile?.display_name ||
        otherProfile?.username ||
        otherUser?.username ||
        "Friend";

      if (
        !dm.recipient_names ||
        dm.recipient_names[userIdStr] !== currentName ||
        dm.recipient_names[otherIdStr] !== otherName
      ) {
        dm.recipient_names = {
          ...(dm.recipient_names || {}),
          [userIdStr]: currentName,
          [otherIdStr]: otherName,
        };
        modified = true;
      }

      existingFriendDms.set(otherIdStr, dm);
      remainingDms.push(dm);
    } else {
      // Remove invalid DM (unfriended or blocked)
      modified = true;
      if (_broadcast) {
        _broadcast({
          table: "chat_dms",
          event: "DELETE",
          schema: "public",
          new: null,
          old: dm,
          targetUserId: userIdStr,
        });
        if (otherIdStr) {
          _broadcast({
            table: "chat_dms",
            event: "DELETE",
            schema: "public",
            new: null,
            old: dm,
            targetUserId: otherIdStr,
          });
        }
      }
    }
  }

  // 4. Create missing DMs for any accepted friend that does not have one yet
  for (const friendId of acceptedFriendIds) {
    if (!existingFriendDms.has(friendId)) {
      const friendProfile = getProfileByUserId(friendId);
      const friendUser = getUserById(friendId);
      const friendName =
        friendProfile?.display_name ||
        friendProfile?.username ||
        friendUser?.username ||
        "Friend";

      const newDm = {
        id: `dm_${crypto.randomUUID()}`,
        participants: [userIdStr, friendId],
        recipient_names: {
          [userIdStr]: currentName,
          [friendId]: friendName,
        },
        created_at: new Date().toISOString(),
      };

      existingFriendDms.set(friendId, newDm);
      remainingDms.push(newDm);
      modified = true;

      if (_broadcast) {
        _broadcast({
          table: "chat_dms",
          event: "INSERT",
          schema: "public",
          new: newDm,
          old: null,
          targetUserId: userIdStr,
        });
        _broadcast({
          table: "chat_dms",
          event: "INSERT",
          schema: "public",
          new: newDm,
          old: null,
          targetUserId: friendId,
        });
      }
    }
  }

  // 5. Persist if any DM was added or removed
  if (modified) {
    saveTableRows("chat_dms", userIdStr, remainingDms);
  }

  // 6. Return user's DMs
  return remainingDms.filter(
    (dm) =>
      dm.participants &&
      dm.participants.some((p: any) => String(p) === userIdStr),
  );
}

