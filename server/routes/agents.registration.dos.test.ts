/**
 * Security tests for agent registration DoS mitigation.
 *
 * The registration tables are global JSON files shared by every test worker,
 * so these tests exercise the pruning and cap logic directly instead of
 * rewriting the on-disk collection.
 */

import { describe, it, expect } from "vitest";
import {
  MAX_PENDING_REGISTRATIONS,
  countPendingAgentRegistrations,
  pruneAgentRegistrations,
} from "./agents.ts";

describe("Agent Registration DoS Mitigation", () => {
  const now = Date.now();

  const expiredPending = {
    id: "expired-pending",
    status: "pending",
    expires_at: now - 1000,
  };
  const validPending = {
    id: "valid-pending",
    status: "pending",
    expires_at: now + 24 * 60 * 60 * 1000,
  };
  const expiredApproved = {
    id: "expired-approved",
    status: "approved",
    expires_at: now - 5000,
  };

  describe("Expired registration cleanup", () => {
    it("removes expired pending registrations", () => {
      const result = pruneAgentRegistrations(
        [expiredPending, validPending],
        now,
      );
      expect(result.map((r) => r.id)).toEqual(["valid-pending"]);
    });

    it("retains approved registrations even after they expire", () => {
      const result = pruneAgentRegistrations(
        [expiredApproved, expiredPending],
        now,
      );
      expect(result.some((r) => r.id === "expired-approved")).toBe(true);
      expect(result.some((r) => r.id === "expired-pending")).toBe(false);
    });

    it("keeps pending registrations that have not expired yet", () => {
      const result = pruneAgentRegistrations([validPending], now);
      expect(result).toEqual([validPending]);
    });

    it("treats rows with a missing expiry as stale unless approved", () => {
      const result = pruneAgentRegistrations(
        [
          { id: "no-expiry", status: "pending" } as any,
          { id: "approved-no-expiry", status: "approved" } as any,
        ],
        now,
      );
      expect(result.map((r) => r.id)).toEqual(["approved-no-expiry"]);
    });
  });

  describe("Global pending registration cap", () => {
    it("uses a cap of 2000 outstanding pending registrations", () => {
      expect(MAX_PENDING_REGISTRATIONS).toBe(2000);
    });

    it("counts only pending registrations toward the cap", () => {
      expect(
        countPendingAgentRegistrations([
          validPending,
          expiredPending,
          expiredApproved,
          { status: "rejected" } as any,
        ]),
      ).toBe(2);
    });

    it("reports the cap as reached at the boundary", () => {
      const rows = Array.from({ length: MAX_PENDING_REGISTRATIONS }, (_, i) => ({
        status: "pending",
        id: `p-${i}`,
      }));
      expect(countPendingAgentRegistrations(rows)).toBe(
        MAX_PENDING_REGISTRATIONS,
      );
      expect(
        countPendingAgentRegistrations(rows) >= MAX_PENDING_REGISTRATIONS,
      ).toBe(true);
    });

    it("does not count approved rows when deciding whether the cap is reached", () => {
      const rows = Array.from({ length: MAX_PENDING_REGISTRATIONS }, (_, i) => ({
        status: "approved",
        id: `a-${i}`,
      }));
      expect(
        countPendingAgentRegistrations(rows) >= MAX_PENDING_REGISTRATIONS,
      ).toBe(false);
    });
  });
});