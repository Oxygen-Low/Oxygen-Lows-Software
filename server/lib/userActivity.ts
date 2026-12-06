import path from "node:path";
import {
  DATA_DIR,
  getUserById,
  readJsonFile,
  writeJsonFile,
} from "./dataStore.ts";

export type LoginMethod =
  "password" | "google" | "github" | "passkey" | "quick-sign-in" | "native";

interface UserActivity {
  last_login_at: string | null;
  last_login_method: LoginMethod | null;
  login_count: number;
  last_active_at: string | null;
}

const activityInterval = 60 * 60 * 1000;
const lastActivityWrites = new Map<string, number>();

export function getUserActivity(userId: string): UserActivity {
  return readJsonFile(path.join(DATA_DIR, userId, "activity.json"), {
    last_login_at: null,
    last_login_method: null,
    login_count: 0,
    last_active_at: null,
  });
}

function writeActivity(userId: string, activity: UserActivity, now: number) {
  writeJsonFile(path.join(DATA_DIR, userId, "activity.json"), activity);
  rememberActivity(userId, now);
}

function rememberActivity(userId: string, timestamp: number) {
  if (lastActivityWrites.size >= 10_000) lastActivityWrites.clear();
  lastActivityWrites.set(userId, timestamp);
}

// Activity is best-effort and stored separately so it cannot overwrite account changes.
export function recordUserLogin(userId: string, method: LoginMethod): boolean {
  try {
    const user = getUserById(userId);
    if (
      !user ||
      user.auth_verifier === null ||
      user.suspended ||
      user.status === "suspended"
    ) {
      return false;
    }
    const now = Date.now();
    const timestamp = new Date(now).toISOString();
    const activity = getUserActivity(userId);
    writeActivity(
      userId,
      {
        last_login_at: timestamp,
        last_login_method: method,
        login_count: activity.login_count + 1,
        last_active_at: timestamp,
      },
      now,
    );
    return true;
  } catch (error) {
    console.error("Failed to record user login activity:", error);
    return false;
  }
}

export function touchUserActivity(userId: string) {
  const now = Date.now();
  if (now - (lastActivityWrites.get(userId) ?? -Infinity) < activityInterval)
    return;

  try {
    const activity = getUserActivity(userId);
    const lastActive = Date.parse(activity.last_active_at ?? "");
    if (now - lastActive < activityInterval) {
      rememberActivity(userId, lastActive);
      return;
    }
    writeActivity(
      userId,
      { ...activity, last_active_at: new Date(now).toISOString() },
      now,
    );
  } catch (error) {
    console.error("Failed to record user activity:", error);
  }
}
