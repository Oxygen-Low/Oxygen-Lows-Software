import path from "node:path";
import {
  DATA_DIR,
  getUserById,
  readJsonFile,
  writeJsonFile,
} from "./dataStore.ts";
import {
  normalizeActivityPath,
  toUtcDateKey,
  userActivityRecentLimit,
  userActivityRetentionDays,
  userActivityVisitGapMs,
} from "../../shared/userActivity.ts";

export type LoginMethod =
  "password" | "google" | "github" | "passkey" | "quick-sign-in" | "native";

export type UserActivityEventType = "page_view" | "sign_in" | "api_activity";

export interface UserActivityEvent {
  type: UserActivityEventType;
  at: string;
  path?: string;
  method?: LoginMethod;
  /** Client-generated id used to make retried page-view reports idempotent. */
  id?: string;
}

export interface UserActivityDaily {
  pageViews: number;
  visits: number;
  signIns: number;
  apiActive: boolean;
  pages: Record<string, number>;
}

export interface UserActivity {
  version: 2;
  last_login_at: string | null;
  last_login_method: LoginMethod | null;
  login_count: number;
  last_seen_at: string | null;
  last_api_activity_at: string | null;
  last_page_view_at: string | null;
  last_page: string | null;
  page_view_count: number;
  visit_count: number;
  daily: Record<string, UserActivityDaily>;
  recent: UserActivityEvent[];
}

export interface UserActivitySummary {
  pageViews: number;
  visits: number;
  signIns: number;
  activeDays: number;
  topPage: string | null;
}

export interface UserActivityDailyPoint {
  date: string;
  pageViews: number;
  visits: number;
  signIns: number;
  active: boolean;
}

const activityInterval = 60 * 60 * 1000;
const activityFlushDelayMs = 15_000;
const dayMs = 24 * 60 * 60 * 1000;
const defaultTrackingSince = "2026-12-23T00:00:00.000Z";

const lastActivityWrites = new Map<string, number>();
const activityCache = new Map<string, UserActivity>();
const pendingActivityWrites = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

const loginMethods = new Set<LoginMethod>([
  "password",
  "google",
  "github",
  "passkey",
  "quick-sign-in",
  "native",
]);

function activityPath(userId: string) {
  return path.join(DATA_DIR, userId, "activity.json");
}

