import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppConfig } from "@oxygenlow/webdefender";
import { createOfflineDashboardRouter, mountOfflineDashboard } from "./offlineDashboard.ts";

const snapshot: AppConfig = {
  appId: "offline",
  blockModeEnabled: true,
  blockSqlInjection: true,
  blockShellInjection: true,
  blockPathTraversal: true,
  blockSsrf: true,
  blockXss: true,
  blockNosqlInjection: true,
  blockPrototypePollution: true,
  blockSensitivePaths: true,
  autoBlockSensitivePaths: true,
  sensitivePathThreshold: 3,
  sensitivePathWindowSeconds: 20,
  sensitivePathBanDurationSeconds: 600,
  falseSensitiveFiles: true,
  decoyRandomize: true,
  decoySeed: "",
  decoyIncludeCanary: true,
  blockTor: false,
  blockVpn: true,
  blockCountries: ["RU"],
  blockIps: [],
  allowlistIps: ["127.0.0.1"],
  blockAdminBannedIps: true,
  adminBannedIps: [],
  blockAdBots: false,
  blockAiAssistants: false,
  blockAiScrapers: true,
  blockAiSearchCrawlers: false,
  blockDataHarvesters: true,
  blockBruteforce: true,
  blockHttpDos: true,
  blockHttpExploit: true,
  blockBotnets: true,
  ddosProtection: true,
  ddosThresholdRpm: 4242,
  monitorOutbound: true,
  batchLoggingEnabled: true,
  batchLoggingIntervalSeconds: 20,
  onlyLogThreats: false,
  logUniqueIpsOnly: false,
  uniqueIpCooldownSeconds: 300,
  eventsLimit: 50,
  routes: [
    {
      id: "r1",
      method: "GET",
      path: "/api/items",
      rateLimitEnabled: true,
      rateLimitRequests: 10,
      rateLimitWindowSeconds: 60,
    },
  ],
};

// Every test uses its own client IP so the module-level login rate limiter
// (keyed by IP) cannot leak between tests.
const ip = (lastOctet: number) => ({
  "cf-connecting-ip": `198.51.100.${lastOctet}`,
});

function buildApp(getConfig: () => AppConfig | null = () => snapshot) {
  const app = new Hono();
  mountOfflineDashboard(app, { getConfig });
  return app;
}

function sessionCookie(res: Response): string {
  const raw = res.headers.get("set-cookie") || "";
  return raw.split(";")[0];
}

async function login(app: Hono, lastOctet: number, password = "let-me-in") {
  return app.request("/webdefender/login", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...ip(lastOctet),
    },
    body: `password=${encodeURIComponent(password)}`,
  });
}

let originalPassword: string | undefined;

beforeEach(() => {
  originalPassword = process.env.DEFENDER_PASSWORD;
  process.env.DEFENDER_PASSWORD = "let-me-in";
});

afterEach(() => {
  if (originalPassword === undefined) delete process.env.DEFENDER_PASSWORD;
  else process.env.DEFENDER_PASSWORD = originalPassword;
});

describe("offline dashboard", () => {
  it("returns 503 when DEFENDER_PASSWORD is not configured", async () => {
    delete process.env.DEFENDER_PASSWORD;
    const res = await buildApp().request("/webdefender", { headers: ip(1) });
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("DEFENDER_PASSWORD");
  });

  it("returns 503 when DEFENDER_PASSWORD is too short", async () => {
    process.env.DEFENDER_PASSWORD = "short";
    const res = await buildApp().request("/webdefender", { headers: ip(2) });
    expect(res.status).toBe(503);
  });

  it("shows a password form without leaking config when unauthenticated", async () => {
    const res = await buildApp().request("/webdefender", { headers: ip(3) });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const html = await res.text();
    expect(html).toContain('name="password"');
    expect(html).toContain("Unlock dashboard");
    expect(html).not.toContain("Block SQL injection");
  });

  it("rejects a wrong password without setting a cookie", async () => {
    const res = await login(buildApp(), 4, "not-the-password");
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.text()).toContain("Incorrect password");
  });

  it("signs in with DEFENDER_PASSWORD and renders the enforced config", async () => {
    const app = buildApp();

    const loginRes = await login(app, 5);
    expect(loginRes.status).toBe(303);
    expect(loginRes.headers.get("location")).toBe("/webdefender");
    const setCookie = loginRes.headers.get("set-cookie") || "";
    expect(setCookie).toContain("wd_offline_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");

    const page = await app.request("/webdefender", {
      headers: { ...ip(5), cookie: sessionCookie(loginRes) },
    });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("Offline mode");
    expect(html).toContain("Block TOR"); // label
    expect(html).toContain("4242"); // ddos_threshold_rpm
    expect(html).toContain("RU"); // block_countries
    expect(html).toContain("/api/items"); // routes table
    expect(html).toContain("Disabled"); // blockTor === false
  });

  it("returns to the login form after signing out", async () => {
    const app = buildApp();
    const loginRes = await login(app, 6);
    const cookie = sessionCookie(loginRes);

    const logoutRes = await app.request("/webdefender/logout", {
      method: "POST",
      headers: { ...ip(6), cookie },
    });
    expect(logoutRes.status).toBe(303);

    const page = await app.request("/webdefender", {
      headers: { ...ip(6), cookie },
    });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Unlock dashboard");
  });

  it("returns 503 when the defender config is not ready", async () => {
    const app = buildApp(() => null);
    const loginRes = await login(app, 7);
    const res = await app.request("/webdefender", {
      headers: { ...ip(7), cookie: sessionCookie(loginRes) },
    });
    expect(res.status).toBe(503);
  });

  it("rate limits password guessing", async () => {
    const app = buildApp();
    for (let attempt = 1; attempt <= 5; attempt++) {
      const res = await login(app, 8, `wrong-${attempt}`);
      expect(res.status).toBe(401);
    }
    const limited = await login(app, 8, "wrong-6");
    expect(limited.status).toBe(429);
  });

  it("redirects the trailing-slash path to /webdefender", async () => {
    const res = await buildApp().request("/webdefender/", { headers: ip(9) });
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("/webdefender");
  });

  it("supports a custom config provider", async () => {
    const customApp = new Hono();
    customApp.route("/webdefender", createOfflineDashboardRouter({ getConfig: () => snapshot }));
    const res = await customApp.request("/webdefender", { headers: ip(10) });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Unlock dashboard");
  });

  it("renders the login page in the browser's language", async () => {
    const res = await buildApp().request("/webdefender", {
      headers: { ...ip(11), "accept-language": "ja-JP,ja;q=0.9" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-language")).toBe("ja");
    const html = await res.text();
    expect(html).toContain('<html lang="ja">');
    expect(html).toContain("ダッシュボードを開く");
    expect(html).not.toContain("Unlock dashboard");
  });

  it("renders the dashboard in the browser's language", async () => {
    const app = buildApp();
    const loginRes = await login(app, 12);
    const res = await app.request("/webdefender", {
      headers: {
        ...ip(12),
        cookie: sessionCookie(loginRes),
        "accept-language": "ru-RU,ru;q=0.9",
      },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-language")).toBe("ru");
    const html = await res.text();
    expect(html).toContain("Блокировать выходные узлы TOR");
    expect(html).toContain("Включено");
    expect(html).toContain("Отключено");
  });

  it("falls back to English for unsupported languages", async () => {
    const res = await buildApp().request("/webdefender", {
      headers: { ...ip(13), "accept-language": "fr-FR,fr;q=0.9" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-language")).toBe("en");
    expect(await res.text()).toContain('<html lang="en">');
  });
});
