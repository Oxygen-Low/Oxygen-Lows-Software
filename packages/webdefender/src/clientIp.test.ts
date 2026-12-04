import { describe, it, expect } from "vitest";
import {
  normalizeIpString,
  getTrustedProxyHops,
  pickForwardedIp,
} from "./clientIp.js";

describe("clientIp - X-Forwarded-For security mitigation", () => {
  describe("normalizeIpString", () => {
    it("should normalize IPv4-mapped IPv6 addresses to plain IPv4", () => {
      expect(normalizeIpString("::ffff:192.168.1.1")).toBe("192.168.1.1");
      expect(normalizeIpString("::FFFF:10.0.0.1")).toBe("10.0.0.1");
      expect(normalizeIpString("  ::ffff:172.16.0.1  ")).toBe("172.16.0.1");
    });

    it("should return plain IPv4 addresses unchanged", () => {
      expect(normalizeIpString("192.168.1.1")).toBe("192.168.1.1");
      expect(normalizeIpString("10.0.0.1")).toBe("10.0.0.1");
      expect(normalizeIpString("  172.16.0.1  ")).toBe("172.16.0.1");
    });

    it("should return plain IPv6 addresses unchanged", () => {
      expect(normalizeIpString("2001:db8::1")).toBe("2001:db8::1");
      expect(normalizeIpString("fe80::1")).toBe("fe80::1");
    });

    it("should trim whitespace from addresses", () => {
      expect(normalizeIpString("  192.168.1.1  ")).toBe("192.168.1.1");
      expect(normalizeIpString("\t10.0.0.1\n")).toBe("10.0.0.1");
    });
  });

  describe("getTrustedProxyHops", () => {
    it("should return 0 when trustProxy is undefined (default untrusted)", () => {
      expect(getTrustedProxyHops(undefined)).toBe(0);
    });

    it("should return 0 when trustProxy is false (explicitly untrusted)", () => {
      expect(getTrustedProxyHops(false)).toBe(0);
    });

    it("should return 1 when trustProxy is true (single proxy)", () => {
      expect(getTrustedProxyHops(true)).toBe(1);
    });

    it("should return the number when trustProxy is a positive integer", () => {
      expect(getTrustedProxyHops(1)).toBe(1);
      expect(getTrustedProxyHops(2)).toBe(2);
      expect(getTrustedProxyHops(5)).toBe(5);
    });

    it("should return 0 for invalid trustProxy values", () => {
      expect(getTrustedProxyHops(0)).toBe(0);
      expect(getTrustedProxyHops(-1)).toBe(0);
      expect(getTrustedProxyHops(1.5)).toBe(0);
      expect(getTrustedProxyHops(NaN)).toBe(0);
    });
  });

  describe("pickForwardedIp - security-critical behavior", () => {
    describe("when trustProxy is disabled (hops=0)", () => {
      it("should return undefined and ignore X-Forwarded-For header", () => {
        // SECURITY: Client can spoof any IP when no proxy is trusted
        expect(pickForwardedIp("1.1.1.1", 0)).toBeUndefined();
        expect(pickForwardedIp("8.8.8.8, 1.1.1.1", 0)).toBeUndefined();
        expect(pickForwardedIp("192.168.1.1, 10.0.0.1, 8.8.8.8", 0)).toBeUndefined();
      });

      it("should prevent allowlist bypass via spoofed X-Forwarded-For", () => {
        // SECURITY: Attacker cannot bypass allowlist by setting X-Forwarded-For
        const allowlistedIp = "203.0.113.50";
        const spoofedHeader = allowlistedIp;
        expect(pickForwardedIp(spoofedHeader, 0)).toBeUndefined();
      });

      it("should prevent IP ban evasion via rotating X-Forwarded-For", () => {
        // SECURITY: Attacker cannot evade IP bans by changing X-Forwarded-For
        const bannedIp = "198.51.100.42";
        const rotatedHeaders = [
          "1.2.3.4",
          "5.6.7.8",
          "9.10.11.12",
          bannedIp,
        ];
        rotatedHeaders.forEach((header) => {
          expect(pickForwardedIp(header, 0)).toBeUndefined();
        });
      });

      it("should prevent rate limit bypass via changing X-Forwarded-For", () => {
        // SECURITY: Attacker cannot bypass rate limits by rotating X-Forwarded-For
        const attackerIps = Array.from({ length: 100 }, (_, i) => `10.0.0.${i}`);
        attackerIps.forEach((ip) => {
          expect(pickForwardedIp(ip, 0)).toBeUndefined();
        });
      });
    });

    describe("when trustProxy is enabled with 1 hop", () => {
      it("should use the rightmost IP (appended by trusted proxy)", () => {
        // Single proxy appends real client IP to the right
        expect(pickForwardedIp("1.1.1.1, 192.168.1.100", 1)).toBe("192.168.1.100");
        expect(pickForwardedIp("8.8.8.8, 10.0.0.1, 172.16.0.5", 1)).toBe("172.16.0.5");
      });

      it("should ignore client-supplied leftmost IPs", () => {
        // SECURITY: Client can spoof leftmost IPs, but trusted proxy appends real IP
        const spoofedByClient = "203.0.113.50"; // Allowlisted IP
        const realClientIp = "198.51.100.42"; // Actual client
        expect(pickForwardedIp(`${spoofedByClient}, ${realClientIp}`, 1)).toBe(realClientIp);
      });

      it("should use single IP when only one entry exists", () => {
        expect(pickForwardedIp("192.168.1.1", 1)).toBe("192.168.1.1");
      });

      it("should handle array format of X-Forwarded-For", () => {
        expect(pickForwardedIp(["1.1.1.1", "192.168.1.100"], 1)).toBe("192.168.1.100");
      });

      it("should normalize IPv4-mapped IPv6 in forwarded IP", () => {
        expect(pickForwardedIp("1.1.1.1, ::ffff:192.168.1.1", 1)).toBe("192.168.1.1");
      });
    });

    describe("when trustProxy is enabled with multiple hops", () => {
      it("should count from the right for 2 trusted proxies", () => {
        // Two proxies: entries[length-2] is the real client
        expect(pickForwardedIp("1.1.1.1, 2.2.2.2, 3.3.3.3", 2)).toBe("2.2.2.2");
        expect(pickForwardedIp("spoofed, real-client, proxy1", 2)).toBe("real-client");
      });

      it("should count from the right for 3 trusted proxies", () => {
        expect(pickForwardedIp("1.1.1.1, 2.2.2.2, 3.3.3.3, 4.4.4.4", 3)).toBe("2.2.2.2");
      });

      it("should use leftmost IP when hops exceed entry count", () => {
        // If we trust 5 hops but only have 3 entries, use the leftmost
        expect(pickForwardedIp("1.1.1.1, 2.2.2.2, 3.3.3.3", 5)).toBe("1.1.1.1");
      });

      it("should prevent spoofing with multiple proxies", () => {
        // SECURITY: With 2 trusted proxies, client cannot spoof by adding leftmost IPs
        const spoofedAllowlisted = "203.0.113.50";
        const realClient = "198.51.100.42";
        const proxy1 = "10.0.0.1";
        const header = `${spoofedAllowlisted}, ${realClient}, ${proxy1}`;
        expect(pickForwardedIp(header, 2)).toBe(realClient);
      });
    });

    describe("edge cases and malformed input", () => {
      it("should return undefined for null or undefined header", () => {
        expect(pickForwardedIp(null, 1)).toBeUndefined();
        expect(pickForwardedIp(undefined, 1)).toBeUndefined();
      });

      it("should return undefined for empty string", () => {
        expect(pickForwardedIp("", 1)).toBeUndefined();
        expect(pickForwardedIp("   ", 1)).toBeUndefined();
      });

      it("should return undefined for empty array", () => {
        expect(pickForwardedIp([], 1)).toBeUndefined();
      });

      it("should handle whitespace-only entries", () => {
        expect(pickForwardedIp("  ,  , 192.168.1.1", 1)).toBe("192.168.1.1");
      });

      it("should trim whitespace from entries", () => {
        expect(pickForwardedIp("  1.1.1.1  ,  2.2.2.2  ", 1)).toBe("2.2.2.2");
      });

      it("should filter out empty entries", () => {
        expect(pickForwardedIp("1.1.1.1,,2.2.2.2", 1)).toBe("2.2.2.2");
      });
    });

    describe("real-world attack scenarios", () => {
      it("should prevent allowlist bypass in direct deployment (no proxy)", () => {
        // Scenario: Express app directly exposed, attacker sets X-Forwarded-For
        const allowlistedIp = "203.0.113.50";
        const attackerRealIp = "198.51.100.42";
        
        // Before fix: pickForwardedIp would return allowlistedIp
        // After fix: with hops=0, returns undefined, forcing use of socket IP
        expect(pickForwardedIp(allowlistedIp, 0)).toBeUndefined();
      });

      it("should prevent rate limit evasion by IP rotation", () => {
        // Scenario: Attacker rotates X-Forwarded-For on each request
        const rotatedIps = [
          "1.1.1.1",
          "2.2.2.2",
          "3.3.3.3",
          "4.4.4.4",
          "5.5.5.5",
        ];
        
        // Before fix: Each request would have different rate limit key
        // After fix: with hops=0, all return undefined, forcing socket IP
        rotatedIps.forEach((ip) => {
          expect(pickForwardedIp(ip, 0)).toBeUndefined();
        });
      });

      it("should prevent IP ban evasion", () => {
        // Scenario: Banned IP tries to evade by spoofing X-Forwarded-For
        const bannedIp = "198.51.100.42";
        const spoofedIps = ["8.8.8.8", "1.1.1.1", "9.9.9.9"];
        
        // Before fix: Attacker could evade ban by changing header
        // After fix: with hops=0, returns undefined, forcing socket IP
        spoofedIps.forEach((ip) => {
          expect(pickForwardedIp(ip, 0)).toBeUndefined();
        });
      });

      it("should work correctly behind single trusted proxy", () => {
        // Scenario: Nginx proxy that appends real client IP
        const spoofedByAttacker = "203.0.113.50"; // Allowlisted
        const realClientIp = "198.51.100.42"; // Actual attacker
        const header = `${spoofedByAttacker}, ${realClientIp}`;
        
        // With trustProxy=1, use rightmost (appended by proxy)
        expect(pickForwardedIp(header, 1)).toBe(realClientIp);
        
        // Attacker cannot bypass by spoofing leftmost IP
        expect(pickForwardedIp(header, 1)).not.toBe(spoofedByAttacker);
      });

      it("should work correctly behind multiple trusted proxies", () => {
        // Scenario: CDN -> Load Balancer -> App
        const spoofed = "203.0.113.50";
        const realClient = "198.51.100.42";
        const loadBalancer = "10.0.0.1";
        const cdn = "172.16.0.1";
        const header = `${spoofed}, ${realClient}, ${loadBalancer}, ${cdn}`;
        
        // With 3 trusted proxies, count from right: entries[length-3]
        expect(pickForwardedIp(header, 3)).toBe(realClient);
      });

      it("should prevent threat check bypass via spoofed IP", () => {
        // Scenario: Attacker's IP is in threat database, tries to spoof clean IP
        const threatActorIp = "198.51.100.42";
        const cleanIp = "8.8.8.8";
        
        // Before fix: Attacker could bypass threat checks
        // After fix: with hops=0, returns undefined
        expect(pickForwardedIp(cleanIp, 0)).toBeUndefined();
      });

      it("should handle Cloudflare-style forwarding with trust", () => {
        // Scenario: Behind Cloudflare which sets X-Forwarded-For
        const clientIp = "198.51.100.42";
        const cloudflareIp = "104.16.0.1";
        
        // Cloudflare appends client IP, then their edge IP
        expect(pickForwardedIp(`${clientIp}, ${cloudflareIp}`, 1)).toBe(cloudflareIp);
        
        // If we trust Cloudflare (1 hop), we get the rightmost
        // Note: In practice, you'd also check CF-Connecting-IP header
      });
    });

    describe("integration with security controls", () => {
      it("should ensure consistent IP for allowlist checks", () => {
        // All these should return undefined with hops=0
        const headers = [
          "203.0.113.50",
          "203.0.113.51",
          "203.0.113.52",
        ];
        headers.forEach((header) => {
          expect(pickForwardedIp(header, 0)).toBeUndefined();
        });
      });

      it("should ensure consistent IP for rate limit keys", () => {
        // Rate limit keys like `global:${ip}` must use consistent IP
        const header = "1.2.3.4";
        
        // Without trust, always undefined
        expect(pickForwardedIp(header, 0)).toBeUndefined();
        
        // With trust, always same result for same header
        expect(pickForwardedIp(header, 1)).toBe("1.2.3.4");
        expect(pickForwardedIp(header, 1)).toBe("1.2.3.4");
      });

      it("should ensure consistent IP for ban checks", () => {
        // Temporary bans and admin bans use IP as key
        const header = "198.51.100.42";
        
        // Must return consistent value
        const result1 = pickForwardedIp(header, 0);
        const result2 = pickForwardedIp(header, 0);
        expect(result1).toBe(result2);
      });
    });
  });

  describe("security regression tests", () => {
    it("should not trust X-Forwarded-For by default", () => {
      // Default behavior must be secure (no trust)
      const hops = getTrustedProxyHops(undefined);
      expect(hops).toBe(0);
      
      const ip = pickForwardedIp("203.0.113.50", hops);
      expect(ip).toBeUndefined();
    });

    it("should require explicit opt-in to trust forwarding headers", () => {
      // Only explicit trustProxy=true or number should enable trust
      expect(getTrustedProxyHops(false)).toBe(0);
      expect(getTrustedProxyHops(undefined)).toBe(0);
      expect(getTrustedProxyHops(null as any)).toBe(0);
      expect(getTrustedProxyHops("" as any)).toBe(0);
      expect(getTrustedProxyHops({} as any)).toBe(0);
    });

    it("should use rightmost IP when trust is enabled (not leftmost)", () => {
      // Critical: Must use rightmost (proxy-appended), not leftmost (client-supplied)
      const header = "spoofed-by-client, real-client-ip";
      expect(pickForwardedIp(header, 1)).toBe("real-client-ip");
      expect(pickForwardedIp(header, 1)).not.toBe("spoofed-by-client");
    });

    it("should handle the documented Express quick start scenario", () => {
      // From pentest: Express app directly listening without trust proxy
      const config = { trustProxy: undefined };
      const hops = getTrustedProxyHops(config.trustProxy);
      
      // Should not trust X-Forwarded-For
      expect(hops).toBe(0);
      expect(pickForwardedIp("203.0.113.50", hops)).toBeUndefined();
    });

    it("should handle the corrected Express deployment with trust", () => {
      // Corrected: Express behind Nginx with trustProxy=1
      const config = { trustProxy: 1 };
      const hops = getTrustedProxyHops(config.trustProxy);
      
      expect(hops).toBe(1);
      
      // Client spoofs allowlisted IP, but proxy appends real IP
      const header = "203.0.113.50, 198.51.100.42";
      expect(pickForwardedIp(header, hops)).toBe("198.51.100.42");
    });
  });
});