function emptyActivity(): UserActivity {
  return {
    version: 2,
    last_login_at: null,
    last_login_method: null,
    login_count: 0,
    last_seen_at: null,
    last_api_activity_at: null,
    last_page_view_at: null,
    last_page: null,
    page_view_count: 0,
    visit_count: 0,
    daily: {},
    recent: [],
  };
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

function timestamp(value: unknown): number {
  return typeof value === "string" ? Date.parse(value) || 0 : 0;
}

function laterTimestamp(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return timestamp(b) > timestamp(a) ? b : a;
}

function normalizeDailyEntry(raw: any): UserActivityDaily {
  const pages: Record<string, number> = {};
  if (raw && typeof raw.pages === "object" && raw.pages !== null) {
    for (const [rawPath, rawCount] of Object.entries(raw.pages)) {
      const safePath = normalizeActivityPath(rawPath);
      const value = count(rawCount);
      if (safePath && value > 0) pages[safePath] = value;
    }
  }
  return {
    pageViews: count(raw?.pageViews),
    visits: count(raw?.visits),
    signIns: count(raw?.signIns),
    apiActive: raw?.apiActive === true,
    pages,
  };
}

function normalizeEvent(raw: any): UserActivityEvent | null {
  if (!raw || typeof raw !== "object") return null;
  if (
    raw.type !== "page_view" &&
    raw.type !== "sign_in" &&
    raw.type !== "api_activity"
  ) {
    return null;
  }
  const at = typeof raw.at === "string" && timestamp(raw.at) ? raw.at : null;
  if (!at) return null;
  const event: UserActivityEvent = { type: raw.type, at };
  if (raw.type === "page_view") {
    const safePath = normalizeActivityPath(raw.path);
    if (!safePath) return null;
    event.path = safePath;
    if (typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(raw.id)) {
      event.id = raw.id;
    }
  } else if (raw.type === "sign_in") {
    if (typeof raw.method === "string" && loginMethods.has(raw.method as LoginMethod)) {
      event.method = raw.method as LoginMethod;
    }
  }
  return event;
}

function normalizeActivity(raw: any): UserActivity {
  if (!raw || typeof raw !== "object") return emptyActivity();

  const legacyLastActive =
    typeof raw.last_active_at === "string" && timestamp(raw.last_active_at)
      ? raw.last_active_at
      : null;
  const lastLogin =
    typeof raw.last_login_at === "string" && timestamp(raw.last_login_at)
      ? raw.last_login_at
      : null;
  const daily: Record<string, UserActivityDaily> = {};
  if (raw.daily && typeof raw.daily === "object") {
    for (const [date, entry] of Object.entries(raw.daily)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !entry) continue;
      daily[date] = normalizeDailyEntry(entry);
    }
  }
  const recent = Array.isArray(raw.recent)
    ? raw.recent
        .map(normalizeEvent)
        .filter((event: UserActivityEvent | null): event is UserActivityEvent =>
          Boolean(event),
        )
        .slice(0, userActivityRecentLimit)
    : [];

  const storedLastSeen =
    typeof raw.last_seen_at === "string" && timestamp(raw.last_seen_at)
      ? raw.last_seen_at
      : null;
  const legacyLastActiveAsSeen =
    raw.version === 2 ? null : legacyLastActive;
  // Legacy files stored a combined last_active_at. It is preserved as
  // "last seen" history, but never presented as a page view or API event.
  const lastSeen = laterTimestamp(
    laterTimestamp(storedLastSeen, legacyLastActiveAsSeen),
    lastLogin,
  );

  return {
    version: 2,
    last_login_at: lastLogin,
    last_login_method:
      typeof raw.last_login_method === "string" &&
      loginMethods.has(raw.last_login_method as LoginMethod)
        ? (raw.last_login_method as LoginMethod)
        : null,
    login_count: count(raw.login_count),
    last_seen_at: raw.version === 2 ? laterTimestamp(storedLastSeen, lastLogin) : lastSeen,
    last_api_activity_at:
      typeof raw.last_api_activity_at === "string" &&
      timestamp(raw.last_api_activity_at)
        ? raw.last_api_activity_at
        : null,
    last_page_view_at:
      typeof raw.last_page_view_at === "string" &&
      timestamp(raw.last_page_view_at)
        ? raw.last_page_view_at
        : null,
    last_page: normalizeActivityPath(raw.last_page),
    page_view_count: count(raw.page_view_count),
    visit_count: count(raw.visit_count),
    daily,
    recent,
  };
}

export function getActivityTrackingSince(): string {
  const configured = process.env.USER_ACTIVITY_TRACKING_SINCE;
  if (configured && Number.isFinite(Date.parse(configured))) return configured;
  return defaultTrackingSince;
}

export function getUserActivity(userId: string): UserActivity {
  const cached = activityCache.get(userId);
  if (cached) return cached;
  const raw = readJsonFile(path.join(DATA_DIR, userId, "activity.json"), null);
  const normalized = normalizeActivity(raw);
  activityCache.set(userId, normalized);
  return normalized;
}

function getMutableActivity(userId: string): UserActivity {
  const activity = getUserActivity(userId);
  if (activity.version !== 2) {
    const upgraded = normalizeActivity(activity);
    activityCache.set(userId, upgraded);
    return upgraded;
  }
  return activity;
}

function isTrackableUser(userId: string): boolean {
  const user = getUserById(userId);
  return Boolean(
    user &&
      user.auth_verifier !== null &&
      !user.suspended &&
      user.status !== "suspended",
  );
}

function pruneActivity(activity: UserActivity, now: number) {
  const cutoff = toUtcDateKey(
    now - (userActivityRetentionDays - 1) * dayMs,
  );
  for (const date of Object.keys(activity.daily)) {
    if (date < cutoff) delete activity.daily[date];
  }
  if (activity.recent.length > userActivityRecentLimit) {
    activity.recent = activity.recent.slice(0, userActivityRecentLimit);
  }
}

