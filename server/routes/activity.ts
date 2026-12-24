import { Hono } from "hono";
import { resolveUserFromToken } from "../lib/auth.ts";
import { rateLimiter } from "../lib/rateLimiter.ts";
import { recordUserPageView } from "../lib/userActivity.ts";
import { normalizeActivityPath } from "../../shared/userActivity.ts";

export const userActivityRouter = new Hono();

const pageViewLimiter = rateLimiter(120, 60_000, "user-activity-page-view");

userActivityRouter.post("/page-view", pageViewLimiter, async (c) => {
  c.header("Cache-Control", "private, no-store");
  const token = c.req.header("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return c.json({ error: "Unauthorized" }, 401);

  // Auth already resolves the user; callers cannot supply a userId.
  const user = await resolveUserFromToken(token, { trackActivity: false });
  if (!user) return c.json({ error: "Unauthorized" }, 401);

  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return c.json({ error: "Invalid request body" }, 400);
  }
  const pathLabel = normalizeActivityPath((body as any).path);
  if (!pathLabel) return c.json({ error: "Invalid activity path" }, 400);
  const rawEventId = (body as any).eventId;
  const eventId =
    typeof rawEventId === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(rawEventId)
      ? rawEventId
      : undefined;

  const result = recordUserPageView(String(user.id), pathLabel, eventId);
  if (result === "rejected") {
    return c.json({ error: "Unable to record activity" }, 400);
  }
  return c.json({ recorded: result === "recorded", duplicate: result === "duplicate" });
});
