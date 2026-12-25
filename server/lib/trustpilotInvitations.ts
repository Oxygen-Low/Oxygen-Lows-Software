import path from "node:path";
import { DATA_DIR, readJsonFile, writeJsonFile } from "./dataStore.ts";
import { normalizeTrustpilotEmail } from "../../shared/trustpilot.ts";

/**
 * Persistent server-side registry of Trustpilot review invitations.
 *
 * Trustpilot's own frequency setting is an interval (for example "once every
 * month"), not a hard "once ever" cap. This registry guarantees that each
 * account and each email address is invited at most once, across browsers and
 * devices.
 */

interface TrustpilotInvitationRecord {
  userId: string;
  email: string;
  sentAt: string;
}

interface TrustpilotInvitationStore {
  version: 1;
  byUser: Record<string, { email: string; sentAt: string }>;
  byEmail: Record<string, { userId: string; sentAt: string }>;
}

function storeFilePath(): string {
  return path.join(DATA_DIR, "trustpilot_invitations.json");
}

function emptyStore(): TrustpilotInvitationStore {
  return { version: 1, byUser: {}, byEmail: {} };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readStore(): TrustpilotInvitationStore {
  const raw = readJsonFile<any>(storeFilePath(), null);
  if (!isPlainObject(raw)) return emptyStore();

  const store = emptyStore();
  if (isPlainObject(raw.byUser)) {
    for (const [userId, record] of Object.entries(raw.byUser)) {
      if (
        isPlainObject(record) &&
        typeof record.email === "string" &&
        typeof record.sentAt === "string"
      ) {
        store.byUser[userId] = {
          email: record.email,
          sentAt: record.sentAt,
        };
      }
    }
  }
  if (isPlainObject(raw.byEmail)) {
    for (const [email, record] of Object.entries(raw.byEmail)) {
      if (
        isPlainObject(record) &&
        typeof record.userId === "string" &&
        typeof record.sentAt === "string"
      ) {
        store.byEmail[email] = {
          userId: record.userId,
          sentAt: record.sentAt,
        };
      }
    }
  }
  return store;
}

export function hasTrustpilotInvitationBeenSent(params: {
  userId: string;
  email?: string | null;
}): boolean {
  const userId = String(params.userId || "").trim();
  const email = normalizeTrustpilotEmail(params.email);
  if (!userId && !email) return false;

  const store = readStore();
  if (userId && store.byUser[userId]) return true;
  if (email && store.byEmail[email]) return true;
  return false;
}

/**
 * Atomically checks and records an invitation. Returns true only for the first
 * claim for that user id or email address.
 */
export function claimTrustpilotInvitation(params: {
  userId: string;
  email?: string | null;
}): boolean {
  const userId = String(params.userId || "").trim();
  const email = normalizeTrustpilotEmail(params.email);
  if (!userId || !email) return false;

  const store = readStore();
  if (store.byUser[userId] || store.byEmail[email]) return false;

  const sentAt = new Date().toISOString();
  store.byUser[userId] = { email, sentAt };
  store.byEmail[email] = { userId, sentAt };
  writeJsonFile(storeFilePath(), store);
  return true;
}

export function getTrustpilotInvitationRecordForTests(
  userId: string,
): TrustpilotInvitationRecord | null {
  const record = readStore().byUser[userId];
  return record ? { userId, ...record } : null;
}