function ensureDaily(activity: UserActivity, now: number): UserActivityDaily {
  const key = toUtcDateKey(now);
  const existing = activity.daily[key];
  if (existing) return existing;
  const entry: UserActivityDaily = {
    pageViews: 0,
    visits: 0,
    signIns: 0,
    apiActive: false,
    pages: {},
  };
  activity.daily[key] = entry;
  return entry;
}

function persistActivity(userId: string) {
  const activity = activityCache.get(userId);
  if (!activity) return;
  writeJsonFile(path.join(DATA_DIR, userId, "activity.json"), activity);
}

export function flushPendingActivity() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  for (const userId of [...pendingActivityWrites]) {
    try {
      persistActivity(userId);
      pendingActivityWrites.delete(userId);
    } catch (error) {
      console.error("Failed to persist user activity:", error);
    }
  }
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushPendingActivity();
  }, activityFlushDelayMs);
  flushTimer.unref?.();
}

function markPending(userId: string) {
  pendingActivityWrites.add(userId);
  scheduleFlush();
}

function rememberActivity(userId: string, now: number) {
  if (lastActivityWrites.size >= 10_000) lastActivityWrites.clear();
  lastActivityWrites.set(userId, now);
}

/**
 * Clears all process-local activity state. Intended for tests.
 */
export function resetUserActivityState() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  activityCache.clear();
  pendingActivityWrites.clear();
  lastActivityWrites.clear();
}

// Activity is best-effort and stored separately so it cannot overwrite account changes.
export function recordUserLogin(userId: string, method: LoginMethod): boolean {
  try {
    if (!isTrackableUser(userId)) return false;
    const now = Date.now();
    const timestampIso = new Date(now).toISOString();
    const activity = getMutableActivity(userId);
    const daily = ensureDaily(activity, now);
    daily.signIns += 1;

    activity.last_login_at = timestampIso;
    activity.last_login_method = method;
    activity.login_count += 1;
    activity.last_seen_at = timestampIso;
    activity.recent.unshift({ type: "sign_in", at: timestampIso, method });
    pruneActivity(activity, now);

    // Sign-ins are important enough to persist immediately.
    pendingActivityWrites.delete(userId);
    persistActivity(userId);
    rememberActivity(userId, now);
    return true;
  } catch (error) {
    console.error("Failed to record user login activity:", error);
    return false;
  }
}

export type PageViewResult = "recorded" | "duplicate" | "rejected";

export function recordUserPageView(
  userId: string,
  rawPath: string,
  eventId?: string,
): PageViewResult {
  const pathLabel = normalizeActivityPath(rawPath);
  if (!pathLabel) return "rejected";
  try {
    if (!isTrackableUser(userId)) return "rejected";
    const safeEventId =
      typeof eventId === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(eventId)
        ? eventId
        : undefined;
    const activity = getMutableActivity(userId);
    if (
      safeEventId &&
      activity.recent.some((event) => event.id === safeEventId)
    ) {
      return "duplicate";
    }

    const now = Date.now();
    const timestampIso = new Date(now).toISOString();
    const previousPageView = timestamp(activity.last_page_view_at);
    const startsVisit =
      !previousPageView || now - previousPageView >= userActivityVisitGapMs;
    const daily = ensureDaily(activity, now);

    activity.last_page_view_at = timestampIso;
    activity.last_seen_at = laterTimestamp(activity.last_seen_at, timestampIso);
    activity.last_page = pathLabel;
    activity.page_view_count += 1;
    if (startsVisit) activity.visit_count += 1;
    daily.pageViews += 1;
    if (startsVisit) daily.visits += 1;
    daily.pages[pathLabel] = (daily.pages[pathLabel] ?? 0) + 1;

    const event: UserActivityEvent = {
      type: "page_view",
      at: timestampIso,
      path: pathLabel,
    };
    if (safeEventId) event.id = safeEventId;
    activity.recent.unshift(event);
    pruneActivity(activity, now);
    markPending(userId);
    rememberActivity(userId, now);
    return "recorded";
  } catch (error) {
    console.error("Failed to record user page view:", error);
    return "rejected";
  }
}

