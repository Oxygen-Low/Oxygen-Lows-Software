import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { executeZeroToleranceLockdown, extractClientIp } from "./enforcement.ts";
import { getActiveDefenderBannedIps } from "../defenderBannedIps.ts";
import { initUserFolder, getUserById } from "../dataStore.ts";
import { getQuarantinedIncidentById } from "./ncmecReporter.ts";
import type { Context } from "hono";

describe("Safety Enforcement - Zero-Tolerance Lockdown", () => {
  const testUserId = "safety_test_user_777";
  const testIp = "203.0.113.195";

  beforeAll(() => {
    initUserFolder(testUserId, {
      username: "offender_test",
      email: "offender@example.com",
      passwordHash: "mock_hash",
      salt: "mock_salt",
      role: "user",
      authVerifier: "valid_hash",
    });
  });

  it("executes complete lockdown across IP, user account, and NCMEC report dossier", async () => {
    const user = getUserById(testUserId);
    expect(user).toBeDefined();
    expect(user.status).not.toBe("suspended");

    const result = await executeZeroToleranceLockdown({
      ip: testIp,
      user,
      surface: "image_gen_prompt",
      promptText: "prohibited prompt content",
      severity: 3,
      reason: "Matched illicit minor safety pattern",
      userAgent: "TestAgent/1.0",
    });

    expect(result.blocked).toBe(true);
    expect(result.ipBanned).toBe(true);
    expect(result.userSuspended).toBe(true);
    expect(result.incidentId).toBeDefined();

    // Verify IP is in active WebDefender bans
    const activeBans = getActiveDefenderBannedIps();
    const foundBan = activeBans.find((b) => b.ip === testIp);
    expect(foundBan).toBeDefined();
    expect(foundBan?.reason).toContain("Automated Zero-Tolerance Ban");

    // Verify User is suspended in dataStore
    const updatedUser = getUserById(testUserId);
    expect(updatedUser.status).toBe("suspended");
    expect(updatedUser.suspended).toBe(true);
    expect(updatedUser.auth_verifier).toBeNull();

    // Verify NCMEC dossier was persisted
    const savedReport = getQuarantinedIncidentById(result.incidentId);
    expect(savedReport).toBeDefined();
    expect(savedReport?.suspectUser.id).toBe(testUserId);
    expect(savedReport?.networkTelemetry.ip).toBe(testIp);
    expect(savedReport?.incidentDetails.promptText).toBe("prohibited prompt content");
    expect(savedReport?.status).toBe("quarantined");
  });
});

/**
 * Security tests for IP extraction and ban enforcement.
 * 
 * These tests verify the mitigation for the pentest finding:
 * "Untrusted forwarding headers let unauthenticated callers poison IP-based enforcement"
 */
