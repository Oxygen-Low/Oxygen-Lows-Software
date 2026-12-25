import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DATA_DIR } from "../lib/dataStore.ts";
import { resetRateLimiters } from "../lib/rateLimiter.ts";
import { trustpilotRouter } from "./trustpilot.ts";

const { resolveUserFromToken } = vi.hoisted(() => ({
  resolveUserFromToken: vi.fn(async (token: string) => {
    if (token === "user-token") {
      return {
        id: "user-1",
        email: "john@example.com",
        username: "John",
        user_metadata: { full_name: "John" },
      };
    }
    if (token === "same-email-token") {
      return {
        id: "user-2",
        email: "JOHN@example.com",
        username: "Johnny",
        user_metadata: { full_name: "Johnny" },
      };
    }
    if (token === "other-token") {
      return {
        id: "user-3",
        email: "jane@example.com",
        username: "Jane",
        user_metadata: { full_name: "Jane" },
      };
    }
    return null;
  }),
}));

vi.mock("../lib/auth.ts", () => ({ resolveUserFromToken }));

const app = new Hono();
app.route("/api/trustpilot", trustpilotRouter);

const claim = (token?: string) =>
  app.request("/api/trustpilot/invitation", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

beforeEach(() => {
  resetRateLimiters();
  resolveUserFromToken.mockClear();
  fs.rmSync(path.join(DATA_DIR, "trustpilot_invitations.json"), {
    force: true,
  });
});

describe("POST /api/trustpilot/invitation", () => {
  it("requires a bearer token", async () => {
    expect((await claim()).status).toBe(401);
    expect((await claim("invalid-token")).status).toBe(401);
  });

  it("returns the invitation payload only the first time for an account", async () => {
    const first = await claim("user-token");
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toContain("no-store");
    expect(await first.json()).toEqual({
      shouldSend: true,
      invitation: {
        recipientEmail: "john@example.com",
        recipientName: "John",
        referenceId: "OXLOW_USER_user-1",
        source: "InvitationScript",
      },
    });

    const second = await claim("user-token");
    expect(await second.json()).toEqual({
      shouldSend: false,
      reason: "already-sent",
    });
  });

  it("deduplicates by email address, case-insensitively", async () => {
    await claim("user-token");
    const sameEmail = await claim("same-email-token");
    expect(await sameEmail.json()).toEqual({
      shouldSend: false,
      reason: "already-sent",
    });
  });

  it("allows a different account with a different email", async () => {
    await claim("user-token");
    const other = await claim("other-token");
    expect(await other.json()).toEqual({
      shouldSend: true,
      invitation: {
        recipientEmail: "jane@example.com",
        recipientName: "Jane",
        referenceId: "OXLOW_USER_user-3",
        source: "InvitationScript",
      },
    });
  });
});