export function touchUserActivity(userId: string) {
  const now = Date.now();
  if (now - (lastActivityWrites.get(userId) ?? -Infinity) < activityInterval)
    return;

  try {
    const activity = getMutableActivity(userId);
    const lastApi = timestamp(activity.last_api_activity_at);
    if (now - lastApi < activityInterval) {
      rememberActivity(userId, lastApi);
      return;
    }
    const timestampIso = new Date(now).toISOString();
    const daily = ensureDaily(activity, now);
    daily.apiActive = true;
    activity.last_api_activity_at = timestampIso;
    activity.last_seen_at = laterTimestamp(activity.last_seen_at, timestampIso);
    pruneActivity(activity, now);
    markPending(userId);
    rememberActivity(userId, now);
  } catch (error) {
    console.error("Failed to record user activity:", error);
  }
}

export function dateKeysForRange(days: number, now: number): string[] {
  const today = toUtcDateKey(now);
  if (!today) return [];
  const [year, month, day] = today.split("-").map(Number);
  const end = Date.UTC(year, month - 1, day);
  const safeDays = Math.max(1, Math.min(366, Math.floor(days)));
  const keys: string[] = [];
  for (let offset = safeDays - 1; offset >= 0; offset--) {
    keys.push(new Date(end - offset * dayMs).toISOString().slice(0, 10));
  }
  return keys;
}

export function startOfUtcDayMs(now: number): number {
  const key = toUtcDateKey(now);
  return key ? Date.parse(`${key}T00:00:00.000Z`) : now;
}

export function summarizeActivity(
  activity: UserActivity,
  days: number,
  now: number = Date.now(),
): UserActivitySummary {
  let pageViews = 0;
  let visits = 0;
  let signIns = 0;
  let activeDays = 0;
  const pageTotals: Record<string, number> = {};

  for (const date of dateKeysForRange(days, now)) {
    const entry = activity.daily[date];
    if (!entry) continue;
    pageViews += entry.pageViews;
    visits += entry.visits;
    signIns += entry.signIns;
    if (
      entry.pageViews > 0 ||
      entry.visits > 0 ||
      entry.signIns > 0 ||
      entry.apiActive
    ) {
      activeDays++;
    }
    for (const [page, value] of Object.entries(entry.pages)) {
      pageTotals[page] = (pageTotals[page] ?? 0) + value;
    }
  }

  let topPage: string | null = null;
  let topCount = 0;
  for (const [page, value] of Object.entries(pageTotals)) {
    if (value > topCount || (value === topCount && topPage && page < topPage)) {
      topPage = page;
      topCount = value;
    }
  }

  return { pageViews, visits, signIns, activeDays, topPage };
}

export function getDailyActivity(
  activity: UserActivity,
  days: number,
  now: number = Date.now(),
): UserActivityDailyPoint[] {
  return dateKeysForRange(days, now).map((date) => {
    const entry = activity.daily[date];
    const pageViews = entry?.pageViews ?? 0;
    const visits = entry?.visits ?? 0;
    const signIns = entry?.signIns ?? 0;
    return {
      date,
      pageViews,
      visits,
      signIns,
      active: Boolean(
        pageViews > 0 || visits > 0 || signIns > 0 || entry?.apiActive,
      ),
    };
  });
}

export function getRecentActivityInRange(
  activity: UserActivity,
  days: number,
  now: number = Date.now(),
): UserActivityEvent[] {
  const firstDate = dateKeysForRange(days, now)[0];
  if (!firstDate) return [];
  return activity.recent
    .filter((event) => toUtcDateKey(event.at) >= firstDate)
    .slice(0, userActivityRecentLimit);
}

if (typeof process !== "undefined" && typeof process.once === "function") {
  process.once("exit", flushPendingActivity);
}
