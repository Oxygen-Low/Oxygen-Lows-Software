import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { rateLimiter } from "./rateLimiter";
import { Context, Next } from "hono";

describe("rateLimiter", () => {
  const originalTrustProxy = process.env.TRUST_PROXY;

  beforeEach(() => {
    vi.useFakeTimers();
    delete process.env.TRUST_PROXY;
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalTrustProxy !== undefined) {
      process.env.TRUST_PROXY = originalTrustProxy;
    } else {
      delete process.env.TRUST_PROXY;
    }
  });

  const createMockContext = (
    headersRecord: Record<string, string>,
    peerIp?: string,
  ) => {
    const headers = new Map(Object.entries(headersRecord));
    const ctx: any = {
      req: {
        header: (name: string) => headers.get(name) || undefined,
      },
      header: vi.fn(),
      json: vi.fn((data, status) => ({ data, status })),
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

    return ctx as unknown as Context;
  };

  const createMockNext = () => vi.fn() as Next;

  it("allows requests within limit", async () => {
    const middleware = rateLimiter(2, 1000, "test1");
    const c = createMockContext({ "cf-connecting-ip": "127.0.0.1" });
    const next1 = createMockNext();
    const next2 = createMockNext();

    await middleware(c, next1);
    expect(next1).toHaveBeenCalled();

    await middleware(c, next2);
    expect(next2).toHaveBeenCalled();
  });

  it("blocks requests over limit", async () => {
    const middleware = rateLimiter(2, 1000, "test2");
    const c = createMockContext({ "cf-connecting-ip": "127.0.0.1" });

    await middleware(c, createMockNext());
    await middleware(c, createMockNext());

    const next3 = createMockNext();
    const result = await middleware(c, next3);

    expect(next3).not.toHaveBeenCalled();
    expect(c.header).toHaveBeenCalledWith("Retry-After", "1");
    expect(result).toEqual({
      data: { error: "Too many requests. Please try again later." },
      status: 429,
    });
  });

  it("resets after windowMs", async () => {
    const middleware = rateLimiter(1, 1000, "test3");
    const c = createMockContext({ "cf-connecting-ip": "127.0.0.1" });

    await middleware(c, createMockNext());

    const next2 = createMockNext();
    await middleware(c, next2);
    expect(next2).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1001);

    const next3 = createMockNext();
    await middleware(c, next3);
    expect(next3).toHaveBeenCalled();
  });

  it("isolates limits by IP", async () => {
    const middleware = rateLimiter(1, 1000, "test4");
    const c1 = createMockContext({ "cf-connecting-ip": "1.1.1.1" });
    const c2 = createMockContext({ "cf-connecting-ip": "2.2.2.2" });

    const next1 = createMockNext();
    await middleware(c1, next1);
    expect(next1).toHaveBeenCalled();

    const next2 = createMockNext();
    await middleware(c2, next2);
    expect(next2).toHaveBeenCalled();
  });

  it("falls back to x-forwarded-for if cf-connecting-ip is missing (with TRUST_PROXY)", async () => {
    process.env.TRUST_PROXY = "true";
    const middleware = rateLimiter(1, 1000, "test5");
    const c = createMockContext({ "x-forwarded-for": "3.3.3.3, 4.4.4.4" });

    const next1 = createMockNext();
    await middleware(c, next1);
    expect(next1).toHaveBeenCalled();

    const next2 = createMockNext();
    await middleware(c, next2);
    expect(next2).not.toHaveBeenCalled();
  });

  it("falls back to unknown if both headers are missing", async () => {
    const middleware = rateLimiter(1, 1000, "test6");
    const c = createMockContext({});

    const next1 = createMockNext();
    await middleware(c, next1);
    expect(next1).toHaveBeenCalled();

    const next2 = createMockNext();
    await middleware(c, next2);
    expect(next2).not.toHaveBeenCalled();
  });

  it("cleans up expired entries when cleanup interval is reached", async () => {
    const middleware = rateLimiter(1, 1000, "test7");
    const c = createMockContext({ "cf-connecting-ip": "5.5.5.5" });

    await middleware(c, createMockNext());

    // Advance time by cleanup interval + 1 ms to trigger cleanup on next request
    vi.advanceTimersByTime(60001);

    // Call middleware to trigger cleanup
    const next2 = createMockNext();
    await middleware(c, next2);
    expect(next2).toHaveBeenCalled();
  });
});

/**
 * Security tests for rate limiter IP extraction.
 * 
 * These tests verify the mitigation for the pentest finding:
 * "Untrusted forwarding headers let unauthenticated callers poison IP-based enforcement"
 */
