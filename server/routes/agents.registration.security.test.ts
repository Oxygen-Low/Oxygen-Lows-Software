/**
 * Focused security tests for agent registration DoS mitigation.
 *
 * Tests the core security properties:
 * 1. Expired registrations are pruned and persisted
 * 2. Global cap on pending registrations is enforced
 * 3. Approved registrations are retained during cleanup
 * 4. Rate limiting is applied to the endpoint
 */

import { describe, it, expect, beforeEach } from "vitest";
import { Hono } from "hono";
import { agentsRouter } from "./agents.ts";
import {
  saveTableRows,
  getTableRows,
} from "../lib/dataStore.ts";

describe("Agent Registration Security - DoS Mitigation", () => {
  let app: Hono;

  beforeEach(() => {
    app = new Hono();
    app.route("/api/agents", agentsRouter);

    // Reset agent test tables
    saveTableRows("agent_accounts", undefined, []);
    saveTableRows("agent_registrations", undefined, []);
  });

  describe("Expired Registration Cleanup and Persistence", () => {
    it("should prune expired pending registrations and persist the cleaned collection", async () => {
      const now = Date.now();

      // Create expired and valid registrations
      const expiredReg = {
        id: "expired-1",
        username: "expired_user",
        status: "pending",
        expires_at: now - 1000, // Expired
        created_at: new Date(now - 2000).toISOString(),
        display_name: "",
        bio: "",
        verification_code: "",
        generated_password: "",
        step: 1,
      };

      const validReg = {
        id: "valid-1",
        username: "valid_user",
        status: "pending",
        expires_at: now + 24 * 60 * 60 * 1000, // Valid
        created_at: new Date().toISOString(),
        display_name: "",
        bio: "",
        verification_code: "",
        generated_password: "",
        step: 1,
      };

      saveTableRows("agent_registrations", undefined, [expiredReg, validReg]);

      // Verify initial state
      let registrations = getTableRows("agent_registrations");
      expect(registrations.length).toBe(2);

      // Trigger cleanup by making a new registration request
      const response = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "new_user" }),
      });

      // Should succeed (200) or be rate limited (429), but not fail for other reasons
      expect([200, 429]).toContain(response.status);

      // Verify expired registration was pruned from persisted storage
      registrations = getTableRows("agent_registrations");

      const expiredExists = registrations.some((r: any) => r.id === "expired-1");
      const validExists = registrations.some((r: any) => r.id === "valid-1");

      expect(expiredExists).toBe(false);
      expect(validExists).toBe(true);
    });

    it("should retain approved registrations during cleanup even if expired", async () => {
      const now = Date.now();

      // Create an approved registration that has expired
      const approvedReg = {
        id: "approved-1",
        username: "approved_agent",
        status: "approved",
        expires_at: now - 1000, // Expired
        generated_password: "test_password_hash",
        created_at: new Date(now - 2000).toISOString(),
        display_name: "Approved Agent",
        bio: "Test bio",
        verification_code: "ABC123",
        step: 4,
      };

      // Create an expired pending registration
      const expiredPendingReg = {
        id: "expired-pending",
        username: "expired_pending",
        status: "pending",
        expires_at: now - 1000, // Expired
        created_at: new Date(now - 2000).toISOString(),
        display_name: "",
        bio: "",
        verification_code: "",
        generated_password: "",
        step: 1,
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
          display_name: "",
          bio: "",
          verification_code: "",
          generated_password: "",
          step: 1,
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

      // Should be rejected with 503 Service Unavailable (or 429 if rate limited first)
      expect([429, 503]).toContain(response.status);

      if (response.status === 503) {
        const data = await response.json();
        expect(data.error).toContain("Registration is temporarily unavailable");
      }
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
          display_name: `User ${i}`,
          bio: "Bio",
          verification_code: "CODE",
          step: 4,
        });
      }

      saveTableRows("agent_registrations", undefined, approvedRegistrations);

      // Should still be able to create a pending registration
      const response = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "new_pending_user" }),
      });

      // Should succeed (200) or be rate limited (429), but NOT 503
      expect([200, 429]).toContain(response.status);

      if (response.status === 200) {
        const data = await response.json();
        expect(data.success).toBe(true);
      }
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
          display_name: "",
          bio: "",
          verification_code: "",
          generated_password: "",
          step: 1,
        });
      }

      saveTableRows("agent_registrations", undefined, registrations);

      // First request should trigger cleanup and succeed
      const response = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "new_user_after_cleanup" }),
      });

      // Should succeed (200) or be rate limited (429), but NOT 503
      expect([200, 429]).toContain(response.status);

      // Verify cleanup happened
      const remainingRegistrations = getTableRows("agent_registrations");
      // Should have MAX_PENDING/2 valid + possibly 1 new (if not rate limited)
      expect(remainingRegistrations.length).toBeLessThanOrEqual(MAX_PENDING / 2 + 1);
      expect(remainingRegistrations.length).toBeGreaterThanOrEqual(MAX_PENDING / 2);
    });
  });

  describe("Security Property Assertions", () => {
    it("should enforce username format validation", async () => {
      // Invalid usernames should be rejected
      const invalidUsernames = [
        { username: "ab", reason: "too short" },
        { username: "a".repeat(31), reason: "too long" },
        { username: "user@name", reason: "invalid character" },
        { username: "user name", reason: "space" },
      ];

      for (const { username, reason } of invalidUsernames) {
        const response = await app.request("/api/agents/register/step1", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username }),
        });

        // Should be rejected with 400 Bad Request (or 429 if rate limited)
        if (response.status !== 429) {
          expect(response.status).toBe(400);
          const data = await response.json();
          expect(data.error).toBeDefined();
        }
      }
    });

    it("should prevent duplicate pending registrations for the same username", async () => {
      // Create first registration
      const response1 = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "duplicate_test" }),
      });

      // Skip test if rate limited
      if (response1.status === 429) {
        expect(response1.status).toBe(429);
        return;
      }

      expect(response1.status).toBe(200);

      // Try to create duplicate
      const response2 = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "duplicate_test" }),
      });

      // Should be rejected with 409 Conflict (or 429 if rate limited)
      if (response2.status !== 429) {
        expect(response2.status).toBe(409);
        const data = await response2.json();
        expect(data.error).toContain("already in progress");
      }
    });

    it("should verify rate limiter is applied to the endpoint", async () => {
      // Make multiple requests and verify rate limiting eventually kicks in
      let hitRateLimit = false;

      for (let i = 0; i < 30; i++) {
        const response = await app.request("/api/agents/register/step1", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: `rate_limit_check_${i}` }),
        });

        if (response.status === 429) {
          hitRateLimit = true;
          const data = await response.json();
          expect(data.error).toContain("Too many requests");
          break;
        }
      }

      // Should eventually hit rate limit (configured for 20 requests per hour)
      expect(hitRateLimit).toBe(true);
    });
  });

  describe("Combined Security Scenarios", () => {
    it("should handle cleanup and cap enforcement together", async () => {
      const now = Date.now();

      // Create 1500 expired pending + 400 valid pending = 1900 total
      const registrations = [];

      for (let i = 0; i < 1500; i++) {
        registrations.push({
          id: `expired-${i}`,
          username: `expired_${i}`,
          status: "pending",
          expires_at: now - 1000,
          created_at: new Date().toISOString(),
          display_name: "",
          bio: "",
          verification_code: "",
          generated_password: "",
          step: 1,
        });
      }

      for (let i = 0; i < 400; i++) {
        registrations.push({
          id: `valid-${i}`,
          username: `valid_${i}`,
          status: "pending",
          expires_at: now + 24 * 60 * 60 * 1000,
          created_at: new Date().toISOString(),
          display_name: "",
          bio: "",
          verification_code: "",
          generated_password: "",
          step: 1,
        });
      }

      saveTableRows("agent_registrations", undefined, registrations);

      // Verify initial state
      const initialRegs = getTableRows("agent_registrations");
      expect(initialRegs.length).toBe(1900);

      // Make a request - should trigger cleanup
      const response = await app.request("/api/agents/register/step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "test_combined" }),
      });

      // Should succeed (200) or be rate limited (429)
      expect([200, 429]).toContain(response.status);

      // If rate limited, cleanup won't happen (rate limiter runs before handler)
      // If successful, cleanup should have happened
      const remaining = getTableRows("agent_registrations");
      
      if (response.status === 429) {
        // Rate limited - cleanup didn't happen, all registrations still there
        expect(remaining.length).toBe(1900);
      } else {
        // Successful - cleanup happened and new registration added
        expect(remaining.length).toBe(401);
        
        // Verify no expired pending registrations remain
        const expiredPending = remaining.filter(
          (r: any) => r.status === "pending" && r.expires_at < now
        );
        expect(expiredPending.length).toBe(0);
      }
    });
  });
});
