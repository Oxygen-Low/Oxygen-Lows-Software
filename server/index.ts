import "dotenv/config";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { compress } from "hono/compress";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { demoRouter } from "./routes/demo.ts";
import { proxyRouter } from "./routes/proxy.ts";
import { adminSupportRouter } from "./routes/adminSupport.ts";
import { adminVerificationRouter } from "./routes/adminVerification.ts";
import { assetsRouter } from "./routes/assets.ts";
import { aiRouter } from "./routes/ai.ts";
import { imageGenRouter } from "./routes/imageGen.ts";
import { vpnRouter } from "./routes/vpn.ts";
import { defenderRouter } from "./routes/webdefender.ts";
import { simplecookiesRouter } from "./routes/simplecookies.ts";
import { storageRouter } from "./routes/storage.ts";
import { agentSearchRouter } from "./routes/agentSearch.ts";
import { authRouter } from "./routes/auth.ts";
import { oauthRouter } from "./routes/oauth.ts";
import { dataRouter } from "./routes/data.ts";
import { surveysRouter } from "./routes/surveys.ts";
import { realtimeRouter } from "./routes/realtime.ts";
import { notificationsRouter } from "./routes/notifications.ts";
import { adminNotificationsRouter } from "./routes/adminNotifications.ts";
import { adminUsersRouter } from "./routes/adminUsers.ts";
import { userActivityRouter } from "./routes/activity.ts";
import { trustpilotRouter } from "./routes/trustpilot.ts";
import { adminWebdefenderRouter } from "./routes/adminWebdefender.ts";
import { adminCsamRouter } from "./routes/adminCsam.ts";
import { browserRouter } from "./routes/browser.ts";
import { webmasterRouter } from "./routes/webmaster.ts";
import { chessRouter } from "./routes/chess.ts";
import { modelsRouter } from "./routes/models.ts";
import { v1Router } from "./routes/v1.ts";
import { contentTestRouter } from "./routes/contentTest.ts";
import { agentsRouter } from "./routes/agents.ts";
import { customGamesRouter } from "./routes/customGames.ts";
import { datasetsRouter } from "./routes/datasets.ts";
import { modelSearchRouter } from "./routes/modelSearch.ts";
import { socialImportRouter } from "./routes/socialImport.ts";
import { encryptedAccessRouter } from "./routes/encryptedAccess.ts";
import { mountOfflineDashboard } from "./routes/offlineDashboard.ts";
import { resumeInterruptedCrawls } from "./lib/oxylowCrawler.ts";
import {
  getActiveDefenderBannedIps,
  publicDefenderBannedIp,
} from "./lib/defenderBannedIps.ts";
import { defenderMiddleware, initDefender } from "./lib/defenderRuntime.ts";
import {
  WEB_DEFENDER_OFFLINE_MODE,
  isOfflineDashboardPath,
} from "./config/webdefender.ts";
import { getSeoMetadata, ALL_INTERNAL_NAV_LINKS } from "../shared/seo.ts";
import { broadcastChange } from "./lib/realtime.ts";
import {
  setRealtimeBroadcast,
  wipeServerPasswordsAndMigrateSchema,
} from "./lib/dataStore.ts";

// Wire up the real-time broadcast so every support table mutation notifies
// connected SSE clients.
setRealtimeBroadcast(broadcastChange);

// Wipes any legacy password_hash and salt fields from server-stored user records
wipeServerPasswordsAndMigrateSchema();

const app = new Hono();

// Register outside secureHeaders so its post-handler defaults cannot overwrite
// the isolation required by responses containing untrusted documents.
app.use("*", async (c, next) => {
  await next();
  const path = c.req.path;
  const browserDocument = path === "/api/browser/proxy";
  const storedDocument = path.startsWith("/api/storage/download/") || path.startsWith("/api/storage/public/");
  if (browserDocument || storedDocument) {
    const policy = c.res.headers.get("Content-Security-Policy") || "";
    const sandbox = browserDocument ? "sandbox allow-scripts" : "sandbox";
    // The proxy route already emits its own sandbox directive; avoid sending a
    // duplicate, which browsers warn about and may resolve inconsistently.
    const alreadySandboxed = /(?:^|;)\s*sandbox\b/i.test(policy);
    c.header("Content-Security-Policy", alreadySandboxed ? policy : `${sandbox}; ${policy}`);
    c.header("X-Content-Type-Options", "nosniff");
  }
});

const apiBodyLimit = bodyLimit({ maxSize: 10 * 1024 * 1024 });
app.use("*", (c, next) => {
  // Full file uploads have their own quota-sized limit; chunks stay bounded.
  if (c.req.path.startsWith("/api/storage/upload/")) return next();
  return apiBodyLimit(c, next);
});

app.use(compress());

let defenderRuntimePromise: Promise<unknown> | null = null;

/**
 * Paths that never carry user-supplied input and therefore do not need the
 * WebDefender round-trip. Serving the SPA shell / static assets through the
 * defender added several cold outbound fetches to the document TTFB (~1s).
 * All /api/* routes remain fully protected.
 */
function isStaticShellPath(path: string): boolean {
  if (path === "/") return true;
  if (path.startsWith("/assets/")) return true;
  // Known static files served from dist/spa (icons, manifests, SEO docs, etc.).
  if (/\.[a-z0-9]+$/i.test(path)) return true;
  return (
    path === "/favicon.svg" ||
    path === "/favicon.ico" ||
    path === "/apple-touch-icon.png" ||
    path.startsWith("/icons/")
  );
}

app.use("*", async (c, next) => {
  if (isStaticShellPath(c.req.path)) {
    return next();
  }
  // The offline dashboard must always be reachable, even when the operator's
  // own TOR/VPN/DDoS rules would otherwise block them from it.
  if (isOfflineDashboardPath(c.req.path)) {
    return next();
  }
  if (
    c.req.path.startsWith("/api/webdefender") ||
    c.req.path.startsWith("/api/defender") ||
    c.req.path.startsWith("/api/banned-ips") ||
    c.req.path.startsWith("/api/admin/banned-ips") ||
    c.req.path.startsWith("/api/admin/webdefender") ||
    c.req.path.startsWith("/api/storage") ||
    c.req.path.startsWith("/api/auth") ||
    c.req.path.startsWith("/api/oauth") ||
    c.req.path.startsWith("/api/data") ||
    c.req.path.startsWith("/api/surveys") ||
    c.req.path.startsWith("/api/ai") ||
    c.req.path.startsWith("/api/v1") ||
    c.req.path.startsWith("/v1") ||
    c.req.path.startsWith("/api/realtime") ||
    c.req.path.startsWith("/api/browser") ||
    c.req.path.startsWith("/api/webmaster") ||
    c.req.path.startsWith("/api/chess") ||
    c.req.path.startsWith("/api/agents") ||
    c.req.path.startsWith("/api/custom-games") ||
    c.req.path.startsWith("/api/datasets") ||
    c.req.path.startsWith("/api/model-search") ||
    c.req.path.startsWith("/api/simplecookies")
  ) {
    return next();
  }
  if (!defenderRuntimePromise) {
    defenderRuntimePromise = initDefender(app);
  }
  await defenderRuntimePromise;
  return defenderMiddleware(c, next);
});

