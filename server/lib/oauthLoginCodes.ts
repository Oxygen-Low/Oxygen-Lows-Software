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
  expiresAt: number;
}

const pendingCodes = new Map<string, PendingCode>();

function hashCode(code: string): string {
  // The code is 256 bits from crypto.randomBytes, single-use and short-lived;
  // SHA-256 only avoids keeping plaintext codes in memory (false positive).
  // codeql[js/insufficient-password-hash]
  return crypto.createHash("sha256").update(code).digest("hex");
}

function purgeExpired(now: number) {
  for (const [key, entry] of pendingCodes) {
    if (entry.expiresAt <= now) pendingCodes.delete(key);
  }
}

export function createOAuthLoginCode(userId: string | number): string {
  const now = Date.now();
  purgeExpired(now);
  if (pendingCodes.size >= MAX_PENDING_CODES) {
    const oldest = pendingCodes.keys().next().value;
    if (oldest !== undefined) pendingCodes.delete(oldest);
  }
  const code = crypto.randomBytes(32).toString("base64url");
  pendingCodes.set(hashCode(code), {
    userId: String(userId),
    expiresAt: now + CODE_TTL_MS,
  });
  return code;
}

/** Returns the user id bound to the code and invalidates it (single use). */
export function consumeOAuthLoginCode(code: unknown): string | null {
  if (typeof code !== "string" || code.length < 16 || code.length > 256) {
    return null;
  }
  const key = hashCode(code);
  const entry = pendingCodes.get(key);
  if (!entry) return null;
  pendingCodes.delete(key);
  if (entry.expiresAt <= Date.now()) return null;
  return entry.userId;
}