describe("Safety Enforcement - IP Poisoning Prevention", () => {
  const originalTrustProxy = process.env.TRUST_PROXY;

  beforeEach(() => {
    delete process.env.TRUST_PROXY;
  });

  afterEach(() => {
    if (originalTrustProxy !== undefined) {
      process.env.TRUST_PROXY = originalTrustProxy;
    } else {
      delete process.env.TRUST_PROXY;
    }
  });

  const createMockContext = (
    headers: Record<string, string>,
    peerIp?: string,
  ): Context => {
    const headersMap = new Map(Object.entries(headers));
    const ctx: any = {
      req: {
        header: (name: string) => headersMap.get(name) || undefined,
      },
    };

    if (peerIp !== undefined) {
      ctx.env = {
        incoming: {
          socket: {
            remoteAddress: peerIp,
          },
        },
      };
    }

    return ctx as Context;
  };

  it("prevents attacker from banning arbitrary IP via CF-Connecting-IP header", async () => {
    const victimIp = "198.51.100.200";
    const attackerPeerIp = "203.0.113.50";
    
    // Attacker sends victim IP in header
    const c = createMockContext(
      { "cf-connecting-ip": victimIp },
      attackerPeerIp,
    );
    
    const extractedIp = extractClientIp(c);
    
    // Should extract attacker's peer IP, not victim IP from header
    expect(extractedIp).toBe(attackerPeerIp);
    expect(extractedIp).not.toBe(victimIp);
    
    // Execute lockdown with extracted IP
    const result = await executeZeroToleranceLockdown({
      ip: extractedIp,
      surface: "v1_chat",
      promptText: "safety violation",
      severity: 3,
      reason: "Test violation",
    });
    
    expect(result.ipBanned).toBe(true);
    
    // Verify attacker's IP was banned, not victim's
    const activeBans = getActiveDefenderBannedIps();
    const attackerBanned = activeBans.find((b) => b.ip === attackerPeerIp);
    const victimBanned = activeBans.find((b) => b.ip === victimIp);
    
    expect(attackerBanned).toBeDefined();
    expect(victimBanned).toBeUndefined();
  });

  it("prevents attacker from banning arbitrary IP via X-Forwarded-For header", async () => {
    const victimIp = "198.51.100.200";
    const attackerPeerIp = "203.0.113.51";
    
    const c = createMockContext(
      { "x-forwarded-for": `${victimIp}, 192.0.2.1` },
      attackerPeerIp,
    );
    
    const extractedIp = extractClientIp(c);
    
    expect(extractedIp).toBe(attackerPeerIp);
    expect(extractedIp).not.toBe(victimIp);
  });

  it("prevents attacker from banning arbitrary IP via X-Real-IP header", async () => {
    const victimIp = "198.51.100.200";
    const attackerPeerIp = "203.0.113.52";
    
    const c = createMockContext(
      { "x-real-ip": victimIp },
      attackerPeerIp,
    );
    
    const extractedIp = extractClientIp(c);
    
    expect(extractedIp).toBe(attackerPeerIp);
    expect(extractedIp).not.toBe(victimIp);
  });

  it("prevents banning localhost even if attacker sends 127.0.0.1", async () => {
    const attackerPeerIp = "203.0.113.53";
    
    const c = createMockContext(
      { "cf-connecting-ip": "127.0.0.1" },
      attackerPeerIp,
    );
    
    const extractedIp = extractClientIp(c);
    
    // Should extract attacker's peer IP
    expect(extractedIp).toBe(attackerPeerIp);
    
    // Even if somehow localhost was extracted, lockdown should not ban it
    const localhostResult = await executeZeroToleranceLockdown({
      ip: "127.0.0.1",
      surface: "v1_chat",
      promptText: "test",
      severity: 3,
      reason: "Test",
    });
    
    // ipBanned should be false because localhost is not bannable
    expect(localhostResult.ipBanned).toBe(false);
    
    // Verify localhost is not in ban list
    const activeBans = getActiveDefenderBannedIps();
    const localhostBanned = activeBans.find((b) => b.ip === "127.0.0.1");
    expect(localhostBanned).toBeUndefined();
  });

  it("prevents banning unknown IP", async () => {
    const result = await executeZeroToleranceLockdown({
      ip: "unknown",
      surface: "v1_chat",
      promptText: "test",
      severity: 3,
      reason: "Test",
    });
    
    // ipBanned should be false because "unknown" is not bannable
    expect(result.ipBanned).toBe(false);
    
    // Verify "unknown" is not in ban list
    const activeBans = getActiveDefenderBannedIps();
    const unknownBanned = activeBans.find((b) => b.ip === "unknown");
    expect(unknownBanned).toBeUndefined();
  });

  it("prevents banning IPv6 loopback ::1", async () => {
    const result = await executeZeroToleranceLockdown({
      ip: "::1",
      surface: "v1_chat",
      promptText: "test",
      severity: 3,
      reason: "Test",
    });
    
    expect(result.ipBanned).toBe(false);
    
    const activeBans = getActiveDefenderBannedIps();
    const loopbackBanned = activeBans.find((b) => b.ip === "::1");
    expect(loopbackBanned).toBeUndefined();
  });

  it("prevents banning 0.0.0.0", async () => {
    const result = await executeZeroToleranceLockdown({
      ip: "0.0.0.0",
      surface: "v1_chat",
      promptText: "test",
      severity: 3,
      reason: "Test",
    });
    
    expect(result.ipBanned).toBe(false);
    
    const activeBans = getActiveDefenderBannedIps();
    const zeroBanned = activeBans.find((b) => b.ip === "0.0.0.0");
    expect(zeroBanned).toBeUndefined();
  });

  it("allows banning valid public IPs", async () => {
    const publicIp = "203.0.113.100";
    
    const result = await executeZeroToleranceLockdown({
      ip: publicIp,
      surface: "v1_chat",
      promptText: "test",
      severity: 3,
      reason: "Test",
    });
    
    expect(result.ipBanned).toBe(true);
    
    const activeBans = getActiveDefenderBannedIps();
    const publicBanned = activeBans.find((b) => b.ip === publicIp);
    expect(publicBanned).toBeDefined();
  });

  it("extractClientIp uses trusted proxy headers only when TRUST_PROXY=true", () => {
    const headerIp = "203.0.113.100";
    const peerIp = "192.0.2.50";
    
    // Without TRUST_PROXY
    const c1 = createMockContext(
      { "cf-connecting-ip": headerIp },
      peerIp,
    );
    expect(extractClientIp(c1)).toBe(peerIp);
    
    // With TRUST_PROXY
    process.env.TRUST_PROXY = "true";
    const c2 = createMockContext(
      { "cf-connecting-ip": headerIp },
      peerIp,
    );
    expect(extractClientIp(c2)).toBe(headerIp);
  });

  it("prevents exploit scenario: attacker rotates headers to evade rate limit and ban victims", async () => {
    const attackerPeerIp = "203.0.113.60";
    
    // Attacker makes multiple requests with different header values
    const requests = [
      createMockContext({ "cf-connecting-ip": "1.1.1.1" }, attackerPeerIp),
      createMockContext({ "cf-connecting-ip": "2.2.2.2" }, attackerPeerIp),
      createMockContext({ "cf-connecting-ip": "3.3.3.3" }, attackerPeerIp),
    ];
    
    const extractedIps = requests.map((c) => extractClientIp(c));
    
    // All should resolve to the same peer IP
    expect(extractedIps).toEqual([attackerPeerIp, attackerPeerIp, attackerPeerIp]);
    
    // If lockdown is triggered, only attacker's peer IP should be banned
    const result = await executeZeroToleranceLockdown({
      ip: extractedIps[0],
      surface: "v1_chat",
      promptText: "test",
      severity: 3,
      reason: "Test",
    });
    
    expect(result.ipBanned).toBe(true);
    
    const activeBans = getActiveDefenderBannedIps();
    const attackerBanned = activeBans.find((b) => b.ip === attackerPeerIp);
    expect(attackerBanned).toBeDefined();
    
    // Verify spoofed IPs are not banned
    expect(activeBans.find((b) => b.ip === "1.1.1.1")).toBeUndefined();
    expect(activeBans.find((b) => b.ip === "2.2.2.2")).toBeUndefined();
    expect(activeBans.find((b) => b.ip === "3.3.3.3")).toBeUndefined();
  });
});