const ALLOWED_ORIGINS = ["https://oxygenlow.com", "https://www.oxygenlow.com"];

function isAllowedOrigin(origin: string | undefined): string | undefined {
  if (!origin) return undefined;
  if (ALLOWED_ORIGINS.includes(origin)) return origin;
  // Allow localhost for development
  if (/^https?:\/\/localhost(:\d+)?$/.test(origin)) return origin;
  return undefined;
}

// A05: explicit Content-Security-Policy — Hono's secureHeaders() does NOT emit
// CSP by default, so we must configure it manually.
const secureHeadersMiddleware = secureHeaders({
  contentSecurityPolicy: {
  defaultSrc: ["'self'"],
    scriptSrc: [
      "'self'",
      "'unsafe-inline'",
      "'wasm-unsafe-eval'",
      "blob:",
      "https://unpkg.com",
      "https://cdn.jsdelivr.net",
      "https://invitejs.trustpilot.com",
      "https://widget.trustpilot.com",
    ], // required for Vite HMR in dev, FFmpeg WASM, and Trustpilot review invitations
    workerSrc: ["'self'", "blob:"],
    childSrc: ["'self'", "blob:"],
    styleSrc: [
      "'self'",
      "'unsafe-inline'",
      "https://fonts.googleapis.com",
      "https://widget.trustpilot.com",
    ],
    fontSrc: ["'self'", "https://fonts.gstatic.com", "blob:", "data:"],
    imgSrc: ["'self'", "data:", "blob:", "https:"],
    mediaSrc: ["'self'", "blob:", "data:", "https:"],
    connectSrc: [
      "'self'",
      "blob:",
      "data:",
      "http://127.0.0.1:*",
      "http://localhost:*",
      "ws://127.0.0.1:*",
      "ws://localhost:*",
      "http://127.0.0.1:11434",
      "http://127.0.0.1:1234",
      "http://127.0.0.1:5001",
      "http://127.0.0.1:5000",
      "http://localhost:11434",
      "http://localhost:1234",
      "http://localhost:5001",
      "http://localhost:5000",
      "https://unpkg.com",
      "https://cdn.jsdelivr.net",
      "https://oai.stablehorde.net",
      "https://stablehorde.net",
      "https://api.openai.com",
      "https://api.anthropic.com",
      "https://generativelanguage.googleapis.com",
      "https://openrouter.ai",
      "https://api.x.ai",
      "https://gen.pollinations.ai",
      "https://text.pollinations.ai",
      "https://image.pollinations.ai",
      "https://pollinations.ai",
      "https://*.pollinations.ai",
      "https://datasets-server.huggingface.co",
      "https://huggingface.co",
      "https://invitejs.trustpilot.com",
      "https://widget.trustpilot.com",
      "https://*.trustpilot.com",
    ],
    frameSrc: ["'self'", "blob:", "https://widget.trustpilot.com"],
    frameAncestors: ["'self'"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
  },
  crossOriginOpenerPolicy: "same-origin",
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: "cross-origin",
  xFrameOptions: "SAMEORIGIN",
  xContentTypeOptions: "nosniff",
  referrerPolicy: "strict-origin-when-cross-origin",
  // Strict-Transport-Security is managed at the web server / reverse proxy layer (Plesk / Nginx),
  // which injects `max-age=63072000; includeSubDomains`. Emitting it here in the app layer causes
  // duplicate HSTS headers in HTTP responses, violating RFC 6797 and causing security scanners
  // (such as Aikido and hstspreload) to reject the header as invalid / missing.
  strictTransportSecurity: false,
});

// Proxied third-party pages are untrusted documents that must keep the
// sandboxed, permissive CSP set by the browser proxy route. Applying the
// app-wide CSP here would block their external stylesheets and scripts, so
// serve that route with the browser proxy's own policy instead.
app.use("*", async (c, next) => {
  if (c.req.path === "/api/browser/proxy") {
    await next();
    return;
  }
  await secureHeadersMiddleware(c, next);
});

app.use("*", async (c, next) => {
  await next();
  if (process.env.ENABLE_APP_HSTS === "true") {
    c.header(
      "Strict-Transport-Security",
      "max-age=63072000; includeSubDomains; preload",
    );
  }
});

app.use(
  cors({
    origin: (origin) => isAllowedOrigin(origin) ?? "",
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization", "x-github-token"],
  }),
);

// A09: X-Request-Id for log correlation
app.use("*", async (c, next) => {
  const requestId = c.req.header("x-request-id") || crypto.randomUUID();
  c.set("requestId" as any, requestId);
  await next();
  c.header("X-Request-Id", requestId);
});

export function getLinkHeaders(): string {
  return [
    '</.well-known/api-catalog>; rel="api-catalog"',
    '</api/openapi.json>; rel="service-desc"; type="application/vnd.oai.openapi+json;version=3.0"',
    '</api/docs>; rel="service-doc"; type="text/html"',
    '</llms.txt>; rel="describedby"; type="text/plain"',
    '</auth.md>; rel="describedby"; type="text/markdown"',
    '</.well-known/oauth-protected-resource>; rel="oauth-protected-resource"',
    '</.well-known/oauth-authorization-server>; rel="oauth-authorization-server"',
  ].join(", ");
}

app.use("*", async (c, next) => {
  const path = c.req.path;
  const accept = c.req.header("Accept") || "";
  if (
    accept.includes("text/markdown") &&
    !path.startsWith("/api/") &&
    !path.startsWith("/.well-known/") &&
    path !== "/auth.md" &&
    path !== "/llms.txt" &&
    path !== "/robots.txt" &&
    path !== "/sitemap.xml"
  ) {
    const seo = getSeoMetadata(path);
    const links = (seo.internalLinks || ALL_INTERNAL_NAV_LINKS)
      .map(
        (l) =>
          `- [${l.label}](${l.href})${l.description ? `: ${l.description}` : ""}`,
      )
      .join("\n");

    const h2Sections =
      seo.h2 && seo.h2.length > 0
        ? `\n\n## Key Topics\n${seo.h2.map((h) => `- ${h}`).join("\n")}`
        : "";

    const md = `# ${seo.title}\n\n${seo.description}${h2Sections}\n\n## Related Links\n${links}`;
    const tokens = md.split(/\s+/).length.toString();
    return c.text(md, 200, {
      "Content-Type": "text/markdown; charset=utf-8",
      "x-markdown-tokens": tokens,
      Link: getLinkHeaders(),
    });
  }
  await next();
});

// RFC 8288 / RFC 9727 Link headers for agent discovery on homepage and frontend routes
app.use("*", async (c, next) => {
  const path = c.req.path;
  const isAsset =
    path.startsWith("/api/") ||
    path.startsWith("/.well-known/") ||
    /\.(js|css|png|ico|svg|woff2?|ttf|eot|map|json|xml|txt|jpg|jpeg|gif|webp)$/i.test(
      path,
    );

  if (!isAsset) {
    c.header("Link", getLinkHeaders());
  }

  await next();

  if (!isAsset) {
    c.header("Link", getLinkHeaders());
  }
});

app.get("/health", (c) => c.text("OK"));
app.get("/api/ping", (c) => c.json({ message: "ping" }));

app.get("/users/:username", (c, next) => {
  const username = c.req.param("username");
  if (username && username.toLowerCase() === "oxygen-low") {
    return c.redirect("/users/oxygenlow", 301);
  }
  return next();
});
app.get("/users/:username/*", (c, next) => {
  const username = c.req.param("username");
  if (username && username.toLowerCase() === "oxygen-low") {
    return c.redirect("/users/oxygenlow", 301);
  }
  return next();
});

app.get("/sitemap.xml", (c) => {
  const host = c.req.header("host") || "oxygenlow.com";
  const protocol = (c.req.header("x-forwarded-proto") || "https")
    .split(",")[0]
    .trim();
  const baseUrl = `${protocol}://${host}`;
  const today = new Date().toISOString().split("T")[0];

  const urls = [
    {
      loc: `${baseUrl}/`,
      changefreq: "daily",
      priority: "1.0",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps`,
      changefreq: "daily",
      priority: "0.9",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/chatbot`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/file-compressor`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/public-characters`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/data-save`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/qrcode-generator`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/llm-agent`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/agent-search`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/webdefender`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/simplecookies`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/base64-encoder`,
      changefreq: "weekly",
      priority: "0.7",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/json-formatter`,
      changefreq: "weekly",
      priority: "0.7",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/vpn`,
      changefreq: "weekly",
      priority: "0.7",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/apps/datasets`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/games`,
      changefreq: "daily",
      priority: "0.9",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/games/chess`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/games/minesweeper`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/games/solitaire`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/games/poker`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/games/sudoku`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/games/wordsearch`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/download`,
      changefreq: "weekly",
      priority: "0.8",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/auth`,
      changefreq: "monthly",
      priority: "0.7",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/privacy`,
      changefreq: "monthly",
      priority: "0.5",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/terms`,
      changefreq: "monthly",
      priority: "0.5",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/eula`,
      changefreq: "monthly",
      priority: "0.5",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/dmca`,
      changefreq: "monthly",
      priority: "0.5",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/acceptable-use`,
      changefreq: "monthly",
      priority: "0.5",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/legal`,
      changefreq: "monthly",
      priority: "0.6",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/license`,
      changefreq: "monthly",
      priority: "0.5",
      lastmod: today,
    },
    {
      loc: `${baseUrl}/support`,
      changefreq: "monthly",
      priority: "0.6",
      lastmod: today,
    },
  ];

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u) => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`,
  )
  .join("\n")}
</urlset>`;

  return c.text(sitemap, 200, {
    "Content-Type": "application/xml",
    "Cache-Control": "public, max-age=3600",
  });
});