describe("rateLimiter - IP Poisoning Prevention", () => {
  const originalTrustProxy = process.env.TRUST_PROXY;

  beforeEach(() => {
    vi.useFakeTimers();
    delete process.env.TRUST_PROXY;
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalTrustProxy !== undefined) {
      process.env.TRUST_PROXY = originalTrustProxy;
    } else {
      delete process.env.TRUST_PROXY;
    }
  });

  const createMockContext = (
    headersRecord: Record<string, string>,
    peerIp?: string,
  ) => {
    const headers = new Map(Object.entries(headersRecord));
    const ctx: any = {
      req: {
        header: (name: string) => headers.get(name) || undefined,
      },
      header: vi.fn(),
      json: vi.fn((data, status) => ({ data, status })),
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

    return ctx as unknown as Context;
  };

  const createMockNext = () => vi.fn() as Next;

  it("prevents attacker from evading rate limit by rotating CF-Connecting-IP header", async () => {
    const middleware = rateLimiter(2, 1000, "security_test1");
    const attackerPeerIp = "203.0.113.50";

    // Attacker makes requests with different header values
    const c1 = createMockContext({ "cf-connecting-ip": "1.1.1.1" }, attackerPeerIp);
    const c2 = createMockContext({ "cf-connecting-ip": "2.2.2.2" }, attackerPeerIp);
    const c3 = createMockContext({ "cf-connecting-ip": "3.3.3.3" }, attackerPeerIp);

    // First two requests should succeed (limit is 2)
    const next1 = createMockNext();
    await middleware(c1, next1);
    expect(next1).toHaveBeenCalled();

    const next2 = createMockNext();
    await middleware(c2, next2);
    expect(next2).toHaveBeenCalled();

    // Third request should be rate limited (same peer IP)
    const next3 = createMockNext();
    const result = await middleware(c3, next3);
    expect(next3).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: { error: "Too many requests. Please try again later." },
      status: 429,
    });
  });

  it("prevents attacker from evading rate limit by rotating X-Forwarded-For header", async () => {
    const middleware = rateLimiter(2, 1000, "security_test2");
    const attackerPeerIp = "203.0.113.51";

    const c1 = createMockContext({ "x-forwarded-for": "1.1.1.1" }, attackerPeerIp);
    const c2 = createMockContext({ "x-forwarded-for": "2.2.2.2" }, attackerPeerIp);
    const c3 = createMockContext({ "x-forwarded-for": "3.3.3.3" }, attackerPeerIp);

    await middleware(c1, createMockNext());
    await middleware(c2, createMockNext());

    const next3 = createMockNext();
    const result = await middleware(c3, next3);
    expect(next3).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: { error: "Too many requests. Please try again later." },
      status: 429,
    });
  });

  it("uses peer IP by default, ignoring attacker-controlled headers", async () => {
    const middleware = rateLimiter(1, 1000, "security_test3");
    const peerIp = "203.0.113.52";

    // Two requests from same peer with different headers
    const c1 = createMockContext({ "cf-connecting-ip": "1.1.1.1" }, peerIp);
    const c2 = createMockContext({ "cf-connecting-ip": "2.2.2.2" }, peerIp);

    const next1 = createMockNext();
    await middleware(c1, next1);
    expect(next1).toHaveBeenCalled();

    // Second request should be rate limited (same peer)
    const next2 = createMockNext();
    const result = await middleware(c2, next2);
    expect(next2).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: { error: "Too many requests. Please try again later." },
      status: 429,
    });
  });

  it("honors headers only when TRUST_PROXY=true", async () => {
    const middleware = rateLimiter(1, 1000, "security_test4");
    const peerIp = "203.0.113.53";

    // Without TRUST_PROXY: headers ignored
    const c1 = createMockContext({ "cf-connecting-ip": "1.1.1.1" }, peerIp);
    const c2 = createMockContext({ "cf-connecting-ip": "2.2.2.2" }, peerIp);

    await middleware(c1, createMockNext());
    
    const next2 = createMockNext();
    await middleware(c2, next2);
    expect(next2).not.toHaveBeenCalled(); // Rate limited (same peer)

    // Reset by advancing time
    vi.advanceTimersByTime(1001);

    // With TRUST_PROXY: headers honored
    process.env.TRUST_PROXY = "true";
    const middleware2 = rateLimiter(1, 1000, "security_test5");
    
    const c3 = createMockContext({ "cf-connecting-ip": "3.3.3.3" }, peerIp);
    const c4 = createMockContext({ "cf-connecting-ip": "4.4.4.4" }, peerIp);

    const next3 = createMockNext();
    await middleware2(c3, next3);
    expect(next3).toHaveBeenCalled();

    const next4 = createMockNext();
    await middleware2(c4, next4);
    expect(next4).toHaveBeenCalled(); // Not rate limited (different header IPs)
  });

  it("prevents creating unlimited rate limit buckets via header manipulation", async () => {
    const middleware = rateLimiter(1, 1000, "security_test6");
    const peerIp = "203.0.113.54";

    // Attacker tries to create many buckets with different headers
    const requests = Array.from({ length: 10 }, (_, i) =>
      createMockContext({ "cf-connecting-ip": `10.0.0.${i}` }, peerIp)
    );

    // First request succeeds
    const next1 = createMockNext();
    await middleware(requests[0], next1);
    expect(next1).toHaveBeenCalled();

    // All subsequent requests should be rate limited (same peer)
    for (let i = 1; i < requests.length; i++) {
      const next = createMockNext();
      const result = await middleware(requests[i], next);
      expect(next).not.toHaveBeenCalled();
      expect(result).toEqual({
        data: { error: "Too many requests. Please try again later." },
        status: 429,
      });
    }
  });

  it("correctly isolates different peer IPs even with same headers", async () => {
    const middleware = rateLimiter(1, 1000, "security_test7");

    // Two different peers with same header value
    const c1 = createMockContext({ "cf-connecting-ip": "1.1.1.1" }, "203.0.113.60");
    const c2 = createMockContext({ "cf-connecting-ip": "1.1.1.1" }, "203.0.113.61");

    // Both should succeed (different peers)
    const next1 = createMockNext();
    await middleware(c1, next1);
    expect(next1).toHaveBeenCalled();

    const next2 = createMockNext();
    await middleware(c2, next2);
    expect(next2).toHaveBeenCalled();
  });
});
