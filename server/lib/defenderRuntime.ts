import { DefenderClient } from "@oxygenlow/webdefender";
import { createHonoDefenderMiddleware } from "@oxygenlow/webdefender/hono";
import type { AppConfig, DefenderConfig } from "@oxygenlow/webdefender";
import {
  WEB_DEFENDER_OFFLINE_APP_CONFIG,
  WEB_DEFENDER_OFFLINE_MODE,
} from "../config/webdefender.ts";

export function getDefenderConfig(): DefenderConfig {
  return {
    apiKey: process.env.DEFENDER_API_KEY || "",
    apiUrl: process.env.DEFENDER_API_URL || "https://oxygenlow.com",
    // This server is deployed behind a single reverse proxy that sets
    // X-Forwarded-For. Set DEFENDER_TRUST_PROXY=false when exposed directly.
    trustProxy: process.env.DEFENDER_TRUST_PROXY === "false" ? false : 1,
    skipBodyScanPaths: [
      "/api/ai",
      "/api/data",
      "/api/storage",
      "/api/datasets",
      "/api/v1",
      "/v1",
    ],
    offlineMode: WEB_DEFENDER_OFFLINE_MODE,
    offlineConfig: WEB_DEFENDER_OFFLINE_APP_CONFIG,
  };
}

type DefenderRuntime = {
  client: DefenderClient;
  middleware: (c: any, next: any) => Promise<any>;
};

let runtime: DefenderRuntime | null = null;

/** Builds (once) the client + middleware pair used by the whole server. */
export function getDefenderRuntime(): DefenderRuntime {
  if (!runtime) {
    const config = getDefenderConfig();
    const client = new DefenderClient(config);
    runtime = {
      client,
      middleware: createHonoDefenderMiddleware(client, config),
    };
  }
  return runtime;
}

/** Idempotent init; `client.init()` already dedupes concurrent/repeat calls. */
export async function initDefender(app?: any): Promise<DefenderClient> {
  const { client } = getDefenderRuntime();
  await client.init(app);
  return client;
}

/** Read-only snapshot for the offline dashboard. Null until init completes. */
export function getDefenderConfigSnapshot(): AppConfig | null {
  return runtime ? runtime.client.getAppConfig() : null;
}

/** The Hono middleware shared by every protected request. */
export function defenderMiddleware(c: any, next: any): Promise<any> {
  return getDefenderRuntime().middleware(c, next);
}