app.get("/auth.md", (c) => {
  const host = c.req.header("host") || "oxygenlow.com";
  const protocol = (c.req.header("x-forwarded-proto") || "https")
    .split(",")[0]
    .trim();
  const baseUrl = `${protocol}://${host}`;

  const content = `# auth.md

This document describes how AI agents and automated clients can authenticate with **Oxygen Low's Software** (\`${baseUrl}\`).

## Agent Audience

This service is open to any AI agent or automated client. Agents may access public resources anonymously or register for a bearer token to access authenticated endpoints.

## Discovery Documents

- **OAuth Protected Resource Metadata**: \`${baseUrl}/.well-known/oauth-protected-resource\`
- **OAuth Authorization Server Metadata**: \`${baseUrl}/.well-known/oauth-authorization-server\`

The authorization server metadata includes a machine-readable \`agent_auth\` block that describes all supported registration flows.

## Registration Endpoint

- **Register**: \`POST ${baseUrl}/agent/auth\`
- **Revoke**: \`POST ${baseUrl}/agent/auth/revoke\`
- **Claim**: \`GET ${baseUrl}/agent/auth/claim\`

## Supported Authentication Methods

### 1. Identity Assertion — ID-JAG (JWT Authorization Grant)

Agents with a signed JWT Authorization Grant can exchange it for a bearer token.

- **Assertion type**: \`urn:ietf:params:oauth:token-type:id-jag\`
- **Credential type**: \`bearer\`
- **Register**: \`POST ${baseUrl}/agent/auth\` with assertion in request body
- **Revoke**: \`POST ${baseUrl}/agent/auth/revoke\`
- **Revocation event**: \`urn:ietf:params:oauth:event-type:token-revoked\`

### 2. Identity Assertion — Verified Email

Agents with a verified email identity claim can register and obtain a bearer token.

- **Assertion type**: \`verified_email\`
- **Credential type**: \`bearer\`
- **Register**: \`POST ${baseUrl}/agent/auth\` with email assertion
- **Claim**: \`GET ${baseUrl}/agent/auth/claim\`

### 3. Anonymous Access

Agents without an identity can obtain an anonymous bearer token for access to public resources.

- **Credential type**: \`bearer\`
- **Claim**: \`GET ${baseUrl}/agent/auth/claim\`

## Using Credentials

All bearer tokens must be sent in the HTTP \`Authorization\` header:

\`\`\`
Authorization: Bearer <token>
\`\`\`

Tokens provide access to API resources scoped under the permissions granted at registration time. See the Authorization Server metadata for the full list of supported scopes.
`;

  return c.text(content, 200, {
    "Content-Type": "text/markdown",
    "Cache-Control": "public, max-age=3600",
  });
});

