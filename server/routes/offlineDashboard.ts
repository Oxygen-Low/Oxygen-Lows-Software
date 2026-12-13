import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { AppConfig } from "@oxygenlow/webdefender";
import { rateLimiter } from "../lib/rateLimiter.ts";
import { getDefenderConfigSnapshot } from "../lib/defenderRuntime.ts";
import {
  OFFLINE_DASH_LOCALES,
  fillTemplate,
  resolveOfflineDashLocale,
  type OfflineDashSection,
  type OfflineDashStrings,
  type OfflineSettingKey,
} from "./offlineDashboard.i18n.ts";

/**
 * Offline (API-less) WebDefender dashboard.
 *
 * Serves a read-only view of the config the defender middleware is enforcing.
 * Access is a single shared password from DEFENDER_PASSWORD; the page is mounted
 * only when WEB_DEFENDER_OFFLINE_MODE is enabled (see server/config/webdefender.ts).
 * Strings come from offlineDashboard.i18n.ts and follow Accept-Language.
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

/** Locale + strings for a request, plus the headers that carry them. */
function localize(c: Context) {
  const locale = resolveOfflineDashLocale(c.req.header("accept-language"));
  const strings = OFFLINE_DASH_LOCALES[locale];
  const headers = { ...NO_STORE, "Content-Language": locale };
  return { locale, strings, headers };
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

function formatValue(
  value: unknown,
  strings: OfflineDashStrings,
): { text: string; tone: Tone } {
  if (typeof value === "boolean") {
    return value
      ? { text: strings.enabled, tone: "on" }
      : { text: strings.disabled, tone: "off" };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return { text: strings.none, tone: "plain" };
    const items = value.map((item) =>
      item && typeof item === "object"
        ? String((item as any).ip ?? JSON.stringify(item))
        : String(item),
    );
    return { text: items.join(", "), tone: "plain" };
  }
  if (value === undefined || value === null || value === "") {
    return { text: strings.notSet, tone: "plain" };
  }
  return { text: String(value), tone: "plain" };
}

type Section = { title: OfflineDashSection; rows: OfflineSettingKey[] };

/** Every setting the middleware enforces, grouped like the online dashboard. */
const SECTIONS: Section[] = [
  {
    title: "blockingMode",
    rows: ["blockModeEnabled"],
  },
  {
    title: "injection",
    rows: [
      "blockSqlInjection",
      "blockShellInjection",
      "blockPathTraversal",
      "blockSsrf",
      "blockXss",
      "blockNosqlInjection",
      "blockPrototypePollution",
      "blockBruteforce",
      "blockHttpDos",
      "blockHttpExploit",
      "blockBotnets",
    ],
  },
  {
    title: "sensitivePaths",
    rows: [
      "blockSensitivePaths",
      "autoBlockSensitivePaths",
      "sensitivePathThreshold",
      "sensitivePathWindowSeconds",
      "sensitivePathBanDurationSeconds",
      "falseSensitiveFiles",
      "decoyRandomize",
      "decoySeed",
      "decoyIncludeCanary",
    ],
  },
  {
    title: "network",
    rows: [
      "blockTor",
      "blockVpn",
      "blockCountries",
      "blockIps",
      "allowlistIps",
      "blockAdminBannedIps",
      "adminBannedIps",
    ],
  },
  {
    title: "bots",
    rows: [
      "blockAdBots",
      "blockAiAssistants",
      "blockAiScrapers",
      "blockAiSearchCrawlers",
      "blockDataHarvesters",
    ],
  },
  {
    title: "ddos",
    rows: ["ddosProtection", "ddosThresholdRpm"],
  },
  {
    title: "logging",
    rows: [
      "monitorOutbound",
      "batchLoggingEnabled",
      "batchLoggingIntervalSeconds",
      "onlyLogThreats",
      "logUniqueIpsOnly",
      "uniqueIpCooldownSeconds",
      "eventsLimit",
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

function pageShell(locale: string, title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="${escapeHtml(locale)}">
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

function renderLoginPage(
  strings: OfflineDashStrings,
  locale: string,
  error?: string,
): string {
  return pageShell(
    locale,
    strings.htmlTitle,
    `<div class="wrap narrow">
  <h1>${escapeHtml(strings.heading)}</h1>
  <p class="sub">${escapeHtml(strings.loginSubtitle)}</p>
  <div class="card">
    ${error ? `<p class="err">${escapeHtml(error)}</p>` : ""}
    <form method="post" action="/webdefender/login">
      <label for="password">${escapeHtml(strings.passwordLabel)}</label>
      <input id="password" name="password" type="password"
             autocomplete="current-password" required autofocus>
      <button type="submit">${escapeHtml(strings.unlock)}</button>
    </form>
  </div>
</div>`,
  );
}

function renderUnavailablePage(
  strings: OfflineDashStrings,
  locale: string,
  reason: string,
): string {
  return pageShell(
    locale,
    strings.unavailableTitle,
    `<div class="wrap narrow">
  <h1>${escapeHtml(strings.heading)}</h1>
  <p class="sub">${escapeHtml(strings.unavailableSubtitle)}</p>
  <div class="card"><p class="err">${escapeHtml(reason)}</p></div>
</div>`,
  );
}

function renderDashboard(
  config: AppConfig,
  strings: OfflineDashStrings,
  locale: string,
): string {
  const sections = SECTIONS.map((section) => {
    const rows = section.rows
      .map((key) => {
        const value = formatValue((config as any)[key], strings);
        return `<tr><td>${escapeHtml(strings.settings[key])}</td><td class="${value.tone}">${escapeHtml(value.text)}</td></tr>`;
      })
      .join("");
    return `<div class="card"><h2>${escapeHtml(strings.sections[section.title])}</h2><table>${rows}</table></div>`;
  }).join("");

  const routes = config.routes.length
    ? `<div class="card"><h2>${escapeHtml(strings.sections.routes)}</h2><table>${config.routes
        .map(
          (route) =>
            `<tr><td>${escapeHtml(route.method)} ${escapeHtml(route.path)}</td><td class="plain">${
              route.rateLimitEnabled
                ? `${route.rateLimitRequests} / ${route.rateLimitWindowSeconds}s`
                : escapeHtml(strings.noRateLimit)
            }</td></tr>`,
        )
        .join("")}</table></div>`
    : "";

  const sourceNote = fillTemplate(strings.sourceNote, {
    appId: config.appId || "offline",
  });

  return pageShell(
    locale,
    strings.htmlTitle,
    `<div class="wrap">
  <div class="topbar">
    <div>
      <h1>${escapeHtml(strings.heading)}</h1>
      <p class="sub">${escapeHtml(strings.dashboardSubtitle)}</p>
    </div>
    <form method="post" action="/webdefender/logout">
      <button class="ghost" type="submit">${escapeHtml(strings.signOut)}</button>
    </form>
  </div>
  ${sections}
  ${routes}
  <p class="note">${escapeHtml(sourceNote)}</p>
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

  const missingPasswordReason = (strings: OfflineDashStrings) =>
    fillTemplate(strings.passwordMissing, { min: MIN_PASSWORD_LENGTH });

  router.get("/", (c) => {
    const { locale, strings, headers } = localize(c);

    if (!passwordUsable()) {
      return c.html(
        renderUnavailablePage(strings, locale, missingPasswordReason(strings)),
        503,
        headers,
      );
    }
    if (!hasValidSession(c)) {
      return c.html(renderLoginPage(strings, locale), 200, headers);
    }
    const config = getConfig();
    if (!config) {
      return c.html(
        renderUnavailablePage(strings, locale, strings.notReady),
        503,
        headers,
      );
    }
    return c.html(renderDashboard(config, strings, locale), 200, headers);
  });

  router.post("/login", loginLimiter, async (c) => {
    const { locale, strings, headers } = localize(c);

    if (!passwordUsable()) {
      return c.html(
        renderUnavailablePage(strings, locale, missingPasswordReason(strings)),
        503,
        headers,
      );
    }

    const body = await c.req
      .parseBody()
      .catch(() => ({}) as Record<string, unknown>);
    const submitted = typeof body.password === "string" ? body.password : "";

    if (!submitted || !passwordMatches(submitted, getPassword())) {
      return c.html(
        renderLoginPage(strings, locale, strings.incorrectPassword),
        401,
        headers,
      );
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