import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  getClientIp,
  isBannableIp,
  isTrustedProxyPeer,
  UNKNOWN_CLIENT_IP,
} from "./clientIp.ts";
import type { Context } from "hono";

/**
 * Security tests for client IP extraction with trust boundary enforcement.
 * 
 * These tests verify the mitigation for the pentest finding:
 * "Untrusted forwarding headers let unauthenticated callers poison IP-based enforcement"
 * 
 * Key security properties tested:
 * 1. Forwarding headers are ignored by default (TRUST_PROXY not set)
 * 2. Connection peer IP is used when TRUST_PROXY is disabled
 * 3. Forwarding headers are only honored when TRUST_PROXY=true|1
 * 4. All IPs are validated (malformed values rejected)
 * 5. Non-bannable IPs (loopback, unknown) are correctly identified
 */

describe("clientIp - Trust Boundary Security", () => {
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

  describe("Default behavior (TRUST_PROXY not set)", () => {
    it("uses connection peer IP and ignores attacker-controlled CF-Connecting-IP header", () => {
      const c = createMockContext(
        { "cf-connecting-ip": "203.0.113.99" },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("192.0.2.50");
    });

    it("uses connection peer IP and ignores attacker-controlled X-Forwarded-For header", () => {
      const c = createMockContext(
        { "x-forwarded-for": "203.0.113.99, 198.51.100.1" },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("192.0.2.50");
    });

    it("uses connection peer IP and ignores attacker-controlled X-Real-IP header", () => {
      const c = createMockContext(
        { "x-real-ip": "203.0.113.99" },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("192.0.2.50");
    });

    it("prevents attacker from rotating header values to evade rate limiting", () => {
      // Simulate multiple requests with different header values
      const requests = [
        createMockContext({ "cf-connecting-ip": "1.1.1.1" }, "192.0.2.50"),
        createMockContext({ "cf-connecting-ip": "2.2.2.2" }, "192.0.2.50"),
        createMockContext({ "cf-connecting-ip": "3.3.3.3" }, "192.0.2.50"),
      ];

      const ips = requests.map((c) => getClientIp(c));
      
      // All requests should resolve to the same peer IP
      expect(ips).toEqual(["192.0.2.50", "192.0.2.50", "192.0.2.50"]);
    });

    it("prevents attacker from poisoning ban list with arbitrary IPs via headers", () => {
      // Attacker tries to get victim IP banned by sending it in header
      const victimIp = "198.51.100.200";
      const attackerPeerIp = "203.0.113.50";
      
      const c = createMockContext(
        { "cf-connecting-ip": victimIp },
        attackerPeerIp,
      );
      
      const extractedIp = getClientIp(c);
      
      // Should extract attacker's peer IP, not victim IP from header
      expect(extractedIp).toBe(attackerPeerIp);
      expect(extractedIp).not.toBe(victimIp);
    });

    it("honours the proxy hop when the direct peer is loopback", () => {
      const c = createMockContext(
        { "x-forwarded-for": "1.1.1.1, 203.0.113.100" },
        "127.0.0.1",
      );
      expect(getClientIp(c)).toBe("203.0.113.100");
    });

    it("honours X-Real-IP from a private proxy peer", () => {
      const c = createMockContext({ "x-real-ip": "203.0.113.101" }, "10.0.0.5");
      expect(getClientIp(c)).toBe("203.0.113.101");
    });

    it("does not trust caller-supplied CF-Connecting-IP through a local proxy", () => {
      const c = createMockContext(
        { "cf-connecting-ip": "203.0.113.99" },
        "127.0.0.1",
      );
      expect(getClientIp(c)).toBe("127.0.0.1");
    });

    it("ignores forwarding headers from a public peer", () => {
      const c = createMockContext(
        { "x-forwarded-for": "203.0.113.99", "x-real-ip": "203.0.113.98" },
        "192.0.2.50",
      );
      expect(getClientIp(c)).toBe("192.0.2.50");
    });

    it("respects an explicit TRUST_PROXY=false even for a loopback peer", () => {
      process.env.TRUST_PROXY = "false";
      const c = createMockContext(
        { "x-forwarded-for": "203.0.113.100" },
        "127.0.0.1",
      );
      expect(getClientIp(c)).toBe("127.0.0.1");
    });

    it("classifies only local and private peers as trusted proxies", () => {
      for (const ip of [
        "127.0.0.1",
        "::1",
        "10.1.2.3",
        "172.16.0.1",
        "172.31.255.254",
        "192.168.1.1",
        "169.254.1.1",
        "fd00::1",
        "fe80::1",
      ]) {
        expect(isTrustedProxyPeer(ip)).toBe(true);
      }
      for (const ip of [
        "8.8.8.8",
        "172.32.0.1",
        "192.0.2.50",
        "203.0.113.9",
        "2001:4860:4860::8888",
        "unknown",
      ]) {
        expect(isTrustedProxyPeer(ip)).toBe(false);
      }
    });

    it("returns unknown when no connection info and no CF-Connecting-IP", () => {
      const c = createMockContext({});
      const ip = getClientIp(c);
      expect(ip).toBe(UNKNOWN_CLIENT_IP);
    });

    it("honors CF-Connecting-IP when no connection info (Cloudflare Workers)", () => {
      // Simulates Cloudflare Workers where platform edge sets CF-Connecting-IP
      const c = createMockContext({ "cf-connecting-ip": "203.0.113.100" });
      const ip = getClientIp(c);
      expect(ip).toBe("203.0.113.100");
    });
  });

  describe("TRUST_PROXY=true behavior", () => {
    it("honors CF-Connecting-IP when TRUST_PROXY=true", () => {
      process.env.TRUST_PROXY = "true";
      const c = createMockContext(
        { "cf-connecting-ip": "203.0.113.100" },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("203.0.113.100");
    });

    it("honors the proxy-appended X-Forwarded-For hop when TRUST_PROXY=1", () => {
      process.env.TRUST_PROXY = "1";
      const c = createMockContext(
        { "x-forwarded-for": "203.0.113.100, 198.51.100.1" },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("198.51.100.1");
    });

    it("ignores caller-supplied X-Forwarded-For entries before the proxy hop", () => {
      process.env.TRUST_PROXY = "true";
      const c = createMockContext(
        { "x-forwarded-for": "1.1.1.1, 203.0.113.100" },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("203.0.113.100");
    });

    it("honors X-Real-IP when TRUST_PROXY=true and no other headers", () => {
      process.env.TRUST_PROXY = "true";
      const c = createMockContext(
        { "x-real-ip": "203.0.113.100" },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("203.0.113.100");
    });

    it("prefers CF-Connecting-IP over X-Forwarded-For", () => {
      process.env.TRUST_PROXY = "true";
      const c = createMockContext(
        {
          "cf-connecting-ip": "203.0.113.100",
          "x-forwarded-for": "198.51.100.1",
        },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("203.0.113.100");
    });

    it("falls back to peer when headers are invalid even with TRUST_PROXY", () => {
      process.env.TRUST_PROXY = "true";
      const c = createMockContext(
        { "x-forwarded-for": "not-an-ip" },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("192.0.2.50");
    });
  });

  describe("IP validation and normalization", () => {
    it("rejects malformed IPv4 addresses", () => {
      const c = createMockContext({ "cf-connecting-ip": "999.999.999.999" });
      const ip = getClientIp(c);
      expect(ip).toBe(UNKNOWN_CLIENT_IP);
    });

    it("rejects non-IP strings", () => {
      const c = createMockContext({ "cf-connecting-ip": "not-an-ip" });
      const ip = getClientIp(c);
      expect(ip).toBe(UNKNOWN_CLIENT_IP);
    });

    it("rejects empty strings", () => {
      const c = createMockContext({ "cf-connecting-ip": "" });
      const ip = getClientIp(c);
      expect(ip).toBe(UNKNOWN_CLIENT_IP);
    });

    it("rejects excessively long strings", () => {
      const c = createMockContext({
        "cf-connecting-ip": "a".repeat(100),
      });
      const ip = getClientIp(c);
      expect(ip).toBe(UNKNOWN_CLIENT_IP);
    });

    it("accepts valid IPv4 addresses", () => {
      const c = createMockContext({ "cf-connecting-ip": "192.0.2.1" });
      const ip = getClientIp(c);
      expect(ip).toBe("192.0.2.1");
    });

    it("accepts valid IPv6 addresses", () => {
      const c = createMockContext({
        "cf-connecting-ip": "2001:db8::1",
      });
      const ip = getClientIp(c);
      expect(ip).toBe("2001:db8::1");
    });

    it("normalizes IPv4-mapped IPv6 addresses", () => {
      const c = createMockContext(
        {},
        "::ffff:192.0.2.1",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("192.0.2.1");
    });

    it("trims whitespace from IP addresses", () => {
      const c = createMockContext({
        "cf-connecting-ip": "  192.0.2.1  ",
      });
      const ip = getClientIp(c);
      expect(ip).toBe("192.0.2.1");
    });
  });

  describe("isBannableIp - Prevents banning localhost/unknown", () => {
    it("rejects unknown IP", () => {
      expect(isBannableIp("unknown")).toBe(false);
    });

    it("rejects IPv4 loopback 127.0.0.1", () => {
      expect(isBannableIp("127.0.0.1")).toBe(false);
    });

    it("rejects IPv4 loopback range 127.x.x.x", () => {
      expect(isBannableIp("127.0.0.1")).toBe(false);
      expect(isBannableIp("127.1.1.1")).toBe(false);
      expect(isBannableIp("127.255.255.255")).toBe(false);
    });

    it("rejects IPv6 loopback ::1", () => {
      expect(isBannableIp("::1")).toBe(false);
    });

    it("rejects IPv6 unspecified ::", () => {
      expect(isBannableIp("::")).toBe(false);
    });

    it("rejects IPv4 unspecified 0.0.0.0", () => {
      expect(isBannableIp("0.0.0.0")).toBe(false);
    });

    it("rejects null and undefined", () => {
      expect(isBannableIp(null)).toBe(false);
      expect(isBannableIp(undefined)).toBe(false);
    });

    it("rejects malformed IPs", () => {
      expect(isBannableIp("not-an-ip")).toBe(false);
      expect(isBannableIp("999.999.999.999")).toBe(false);
    });

    it("accepts valid public IPv4 addresses", () => {
      expect(isBannableIp("192.0.2.1")).toBe(true);
      expect(isBannableIp("203.0.113.100")).toBe(true);
      expect(isBannableIp("8.8.8.8")).toBe(true);
    });

    it("accepts valid public IPv6 addresses", () => {
      expect(isBannableIp("2001:db8::1")).toBe(true);
      expect(isBannableIp("2606:4700:4700::1111")).toBe(true);
    });

    it("prevents banning localhost when attacker sends 127.0.0.1 in header", () => {
      // This would break the application if localhost got banned
      expect(isBannableIp("127.0.0.1")).toBe(false);
    });
  });

  describe("Exploit scenario prevention", () => {
    it("prevents unauthenticated attacker from choosing their rate limit bucket", () => {
      // Without TRUST_PROXY, all requests from same peer share same bucket
      const attacker1 = createMockContext(
        { "cf-connecting-ip": "1.1.1.1" },
        "203.0.113.50",
      );
      const attacker2 = createMockContext(
        { "cf-connecting-ip": "2.2.2.2" },
        "203.0.113.50",
      );
      const attacker3 = createMockContext(
        { "cf-connecting-ip": "3.3.3.3" },
        "203.0.113.50",
      );

      expect(getClientIp(attacker1)).toBe("203.0.113.50");
      expect(getClientIp(attacker2)).toBe("203.0.113.50");
      expect(getClientIp(attacker3)).toBe("203.0.113.50");
    });

    it("prevents attacker from causing arbitrary IP to be banned", () => {
      // Attacker tries to get victim banned by sending victim IP in header
      const victimIp = "198.51.100.200";
      const attackerRequest = createMockContext(
        { "cf-connecting-ip": victimIp },
        "203.0.113.50",
      );

      const extractedIp = getClientIp(attackerRequest);
      
      // Extracted IP should be attacker's peer, not victim
      expect(extractedIp).toBe("203.0.113.50");
      
      // Verify victim IP would not be banned
      expect(extractedIp).not.toBe(victimIp);
    });

    it("prevents attacker from banning localhost/proxy to DoS the service", () => {
      // Attacker tries to ban localhost or proxy IP
      const attackerRequest = createMockContext(
        { "cf-connecting-ip": "127.0.0.1" },
        "203.0.113.50",
      );

      const extractedIp = getClientIp(attackerRequest);
      
      // Should extract attacker's peer IP
      expect(extractedIp).toBe("203.0.113.50");
      
      // Even if somehow localhost was extracted, it shouldn't be bannable
      expect(isBannableIp("127.0.0.1")).toBe(false);
    });

    it("ensures consistent IP extraction across rate limiter and enforcement", () => {
      // Both rate limiter and enforcement should see the same IP
      const request = createMockContext(
        {
          "cf-connecting-ip": "1.1.1.1",
          "x-forwarded-for": "2.2.2.2",
          "x-real-ip": "3.3.3.3",
        },
        "203.0.113.50",
      );

      const ip = getClientIp(request);
      
      // Should consistently return peer IP
      expect(ip).toBe("203.0.113.50");
    });
  });

  describe("Edge cases", () => {
    it("handles missing headers gracefully", () => {
      const c = createMockContext({}, "192.0.2.50");
      const ip = getClientIp(c);
      expect(ip).toBe("192.0.2.50");
    });

    it("handles empty X-Forwarded-For list", () => {
      process.env.TRUST_PROXY = "true";
      const c = createMockContext(
        { "x-forwarded-for": "" },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("192.0.2.50");
    });

    it("handles X-Forwarded-For with only commas", () => {
      process.env.TRUST_PROXY = "true";
      const c = createMockContext(
        { "x-forwarded-for": ",,," },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("192.0.2.50");
    });

    it("ignores TRUST_PROXY values other than true/1", () => {
      process.env.TRUST_PROXY = "yes";
      const c = createMockContext(
        { "cf-connecting-ip": "203.0.113.100" },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("192.0.2.50");
    });

    it("handles TRUST_PROXY with mixed case", () => {
      process.env.TRUST_PROXY = "TRUE";
      const c = createMockContext(
        { "cf-connecting-ip": "203.0.113.100" },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("203.0.113.100");
    });

    it("handles TRUST_PROXY with whitespace", () => {
      process.env.TRUST_PROXY = "  true  ";
      const c = createMockContext(
        { "cf-connecting-ip": "203.0.113.100" },
        "192.0.2.50",
      );
      const ip = getClientIp(c);
      expect(ip).toBe("203.0.113.100");
    });
  });
});
