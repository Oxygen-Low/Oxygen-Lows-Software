import { Hono } from "hono";
import { resolveUserFromToken } from "../lib/auth.ts";
import { rateLimiter } from "../lib/rateLimiter.ts";
import { claimTrustpilotInvitation } from "../lib/trustpilotInvitations.ts";
import {
  buildTrustpilotInvitation,
  normalizeTrustpilotEmail,
} from "../../shared/trustpilot.ts";

export const trustpilotRouter = new Hono();

const invitationLimiter = rateLimiter(
  30,
  60_000,
  "trustpilot-invitation-claim",
);

/**
 * Claims the single review invitation for the authenticated account.
 * Returns shouldSend: true only the first time this user id or email claims one.
 */
trustpilotRouter.post("/invitation", invitationLimiter, async (c) => {
  c.header("Cache-Control", "private, no-store");

  const token = c.req.header("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return c.json({ error: "Unauthorized" }, 401);

  const user = await resolveUserFromToken(token, { trackActivity: false });
  if (!user) return c.json({ error: "Unauthorized" }, 401);

  const email = normalizeTrustpilotEmail(user.email);
  const invitation = buildTrustpilotInvitation({
    id: String(user.id),
    email,
    username: user.username,
    fullName: user.user_metadata?.full_name,
  });
  if (!invitation) {
    return c.json({ shouldSend: false, reason: "missing-email" });
  }

  const claimed = claimTrustpilotInvitation({
    userId: String(user.id),
    email,
  });
  if (!claimed) {
    return c.json({ shouldSend: false, reason: "already-sent" });
  }

  return c.json({ shouldSend: true, invitation });
});