app.get("/.well-known/oauth-protected-resource", (c) => {
  const host = c.req.header("host") || "oxygenlow.com";
  const protocol = (c.req.header("x-forwarded-proto") || "https")
    .split(",")[0]
    .trim();
  const baseUrl = `${protocol}://${host}`;

  return c.json({
    resource: baseUrl,
    authorization_servers: [baseUrl],
    scopes_supported: ["read", "write"],
    bearer_methods_supported: ["header"],
  });
});

app.get("/.well-known/oauth-authorization-server", (c) => {
  const host = c.req.header("host") || "oxygenlow.com";
  const protocol = (c.req.header("x-forwarded-proto") || "https")
    .split(",")[0]
    .trim();
  const baseUrl = `${protocol}://${host}`;

  return c.json(
    {
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/oauth/authorize`,
      token_endpoint: `${baseUrl}/api/oauth/token`,
      scopes_supported: [
        "username",
        "display_name",
        "email",
        "profile_picture",
        "bio",
      ],
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      agent_auth: {
        skill: "agent-registration",
        register_uri: `${baseUrl}/agent/auth`,
        methods: [
          {
            identity_types_supported: ["identity_assertion"],
            identity_assertion: {
              assertion_types_supported: [
                "urn:ietf:params:oauth:token-type:id-jag",
              ],
            },
            credential_types_supported: ["bearer"],
            revocation_uri: `${baseUrl}/agent/auth/revoke`,
            events_supported: [
              "urn:ietf:params:oauth:event-type:token-revoked",
            ],
          },
          {
            identity_types_supported: ["identity_assertion"],
            identity_assertion: {
              assertion_types_supported: ["verified_email"],
            },
            credential_types_supported: ["bearer"],
            claim_uri: `${baseUrl}/agent/auth/claim`,
          },
          {
            identity_types_supported: ["anonymous"],
            anonymous: {
              credential_types_supported: ["bearer"],
            },
            claim_uri: `${baseUrl}/agent/auth/claim`,
          },
        ],
      },
    },
    200,
    {
      "Cache-Control": "public, max-age=3600",
    },
  );
});

app.get("/.well-known/api-catalog", (c) => {
  const host = c.req.header("host") || "oxygenlow.com";
  const protocol = (c.req.header("x-forwarded-proto") || "https")
    .split(",")[0]
    .trim();
  const baseUrl = `${protocol}://${host}`;

  const catalog = {
    linkset: [
      {
        anchor: `${baseUrl}/api`,
        "service-desc": [
          {
            href: `${baseUrl}/api/openapi.json`,
            type: "application/vnd.oai.openapi+json;version=3.0",
          },
        ],
        "service-doc": [
          {
            href: `${baseUrl}/api/docs`,
            type: "text/html",
          },
        ],
        status: [
          {
            href: `${baseUrl}/health`,
            type: "application/json",
          },
        ],
      },
      {
        anchor: `${baseUrl}/api/ai`,
        "service-desc": [
          {
            href: `${baseUrl}/api/openapi.json#/paths/~1api~1ai`,
            type: "application/vnd.oai.openapi+json;version=3.0",
          },
        ],
        "service-doc": [
          {
            href: `${baseUrl}/api/docs#ai`,
            type: "text/html",
          },
        ],
      },
    ],
  };

  return c.json(catalog, 200, {
    "Content-Type": "application/linkset+json",
    "Cache-Control": "public, max-age=3600",
  });
});

app.post("/agent/auth", async (c) => {
  return c.json({
    status: "ok",
    message: "Agent authentication endpoint",
    token_type: "bearer",
  });
});

app.post("/agent/auth/revoke", async (c) => {
  return c.json({
    status: "ok",
    message: "Agent token revocation endpoint",
  });
});

app.all("/agent/auth/claim", async (c) => {
  return c.json({
    status: "ok",
    message: "Agent token claim endpoint",
    token_type: "bearer",
  });
});

app.get("/api/openapi.json", (c) => {
  const host = c.req.header("host") || "oxygenlow.com";
  const protocol = (c.req.header("x-forwarded-proto") || "https")
    .split(",")[0]
    .trim();
  const baseUrl = `${protocol}://${host}`;

  const openapiSpec = {
    openapi: "3.0.3",
    info: {
      title: "Oxygen Low's Software API",
      version: "1.0.0",
      description:
        "API services for Oxygen Low's Software platform, including AI agents, VPN, support, and authentication metadata.",
      contact: {
        name: "Oxygen Low's Software Support",
        url: `${baseUrl}/legal`,
      },
    },
    servers: [
      {
        url: baseUrl,
        description: "Current environment",
      },
    ],
    paths: {
      "/health": {
        get: {
          summary: "Health Check",
          description: "Returns health status of the server.",
          responses: {
            "200": {
              description: "Server is healthy",
              content: {
                "text/plain": { schema: { type: "string", example: "OK" } },
              },
            },
          },
        },
      },
      "/api/ping": {
        get: {
          summary: "Ping",
          description: "Ping the API server.",
          responses: {
            "200": {
              description: "Ping response",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      message: { type: "string", example: "ping" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/api/demo": {
        get: {
          summary: "Demo Endpoint",
          description: "Demonstration API endpoint.",
          responses: {
            "200": {
              description: "Demo message",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { message: { type: "string" } },
                  },
                },
              },
            },
          },
        },
      },
      "/api/ai": {
        post: {
          summary: "AI Prompt Completion",
          description: "Process prompts with AI models.",
          responses: {
            "200": {
              description: "AI response",
            },
          },
        },
      },
      "/v1/chat/completions": {
        post: {
          summary: "Free AI Chat Completions",
          description: "OpenAI-compatible text completion completely accessible for free without API keys. Rate limited to 60 requests per minute per IP.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    model: { type: "string", example: "Fast", description: "Model name or alias (Fast, Smart, Writing, llama-3.2-3b, gpt-3.5-turbo, etc.)" },
                    messages: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          role: { type: "string", example: "user" },
                          content: { type: "string", example: "Hello!" }
                        }
                      }
                    },
                    stream: { type: "boolean", example: false }
                  },
                  required: ["messages"]
                }
              }
            }
          },
          responses: {
            "200": { description: "OpenAI-compatible completion object or SSE stream" },
            "429": { description: "Rate limit exceeded (60 requests per minute per IP)" }
          }
        }
      },
      "/v1/images/generations": {
        post: {
          summary: "Free AI Image Generation",
          description: "OpenAI-compatible image generation completely accessible for free without API keys. Rate limited to 60 requests per minute per IP.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    prompt: { type: "string", example: "A cute red panda wearing glasses" },
                    model: { type: "string", example: "quality", description: "quality, fast, anime, pixel_art, realistic, cartoon, simplistic, dall-e-3" },
                    size: { type: "string", example: "512x512" },
                    response_format: { type: "string", example: "url", enum: ["url", "b64_json"] }
                  },
                  required: ["prompt"]
                }
              }
            }
          },
          responses: {
            "200": { description: "OpenAI-compatible image generation response with URLs or base64 JSON" },
            "429": { description: "Rate limit exceeded (60 requests per minute per IP)" }
          }
        }
      },
      "/v1/models": {
        get: {
          summary: "List Free AI Models",
          description: "Returns the list of free text and image generation models available via /v1 and /api/v1.",
          responses: {
            "200": { description: "OpenAI-compatible model list" }
          }
        }
      },
      "/api/vpn": {
        get: {
          summary: "VPN Status",
          description: "Retrieve VPN configuration and connection status.",
          responses: {
            "200": {
              description: "VPN status response",
            },
          },
        },
      },
      "/api/webdefender": {
        get: {
          summary: "Web Defender Status",
          description: "Retrieve Web Defender protection status.",
          responses: {
            "200": {
              description: "Web Defender status",
            },
          },
        },
      },
      "/api/defender": {
        get: {
          summary: "Defender Status (Legacy)",
          description: "Retrieve Web Defender protection status.",
          responses: {
            "200": {
              description: "Defender status",
            },
          },
        },
      },
      "/oauth/authorize": {
        get: {
          summary: "OAuth Authorization (Consent Screen)",
          description:
            "Browser-facing consent page for the authorization code flow. Redirect the user here with client_id, redirect_uri, scope, and a random state value.",
          parameters: [
            {
              name: "client_id",
              in: "query",
              required: true,
              schema: { type: "string", example: "ol_app_..." },
            },
            {
              name: "redirect_uri",
              in: "query",
              required: true,
              schema: { type: "string", format: "uri" },
            },
            {
              name: "scope",
              in: "query",
              required: false,
              schema: {
                type: "string",
                example: "username display_name email",
              },
            },
            {
              name: "state",
              in: "query",
              required: false,
              description:
                "Opaque CSRF value. Generate a random value, store it in the user's session, and verify it in the callback.",
              schema: { type: "string" },
            },
            {
              name: "code_challenge",
              in: "query",
              required: false,
              description:
                "PKCE challenge (RFC 7636). BASE64URL(SHA256(code_verifier)). Recommended for all clients.",
              schema: { type: "string" },
            },
            {
              name: "code_challenge_method",
              in: "query",
              required: false,
              description: "Must be S256 when code_challenge is provided.",
              schema: { type: "string", enum: ["S256"] },
            },
          ],
          responses: {
            "200": { description: "Consent screen (HTML)" },
          },
        },
      },
      "/api/oauth/token": {
        post: {
          summary: "Exchange Authorization Code for Access Token",
          description:
            "Server-side only. Exchanges a short-lived authorization code for a 30-day bearer access token and the scoped user profile. Never call this from a browser: it requires the secret API key.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: [
                    "grant_type",
                    "client_id",
                    "client_secret",
                    "code",
                    "redirect_uri",
                  ],
                  properties: {
                    grant_type: {
                      type: "string",
                      enum: ["authorization_code"],
                    },
                    client_id: { type: "string", example: "ol_app_..." },
                    client_secret: { type: "string", example: "ol_sec_..." },
                    code: { type: "string", example: "ol_code_..." },
                    redirect_uri: {
                      type: "string",
                      format: "uri",
                      description:
                        "Required. The exact redirect URI used in the authorization request.",
                    },
                    code_verifier: {
                      type: "string",
                      description:
                        "PKCE verifier. Required if the authorization request included a code_challenge.",
                    },
                  },
                },
              },
            },
          },
          responses: {
            "200": {
              description:
                "Token response: access_token, token_type, expires_in, scope, user",
            },
            "400": {
              description:
                "invalid_request, invalid_grant, or unsupported_grant_type",
            },
            "401": { description: "invalid_client" },
          },
        },
      },
      "/api/oauth/userinfo": {
        get: {
          summary: "Get Authenticated User Profile",
          description:
            "Returns the user profile fields permitted by the token's granted scopes.",
          security: [{ bearerAuth: [] }],
          responses: {
            "200": {
              description:
                "Scoped user profile (id plus granted scope fields)",
            },
            "401": {
              description:
                "invalid_token (missing, unknown, revoked, or expired)",
            },
          },
        },
      },
      "/api/oauth/revoke": {
        post: {
          summary: "Revoke Access Token",
          description:
            "Invalidates an access token immediately. Send the token in the JSON body or as a Bearer authorization header.",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    token: { type: "string", example: "ol_at_..." },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Revocation acknowledged (success: true)" },
          },
        },
      },
      "/api/oauth/authorize-details": {
        get: {
          summary: "Validate Authorization Request",
          description:
            "Validates client_id and redirect_uri against the registered app and returns app details, requested scopes, and whether the user already consented. Used by the consent screen.",
          parameters: [
            {
              name: "client_id",
              in: "query",
              required: true,
              schema: { type: "string" },
            },
            {
              name: "redirect_uri",
              in: "query",
              required: true,
              schema: { type: "string", format: "uri" },
            },
            {
              name: "scope",
              in: "query",
              required: false,
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": { description: "App details and requested scopes" },
            "400": { description: "Invalid client_id or redirect_uri" },
          },
        },
      },
      "/api/oauth/apps": {
        get: {
          summary: "List Developer Applications",
          security: [{ bearerAuth: [] }],
          responses: {
            "200": { description: "OAuth apps owned by the caller" },
          },
        },
        post: {
          summary: "Create Developer Application",
          description:
            "Creates an OAuth app. The secret API key is returned once in the response and only its hash is stored.",
          security: [{ bearerAuth: [] }],
          responses: {
            "201": { description: "Created app plus the raw API key" },
            "400": { description: "Invalid name or redirect URIs" },
          },
        },
      },
      "/api/oauth/apps/{id}": {
        put: {
          summary: "Update Developer Application",
          security: [{ bearerAuth: [] }],
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": { description: "Updated app" },
            "404": { description: "Application not found" },
          },
        },
        delete: {
          summary: "Delete Developer Application",
          security: [{ bearerAuth: [] }],
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": { description: "Deletion confirmation" },
            "404": { description: "Application not found" },
          },
        },
      },
      "/api/oauth/apps/{id}/regenerate-key": {
        post: {
          summary: "Regenerate Application API Key",
          security: [{ bearerAuth: [] }],
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": { description: "New raw API key (shown once)" },
            "404": { description: "Application not found" },
          },
        },
      },
      "/api/oauth/apps/{id}/stats": {
        get: {
          summary: "Application Authorization Statistics",
          security: [{ bearerAuth: [] }],
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": {
              description:
                "total_authorized_users and active_tokens for the app",
            },
            "404": { description: "Application not found" },
          },
        },
      },
      "/api/oauth/user/grants": {
        get: {
          summary: "List User Authorizations",
          description:
            "Lists the applications the current user has authorized.",
          security: [{ bearerAuth: [] }],
          responses: {
            "200": { description: "Grants for the current user" },
          },
        },
      },
      "/api/oauth/user/grants/{id}": {
        delete: {
          summary: "Revoke User Authorization",
          description:
            "Deletes a grant and revokes all active tokens issued to that app for the current user.",
          security: [{ bearerAuth: [] }],
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": { description: "Revocation confirmation" },
            "404": { description: "Grant not found" },
          },
        },
      },
      "/.well-known/api-catalog": {
        get: {
          summary: "RFC 9727 API Catalog",
          description: "Machine-readable API catalog in linkset JSON format.",
          responses: {
            "200": {
              description: "API catalog linkset",
              content: { "application/linkset+json": {} },
            },
          },
        },
      },
      "/.well-known/oauth-authorization-server": {
        get: {
          summary: "OAuth Authorization Server Metadata",
          description: "RFC 8414 OAuth 2.0 metadata with agent auth flows.",
          responses: {
            "200": {
              description: "OAuth authorization metadata",
              content: { "application/json": {} },
            },
          },
        },
      },
      "/.well-known/oauth-protected-resource": {
        get: {
          summary: "OAuth Protected Resource Metadata",
          description: "RFC 9728 OAuth 2.0 protected resource metadata.",
          responses: {
            "200": {
              description: "OAuth protected resource metadata",
              content: { "application/json": {} },
            },
          },
        },
      },
      "/auth.md": {
        get: {
          summary: "Agent Authentication Guide",
          description:
            "Markdown documentation for agent registration and authentication.",
          responses: {
            "200": {
              description: "Authentication guide markdown",
              content: { "text/markdown": {} },
            },
          },
        },
      },
      "/llms.txt": {
        get: {
          summary: "LLMs Discovery File",
          description:
            "Standard llms.txt file detailing site purpose and links for AI agents.",
          responses: {
            "200": {
              description: "llms.txt content",
              content: { "text/plain": {} },
            },
          },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description:
            "Access token from /api/oauth/token (Authorization: Bearer ol_at_...).",
        },
      },
    },
  };

  return c.json(openapiSpec, 200, {
    "Content-Type": "application/vnd.oai.openapi+json;version=3.0",
    "Cache-Control": "public, max-age=3600",
    Link: getLinkHeaders(),
  });
});

