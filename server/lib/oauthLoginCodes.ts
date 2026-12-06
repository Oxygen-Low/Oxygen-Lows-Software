import crypto from "node:crypto";

/**
 * Short-lived, single-use authorization codes used to hand a completed OAuth
 * sign-in back to the client. Only the code travels in redirect URLs and
 * custom-scheme deep links; the session bearer is issued exclusively in the
 * response body of the back-channel exchange request.
 */
const CODE_TTL_MS = 60 * 1000;
const MAX_PENDING_CODES = 5000;

interface PendingCode {
  userId: string;
  method: "google" | "github" | "native";
  expiresAt: number;
}

// Keyed by the code itself: it is 256 bits from crypto.randomBytes, single-use
// and expires after 60 seconds, so a slow password hash would add no security.
const pendingCodes = new Map<string, PendingCode>();

function purgeExpired(now: number) {
  for (const [key, entry] of pendingCodes) {
    if (entry.expiresAt <= now) pendingCodes.delete(key);
  }
}

export function createOAuthLoginCode(
  userId: string | number,
  method: PendingCode["method"] = "native",
): string {
  const now = Date.now();
  purgeExpired(now);
  if (pendingCodes.size >= MAX_PENDING_CODES) {
    const oldest = pendingCodes.keys().next().value;
    if (oldest !== undefined) pendingCodes.delete(oldest);
  }
  const code = crypto.randomBytes(32).toString("base64url");
  pendingCodes.set(code, {
    userId: String(userId),
    method,
    expiresAt: now + CODE_TTL_MS,
  });
  return code;
}

/** Returns the sign-in bound to the code and invalidates it (single use). */
export function consumeOAuthLoginCode(code: unknown): Omit<PendingCode, "expiresAt"> | null {
  if (typeof code !== "string" || code.length < 16 || code.length > 256) {
    return null;
  }
  const entry = pendingCodes.get(code);
  if (!entry) return null;
  pendingCodes.delete(code);
  if (entry.expiresAt <= Date.now()) return null;
  return { userId: entry.userId, method: entry.method };
}
