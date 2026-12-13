export interface DefenderConfig {
  apiKey: string;
  apiUrl?: string;
  logOnly?: boolean; // override: always log-only regardless of server config
  offlineMode?: boolean;
  /** Raw, dashboard-shaped config enforced when `offlineMode` is true. */
  offlineConfig?: OfflineAppConfig;
  realtime?: boolean; // Enable real-time config updates via SSE streaming (default true)
  syncIntervalMs?: number; // Config sync interval in milliseconds (default 60000ms, 0 to disable)
  excludePaths?: (string | RegExp)[]; // Paths completely bypassed by Defender middleware
  skipBodyScanPaths?: (string | RegExp)[]; // Paths where body injection scanning is skipped (e.g. AI chat, encrypted data)
  allowlistIps?: string[]; // IPs or CIDR subnets that bypass all WAF protections, bot detection, and rate limits
  autoBlockSensitivePaths?: boolean;
  sensitivePathThreshold?: number;
  sensitivePathWindowSeconds?: number;
  sensitivePathBanDurationSeconds?: number;
  falseSensitiveFiles?: boolean; // When true, returns fake credentials/information for sensitive file probes instead of 403 blocks
  decoyRandomize?: boolean; // Generate a unique but stable persona per app (default true)
  decoySeed?: string; // Optional rotation seed for the decoy persona
  decoyIncludeCanary?: boolean; // Embed a correlatable canary marker in decoys (default true)
  batchLogging?: boolean;
  batchLoggingIntervalSeconds?: number;
  onlyLogThreats?: boolean;
  logUniqueIpsOnly?: boolean;
  uniqueIpCooldownSeconds?: number;
  edgeMode?: boolean; // Set true in serverless/edge environments (e.g. Cloudflare Workers) to disable persistent background timers
  deferRefresh?: boolean; // Set true to defer initial fetches until request handling or explicit init
  /**
   * Trust forwarding headers (X-Forwarded-For, CF-Connecting-IP) set by a reverse proxy.
   * Defaults to false: the client IP is taken from the transport peer, because forwarding
   * headers sent by clients are otherwise forgeable. Set to true (one proxy hop) or the
   * number of trusted proxy hops ONLY when every request passes through proxies that
   * append to or overwrite these headers. Express: when false, `req.ip` (governed by the
   * app's own "trust proxy" setting) or the socket address is used.
   */
  trustProxy?: boolean | number;
  onBlocked?: (event: BlockedEvent) => void;
  onError?: (error: Error) => void;
}

export interface BlockedEvent {
  type: EventType;
  ip: string;
  method: string;
  path: string;
  reason: string;
  blocked: boolean;
  status?: string;
  decoyKind?: string;
  decoyTemplate?: string;
  personaId?: string;
}

export type EventType =
  | "sql_injection"
  | "shell_injection"
  | "path_traversal"
  | "ssrf"
  | "xss"
  | "nosql_injection"
  | "prototype_pollution"
  | "sensitive_path"
  | "tor"
  | "vpn"
  | "country_block"
  | "ip_block"
  | "bot"
  | "ddos"
  | "rate_limit"
  | "allowed"
  | "threat_bruteforce"
  | "threat_dos"
  | "threat_exploit"
  | "threat_botnet";

export type BotCategory =
  | "ad_bot"
  | "ai_assistant"
  | "ai_scraper"
  | "ai_search_crawler"
  | "data_harvester";

export type ThreatActorCategory =
  "bruteforce" | "http_dos" | "http_exploit" | "botnet";

export interface RateLimitInfo {
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

export interface AppConfig {
  appId: string;
  blockModeEnabled: boolean;
  blockSqlInjection: boolean;
  blockShellInjection: boolean;
  blockPathTraversal: boolean;
  blockSsrf: boolean;
  blockXss: boolean;
  blockNosqlInjection: boolean;
  blockPrototypePollution: boolean;
  blockSensitivePaths: boolean;
  autoBlockSensitivePaths: boolean;
  sensitivePathThreshold: number;
  sensitivePathWindowSeconds: number;
  sensitivePathBanDurationSeconds: number;
  falseSensitiveFiles: boolean;
  decoyRandomize: boolean;
  decoySeed: string;
  decoyIncludeCanary: boolean;
  blockTor: boolean;
  blockVpn: boolean;
  blockCountries: string[];
  blockIps: string[];
  allowlistIps: string[];
  /** Platform-wide administrator bans enabled for this protected app. */
  blockAdminBannedIps: boolean;
  adminBannedIps: { ip: string; reason: string; bannedAt: string }[];
  blockAdBots: boolean;
  blockAiAssistants: boolean;
  blockAiScrapers: boolean;
  blockAiSearchCrawlers: boolean;
  blockDataHarvesters: boolean;
  blockBruteforce: boolean;
  blockHttpDos: boolean;
  blockHttpExploit: boolean;
  blockBotnets: boolean;
  ddosProtection: boolean;
  ddosThresholdRpm: number;
  monitorOutbound: boolean;
  batchLoggingEnabled: boolean;
  batchLoggingIntervalSeconds: number;
  onlyLogThreats: boolean;
  logUniqueIpsOnly: boolean;
  uniqueIpCooldownSeconds: number;
  eventsLimit?: number;
  routes: RouteConfig[];
}

export interface RouteConfig {
  id: string;
  method: string;
  path: string;
  rateLimitEnabled: boolean;
  rateLimitRequests: number;
  rateLimitWindowSeconds: number;
}

export interface OutboundConnection {
  host: string;
  port: number;
  protocol: string;
}

/**
 * Dashboard-shaped configuration used when `offlineMode` is enabled. Keys are
 * the same snake_case names the online dashboard stores, and every key is
 * optional: omitted keys fall back to the same defaults the API applies.
 */
export interface OfflineAppConfig {
  id?: string;
  name?: string;
  block_mode_enabled?: boolean;
  config?: Record<string, any>;
  routes?: RouteConfig[];
}