app.get("/api/docs", (c) => {
  const host = c.req.header("host") || "oxygenlow.com";
  const protocol = (c.req.header("x-forwarded-proto") || "https")
    .split(",")[0]
    .trim();
  const baseUrl = `${protocol}://${host}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Oxygen Low's Software - API Documentation</title>
  <!-- RFC 8288 / RFC 9727 Discovery Links -->
  <link rel="api-catalog" href="/.well-known/api-catalog" type="application/linkset+json" />
  <link rel="service-desc" href="/api/openapi.json" type="application/vnd.oai.openapi+json;version=3.0" />
  <link rel="service-doc" href="/api/docs" type="text/html" />
  <link rel="describedby" href="/llms.txt" type="text/plain" />
  <link rel="describedby" href="/auth.md" type="text/markdown" />
  <style>
    :root {
      --bg: #0b0f19;
      --card-bg: #111827;
      --border: #1f2937;
      --text: #f3f4f6;
      --text-muted: #9ca3af;
      --accent: #38bdf8;
      --tag-get: #10b981;
      --tag-post: #3b82f6;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.6;
      padding: 2rem 1rem;
    }
    .container { max-width: 900px; margin: 0 auto; }
    header { margin-bottom: 2.5rem; border-bottom: 1px solid var(--border); padding-bottom: 1.5rem; }
    h1 { font-size: 2rem; color: #fff; margin-bottom: 0.5rem; }
    p.subtitle { color: var(--text-muted); font-size: 1.1rem; }
    .badge {
      display: inline-block;
      padding: 0.2rem 0.6rem;
      border-radius: 4px;
      font-size: 0.8rem;
      font-weight: bold;
      background: #1e293b;
      color: var(--accent);
      margin-top: 0.5rem;
    }
    .discovery-box {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 1.25rem;
      margin-bottom: 2rem;
    }
    .discovery-box h2 { font-size: 1.2rem; margin-bottom: 0.75rem; color: var(--accent); }
    .discovery-box ul { list-style: none; display: flex; flex-direction: column; gap: 0.5rem; }
    .discovery-box li { display: flex; align-items: center; justify-content: space-between; font-size: 0.95rem; }
    .discovery-box a { color: var(--accent); text-decoration: none; word-break: break-all; }
    .discovery-box a:hover { text-decoration: underline; }
    .endpoint {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 1.25rem;
      margin-bottom: 1rem;
    }
    .endpoint-header { display: flex; align-items: center; gap: 0.75rem; margin-bottom: 0.5rem; }
    .method {
      padding: 0.2rem 0.6rem;
      border-radius: 4px;
      font-size: 0.8rem;
      font-weight: bold;
      text-transform: uppercase;
    }
    .method.get { background: rgba(16, 185, 129, 0.2); color: var(--tag-get); }
    .method.post { background: rgba(59, 130, 246, 0.2); color: var(--tag-post); }
    .path { font-family: monospace; font-size: 1rem; font-weight: 600; color: #fff; }
    .desc { color: var(--text-muted); font-size: 0.9rem; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>Oxygen Low's Software API Documentation</h1>
      <p class="subtitle">Machine-readable and interactive API documentation for humans and autonomous agents.</p>
      <span class="badge">OpenAPI 3.0.3 Compatible</span>
    </header>

    <section class="discovery-box">
      <h2>Agent Discovery & Machine-Readable Specifications</h2>
      <ul>
        <li>
          <span><strong>API Catalog (RFC 9727):</strong></span>
          <a href="${baseUrl}/.well-known/api-catalog">${baseUrl}/.well-known/api-catalog</a>
        </li>
        <li>
          <span><strong>OpenAPI Specification:</strong></span>
          <a href="${baseUrl}/api/openapi.json">${baseUrl}/api/openapi.json</a>
        </li>
        <li>
          <span><strong>LLMs Description:</strong></span>
          <a href="${baseUrl}/llms.txt">${baseUrl}/llms.txt</a>
        </li>
        <li>
          <span><strong>Agent Authentication (auth.md):</strong></span>
          <a href="${baseUrl}/auth.md">${baseUrl}/auth.md</a>
        </li>
      </ul>
    </section>

    <h2 style="margin-bottom: 1rem; font-size: 1.3rem;">Core Endpoints</h2>

    <div class="endpoint">
      <div class="endpoint-header">
        <span class="method get">GET</span>
        <span class="path">/health</span>
      </div>
      <div class="desc">System health check endpoint returning 200 OK.</div>
    </div>

    <div class="endpoint">
      <div class="endpoint-header">
        <span class="method get">GET</span>
        <span class="path">/api/ping</span>
      </div>
      <div class="desc">Lightweight ping endpoint returning {"message": "ping"}.</div>
    </div>

    <div class="endpoint">
      <div class="endpoint-header">
        <span class="method get">GET</span>
        <span class="path">/api/openapi.json</span>
      </div>
      <div class="desc">Returns the full OpenAPI 3.0 JSON specification.</div>
    </div>

    <div class="endpoint">
      <div class="endpoint-header">
        <span class="method post">POST</span>
        <span class="path">/agent/auth</span>
      </div>
      <div class="desc">Agent registration and identity assertion exchange endpoint.</div>
    </div>

    <h2 style="margin-top: 2rem; margin-bottom: 1rem; font-size: 1.3rem;">Free OpenAI-Compatible AI API (Keyless &middot; 60 RPM/IP)</h2>
    <p style="color: var(--text-muted); margin-bottom: 1rem; font-size: 0.95rem;">
      Completely free endpoints for text generation and image generation. Compatible with standard OpenAI SDKs and curl without requiring an API key. Shared rate limit of 60 requests per minute per IP.
    </p>

    <div class="endpoint">
      <div class="endpoint-header">
        <span class="method get">GET</span>
        <span class="path">/v1/models <span style="color: var(--text-muted); font-size: 0.85rem;">(or /api/v1/models)</span></span>
      </div>
      <div class="desc">Discover available free text models (Fast, Smart, Writing, llama-3.2-3b, etc.) and image models (quality, fast, anime, pixel_art, etc.).</div>
    </div>

    <div class="endpoint">
      <div class="endpoint-header">
        <span class="method post">POST</span>
        <span class="path">/v1/chat/completions <span style="color: var(--text-muted); font-size: 0.85rem;">(or /api/v1/chat/completions)</span></span>
      </div>
      <div class="desc">Free OpenAI-compatible chat completion supporting both streaming (SSE) and non-streaming responses. Zero authentication required.</div>
    </div>

    <div class="endpoint">
      <div class="endpoint-header">
        <span class="method post">POST</span>
        <span class="path">/v1/images/generations <span style="color: var(--text-muted); font-size: 0.85rem;">(or /api/v1/images/generations)</span></span>
      </div>
      <div class="desc">Free OpenAI-compatible image generation returning image URLs or base64 JSON. Synchronously completed via server-side polling.</div>
    </div>

    <h2 id="oauth" style="margin-top: 2rem; margin-bottom: 1rem; font-size: 1.3rem;">OAuth 2.0 Authentication (Developer Apps)</h2>
    <p style="color: var(--text-muted); margin-bottom: 1rem; font-size: 0.95rem;">
      Standard authorization code flow for third-party integrations. Create an application in the Developer Auth dashboard to obtain a client ID and secret API key, then register your redirect URIs.
    </p>

    <div class="endpoint">
      <div class="endpoint-header">
        <span class="method get">GET</span>
        <span class="path">/oauth/authorize?client_id=...&amp;redirect_uri=...&amp;scope=...&amp;state=...</span>
      </div>
      <div class="desc">Step 1 - redirect the user here to log in and consent. Generate a random <code>state</code>, store it in the user's session, and verify it when the callback arrives. PKCE is supported: also send <code>code_challenge</code> (S256) and later the matching <code>code_verifier</code>.</div>
    </div>

    <div class="endpoint">
      <div class="endpoint-header">
        <span class="method post">POST</span>
        <span class="path">/api/oauth/token</span>
      </div>
      <div class="desc">Step 2 (server-side only) - exchange the returned <code>code</code> for a 30-day bearer token. JSON body: <code>grant_type=authorization_code</code>, <code>client_id</code>, <code>client_secret</code>, <code>code</code>, the same <code>redirect_uri</code> (required), and <code>code_verifier</code> if PKCE was used. Never call this from a browser; the secret API key must stay on your server.</div>
    </div>

    <div class="endpoint">
      <div class="endpoint-header">
        <span class="method get">GET</span>
        <span class="path">/api/oauth/userinfo</span>
      </div>
      <div class="desc">Step 3 - fetch the user profile with <code>Authorization: Bearer &lt;access_token&gt;</code>. Only fields allowed by the granted scopes are returned.</div>
    </div>

    <div class="endpoint">
      <div class="endpoint-header">
        <span class="method post">POST</span>
        <span class="path">/api/oauth/revoke</span>
      </div>
      <div class="desc">Invalidate an access token immediately (for example on logout). Send <code>{"token": "ol_at_..."}</code> in the body or the bearer header.</div>
    </div>

    <div class="endpoint">
      <div class="endpoint-header">
        <span class="method get">GET</span>
        <span class="path">/api/oauth/authorize-details</span>
      </div>
      <div class="desc">Consent screen helper - validates <code>client_id</code> and <code>redirect_uri</code> and returns app details, requested scopes, and consent state.</div>
    </div>

    <h3 style="margin: 1.5rem 0 0.75rem; font-size: 1.05rem;">Scopes</h3>
    <div class="endpoint">
      <table style="width: 100%; border-collapse: collapse; font-size: 0.9rem;">
        <tr><td style="padding: 0.3rem 0.5rem; font-family: monospace; color: var(--accent);">username</td><td style="padding: 0.3rem 0.5rem; color: var(--text-muted);">Unique handle on Oxygen Low's Software</td></tr>
        <tr><td style="padding: 0.3rem 0.5rem; font-family: monospace; color: var(--accent);">display_name</td><td style="padding: 0.3rem 0.5rem; color: var(--text-muted);">Chosen display name</td></tr>
        <tr><td style="padding: 0.3rem 0.5rem; font-family: monospace; color: var(--accent);">email</td><td style="padding: 0.3rem 0.5rem; color: var(--text-muted);">Verified email address</td></tr>
        <tr><td style="padding: 0.3rem 0.5rem; font-family: monospace; color: var(--accent);">profile_picture</td><td style="padding: 0.3rem 0.5rem; color: var(--text-muted);">Avatar image URL</td></tr>
        <tr><td style="padding: 0.3rem 0.5rem; font-family: monospace; color: var(--accent);">bio</td><td style="padding: 0.3rem 0.5rem; color: var(--text-muted);">Public profile biography</td></tr>
      </table>
    </div>

    <div class="endpoint">
      <div class="desc"><strong>Token response:</strong> <code>{ access_token, token_type, expires_in, scope, user }</code>. Errors follow OAuth conventions: <code>invalid_client</code>, <code>invalid_grant</code>, <code>unsupported_grant_type</code>, and <code>invalid_token</code>. Full machine-readable definitions are available in the OpenAPI specification.</div>
    </div>
  </div>
</body>
</html>`;

  return c.html(html, 200, {
    "Cache-Control": "public, max-age=3600",
    Link: getLinkHeaders(),
  });
});

