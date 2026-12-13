import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { AppConfig } from "@oxygenlow/webdefender";
import { rateLimiter } from "../lib/rateLimiter.ts";
import { getDefenderConfigSnapshot } from "../lib/defenderRuntime.ts";

/**
 * Offline (API-less) WebDefender dashboard.
 *
 * Serves a read-only view of the config the defender middleware is enforcing.
 * Access is a single shared password from DEFENDER_PASSWORD; the page is mounted
 * only when WEB_DEFENDER_OFFLINE_MODE is enabled (see server/config/webdefender.ts).
 */

const SESSION_COOKIE = "wd_offline_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 8;
const SESSION_LIMIT = 1000;
const NO_STORE = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
};

/** Active sessions: id -> expiry timestamp (ms). In-memory by design. */
const sessions = new Map<string, number>();

function getPassword(): string {
  return (process.env.DEFENDER_PASSWORD || "").trim();
}

function passwordUsable(): boolean {
  return getPassword().length >= MIN_PASSWORD_LENGTH;
}

function passwordMatches(submitted: string, expected: string): boolean {
  const a = createHash("sha256").update(submitted, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

function pruneSessions(now: number): void {
  for (const [id, expiresAt] of sessions) {
    if (expiresAt <= now) sessions.delete(id);
  }
}

function createSession(): string {
  const now = Date.now();
  pruneSessions(now);
  while (sessions.size >= SESSION_LIMIT) {
    const oldest = sessions.keys().next().value as string | undefined;
    if (!oldest) break;
    sessions.delete(oldest);
  }
  const id = randomUUID();
  sessions.set(id, now + SESSION_TTL_MS);
  return id;
}

function hasValidSession(c: Context): boolean {
  const id = getCookie(c, SESSION_COOKIE);
  if (!id) return false;
  const expiresAt = sessions.get(id);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    sessions.delete(id);
    return false;
  }
  return true;
}

function isHttps(c: Context): boolean {
  const forwarded = c.req.header("x-forwarded-proto");
  if (forwarded && forwarded.split(",")[0].trim().toLowerCase() === "https") {
    return true;
  }
  return new URL(c.req.url).protocol === "https:";
}

function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type Tone = "on" | "off" | "plain";

function formatValue(value: unknown): { text: string; tone: Tone } {
  if (typeof value === "boolean") {
    return { text: value ? "Enabled" : "Disabled", tone: value ? "on" : "off" };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return { text: "None", tone: "plain" };
    const items = value.map((item) =>
      item && typeof item === "object"
        ? String((item as any).ip ?? JSON.stringify(item))
        : String(item),
    );
    return { text: items.join(", "), tone: "plain" };
  }
  if (value === undefined || value === null || value === "") {
    return { text: "Not set", tone: "plain" };
  }
  return { text: String(value), tone: "plain" };
}

type Section = { title: string; rows: { label: string; key: keyof AppConfig }[] };

/** Every setting the middleware enforces, grouped like the online dashboard. */
const SECTIONS: Section[] = [
  {
    title: "Blocking mode",
    rows: [{ label: "Block mode enabled", key: "blockModeEnabled" }],
  },
  {
    title: "Injection & exploit protection",
    rows: [
      { label: "Block SQL injection", key: "blockSqlInjection" },
      { label: "Block shell injection", key: "blockShellInjection" },
      { label: "Block path traversal", key: "blockPathTraversal" },
      { label: "Block SSRF", key: "blockSsrf" },
      { label: "Block XSS", key: "blockXss" },
      { label: "Block NoSQL injection", key: "blockNosqlInjection" },
      { label: "Block prototype pollution", key: "blockPrototypePollution" },
      { label: "Block brute force", key: "blockBruteforce" },
      { label: "Block HTTP DoS", key: "blockHttpDos" },
      { label: "Block HTTP exploits", key: "blockHttpExploit" },
      { label: "Block botnets", key: "blockBotnets" },
    ],
  },
  {
    title: "Sensitive paths & decoys",
    rows: [
      { label: "Block sensitive paths", key: "blockSensitivePaths" },
      {
        label: "Auto-block sensitive path probes",
        key: "autoBlockSensitivePaths",
      },
      { label: "Sensitive path threshold", key: "sensitivePathThreshold" },
      {
        label: "Sensitive path window (seconds)",
        key: "sensitivePathWindowSeconds",
      },
      {
        label: "Sensitive path ban (seconds)",
        key: "sensitivePathBanDurationSeconds",
      },
      { label: "Serve fake sensitive files", key: "falseSensitiveFiles" },
      { label: "Randomize decoy persona", key: "decoyRandomize" },
      { label: "Decoy seed", key: "decoySeed" },
      { label: "Include canary token", key: "decoyIncludeCanary" },
    ],
  },
  {
    title: "Network, geo & IP rules",
    rows: [
      { label: "Block TOR exit nodes", key: "blockTor" },
      { label: "Block VPN networks", key: "blockVpn" },
      { label: "Blocked countries", key: "blockCountries" },
      { label: "Blocked IPs", key: "blockIps" },
      { label: "Allowlisted IPs", key: "allowlistIps" },
      { label: "Apply administrator banned IPs", key: "blockAdminBannedIps" },
      { label: "Administrator banned IPs", key: "adminBannedIps" },
    ],
  },
  {
    title: "Bots & scrapers",
    rows: [
      { label: "Block ad bots", key: "blockAdBots" },
      { label: "Block AI assistants", key: "blockAiAssistants" },
      { label: "Block AI scrapers", key: "blockAiScrapers" },
      { label: "Block AI search crawlers", key: "blockAiSearchCrawlers" },
      { label: "Block data harvesters", key: "blockDataHarvesters" },
    ],
  },
  {
    title: "DDoS & rate limits",
    rows: [
      { label: "DDoS protection", key: "ddosProtection" },
      { label: "DDoS threshold (requests/minute)", key: "ddosThresholdRpm" },
    ],
  },
  {
    title: "Logging & outbound monitoring",
    rows: [
      { label: "Monitor outbound connections", key: "monitorOutbound" },
      { label: "Batch logging", key: "batchLoggingEnabled" },
      { label: "Batch interval (seconds)", key: "batchLoggingIntervalSeconds" },
      { label: "Only log threats", key: "onlyLogThreats" },
      { label: "Log unique IPs only", key: "logUniqueIpsOnly" },
      { label: "Unique IP cooldown (seconds)", key: "uniqueIpCooldownSeconds" },
      { label: "Event retention (events)", key: "eventsLimit" },
    ],
  },
];

const PAGE_STYLE = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 2rem 1rem; background: #0b1220; color: #e2e8f0;
         font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
  .wrap { max-width: 960px; margin: 0 auto; }
  .narrow { max-width: 420px; }
  .topbar { display: flex; justify-content: space-between; align-items: flex-start;
            gap: 1rem; margin-bottom: 1.5rem; }
  h1 { font-size: 1.4rem; margin: 0 0 .25rem; }
  h2 { font-size: .8rem; margin: 0 0 .75rem; color: #7dd3fc;
       text-transform: uppercase; letter-spacing: .05em; }
  .sub { margin: 0; color: #94a3b8; font-size: .85rem; }
  .card { background: #111c2e; border: 1px solid #1e293b; border-radius: 10px;
          padding: 1rem 1.25rem; margin-bottom: 1rem; }
  table { width: 100%; border-collapse: collapse; font-size: .875rem; }
  td { padding: .3rem 0; border-bottom: 1px solid #1e293b; vertical-align: top; }
  td:last-child { text-align: right; }
  tr:last-child td { border-bottom: none; }
  .on { color: #4ade80; } .off { color: #f87171; } .plain { color: #e2e8f0; }
  form { margin: 0; }
  label { display: block; font-size: .8rem; color: #94a3b8; margin-bottom: .35rem; }
  input[type=password] { width: 100%; padding: .6rem .7rem; border-radius: 8px;
                         border: 1px solid #334155; background: #0b1220;
                         color: inherit; font-size: 1rem; }
  button { margin-top: .75rem; width: 100%; padding: .6rem .7rem; border: 0;
           border-radius: 8px; background: #0ea5e9; color: #04121f;
           font-weight: 600; font-size: .95rem; cursor: pointer; }
  button.ghost { width: auto; margin: 0; background: transparent; color: #7dd3fc;
                 border: 1px solid #334155; padding: .4rem .8rem; font-size: .8rem; }
  .err { margin: 0 0 .75rem; color: #fca5a5; font-size: .85rem; }
  .note { margin: .5rem 0 0; color: #64748b; font-size: .75rem; }
`;

function pageShell(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
${body}
</body>
</html>`;
}

function renderLoginPage(error?: string): string {
  return pageShell(
    "WebDefender offline access",
    `<div class="wrap narrow">
  <h1>WebDefender</h1>
  <p class="sub">Offline mode — enter the password from DEFENDER_PASSWORD.</p>
  <div class="card">
    ${error ? `<p class="err">${escapeHtml(error)}</p>` : ""}
    <form method="post" action="/webdefender/login">
      <label for="password">Password</label>
      <input id="password" name="password" type="password"
             autocomplete="current-password" required autofocus>
      <button type="submit">Unlock dashboard</button>
    </form>
  </div>
</div>`,
  );
}

function renderUnavailablePage(reason: string): string {
  return pageShell(
    "WebDefender offline mode unavailable",
    `<div class="wrap narrow">
  <h1>WebDefender</h1>
  <p class="sub">Offline mode is enabled but not usable.</p>
  <div class="card"><p class="err">${escapeHtml(reason)}</p></div>
</div>`,
  );
}

function renderDashboard(config: AppConfig): string {
  const sections = SECTIONS.map((section) => {
    const rows = section.rows
      .map((row) => {
        const value = formatValue((config as any)[row.key]);
        return `<tr><td>${escapeHtml(row.label)}</td><td class="${value.tone}">${escapeHtml(value.text)}</td></tr>`;
      })
      .join("");
    return `<div class="card"><h2>${escapeHtml(section.title)}</h2><table>${rows}</table></div>`;
  }).join("");

  const routes = config.routes.length
    ? `<div class="card"><h2>Tracked routes</h2><table>${config.routes
        .map(
          (route) =>
            `<tr><td>${escapeHtml(route.method)} ${escapeHtml(route.path)}</td><td class="plain">${
              route.rateLimitEnabled
                ? `${route.rateLimitRequests} / ${route.rateLimitWindowSeconds}s`
                : "No rate limit"
            }</td></tr>`,
        )
        .join("")}</table></div>`
    : "";

  return pageShell(
    "WebDefender offline dashboard",
    `<div class="wrap">
  <div class="topbar">
    <div>
      <h1>WebDefender</h1>
      <p class="sub">Offline mode — configuration is defined in code and enforced exactly as shown.</p>
    </div>
    <form method="post" action="/webdefender/logout">
      <button class="ghost" type="submit">Sign out</button>
    </form>
  </div>
  ${sections}
  ${routes}
  <p class="note">Source: server/config/webdefender.ts · App id: ${escapeHtml(config.appId || "offline")}</p>
</div>`,
  );
}

export function createOfflineDashboardRouter(
  options: { getConfig?: () => AppConfig | null } = {},
): Hono {
  const router = new Hono();
  const getConfig = options.getConfig ?? (() => getDefenderConfigSnapshot());

  const loginLimiter = rateLimiter(
    5,
    60_000,
    "def_offline_login",
    (retryAfter) => ({
      error: "Too many login attempts. Try again later.",
      retry_after: retryAfter,
    }),
  );

  router.get("/", (c) => {
    if (!passwordUsable()) {
      return c.html(
        renderUnavailablePage(
          `DEFENDER_PASSWORD must be set to at least ${MIN_PASSWORD_LENGTH} characters.`,
        ),
        503,
        NO_STORE,
      );
    }
    if (!hasValidSession(c)) {
      return c.html(renderLoginPage(), 200, NO_STORE);
    }
    const config = getConfig();
    if (!config) {
      return c.html(
        renderUnavailablePage(
          "Defender configuration is not ready yet. Reload in a moment.",
        ),
        503,
        NO_STORE,
      );
    }
    return c.html(renderDashboard(config), 200, NO_STORE);
  });

  router.post("/login", loginLimiter, async (c) => {
    if (!passwordUsable()) {
      return c.html(
        renderUnavailablePage(
          `DEFENDER_PASSWORD must be set to at least ${MIN_PASSWORD_LENGTH} characters.`,
        ),
        503,
        NO_STORE,
      );
    }

    const body = await c.req
      .parseBody()
      .catch(() => ({}) as Record<string, unknown>);
    const submitted = typeof body.password === "string" ? body.password : "";

    if (!submitted || !passwordMatches(submitted, getPassword())) {
      return c.html(renderLoginPage("Incorrect password."), 401, NO_STORE);
    }

    setCookie(c, SESSION_COOKIE, createSession(), {
      path: "/webdefender",
      httpOnly: true,
      sameSite: "Strict",
      secure: isHttps(c),
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });
    return c.redirect("/webdefender", 303);
  });

  router.post("/logout", (c) => {
    const id = getCookie(c, SESSION_COOKIE);
    if (id) sessions.delete(id);
    deleteCookie(c, SESSION_COOKIE, { path: "/webdefender" });
    return c.redirect("/webdefender", 303);
  });

  return router;
}

/**
 * Mounts the offline dashboard at /webdefender. `app.route()` only matches the
 * exact prefix, so the trailing-slash variant is redirected explicitly instead
 * of falling through to the SPA.
 */
export function mountOfflineDashboard(
  app: Hono,
  options: { getConfig?: () => AppConfig | null } = {},
): void {
  app.route("/webdefender", createOfflineDashboardRouter(options));
  app.get("/webdefender/", (c) => c.redirect("/webdefender", 301));
}
