import { describe, it, expect, vi, beforeEach } from "vitest";
import { DefenderClient } from "./webdefender.js";
import { createExpressMiddleware } from "./middleware.js";

describe("Express middleware - X-Forwarded-For security integration", () => {
  let client: DefenderClient;
  let middleware: any;

  beforeEach(async () => {
    // Create a minimal DefenderClient for testing
    client = new DefenderClient({
      apiKey: "test-key",
      apiUrl: "https://test.example.com",
      deferRefresh: true,
    });

    // Mock the appConfig to avoid API calls
    (client as any).appConfig = {
      allowlistIps: ["203.0.113.50"], // Allowlisted IP
      blockIps: ["198.51.100.42"], // Blocked IP
      ddosProtection: true,
      ddosThresholdRpm: 100,
      blockTor: false,
      blockVpn: false,
      blockCountries: [],
      routes: [],
      adminBannedIps: [],
      blockAdminBannedIps: false,
    };
  });

  describe("when trustProxy is not configured (default)", () => {
    beforeEach(() => {
      // Default: trustProxy is undefined (no trust)
      middleware = createExpressMiddleware(client);
    });

    it("should ignore X-Forwarded-For and use socket IP", async () => {
      const req = {
        method: "GET",
        path: "/api/test",
        url: "/api/test",
        headers: {
          "x-forwarded-for": "203.0.113.50", // Spoofed allowlisted IP
          "user-agent": "test",
        },
        query: {},
        body: {},
        socket: {
          remoteAddress: "198.51.100.42", // Real blocked IP
        },
      };

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
        setHeader: vi.fn(),
      };

      const next = vi.fn();

      const handleRequestSpy = vi.spyOn(client, "handleRequest");

      await middleware(req, res, next);

      // Verify the IP passed to handleRequest is the socket IP, not X-Forwarded-For
      expect(handleRequestSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ip: "198.51.100.42", // Socket IP, not spoofed header
        })
      );
    });

    it("should prevent allowlist bypass via spoofed X-Forwarded-For", async () => {
      const req = {
        method: "GET",
        path: "/api/test",
        url: "/api/test",
        headers: {
          "x-forwarded-for": "203.0.113.50", // Spoofed allowlisted IP
          "user-agent": "test",
        },
        query: {},
        body: {},
        socket: {
          remoteAddress: "198.51.100.99", // Real attacker IP (not allowlisted)
        },
      };

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
        setHeader: vi.fn(),
      };

      const next = vi.fn();

      // Mock handleRequest to track what IP is used
      const handleRequestSpy = vi.spyOn(client, "handleRequest");

      await middleware(req, res, next);

      // Verify the IP passed to handleRequest is the socket IP, not X-Forwarded-For
      expect(handleRequestSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ip: "198.51.100.99", // Socket IP, not spoofed header
        })
      );
    });

    it("should prevent rate limit evasion via rotating X-Forwarded-For", async () => {
      const socketIp = "198.51.100.42";
      const handleRequestSpy = vi.spyOn(client, "handleRequest");

      // Attacker tries to evade rate limits by rotating X-Forwarded-For
      const spoofedIps = ["1.1.1.1", "2.2.2.2", "3.3.3.3", "4.4.4.4"];

      for (const spoofedIp of spoofedIps) {
        const req = {
          method: "GET",
          path: "/api/test",
          url: "/api/test",
          headers: {
            "x-forwarded-for": spoofedIp,
            "user-agent": "test",
          },
          query: {},
          body: {},
          socket: {
            remoteAddress: socketIp,
          },
        };

        const res = {
          status: vi.fn().mockReturnThis(),
          json: vi.fn().mockReturnThis(),
          setHeader: vi.fn(),
        };

        const next = vi.fn();

        await middleware(req, res, next);
      }

      // All requests should use the same socket IP
      const calls = handleRequestSpy.mock.calls;
      calls.forEach((call) => {
        expect(call[0].ip).toBe(socketIp);
      });
    });

    it("should use req.ip when socket.remoteAddress is unavailable", async () => {
      const req = {
        method: "GET",
        path: "/api/test",
        url: "/api/test",
        headers: {
          "x-forwarded-for": "203.0.113.50", // Spoofed
          "user-agent": "test",
        },
        query: {},
        body: {},
        ip: "198.51.100.42", // Express's req.ip
        socket: {}, // No remoteAddress
      };

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
        setHeader: vi.fn(),
      };

      const next = vi.fn();

      const handleRequestSpy = vi.spyOn(client, "handleRequest");

      await middleware(req, res, next);

      // Should use req.ip, not X-Forwarded-For
      expect(handleRequestSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ip: "198.51.100.42",
        })
      );
    });
  });

  describe("when trustProxy is explicitly enabled", () => {
    beforeEach(() => {
      // Configure client to trust 1 proxy hop
      (client as any).config.trustProxy = 1;
      middleware = createExpressMiddleware(client);
    });

    it("should use rightmost IP from X-Forwarded-For (proxy-appended)", async () => {
      const req = {
        method: "GET",
        path: "/api/test",
        url: "/api/test",
        headers: {
          "x-forwarded-for": "203.0.113.50, 198.51.100.42", // Spoofed, Real
          "user-agent": "test",
        },
        query: {},
        body: {},
        socket: {
          remoteAddress: "10.0.0.1", // Proxy IP
        },
      };

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
        setHeader: vi.fn(),
      };

      const next = vi.fn();

      const handleRequestSpy = vi.spyOn(client, "handleRequest");

      await middleware(req, res, next);

      // Should use rightmost IP (198.51.100.42)
      expect(handleRequestSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ip: "198.51.100.42",
        })
      );
    });

    it("should ignore client-spoofed leftmost IPs", async () => {
      const req = {
        method: "GET",
        path: "/api/test",
        url: "/api/test",
        headers: {
          "x-forwarded-for": "203.0.113.50, 198.51.100.99", // Spoofed allowlisted, Real
          "user-agent": "test",
        },
        query: {},
        body: {},
        socket: {
          remoteAddress: "10.0.0.1",
        },
      };

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
        setHeader: vi.fn(),
      };

      const next = vi.fn();

      const handleRequestSpy = vi.spyOn(client, "handleRequest");

      await middleware(req, res, next);

      // Should use rightmost IP (198.51.100.99), not spoofed allowlisted IP
      expect(handleRequestSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ip: "198.51.100.99",
        })
      );
    });

    it("should work with single IP in X-Forwarded-For", async () => {
      const req = {
        method: "GET",
        path: "/api/test",
        url: "/api/test",
        headers: {
          "x-forwarded-for": "198.51.100.42",
          "user-agent": "test",
        },
        query: {},
        body: {},
        socket: {
          remoteAddress: "10.0.0.1",
        },
      };

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
        setHeader: vi.fn(),
      };

      const next = vi.fn();

      const handleRequestSpy = vi.spyOn(client, "handleRequest");

      await middleware(req, res, next);

      // Should use the single IP from X-Forwarded-For
      expect(handleRequestSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ip: "198.51.100.42",
        })
      );
    });
  });

  describe("when trustProxy is set to multiple hops", () => {
    beforeEach(() => {
      (client as any).config.trustProxy = 2;
      middleware = createExpressMiddleware(client);
    });

    it("should count from the right for multiple proxies", async () => {
      const req = {
        method: "GET",
        path: "/api/test",
        url: "/api/test",
        headers: {
          // Spoofed, Real client, Proxy1, Proxy2
          "x-forwarded-for": "203.0.113.50, 198.51.100.42, 10.0.0.1, 10.0.0.2",
          "user-agent": "test",
        },
        query: {},
        body: {},
        socket: {
          remoteAddress: "10.0.0.2",
        },
      };

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
        setHeader: vi.fn(),
      };

      const next = vi.fn();

      const handleRequestSpy = vi.spyOn(client, "handleRequest");

      await middleware(req, res, next);

      // With 2 hops, should use entries[length-2] = 10.0.0.1
      // Note: The logic is entries[Math.max(0, entries.length - hops)]
      // entries = ["203.0.113.50", "198.51.100.42", "10.0.0.1", "10.0.0.2"]
      // entries[4-2] = entries[2] = "10.0.0.1"
      expect(handleRequestSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ip: "10.0.0.1",
        })
      );
    });
  });

  describe("IPv4-mapped IPv6 normalization", () => {
    beforeEach(() => {
      (client as any).config.trustProxy = undefined;
      middleware = createExpressMiddleware(client);
    });

    it("should normalize IPv4-mapped IPv6 socket addresses", async () => {
      const req = {
        method: "GET",
        path: "/api/test",
        url: "/api/test",
        headers: {
          "user-agent": "test",
        },
        query: {},
        body: {},
        socket: {
          remoteAddress: "::ffff:198.51.100.42",
        },
      };

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
        setHeader: vi.fn(),
      };

      const next = vi.fn();

      const handleRequestSpy = vi.spyOn(client, "handleRequest");

      await middleware(req, res, next);

      // Should normalize to plain IPv4
      expect(handleRequestSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ip: "198.51.100.42",
        })
      );
    });
  });

  describe("real-world attack scenarios", () => {
    it("should prevent documented Express quick start vulnerability", async () => {
      // Scenario from pentest: Express app directly exposed without trust proxy
      const attackerClient = new DefenderClient({
        apiKey: "test-key",
        apiUrl: "https://test.example.com",
        deferRefresh: true,
        // No trustProxy configured (default)
      });

      (attackerClient as any).appConfig = {
        allowlistIps: ["203.0.113.50"],
        blockIps: [],
        ddosProtection: false,
        blockTor: false,
        blockVpn: false,
        blockCountries: [],
        routes: [],
        adminBannedIps: [],
        blockAdminBannedIps: false,
      };

      const attackerMiddleware = createExpressMiddleware(attackerClient);

      const req = {
        method: "GET",
        path: "/api/admin",
        url: "/api/admin",
        headers: {
          "x-forwarded-for": "203.0.113.50", // Attacker spoofs allowlisted IP
          "user-agent": "attacker",
        },
        query: {},
        body: {},
        socket: {
          remoteAddress: "198.51.100.42", // Real attacker IP
        },
      };

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
        setHeader: vi.fn(),
      };

      const next = vi.fn();

      const handleRequestSpy = vi.spyOn(attackerClient, "handleRequest");

      await attackerMiddleware(req, res, next);

      // Should NOT use spoofed allowlisted IP
      expect(handleRequestSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          ip: "198.51.100.42", // Real socket IP
        })
      );

      // Should NOT bypass security (next should be called, not blocked)
      // But the IP used should be the real one, not the spoofed one
      const callArg = handleRequestSpy.mock.calls[0][0];
      expect(callArg.ip).not.toBe("203.0.113.50");
    });

    it("should use consistent IP for rate limiting", async () => {
      const rateLimitClient = new DefenderClient({
        apiKey: "test-key",
        apiUrl: "https://test.example.com",
        deferRefresh: true,
      });

      (rateLimitClient as any).appConfig = {
        allowlistIps: [],
        blockIps: [],
        ddosProtection: false,
        blockTor: false,
        blockVpn: false,
        blockCountries: [],
        routes: [],
        adminBannedIps: [],
        blockAdminBannedIps: false,
      };

      const rateLimitMiddleware = createExpressMiddleware(rateLimitClient);
      const socketIp = "198.51.100.42";
      const handleRequestSpy = vi.spyOn(rateLimitClient, "handleRequest");

      // Attacker tries to bypass rate limit by rotating X-Forwarded-For
      for (let i = 0; i < 5; i++) {
        const req = {
          method: "GET",
          path: "/api/test",
          url: "/api/test",
          headers: {
            "x-forwarded-for": `10.0.0.${i}`, // Different IP each time
            "user-agent": "attacker",
          },
          query: {},
          body: {},
          socket: {
            remoteAddress: socketIp, // Same real IP
          },
        };

        const res = {
          status: vi.fn().mockReturnThis(),
          json: vi.fn().mockReturnThis(),
          setHeader: vi.fn(),
        };

        const next = vi.fn();

        await rateLimitMiddleware(req, res, next);
      }

      // All requests should use the same socket IP
      const calls = handleRequestSpy.mock.calls;
      calls.forEach((call) => {
        expect(call[0].ip).toBe(socketIp);
      });
    });
  });
});