app.get("/llms.txt", (c) => {
  const content = `# Oxygen Low's Software\n\nOxygen Low's Software is a platform for apps, storage, and customization.\n\n## Resources\n- [Main Website](/)\n- [API Documentation](/api/docs)\n- [API Catalog](/.well-known/api-catalog)\n- [OpenAPI Specification](/api/openapi.json)\n- [OAuth 2.0 Integration](/api/docs#oauth)\n- [Agent Authentication](/auth.md)\n- [Contact Support](/support)\n- [About Us](/about)\n`;
  return c.text(content, 200, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "public, max-age=3600",
    Link: getLinkHeaders(),
  });
});

app.route("/api/demo", demoRouter);
app.route("/api/proxy", proxyRouter);
app.route("/api/admin/support", adminSupportRouter);
app.route("/api/admin/verifications", adminVerificationRouter);
app.route("/api/assets", assetsRouter);
app.route("/api/ai", aiRouter);
app.route("/api/ai/image", imageGenRouter);
app.route("/api/ai/agent-search", agentSearchRouter);
app.route("/api/vpn", vpnRouter);
app.route("/api/webdefender", defenderRouter);
app.route("/api/defender", defenderRouter);
app.route("/api/simplecookies", simplecookiesRouter);
app.route("/api/storage", storageRouter);
app.route("/api/auth", authRouter);
app.route("/api/oauth", oauthRouter);
app.route("/api/data", dataRouter);
app.route("/api/surveys", surveysRouter);
app.route("/api/realtime", realtimeRouter);
app.route("/api/notifications", notificationsRouter);
app.route("/api/admin/notifications", adminNotificationsRouter);
app.route("/api/admin/users", adminUsersRouter);
app.route("/api/activity", userActivityRouter);
app.route("/api/trustpilot", trustpilotRouter);
app.route("/api/admin/webdefender", adminWebdefenderRouter);
app.route("/api/admin/banned-ips", adminWebdefenderRouter);
app.route("/api/admin/safety", adminCsamRouter);
app.route("/api/browser", browserRouter);
app.route("/api/webmaster", webmasterRouter);
app.route("/api/chess", chessRouter);
app.route("/api/models", modelsRouter);
app.route("/api/agents", agentsRouter);
app.route("/api/custom-games", customGamesRouter);
app.route("/api/datasets", datasetsRouter);
app.route("/api/model-search", modelSearchRouter);
app.route("/api/ai-social/v1", socialImportRouter);
app.route("/api/encrypted-access", encryptedAccessRouter);
app.route("/v1", v1Router);
app.route("/api/v1", v1Router);
app.route("/api/contenttest", contentTestRouter);
app.post("/contenttest", (c) => contentTestRouter.fetch(c.req.raw));

