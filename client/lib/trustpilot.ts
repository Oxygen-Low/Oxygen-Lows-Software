/**
 * Trustpilot JavaScript Integration helper.
 *
 * The Trustpilot loader snippet is injected by the server from the
 * TRUSTPILOT_KEY environment variable. This module queues review invitations
 * for authenticated users through the `tp('createInvitation', ...)` API.
 */

export interface TrustpilotInvitationUser {
  id: string;
  email?: string | null;
  username?: string | null;
  fullName?: string | null;
}

export interface TrustpilotInvitation {
  recipientEmail: string;
  recipientName: string;
  referenceId: string;
  source: "InvitationScript";
}

type TrustpilotCommand = "register" | "createInvitation";
type TrustpilotFn = (command: TrustpilotCommand, payload?: unknown) => void;
type TrustpilotWindow = Window & {
  tp?: TrustpilotFn;
  TrustpilotObject?: string;
};

const INVITATION_SENT_PREFIX = "trustpilot_invitation_sent:";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function buildTrustpilotReferenceId(userId: string): string {
  return `OXLOW_USER_${userId}`;
}

function invitationStorageKey(userId: string): string {
  return `${INVITATION_SENT_PREFIX}${userId}`;
}

function hasInvitationBeenSent(userId: string): boolean {
  try {
    return localStorage.getItem(invitationStorageKey(userId)) === "1";
  } catch {
    return false;
  }
}

function markInvitationSent(userId: string): void {
  try {
    localStorage.setItem(invitationStorageKey(userId), "1");
  } catch {
    // Storage can be unavailable (private mode/quota); deduplication is best-effort.
  }
}

/**
 * Builds the invitation payload for a signed-in user, or null when the user
 * does not have a usable email address.
 */
export function buildTrustpilotInvitation(
  user: TrustpilotInvitationUser,
): TrustpilotInvitation | null {
  const email = user.email?.trim().toLowerCase() || "";
  if (!EMAIL_PATTERN.test(email)) return null;

  const name =
    user.fullName?.trim() ||
    user.username?.trim() ||
    email.split("@")[0] ||
    "Customer";

  return {
    recipientEmail: email,
    recipientName: name,
    referenceId: buildTrustpilotReferenceId(user.id),
    source: "InvitationScript",
  };
}

/**
 * Queues a Trustpilot review invitation email for the user. Returns true when
 * the invitation was queued, false when it was skipped (signed out, missing
 * Trustpilot script, invalid email, or already sent for this account).
 */
export function sendTrustpilotInvitation(
  user: TrustpilotInvitationUser,
): boolean {
  if (typeof window === "undefined") return false;
  if (!user.id || hasInvitationBeenSent(user.id)) return false;

  const tp = (window as TrustpilotWindow).tp;
  if (typeof tp !== "function") return false;

  const invitation = buildTrustpilotInvitation(user);
  if (!invitation) return false;

  try {
    tp("createInvitation", invitation);
    markInvitationSent(user.id);
    return true;
  } catch {
    // Third-party failures must never affect the app.
    return false;
  }
}

/** Test-only helper to clear the local per-account invitation marker. */
export function clearTrustpilotInvitationRecord(userId: string): void {
  try {
    localStorage.removeItem(invitationStorageKey(userId));
  } catch {}
}
