import fs from "node:fs";
import { Hono } from "hono";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateToken } from "../lib/auth.ts";
import { initUserFolder, linkUserOAuth } from "../lib/dataStore.ts";
import { adminServicesRouter } from "./adminServices.ts";
import { servicesRouter } from "./services.ts";

const directory = vi.hoisted(() => {
  const base = process.env.TEMP || process.env.TMPDIR || "/tmp";
  const directory = `${base}/oxygen-services-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  process.env.OXYGEN_DATA_DIR = directory;
  process.env.AUTH_SECRET = "test-services-secret";
  return directory;
});

const app = new Hono();
app.route("/services", servicesRouter);
app.route("/admin/services", adminServicesRouter);

const owner = { id: "201", username: "owner", email: "owner@example.com", role: "user" };
const other = { id: "202", username: "other", email: "other@example.com", role: "user" };
const admin = { id: "203", username: "admin", email: "admin@example.com", role: "admin" };
const validRequest = {
  repo_url: "https://github.com/owner/project.git",
  scan_type: "dependencies",
  agent_count: 300,
  report_channel: "email",
  report_email: owner.email,
  authorization: true,
};

function call(path: string, user?: typeof owner, method = "GET", body?: object) {
  const headers = new Headers();
  if (user) headers.set("Authorization", `Bearer ${generateToken(user)}`);
  if (body) headers.set("Content-Type", "application/json");
  return app.request(path, { method, headers, body: body && JSON.stringify(body) });
}

beforeEach(() => {
  for (const user of [owner, other, admin]) {
    initUserFolder(user.id, { ...user, authVerifier: "test-verifier", authSalt: "test-salt" });
  }
  linkUserOAuth(owner.id, "github", { id: "371", email: owner.email, login: "owner" });
});

afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));

describe("Services requests", () => {
  it("requires authentication, a linked GitHub profile, and valid preferences", async () => {
    expect((await call("/services")).status).toBe(401);
    expect((await call("/services", other, "POST", validRequest)).status).toBe(400);
    for (const invalid of [
      { authorization: false },
      { repo_url: "https://example.com/owner/project" },
      { scan_type: "code", agent_count: 301 },
      { report_email: "invalid" },
    ]) {
      expect((await call("/services", owner, "POST", { ...validRequest, ...invalid })).status).toBe(400);
    }
  });

  it("scopes access to the owner and counts cancelled requests toward the limit", async () => {
    const created = await call("/services", owner, "POST", validRequest);
    expect(created.status).toBe(201);
    const { request } = await created.json();
    expect(request).toMatchObject({
      repo_url: "https://github.com/owner/project",
      github_login: "owner",
      agent_mode: "auto",
      agent_count: null,
    });
    const path = `/services/${request.id}`;
    expect((await call(path, other)).status).toBe(404);
    expect((await call(`${path}/cancel`, other, "POST")).status).toBe(404);
    expect((await call(`${path}/cancel`, owner, "POST")).status).toBe(200);
    for (let index = 0; index < 3; index++) {
      expect((await call("/services", owner, "POST", validRequest)).status).toBe(201);
    }
    const limited = await call("/services", owner, "POST", validRequest);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("only allows admins to make valid status transitions", async () => {
    const created = await call("/services", owner, "POST", { ...validRequest, scan_type: "pentest" });
    expect(created.status).toBe(201);
    const { request } = await created.json();
    const path = `/admin/services/requests/${request.id}/status`;
    expect((await call("/admin/services/requests", owner)).status).toBe(403);
    expect((await call(path, owner, "PATCH", { status: "in_progress" })).status).toBe(403);
    expect((await call(path, admin, "PATCH", { status: "completed" })).status).toBe(400);
    expect((await call(path, admin, "PATCH", { status: "in_progress" })).status).toBe(200);
    const completed = await call(path, admin, "PATCH", { status: "completed", report: "ignored" });
    expect(completed.status).toBe(200);
    expect((await completed.json()).request).toMatchObject({ status: "completed", report_email: null });
    expect((await call(path, admin, "PATCH", { status: "in_progress" })).status).toBe(400);
  });
});
