/**
 * WebDefender configuration defined in code.
 *
 * This file is the single switch for API-less ("offline") mode. When
 * WEB_DEFENDER_OFFLINE_MODE is true the defender middleware never talks to the
 * Oxygen Low API: it enforces WEB_DEFENDER_OFFLINE_APP_CONFIG below and serves a
 * password-protected, read-only dashboard at /webdefender.
 *
 * Offline mode requires the DEFENDER_PASSWORD environment variable. Without it
 * the dashboard refuses to render (503) instead of falling open.
 */
import type { OfflineAppConfig } from "@oxygenlow/webdefender";

/** Flip to `true` to run WebDefender without the Oxygen Low API. */
export const WEB_DEFENDER_OFFLINE_MODE = false;

/**
 * Settings enforced in offline mode. Keys are the same snake_case names the
 * online dashboard stores, so a config exported from the dashboard can be pasted
 * here unchanged. Omitted keys fall back to the defaults the API would apply.
 */
export const WEB_DEFENDER_OFFLINE_APP_CONFIG: OfflineAppConfig = {
  id: "offline",
  name: "Offline WebDefender",
  block_mode_enabled: true,
  config: {
    // Example overrides — delete everything you do not want to change.
    // block_tor: false,
    // block_vpn: false,
    // ddos_threshold_rpm: 600,
    // block_countries: ["RU", "CN"],
    // allowlist_ips: ["203.0.113.0/24"],
  },
  routes: [],
};

/**
 * Paths owned by the offline dashboard. They bypass the WAF so the operator can
 * always reach the page that controls the WAF and cannot lock themselves out.
 */
export function isOfflineDashboardPath(path: string): boolean {
  if (!WEB_DEFENDER_OFFLINE_MODE) return false;
  return (
    path === "/webdefender" ||
    path === "/webdefender/" ||
    path === "/webdefender/login" ||
    path === "/webdefender/logout"
  );
}
