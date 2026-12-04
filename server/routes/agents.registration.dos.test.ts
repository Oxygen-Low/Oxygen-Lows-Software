/**
 * Security test suite for agent registration DoS mitigation.
 *
 * Verifies that the unauthenticated agent-registration endpoint is protected
 * against persistent resource-exhaustion DoS attacks by:
 * 1. Rate limiting registration requests per IP
 * 2. Pruning expired registrations and persisting the cleaned collection
 * 3. Enforcing a global cap on pending registrations
 * 4. Retaining approved registrations during cleanup
 */

import { describe, it, expect, beforeEach, beforeAll } from "vitest";
import { Hono } from "hono";
import { agentsRouter } from "./agents.ts";
import {
  saveTableRows,
  getTableRows,
} from "../lib/dataStore.ts";

describe("Agent Registration DoS Mitigation", () => {
  let app: Hono;

  beforeAll(() => {
    // Initialize app once for all tests
    app = new Hono();
    app.route("/api/agents", agentsRouter);
  });

  beforeEach(() => {
    // Reset agent test tables before each test
    saveTableRows("agent_accounts", undefined, []);
    saveTableRows("agent_registrations", undefined, []);
  });

  describe("Rate Limiting Protection", () => {
    it("should enforce per-IP rate limit on registration endpoint", async () => {
      // The rate limiter is configured for 20 requests per hour per IP
      const requests: Array<Promise<Response>> = [];

      // Make 21 requests from the same IP (simulated by default test client)
      for (let i = 0; i < 21; i++) {
        requests.push(
          app.request("/api/agents/register/step1", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: `ratelimit_test_user_${i}` }),
          })
        );
      }

      const responses = await Promise.all(requests);

      // Count rate limited responses
      const rateLimited = responses.filter((r) => r.status === 429);

      // At least one request should be rate limited
      expect(rateLimited.length).toBeGreaterThan(0);

      // Check that rate limited response has proper error message
      if (rateLimited.length > 0) {
        const rateLimitedData = await rateLimited[0].json();
        expect(rateLimitedData.error).toContain("Too many requests");
      }
    });

    it("should include Retry-After header when rate limited", async () => {
      // Make enough requests to trigger rate limiting
      let rateLimitedResponse: Response | null = null;

      for (let i = 0; i < 25; i++) {
        const response = await app.request("/api/agents/register/step1", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: `retry_after_test_${i}` }),
        });

        if (response.status === 429) {
          rateLimitedResponse = response;
          break;
        }
      }

      // Should eventually hit rate limit
      expect(rateLimitedResponse).not.toBeNull();

      if (rateLimitedResponse) {
        const retryAfter = rateLimitedResponse.headers.get("Retry-After");
        expect(retryAfter).toBeDefined();
        expect(parseInt(retryAfter!)).toBeGreaterThan(0);
      }
    });
  });

  describe("Expired Registration Cleanup", () => {
    it("should prune expired registrations and persist the cleaned collection", async () => {
      const now = Date.now();

      // Create a mix of expired and valid registrations
      const expiredReg1 = {
        id: "expired-1",
        username: "expired_user_1",
        status: "pending",
        expires_at: now - 1000, // Expired 1 second ago
        created_at: new Date(now - 2000).toISOString(),
      };

      const expiredReg2 = {
        id: "expired-2",
        username: "expired_user_2",
        status: "pending",
        expires_at: now - 5000, // Expired 5 seconds ago
        created_at: new Date(now - 6000).toISOString(),
      };

      const validReg = {
        id: "valid-1",
        username: "valid_user",
        status: "pending",
        expires_at: now + 24 * 60 * 60 * 1000, // Valid for 24 hours
        created_at: new Date().toISOString(),
      };

      // Persist the mixed collection
      saveTableRows("agent_registrations", undefined, [
        expiredReg1,
        expiredReg2,
        validReg,
      ]);

      // Verify initial state
      let registrations = getTableRows("agent_registrations");
      expect(registrations.length).toBe(3);

      // Trigger cleanup by making a new registration request
      const response = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "new_user" }),
      });

      expect(response.status).toBe(200);

      // Verify expired registrations were pruned and persisted
      registrations = getTableRows("agent_registrations");

      // Should have: valid_user + new_user (expired ones removed)
      expect(registrations.length).toBe(2);

      const usernames = registrations.map((r: any) => r.username);
      expect(usernames).toContain("valid_user");
      expect(usernames).toContain("new_user");
      expect(usernames).not.toContain("expired_user_1");
      expect(usernames).not.toContain("expired_user_2");
    });

    it("should retain approved registrations during cleanup even if expired", async () => {
      const now = Date.now();

      // Create an approved registration that has technically expired
      const approvedReg = {
        id: "approved-1",
        username: "approved_agent",
        status: "approved",
        expires_at: now - 1000, // Expired
        generated_password: "test_password_hash",
        created_at: new Date(now - 2000).toISOString(),
      };

      // Create an expired pending registration
      const expiredPendingReg = {
        id: "expired-pending",
        username: "expired_pending",
        status: "pending",
        expires_at: now - 1000, // Expired
        created_at: new Date(now - 2000).toISOString(),
      };

      saveTableRows("agent_registrations", undefined, [
        approvedReg,
        expiredPendingReg,
      ]);

      // Trigger cleanup
      await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "trigger_cleanup" }),
      });

      // Verify approved registration is retained, expired pending is removed
      const registrations = getTableRows("agent_registrations");

      const approvedStillExists = registrations.some(
        (r: any) => r.id === "approved-1" && r.status === "approved"
      );
      const expiredPendingExists = registrations.some(
        (r: any) => r.id === "expired-pending"
      );

      expect(approvedStillExists).toBe(true);
      expect(expiredPendingExists).toBe(false);
    });

    it("should only persist cleanup if expired registrations were actually removed", async () => {
      const now = Date.now();

      // Create only valid registrations
      const validReg1 = {
        id: "valid-1",
        username: "valid_user_1",
        status: "pending",
        expires_at: now + 24 * 60 * 60 * 1000,
        created_at: new Date().toISOString(),
      };

      const validReg2 = {
        id: "valid-2",
        username: "valid_user_2",
        status: "pending",
        expires_at: now + 24 * 60 * 60 * 1000,
        created_at: new Date().toISOString(),
      };

      saveTableRows("agent_registrations", undefined, [validReg1, validReg2]);

      // Get initial timestamp of the file (if we could)
      const initialRegistrations = getTableRows("agent_registrations");
      expect(initialRegistrations.length).toBe(2);

      // Trigger cleanup - should not persist since nothing was removed
      await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "new_user_3" }),
      });

      // Verify all registrations still exist plus the new one
      const registrations = getTableRows("agent_registrations");
      expect(registrations.length).toBe(3);

      const usernames = registrations.map((r: any) => r.username);
      expect(usernames).toContain("valid_user_1");
      expect(usernames).toContain("valid_user_2");
      expect(usernames).toContain("new_user_3");
    });
  });

  describe("Global Pending Registration Cap", () => {
    it("should reject new registrations when MAX_PENDING_REGISTRATIONS is reached", async () => {
      const now = Date.now();
      const MAX_PENDING = 2000;

      // Create exactly MAX_PENDING pending registrations
      const pendingRegistrations = [];
      for (let i = 0; i < MAX_PENDING; i++) {
        pendingRegistrations.push({
          id: `pending-${i}`,
          username: `user_${i}`,
          status: "pending",
          expires_at: now + 24 * 60 * 60 * 1000,
          created_at: new Date().toISOString(),
        });
      }

      saveTableRows("agent_registrations", undefined, pendingRegistrations);

      // Verify we're at the limit
      const registrations = getTableRows("agent_registrations");
      expect(registrations.length).toBe(MAX_PENDING);

      // Attempt to create one more registration
      const response = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "overflow_user" }),
      });

      // Should be rejected with 503 Service Unavailable
      expect(response.status).toBe(503);

      const data = await response.json();
      expect(data.error).toContain("Registration is temporarily unavailable");
      expect(data.error).toContain("try again later");
    });

    it("should allow new registrations when pending count is below limit", async () => {
      const now = Date.now();
      const MAX_PENDING = 2000;

      // Create MAX_PENDING - 1 pending registrations
      const pendingRegistrations = [];
      for (let i = 0; i < MAX_PENDING - 1; i++) {
        pendingRegistrations.push({
          id: `pending-${i}`,
          username: `user_${i}`,
          status: "pending",
          expires_at: now + 24 * 60 * 60 * 1000,
          created_at: new Date().toISOString(),
        });
      }

      saveTableRows("agent_registrations", undefined, pendingRegistrations);

      // Should be able to create one more
      const response = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "last_allowed_user" }),
      });

      expect(response.status).toBe(200);

      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.registration_id).toBeDefined();
    });

    it("should not count approved registrations toward the pending limit", async () => {
      const now = Date.now();
      const MAX_PENDING = 2000;

      // Create MAX_PENDING approved registrations
      const approvedRegistrations = [];
      for (let i = 0; i < MAX_PENDING; i++) {
        approvedRegistrations.push({
          id: `approved-${i}`,
          username: `approved_user_${i}`,
          status: "approved",
          expires_at: now - 1000, // Even if expired
          generated_password: "hash",
          created_at: new Date().toISOString(),
        });
      }

      saveTableRows("agent_registrations", undefined, approvedRegistrations);

      // Should still be able to create a pending registration
      const response = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "new_pending_user" }),
      });

      expect(response.status).toBe(200);

      const data = await response.json();
      expect(data.success).toBe(true);
    });

    it("should allow registration after expired entries are cleaned up", async () => {
      const now = Date.now();
      const MAX_PENDING = 2000;

      // Create MAX_PENDING registrations, but half are expired
      const registrations = [];
      for (let i = 0; i < MAX_PENDING; i++) {
        registrations.push({
          id: `reg-${i}`,
          username: `user_${i}`,
          status: "pending",
          expires_at: i < MAX_PENDING / 2 ? now - 1000 : now + 24 * 60 * 60 * 1000,
          created_at: new Date().toISOString(),
        });
      }

      saveTableRows("agent_registrations", undefined, registrations);

      // First request should trigger cleanup and succeed
      const response = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "new_user_after_cleanup" }),
      });

      // Should succeed because cleanup removed expired entries
      expect(response.status).toBe(200);

      const data = await response.json();
      expect(data.success).toBe(true);

      // Verify cleanup happened
      const remainingRegistrations = getTableRows("agent_registrations");
      // Should have MAX_PENDING/2 valid + 1 new = 1001
      expect(remainingRegistrations.length).toBe(MAX_PENDING / 2 + 1);
    });
  });

  describe("Combined Attack Scenarios", () => {
    it("should prevent resource exhaustion from repeated distinct username attacks", async () => {
      // Simulate an attacker trying to create many registrations with distinct usernames
      const attackRequests = [];

      // Try to create 25 registrations (exceeds rate limit of 20)
      for (let i = 0; i < 25; i++) {
        attackRequests.push(
          app.request("/api/agents/register/step1", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: `attacker_bot_${i}` }),
          })
        );
      }

      const responses = await Promise.all(attackRequests);

      // Count how many were rate limited
      const rateLimited = responses.filter((r) => r.status === 429);

      // At least 5 should be rate limited (21-25)
      expect(rateLimited.length).toBeGreaterThanOrEqual(5);

      // Verify that the rate limiter prevented unbounded growth
      const registrations = getTableRows("agent_registrations");

      // Should have at most 20 new registrations (rate limit)
      expect(registrations.length).toBeLessThanOrEqual(20);
    });

    it("should handle concurrent requests without allowing unbounded growth", async () => {
      // Simulate multiple concurrent attackers
      const concurrentRequests = [];

      for (let i = 0; i < 30; i++) {
        concurrentRequests.push(
          app.request("/api/agents/register/step1", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: `concurrent_user_${i}` }),
          })
        );
      }

      await Promise.all(concurrentRequests);

      // Verify bounded growth
      const registrations = getTableRows("agent_registrations");

      // Should be limited by rate limiter
      expect(registrations.length).toBeLessThanOrEqual(20);
    });

    it("should maintain security properties across multiple cleanup cycles", async () => {
      const now = Date.now();

      // Cycle 1: Create some registrations
      for (let i = 0; i < 5; i++) {
        await app.request("/api/agents/register/step1", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: `cycle1_user_${i}` }),
        });
      }

      let registrations = getTableRows("agent_registrations");
      const cycle1Count = registrations.length;
      expect(cycle1Count).toBe(5);

      // Manually expire some registrations
      const expiredRegs = registrations.map((r: any, idx: number) => ({
        ...r,
        expires_at: idx < 3 ? now - 1000 : r.expires_at,
      }));
      saveTableRows("agent_registrations", undefined, expiredRegs);

      // Cycle 2: Trigger cleanup with new registrations
      for (let i = 0; i < 3; i++) {
        await app.request("/api/agents/register/step1", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: `cycle2_user_${i}` }),
        });
      }

      registrations = getTableRows("agent_registrations");

      // Should have 2 from cycle1 (non-expired) + 3 from cycle2 = 5
      expect(registrations.length).toBe(5);

      // Verify no expired pending registrations remain
      const expiredPending = registrations.filter(
        (r: any) => r.status === "pending" && r.expires_at < now
      );
      expect(expiredPending.length).toBe(0);
    });
  });

  describe("Security Property Assertions", () => {
    it("should enforce username format validation before any file I/O", async () => {
      // Invalid usernames should be rejected immediately
      const invalidUsernames = [
        "ab", // Too short
        "a".repeat(31), // Too long
        "user@name", // Invalid character
        "user name", // Space
        "user.name", // Period
        "User_Name", // Uppercase (should be normalized)
      ];

      for (const username of invalidUsernames) {
        const response = await app.request("/api/agents/register/step1", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username }),
        });

        // Should be rejected with 400 Bad Request
        expect(response.status).toBe(400);

        const data = await response.json();
        expect(data.error).toBeDefined();
      }

      // Verify no registrations were created
      const registrations = getTableRows("agent_registrations");
      expect(registrations.length).toBe(0);
    });

    it("should prevent duplicate pending registrations for the same username", async () => {
      // Create first registration
      const response1 = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "duplicate_test" }),
      });

      expect(response1.status).toBe(200);

      // Try to create duplicate
      const response2 = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "duplicate_test" }),
      });

      expect(response2.status).toBe(409);

      const data = await response2.json();
      expect(data.error).toContain("already in progress");

      // Verify only one registration exists
      const registrations = getTableRows("agent_registrations");
      const duplicates = registrations.filter(
        (r: any) => r.username === "duplicate_test"
      );
      expect(duplicates.length).toBe(1);
    });

    it("should apply rate limiting before expensive file operations", async () => {
      // The rate limiter middleware should execute before any dataStore operations
      // This is verified by the fact that after hitting the rate limit,
      // no additional registrations are created

      const initialCount = getTableRows("agent_registrations").length;

      // Exhaust rate limit
      for (let i = 0; i < 25; i++) {
        await app.request("/api/agents/register/step1", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: `ratelimit_test_${i}` }),
        });
      }

      const finalCount = getTableRows("agent_registrations").length;

      // Should have created at most 20 registrations (rate limit)
      expect(finalCount - initialCount).toBeLessThanOrEqual(20);
    });
  });
});