// Offline (API-less) mode: a read-only, password-protected dashboard showing the
// exact config the middleware enforces. Mounted only when enabled in code, so the
// SPA keeps owning /webdefender in the normal online deployment.
if (WEB_DEFENDER_OFFLINE_MODE) {
  mountOfflineDashboard(app);
  // The dashboard renders the config the client enforces, so warm the client at
  // boot instead of waiting for the first WAF-protected request.
  initDefender().catch((err) =>
    console.error("[Defender] Offline mode initialization failed:", err),
  );
}

app.get("/bot", (c) => {
  return c.html(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>oxylow-search Bot - Oxygen Low's Software Crawler</title>
        <style>
          body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; padding: 2rem; max-width: 700px; margin: 0 auto; line-height: 1.6; }
          h1 { color: #38bdf8; }
          code { background: #1e293b; padding: 0.2rem 0.4rem; border-radius: 4px; color: #f43f5e; }
          .card { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 1.5rem; margin-top: 1.5rem; }
          a { color: #38bdf8; }
        </style>
      </head>
      <body>
        <h1>oxylow-search Crawler Bot</h1>
        <p>You have received a visit from <code>oxylow-search</code>, the official web crawler and search indexer for <strong>Oxygen Low's Software</strong>.</p>
        <div class="card">
          <h2>Bot Identity &amp; Compliance</h2>
          <ul>
            <li><strong>User-Agent:</strong> <code>Mozilla/5.0 (compatible; oxylow-search/1.0; +https://oxygenlow.com/bot; support@oxygenlow.com)</code></li>
            <li><strong>Robots.txt:</strong> oxylow-search strictly respects <code>robots.txt</code> rules (both <code>User-agent: oxylow-search</code> and <code>User-agent: *</code>), including <code>Disallow</code> directives and <code>Crawl-delay</code> rate limiting.</li>
            <li><strong>Politeness:</strong> oxylow-search enforces minimum delays between requests to the same domain.</li>
            <li><strong>Contact &amp; Abuse:</strong> If you have questions, feedback, or need to report crawler issues, please contact us at <a href="mailto:support@oxygenlow.com">support@oxygenlow.com</a>.</li>
          </ul>
        </div>
      </body>
    </html>
  `, 200, { "Content-Type": "text/html; charset=utf-8" });
});

app.get("/api/banned-ips", async (c) => {
  const bannedIps = getActiveDefenderBannedIps().map(publicDefenderBannedIp);
  return c.json({ banned_ips: bannedIps, total: bannedIps.length });
});

export function createServer() {
  if (!process.env.VITEST) {
    resumeInterruptedCrawls();
  }
  return app;
}

if (!process.env.VITEST) {
  resumeInterruptedCrawls();
}

export default app;
