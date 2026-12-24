import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimiters } from "../lib/rateLimiter.ts";
import { userActivityRouter } from "./activity.ts";

const { recordUserPageView, resolveUserFromToken } = vi.hoisted(() => ({
  recordUserPageView: vi.fn(
    (): "recorded" | "duplicate" | "rejected" => "recorded",
  ),
  resolveUserFromToken: vi.fn(
    async (token: string, _options?: { trackActivity?: boolean }) => {
      if (token === "user-token") return { id: "2", role: "user" };
      if (token === "admin-token") return { id: "1", role: "admin" };
      return null;
    },
  ),
}));

vi.mock("../lib/auth.ts", () => ({ resolveUserFromToken }));
vi.mock("../lib/userActivity.ts", () => ({ recordUserPageView }));

const app = new Hono();
app.route("/api/activity", userActivityRouter);

const post = (body: unknown, token?: string) =>
  app.request("/api/activity/page-view", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  resetRateLimiters();
  recordUserPageView.mockClear();
  resolveUserFromToken.mockClear();
  recordUserPageView.mockReturnValue("recorded");
});

describe("POST /api/activity/page-view", () => {
  it("requires a bearer token and does not accept a query token", async () => {
    expect((await post({ path: "/apps/chatbot" })).status).toBe(401);
    expect(
      (
        await app.request("/api/activity/page-view?token=user-token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: "/apps/chatbot" }),
        })
      ).status,
    ).toBe(401);
    expect(
      (await post({ path: "/apps/chatbot" }, "invalid-token")).status,
    ).toBe(401);
    expect(resolveUserFromToken).toHaveBeenCalledTimes(1);
    expect(resolveUserFromToken).toHaveBeenCalledWith("invalid-token", {
      trackActivity: false,
    });
  });

  it("derives the user from auth, ignores client userId, and normalizes the path", async () => {
    const response = await post(
      {
        path: "/apps/chatbot?token=secret#fragment",
        eventId: "evt-1",
        userId: "1",
      },
      "user-token",
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({
      recorded: true,
      duplicate: false,
    });
    expect(resolveUserFromToken).toHaveBeenCalledWith("user-token", {
      trackActivity: false,
    });
    expect(recordUserPageView).toHaveBeenCalledWith(
      "2",
      "/apps/chatbot",
      "evt-1",
    );
  });

  it("rejects invalid paths and malformed bodies", async () => {
    expect((await post({ path: "/auth?token=abc" }, "user-token")).status).toBe(
      400,
    );
    expect((await post({ path: "/admin/users" }, "user-token")).status).toBe(400);
    expect((await post({ path: 42 }, "user-token")).status).toBe(400);
    expect(
      (
        await app.request("/api/activity/page-view", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer user-token",
          },
          body: "not-json",
        })
      ).status,
    ).toBe(400);
    expect(recordUserPageView).not.toHaveBeenCalled();
  });

  it("reports duplicate retries without failing", async () => {
    recordUserPageView.mockReturnValueOnce("duplicate");
    const response = await post(
      { path: "/apps/chatbot", eventId: "evt-1" },
      "user-token",
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      recorded: false,
      duplicate: true,
    });
  });

  it("returns an error when the activity store rejects the event", async () => {
    recordUserPageView.mockReturnValueOnce("rejected");
    expect((await post({ path: "/apps/chatbot" }, "user-token")).status).toBe(
      400,
    );
  });
});
