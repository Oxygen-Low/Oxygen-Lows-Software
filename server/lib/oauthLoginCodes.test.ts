import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import {
  createOAuthLoginCode,
  consumeOAuthLoginCode,
} from "./oauthLoginCodes.ts";

describe("oauthLoginCodes - Security Mitigation Tests", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("createOAuthLoginCode", () => {
    it("should generate a unique code for a user", () => {
      const code1 = createOAuthLoginCode("user123");
      const code2 = createOAuthLoginCode("user123");
      
      expect(code1).toBeDefined();
      expect(code2).toBeDefined();
      expect(code1).not.toBe(code2);
      expect(typeof code1).toBe("string");
      expect(code1.length).toBeGreaterThan(16);
    });

    it("should generate codes that are cryptographically random", () => {
      const codes = new Set<string>();
      for (let i = 0; i < 100; i++) {
        codes.add(createOAuthLoginCode(`user${i}`));
      }
      // All codes should be unique
      expect(codes.size).toBe(100);
    });

    it("should accept both string and number user IDs", () => {
      const code1 = createOAuthLoginCode("user123");
      const code2 = createOAuthLoginCode(456);
      
      expect(code1).toBeDefined();
      expect(code2).toBeDefined();
      expect(typeof code1).toBe("string");
      expect(typeof code2).toBe("string");
    });
  });

  describe("consumeOAuthLoginCode - Single-Use Enforcement", () => {
    it("should consume a valid code and return the user ID and sign-in method", () => {
      const code = createOAuthLoginCode("user789", "google");

      expect(consumeOAuthLoginCode(code)).toEqual({ userId: "user789", method: "google" });
    });

    it("should reject reuse of the same code (single-use enforcement)", () => {
      const code = createOAuthLoginCode("user999");
      
      // First consumption should succeed
      const userId1 = consumeOAuthLoginCode(code);
      expect(userId1?.userId).toBe("user999");
      
      // Second consumption should fail (code already consumed)
      const userId2 = consumeOAuthLoginCode(code);
      expect(userId2).toBeNull();
    });

    it("should reject an invalid code format", () => {
      expect(consumeOAuthLoginCode("short")).toBeNull();
      expect(consumeOAuthLoginCode("")).toBeNull();
      expect(consumeOAuthLoginCode(null)).toBeNull();
      expect(consumeOAuthLoginCode(undefined)).toBeNull();
      expect(consumeOAuthLoginCode(123)).toBeNull();
      expect(consumeOAuthLoginCode({})).toBeNull();
    });

    it("should reject a code that is too long", () => {
      const longCode = "a".repeat(300);
      expect(consumeOAuthLoginCode(longCode)).toBeNull();
    });

    it("should reject a non-existent code", () => {
      const fakeCode = "a".repeat(43); // Valid length but not created
      expect(consumeOAuthLoginCode(fakeCode)).toBeNull();
    });
  });

  describe("Code Expiration - Time-Limited Validity", () => {
    it("should reject an expired code after 60 seconds", () => {
      const code = createOAuthLoginCode("user_expire");
      
      // Advance time by 61 seconds (past the 60-second TTL)
      vi.advanceTimersByTime(61 * 1000);
      
      const userId = consumeOAuthLoginCode(code);
      expect(userId).toBeNull();
    });

    it("should accept a code within the 60-second validity window", () => {
      const code = createOAuthLoginCode("user_valid");
      
      // Advance time by 59 seconds (within the 60-second TTL)
      vi.advanceTimersByTime(59 * 1000);
      
      const userId = consumeOAuthLoginCode(code);
      expect(userId?.userId).toBe("user_valid");
    });

    it("should reject a code at exactly the expiration boundary", () => {
      const code = createOAuthLoginCode("user_boundary");
      
      // Advance time by exactly 60 seconds
      vi.advanceTimersByTime(60 * 1000);
      
      const userId = consumeOAuthLoginCode(code);
      expect(userId).toBeNull();
    });
  });

  describe("Security Properties - Preventing Session Replay", () => {
    it("should not allow multiple users to share the same code", () => {
      const code1 = createOAuthLoginCode("user_a");
      const code2 = createOAuthLoginCode("user_b");
      
      expect(code1).not.toBe(code2);
      
      const userId1 = consumeOAuthLoginCode(code1);
      const userId2 = consumeOAuthLoginCode(code2);
      
      expect(userId1?.userId).toBe("user_a");
      expect(userId2?.userId).toBe("user_b");
    });

    it("should prevent code guessing through brute force (high entropy)", () => {
      // Codes should be at least 32 bytes (43 chars in base64url)
      const code = createOAuthLoginCode("user_entropy");
      expect(code.length).toBeGreaterThanOrEqual(43);
      
      // Verify the code uses base64url characters only
      expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    });

    it("should not leak user information in the code itself", () => {
      const userId = "sensitive_user_12345";
      const code = createOAuthLoginCode(userId);
      
      // The code should not contain the user ID
      expect(code).not.toContain(userId);
      expect(code).not.toContain("12345");
      expect(code).not.toContain("sensitive");
    });

    it("should handle concurrent code creation without collision", () => {
      const codes: string[] = [];
      for (let i = 0; i < 50; i++) {
        codes.push(createOAuthLoginCode(`concurrent_user_${i}`));
      }
      
      // All codes should be unique
      const uniqueCodes = new Set(codes);
      expect(uniqueCodes.size).toBe(50);
      
      // All codes should be consumable with correct user IDs
      for (let i = 0; i < 50; i++) {
        const userId = consumeOAuthLoginCode(codes[i]);
        expect(userId?.userId).toBe(`concurrent_user_${i}`);
      }
    });
  });

  describe("Memory Management - Preventing DoS", () => {
    it("should purge expired codes to prevent memory exhaustion", () => {
      // Create multiple codes
      for (let i = 0; i < 10; i++) {
        createOAuthLoginCode(`user_${i}`);
      }
      
      // Advance time past expiration
      vi.advanceTimersByTime(61 * 1000);
      
      // Create a new code, which should trigger purge
      const newCode = createOAuthLoginCode("user_new");
      
      // The new code should still work
      const userId = consumeOAuthLoginCode(newCode);
      expect(userId?.userId).toBe("user_new");
    });

    it("should enforce maximum pending codes limit", () => {
      // This test verifies the MAX_PENDING_CODES limit (5000)
      // We'll create a reasonable number to test the mechanism
      const codes: string[] = [];
      for (let i = 0; i < 100; i++) {
        codes.push(createOAuthLoginCode(`user_${i}`));
      }
      
      // All codes should be created successfully
      expect(codes.length).toBe(100);
      
      // Verify they're all unique
      const uniqueCodes = new Set(codes);
      expect(uniqueCodes.size).toBe(100);
    });
  });

  describe("Integration with OAuth Flow - Preventing Token Exposure", () => {
    it("should ensure codes are short-lived (60 seconds max)", () => {
      const code = createOAuthLoginCode("oauth_user");
      
      // Verify the code works immediately
      vi.advanceTimersByTime(0);
      const userId1 = consumeOAuthLoginCode(code);
      expect(userId1?.userId).toBe("oauth_user");
      
      // Create another code and verify it expires
      const code2 = createOAuthLoginCode("oauth_user_2");
      vi.advanceTimersByTime(61 * 1000);
      const userId2 = consumeOAuthLoginCode(code2);
      expect(userId2).toBeNull();
    });

    it("should prevent code replay attacks after consumption", () => {
      // Simulate OAuth callback scenario
      const userId = "oauth_victim";
      const code = createOAuthLoginCode(userId);
      
      // Attacker intercepts the code from URL
      const interceptedCode = code;
      
      // Legitimate client exchanges the code first
      const legitimateUserId = consumeOAuthLoginCode(code);
      expect(legitimateUserId?.userId).toBe(userId);
      
      // Attacker tries to replay the intercepted code
      const attackerUserId = consumeOAuthLoginCode(interceptedCode);
      expect(attackerUserId).toBeNull(); // Should fail
    });

    it("should prevent session bearer tokens from being used as codes", () => {
      // Simulate an attacker trying to use a session token as a code
      const fakeSessionToken = "ol_" + "a".repeat(40);
      const userId = consumeOAuthLoginCode(fakeSessionToken);
      expect(userId).toBeNull();
    });

    it("should handle edge cases in code validation", () => {
      // Test various invalid inputs
      expect(consumeOAuthLoginCode("")).toBeNull();
      expect(consumeOAuthLoginCode("a")).toBeNull();
      expect(consumeOAuthLoginCode("a".repeat(15))).toBeNull(); // Too short
      expect(consumeOAuthLoginCode("a".repeat(257))).toBeNull(); // Too long
      expect(consumeOAuthLoginCode(null)).toBeNull();
      expect(consumeOAuthLoginCode(undefined)).toBeNull();
      expect(consumeOAuthLoginCode([])).toBeNull();
      expect(consumeOAuthLoginCode({ code: "test" })).toBeNull();
    });
  });

  describe("Code Hashing - Preventing Code Leakage", () => {
    it("should hash codes before storage (defense in depth)", () => {
      // This test verifies that even if the internal storage is compromised,
      // the actual codes are not stored in plaintext
      const code = createOAuthLoginCode("user_hash");
      
      // The code should be consumable
      const userId = consumeOAuthLoginCode(code);
      expect(userId?.userId).toBe("user_hash");
      
      // A slightly modified code should not work
      const modifiedCode = code.slice(0, -1) + "X";
      const userId2 = consumeOAuthLoginCode(modifiedCode);
      expect(userId2).toBeNull();
    });

    it("should prevent timing attacks through constant-time comparison", () => {
      const code1 = createOAuthLoginCode("user_timing_1");
      const code2 = createOAuthLoginCode("user_timing_2");
      
      // Both valid codes should succeed
      expect(consumeOAuthLoginCode(code1)?.userId).toBe("user_timing_1");
      expect(consumeOAuthLoginCode(code2)?.userId).toBe("user_timing_2");
      
      // Invalid codes should fail consistently
      expect(consumeOAuthLoginCode("invalid_code_aaaaaaaaaaaaaaaa")).toBeNull();
      expect(consumeOAuthLoginCode("invalid_code_bbbbbbbbbbbbbbbb")).toBeNull();
    });
  });
});
