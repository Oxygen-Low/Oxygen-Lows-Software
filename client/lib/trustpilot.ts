import type { TrustpilotInvitation } from "@shared/trustpilot.ts";

/**
 * Trustpilot JavaScript Integration helper.
 *
 * The Trustpilot loader snippet is injected by the server from the
 * TRUSTPILOT_KEY environment variable. This module queues review invitations
 * for authenticated users through the `tp('createInvitation', ...)` API.
 */

type TrustpilotCommand = "register" | "createInvitation";
type TrustpilotFn = (command: TrustpilotCommand, payload?: unknown) => void;
type TrustpilotWindow = Window & {
  tp?: TrustpilotFn;
  TrustpilotObject?: string;
};

const INVITATION_SENT_PREFIX = "trustpilot_invitation_v2:";

export function isTrustpilotAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as TrustpilotWindow).tp === "function"
  );
}

/**
 * Queues the invitation with Trustpilot. Returns true when the call was
 * handed to the Trustpilot queue.
 */
export function sendTrustpilotInvitation(
  invitation: TrustpilotInvitation,
): boolean {
  if (typeof window === "undefined") return false;
  const tp = (window as TrustpilotWindow).tp;
  if (typeof tp !== "function") return false;

  try {
    tp("createInvitation", invitation);
    return true;
  } catch {
    // Third-party failures must never affect the app.
    return false;
  }
}

export function hasLocalTrustpilotInvitation(userId: string): boolean {
  try {
    return localStorage.getItem(`${INVITATION_SENT_PREFIX}${userId}`) === "1";
  } catch {
    return false;
  }
}

export function markLocalTrustpilotInvitation(userId: string): void {
  try {
    localStorage.setItem(`${INVITATION_SENT_PREFIX}${userId}`, "1");
  } catch {
    // Storage can be unavailable (private mode/quota); server-side dedupe is authoritative.
  }
}

/** Test-only helper to clear the local per-account invitation marker. */
export function clearTrustpilotInvitationRecord(userId: string): void {
  try {
    localStorage.removeItem(`${INVITATION_SENT_PREFIX}${userId}`);
  } catch {}
}
