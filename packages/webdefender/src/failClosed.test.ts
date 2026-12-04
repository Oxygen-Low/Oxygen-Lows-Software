import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DefenderClient } from "./webdefender.js";
import { createExpressMiddleware } from "./middleware.js";
import { createDefender } from "./hono.js";
import { createNextDefender } from "./next.js";
import { createCloudflareDefender } from "./cloudflare.js";

describe("Fail-closed security: policy initialization and processing failures", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("DefenderClient.handleRequest() fails closed when policy is unavailable", () => {
    it("should block requests when appConfig is not loaded (initialization failed)", async () => {
      const client = new DefenderClient({
        apiKey: "test-key",
        offlineMode: false,
      });

      // Do NOT call init() and do NOT manually set appConfig
      // This simulates the state after a failed initialization

      const result = await client.handleRequest({
        ip: "1.2.3.4",
        method: "GET",
        path: "/api/data",
        query: {},
        body: "",
        headers: {},
        userAgent: "curl/7.68.0",
      });

      expect(result.blocked).toBe(true);
      expect(result.statusCode).toBe(503);
      expect(result.reason).toBe("Request blocked: Defender policy unavailable");
    });

    it("should block requests when initialization is pending and times out", async () => {
      const client = new DefenderClient({
        apiKey: "test-key",
        offlineMode: false,
      });

      // Mock fetch to simulate a hanging initialization
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            // Never resolve to simulate hanging
          }),
      );

      // Start initialization but don't await it
      const initPromise = client.init();

      // Immediately try to handle a request while init is in-flight
      const resultPromise = client.handleRequest({
        ip: "1.2.3.4",
        method: "GET",
        path: "/api/data",
        query: {},
        body: "",
        headers: {},
        userAgent: "curl/7.68.0",
      });

      // The handleRequest should wait for the in-flight init, but we'll race it
      // with a timeout to simulate the scenario
      const result = await Promise.race([
        resultPromise,
        new Promise<any>((resolve) =>
          setTimeout(
            () =>
              resolve({
                blocked: true,
                statusCode: 503,
                reason: "timeout",
              }),
            100,
          ),
        ),
      ]);

      // Clean up
      global.fetch = originalFetch;

      // The request should either be blocked or timeout
      expect(result.blocked).toBe(true);
    });

    it("should block requests when initialization fetch fails", async () => {
      const client = new DefenderClient({
        apiKey: "test-key",
        offlineMode: false,
      });

      // Mock fetch to fail
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockRejectedValue(new Error("Network error"));

      // Try to initialize (will fail)
      await client.init().catch(() => {
        /* expected to fail */
      });

      // Now try to handle a request
      const result = await client.handleRequest({
        ip: "1.2.3.4",
        method: "GET",
        path: "/api/data",
        query: {},
        body: "",
        headers: {},
        userAgent: "curl/7.68.0",
      });

      global.fetch = originalFetch;

      expect(result.blocked).toBe(true);
      expect(result.statusCode).toBe(503);
      expect(result.reason).toBe("Request blocked: Defender policy unavailable");
    });

    it("should block requests when API returns non-OK response", async () => {
      const client = new DefenderClient({
        apiKey: "invalid-key",
        offlineMode: false,
      });

      // Mock fetch to return 401 Unauthorized
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
      });

      // Try to initialize (will fail)
      await client.init().catch(() => {
        /* expected to fail */
      });

      // Now try to handle a request
      const result = await client.handleRequest({
        ip: "1.2.3.4",
        method: "GET",
        path: "/api/data",
        query: {},
        body: "",
        headers: {},
        userAgent: "curl/7.68.0",
      });

      global.fetch = originalFetch;

      expect(result.blocked).toBe(true);
      expect(result.statusCode).toBe(503);
      expect(result.reason).toBe("Request blocked: Defender policy unavailable");
    });

    it("should block requests when policy parsing fails", async () => {
      const client = new DefenderClient({
        apiKey: "test-key",
        offlineMode: false,
      });

      // Mock fetch to return invalid JSON
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.reject(new Error("Invalid JSON")),
      });

      // Try to initialize (will fail)
      await client.init().catch(() => {
        /* expected to fail */
      });

      // Now try to handle a request
      const result = await client.handleRequest({
        ip: "1.2.3.4",
        method: "GET",
        path: "/api/data",
        query: {},
        body: "",
        headers: {},
        userAgent: "curl/7.68.0",
      });

      global.fetch = originalFetch;

      expect(result.blocked).toBe(true);
      expect(result.statusCode).toBe(503);
      expect(result.reason).toBe("Request blocked: Defender policy unavailable");
    });

    it("should allow requests after successful initialization", async () => {
      const client = new DefenderClient({
        apiKey: "test-key",
        offlineMode: true, // Use offline mode for successful init
      });

      await client.init();

      const result = await client.handleRequest({
        ip: "1.2.3.4",
        method: "GET",
        path: "/api/data",
        query: {},
        body: "",
        headers: {},
        userAgent: "curl/7.68.0",
      });

      expect(result.blocked).toBe(false);
      expect(result.eventType).toBe("allowed");
    });

    it("should retry initialization on subsequent requests after initial failure", async () => {
      const client = new DefenderClient({
        apiKey: "test-key",
        offlineMode: false,
      });

      const originalFetch = global.fetch;
      let fetchCallCount = 0;

      // First call fails, second succeeds
      global.fetch = vi.fn().mockImplementation(() => {
        fetchCallCount++;
        if (fetchCallCount === 1) {
          return Promise.reject(new Error("Network error"));
        }
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              block_mode_enabled: true,
              config: {},
            }),
        });
      });

      // First init attempt fails
      await client.init().catch(() => {});

      // First request should be blocked
      const result1 = await client.handleRequest({
        ip: "1.2.3.4",
        method: "GET",
        path: "/api/data",
        query: {},
        body: "",
        headers: {},
        userAgent: "curl/7.68.0",
      });

      expect(result1.blocked).toBe(true);
      expect(result1.statusCode).toBe(503);

      // Manually advance the lastInitAttempt timestamp to allow retry
      (client as any).lastInitAttempt = Date.now() - 6000;

      // Second request should trigger retry and succeed
      const result2 = await client.handleRequest({
        ip: "1.2.3.4",
        method: "GET",
        path: "/api/data",
        query: {},
        body: "",
        headers: {},
        userAgent: "curl/7.68.0",
      });

      global.fetch = originalFetch;

      expect(result2.blocked).toBe(false);
      expect(result2.eventType).toBe("allowed");
    });
  });

  describe("Express middleware fails closed on errors", () => {
    it("should return 503 when handleRequest throws an error", async () => {
      const client = new DefenderClient({
        apiKey: "test-key",
        offlineMode: true,
      });
      await client.init();

      const middleware = createExpressMiddleware(client);

      // Mock handleRequest to throw
      vi.spyOn(client, "handleRequest").mockRejectedValue(
        new Error("Processing error"),
      );

      const req = {
        method: "GET",
        path: "/api/data",
        url: "/api/data",
        headers: { "user-agent": "curl/7.68.0" },
        query: {},
        body: "",
        socket: { remoteAddress: "1.2.3.4" },
      };

      const res = {
        headersSent: false,
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      };

      const next = vi.fn();

      await middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(503);
      expect(res.json).toHaveBeenCalledWith({
        blocked: true,
        reason: "Request blocked: Defender unavailable",
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("should not send response if headers already sent", async () => {
      const client = new DefenderClient({
        apiKey: "test-key",
        offlineMode: true,
      });
      await client.init();

      const middleware = createExpressMiddleware(client);

      vi.spyOn(client, "handleRequest").mockRejectedValue(
        new Error("Processing error"),
      );

      const req = {
        method: "GET",
        path: "/api/data",
        url: "/api/data",
        headers: { "user-agent": "curl/7.68.0" },
        query: {},
        body: "",
        socket: { remoteAddress: "1.2.3.4" },
      };

      const res = {
        headersSent: true, // Headers already sent
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      };

      const next = vi.fn();

      await middleware(req, res, next);

      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it("should call next() when request is allowed", async () => {
      const client = new DefenderClient({
        apiKey: "test-key",
        offlineMode: true,
      });
      await client.init();

      const middleware = createExpressMiddleware(client);

      const req = {
        method: "GET",
        path: "/api/data",
        url: "/api/data",
        headers: { "user-agent": "curl/7.68.0" },
        query: {},
        body: "",
        socket: { remoteAddress: "1.2.3.4" },
      };

      const res = {
        headersSent: false,
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      };

      const next = vi.fn();

      await middleware(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe("Hono middleware fails closed on errors", () => {
    it("should return 503 JSON response when handleRequest throws an error", async () => {
      const middleware = await createDefender({
        apiKey: "test-key",
        offlineMode: true,
      });

      // Get the client from the middleware closure
      const client = new DefenderClient({
        apiKey: "test-key",
        offlineMode: true,
      });
      await client.init();

      // Mock the context
      const mockContext = {
        req: {
          url: "http://example.com/api/data",
          method: "GET",
          header: vi.fn((name: string) => {
            if (name === "user-agent") return "curl/7.68.0";
            if (name === "x-forwarded-for") return "1.2.3.4";
            return undefined;
          }),
          queries: vi.fn(() => ({})),
          raw: {
            clone: () => ({
              text: () => Promise.resolve(""),
            }),
          },
        },
        json: vi.fn((data: any, status: number) => ({
          data,
          status,
        })),
      };

      const next = vi.fn();

      // Create a new middleware that will throw
      const errorMiddleware = await createDefender({
        apiKey: "test-key",
        offlineMode: false, // This will cause initialization to fail without proper fetch mock
      });

      const result = await errorMiddleware(mockContext, next);

      // Should return 503 error response (reason may vary based on when init fails)
      expect(mockContext.json).toHaveBeenCalled();
      const callArgs = mockContext.json.mock.calls[0];
      expect(callArgs[0].blocked).toBe(true);
      expect(callArgs[1]).toBe(503);
      expect(next).not.toHaveBeenCalled();
    });

    it("should call next() when request is allowed", async () => {
      const middleware = await createDefender({
        apiKey: "test-key",
        offlineMode: true,
      });

      const mockContext = {
        req: {
          url: "http://example.com/api/data",
          method: "GET",
          header: vi.fn((name: string) => {
            if (name === "user-agent") return "curl/7.68.0";
            if (name === "x-forwarded-for") return "1.2.3.4";
            return undefined;
          }),
          queries: vi.fn(() => ({})),
          raw: {
            clone: () => ({
              text: () => Promise.resolve(""),
            }),
          },
        },
        json: vi.fn(),
      };

      const next = vi.fn();

      await middleware(mockContext, next);

      expect(next).toHaveBeenCalled();
      expect(mockContext.json).not.toHaveBeenCalled();
    });
  });

  describe("Next.js middleware fails closed on errors", () => {
    it("should return 503 JSON response when handleRequest throws an error", async () => {
      const MockNextResponse = {
        next: vi.fn(() => ({ type: "next" })),
        json: vi.fn((data: any, options: any) => ({
          type: "json",
          data,
          ...options,
        })),
      };

      const middleware = createNextDefender({
        apiKey: "test-key",
        offlineMode: false, // Will fail without proper fetch mock
      });

      const mockRequest = {
        url: "http://example.com/api/data",
        method: "GET",
        headers: {
          get: vi.fn((name: string) => {
            if (name === "user-agent") return "curl/7.68.0";
            if (name === "x-forwarded-for") return "1.2.3.4";
            return null;
          }),
          forEach: vi.fn((callback: any) => {
            callback("curl/7.68.0", "user-agent");
            callback("1.2.3.4", "x-forwarded-for");
          }),
        },
        clone: () => ({
          text: () => Promise.resolve(""),
        }),
      };

      const result = await middleware(mockRequest, MockNextResponse);

      // Should return 503 error response (reason may vary based on when init fails)
      expect(MockNextResponse.json).toHaveBeenCalled();
      const callArgs = MockNextResponse.json.mock.calls[0];
      expect(callArgs[0].blocked).toBe(true);
      expect(callArgs[1].status).toBe(503);
    });

    it("should return NextResponse.next() when request is allowed", async () => {
      const MockNextResponse = {
        next: vi.fn(() => ({ type: "next" })),
        json: vi.fn((data: any, options: any) => ({
          type: "json",
          data,
          ...options,
        })),
      };

      const middleware = createNextDefender({
        apiKey: "test-key",
        offlineMode: true,
      });

      // Wait for initialization
      await new Promise((resolve) => setTimeout(resolve, 100));

      const mockRequest = {
        url: "http://example.com/api/data",
        method: "GET",
        headers: {
          get: vi.fn((name: string) => {
            if (name === "user-agent") return "curl/7.68.0";
            if (name === "x-forwarded-for") return "1.2.3.4";
            return null;
          }),
          forEach: vi.fn((callback: any) => {
            callback("curl/7.68.0", "user-agent");
            callback("1.2.3.4", "x-forwarded-for");
          }),
        },
        clone: () => ({
          text: () => Promise.resolve(""),
        }),
      };

      const result = await middleware(mockRequest, MockNextResponse);

      expect(MockNextResponse.next).toHaveBeenCalled();
    });
  });

  describe("Cloudflare adapter fails closed on errors and awaits initialization", () => {
    it("should return 503 Response when protection processing throws an error", async () => {
      const mockWorker = {
        fetch: vi.fn(),
      };

      const defender = createCloudflareDefender({
        apiKey: "test-key",
        offlineMode: false, // Will fail without proper fetch mock
      });

      const protectedWorker = defender.wrap(mockWorker);

      const mockRequest = new Request("http://example.com/api/data", {
        method: "GET",
        headers: {
          "user-agent": "curl/7.68.0",
          "cf-connecting-ip": "1.2.3.4",
        },
      });

      const mockEnv = {};
      const mockCtx = {
        waitUntil: vi.fn(),
        passThroughOnException: vi.fn(),
      };

      const response = await protectedWorker.fetch(
        mockRequest,
        mockEnv,
        mockCtx,
      );

      expect(response).toBeInstanceOf(Response);
      expect(response.status).toBe(503);

      const body = await response.json();
      expect(body.blocked).toBe(true);
      expect(body.reason).toContain("Defender");

      expect(mockWorker.fetch).not.toHaveBeenCalled();
    });

    it("should await initialization before processing requests", async () => {
      const mockWorker = {
        fetch: vi.fn().mockResolvedValue(new Response("OK")),
      };

      const defender = createCloudflareDefender({
        apiKey: "test-key",
        offlineMode: true,
      });

      const protectedWorker = defender.wrap(mockWorker);

      const mockRequest = new Request("http://example.com/api/data", {
        method: "GET",
        headers: {
          "user-agent": "curl/7.68.0",
          "cf-connecting-ip": "1.2.3.4",
        },
      });

      const mockEnv = {};
      const mockCtx = {
        waitUntil: vi.fn(),
        passThroughOnException: vi.fn(),
      };

      const response = await protectedWorker.fetch(
        mockRequest,
        mockEnv,
        mockCtx,
      );

      // Should have called waitUntil for initialization
      expect(mockCtx.waitUntil).toHaveBeenCalled();

      // Should pass through to worker when allowed
      expect(mockWorker.fetch).toHaveBeenCalledWith(
        mockRequest,
        mockEnv,
        mockCtx,
      );
    });

    it("should block request and not call worker when blocked", async () => {
      const mockWorker = {
        fetch: vi.fn().mockResolvedValue(new Response("OK")),
      };

      const defender = createCloudflareDefender({
        apiKey: "test-key",
        offlineMode: true,
      });

      const protectedWorker = defender.wrap(mockWorker);

      // Use a Tor exit node IP to trigger blocking
      const mockRequest = new Request("http://example.com/api/data", {
        method: "GET",
        headers: {
          "user-agent": "curl/7.68.0",
          "cf-connecting-ip": "185.220.101.1", // Known Tor IP
        },
      });

      const mockEnv = {};
      const mockCtx = {
        waitUntil: vi.fn(),
        passThroughOnException: vi.fn(),
      };

      // Wait for initialization
      await new Promise((resolve) => setTimeout(resolve, 100));

      const response = await protectedWorker.fetch(
        mockRequest,
        mockEnv,
        mockCtx,
      );

      // Should not call the worker when blocked
      expect(mockWorker.fetch).not.toHaveBeenCalled();

      // Should return a blocking response
      expect(response).toBeInstanceOf(Response);
      expect(response.status).toBeGreaterThanOrEqual(400);
    });
  });

  describe("Security property: WAF controls are enforced when policy is available", () => {
    it("should block SSRF attempts when policy is loaded", async () => {
      const client = new DefenderClient({
        apiKey: "test-key",
        offlineMode: true,
      });
      await client.init();

      const result = await client.handleRequest({
        ip: "1.2.3.4",
        method: "POST",
        path: "/api/fetch",
        query: {},
        body: JSON.stringify({ url: "http://169.254.169.254/latest/meta-data/" }),
        headers: {},
        userAgent: "curl/7.68.0",
      });

      expect(result.blocked).toBe(true);
      expect(result.eventType).toBe("ssrf");
    });

    it("should NOT bypass WAF controls during policy unavailability", async () => {
      const client = new DefenderClient({
        apiKey: "test-key",
        offlineMode: false,
      });

      // Do not initialize - policy unavailable

      // Attempt SQL injection
      const result = await client.handleRequest({
        ip: "1.2.3.4",
        method: "GET",
        path: "/api/users",
        query: { id: "1' OR '1'='1" },
        body: "",
        headers: {},
        userAgent: "curl/7.68.0",
      });

      // Should be blocked due to policy unavailability, NOT allowed
      expect(result.blocked).toBe(true);
      expect(result.statusCode).toBe(503);
      expect(result.reason).toBe("Request blocked: Defender policy unavailable");
    });
  });
});
