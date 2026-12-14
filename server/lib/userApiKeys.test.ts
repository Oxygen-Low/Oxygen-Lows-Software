import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import {
  encryptServerKey,
  decryptServerKey,
  maskApiKey,
  setUserApiKey,
  getUserApiKey,
  getAllUserApiKeys,
  deleteUserApiKey,
  getServerEncryptionKey,
  ApiKeyLimitError,
  MAX_PROVIDER_LENGTH,
  MAX_API_KEY_LENGTH,
  MAX_USER_API_KEYS,
} from "./userApiKeys.ts";

describe("Server-Side API Key Encryption & Management", () => {
  it("correctly masks API keys for safe UI display", () => {
    expect(maskApiKey("sk-proj-1234567890abcdef")).toBe("sk-proj...cdef");
    expect(maskApiKey("xai-12345678")).toBe("xai-...78");
    expect(maskApiKey("short")).toBe("sh...");
    expect(maskApiKey("")).toBe("");
  });

  it("encrypts and decrypts API keys with AES-256-GCM authenticated encryption", () => {
    const rawKey = "sk-test-secret-key-123456789";
    const { encrypted_key, prefix } = encryptServerKey(rawKey);

    expect(encrypted_key).toMatch(/^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
    expect(prefix).toBe(maskApiKey(rawKey));

    const decrypted = decryptServerKey(encrypted_key);
    expect(decrypted).toBe(rawKey);
  });

  it("fails gracefully and returns null on corrupted or invalid ciphertext", () => {
    expect(decryptServerKey("invalid-format")).toBeNull();
    expect(decryptServerKey("v1:badiv:badtag:badcipher")).toBeNull();
  });

  it("stores, retrieves, lists, and deletes API keys per user", async () => {
    const testUserId = "test-user-" + Date.now();
    const provider = "openai";
    const key = "sk-test-user-openai-key-99999";

    // Set key
    const saveRes = await setUserApiKey(testUserId, provider, key);
    expect(saveRes.success).toBe(true);
    expect(saveRes.provider).toBe("openai");

    // Retrieve decrypted key
    const retrievedKey = await getUserApiKey(testUserId, provider);
    expect(retrievedKey).toBe(key);

    // List keys (masked)
    const allKeys = await getAllUserApiKeys(testUserId);
    expect(allKeys.length).toBeGreaterThanOrEqual(1);
    const found = allKeys.find((k) => k.provider === provider);
    expect(found).toBeDefined();
    expect(found?.prefix).toBe(maskApiKey(key));

    // Delete key
    await deleteUserApiKey(testUserId, provider);
    const afterDelete = await getUserApiKey(testUserId, provider);
    expect(afterDelete).toBeNull();
  });

  // Security tests for storage exhaustion mitigation
  describe("Storage Exhaustion Prevention", () => {
    it("rejects provider names exceeding MAX_PROVIDER_LENGTH to prevent unbounded storage growth", async () => {
      const testUserId = "storage-test-" + Date.now();
      const longProvider = "a".repeat(MAX_PROVIDER_LENGTH + 1);
      const key = "sk-test-key-123";

      await expect(
        setUserApiKey(testUserId, longProvider, key)
      ).rejects.toThrow(ApiKeyLimitError);

      await expect(
        setUserApiKey(testUserId, longProvider, key)
      ).rejects.toThrow("Provider name is too long");
    });

    it("rejects API keys exceeding MAX_API_KEY_LENGTH to prevent unbounded storage growth", async () => {
      const testUserId = "storage-test-" + Date.now();
      const provider = "openai";
      const longKey = "sk-" + "x".repeat(MAX_API_KEY_LENGTH);

      await expect(
        setUserApiKey(testUserId, provider, longKey)
      ).rejects.toThrow(ApiKeyLimitError);

      await expect(
        setUserApiKey(testUserId, provider, longKey)
      ).rejects.toThrow("API key is too long");
    });

    it("enforces MAX_USER_API_KEYS quota to prevent unbounded record accumulation", async () => {
      const testUserId = "quota-test-" + Date.now();
      
      // Fill up to the maximum allowed keys
      for (let i = 0; i < MAX_USER_API_KEYS; i++) {
        const provider = `provider-${i}`;
        const key = `sk-test-key-${i}`;
        await setUserApiKey(testUserId, provider, key);
      }

      // Verify we have exactly MAX_USER_API_KEYS
      const allKeys = await getAllUserApiKeys(testUserId);
      expect(allKeys.length).toBe(MAX_USER_API_KEYS);

      // Attempt to add one more with a new provider should fail
      await expect(
        setUserApiKey(testUserId, "new-provider", "sk-test-new-key")
      ).rejects.toThrow(ApiKeyLimitError);

      await expect(
        setUserApiKey(testUserId, "new-provider", "sk-test-new-key")
      ).rejects.toThrow("Maximum number of stored API keys reached");
    });

    it("allows updating existing provider keys without hitting quota limit", async () => {
      const testUserId = "update-test-" + Date.now();
      
      // Fill up to the maximum allowed keys
      for (let i = 0; i < MAX_USER_API_KEYS; i++) {
        const provider = `provider-${i}`;
        const key = `sk-test-key-${i}`;
        await setUserApiKey(testUserId, provider, key);
      }

      // Update an existing provider should succeed
      const updatedKey = "sk-updated-key-999";
      const result = await setUserApiKey(testUserId, "provider-0", updatedKey);
      expect(result.success).toBe(true);

      // Verify the key was updated
      const retrievedKey = await getUserApiKey(testUserId, "provider-0");
      expect(retrievedKey).toBe(updatedKey);

      // Total count should remain at MAX_USER_API_KEYS
      const allKeys = await getAllUserApiKeys(testUserId);
      expect(allKeys.length).toBe(MAX_USER_API_KEYS);
    });

    it("prevents storage exhaustion attack via unique provider names", async () => {
      const testUserId = "attack-test-" + Date.now();
      
      // Simulate attacker trying to create many unique providers
      const attackAttempts = MAX_USER_API_KEYS + 10;
      let successCount = 0;
      let blockedCount = 0;

      for (let i = 0; i < attackAttempts; i++) {
        try {
          await setUserApiKey(
            testUserId,
            `attacker-provider-${i}`,
            `sk-attacker-key-${i}`
          );
          successCount++;
        } catch (e) {
          if (e instanceof ApiKeyLimitError) {
            blockedCount++;
          } else {
            throw e;
          }
        }
      }

      // Should only succeed up to MAX_USER_API_KEYS
      expect(successCount).toBe(MAX_USER_API_KEYS);
      expect(blockedCount).toBe(10);

      // Verify storage is bounded
      const allKeys = await getAllUserApiKeys(testUserId);
      expect(allKeys.length).toBe(MAX_USER_API_KEYS);
    });

    it("accepts provider names and keys at exactly the maximum allowed length", async () => {
      const testUserId = "boundary-test-" + Date.now();
      const maxLengthProvider = "p".repeat(MAX_PROVIDER_LENGTH);
      const maxLengthKey = "k".repeat(MAX_API_KEY_LENGTH);

      // Should succeed at exactly the limit
      const result = await setUserApiKey(testUserId, maxLengthProvider, maxLengthKey);
      expect(result.success).toBe(true);

      // Verify retrieval works
      const retrieved = await getUserApiKey(testUserId, maxLengthProvider);
      expect(retrieved).toBe(maxLengthKey);
    });
  });

  // Security tests for encryption key fallback vulnerability mitigation
  describe("Encryption Key Fallback Security (Pentest Finding Mitigation)", () => {
    let originalEnv: NodeJS.ProcessEnv;
    let consoleErrorSpy: any;

    beforeEach(() => {
      // Save original environment
      originalEnv = { ...process.env };
      // Spy on console.error to verify error logging
      consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
      // Restore original environment
      process.env = originalEnv;
      // Restore console.error
      consoleErrorSpy.mockRestore();
      // Clear the cached key to allow fresh initialization in next test
      vi.resetModules();
    });

    it("fails closed when vault key filesystem setup throws and no env secret is configured", async () => {
      // Remove all encryption environment variables
      delete process.env.SERVER_API_KEY_ENCRYPTION_SECRET;
      delete process.env.SERVER_ENCRYPTION_SECRET;
      delete process.env.ENCRYPTION_KEY;

      // Mock fs to throw on directory operations (outer catch block)
      const mockExistsSync = vi.spyOn(fs, "existsSync").mockImplementation(() => {
        throw new Error("Simulated filesystem failure");
      });

      try {
        // Clear module cache to force re-initialization
        vi.resetModules();
        const { getServerEncryptionKey: freshGetKey } = await import("./userApiKeys.ts");

        // Attempt to get encryption key should throw instead of returning deterministic fallback
        expect(() => freshGetKey()).toThrow(
          "Server encryption key is unavailable. Configure SERVER_API_KEY_ENCRYPTION_SECRET (16+ characters) or make the data directory accessible."
        );

        // Verify error was logged
        expect(consoleErrorSpy).toHaveBeenCalledWith(
          "Unable to load or create the server encryption vault key:",
          expect.any(Error)
        );
      } finally {
        mockExistsSync.mockRestore();
      }
    });

    it("never derives encryption key from source-visible constant 'oxygen_low_server_fallback_key'", async () => {
      // Remove all encryption environment variables
      delete process.env.SERVER_API_KEY_ENCRYPTION_SECRET;
      delete process.env.SERVER_ENCRYPTION_SECRET;
      delete process.env.ENCRYPTION_KEY;

      // Mock fs to throw on directory operations
      const mockExistsSync = vi.spyOn(fs, "existsSync").mockImplementation(() => {
        throw new Error("Simulated filesystem failure");
      });

      try {
        vi.resetModules();
        const { getServerEncryptionKey: freshGetKey } = await import("./userApiKeys.ts");

        // Should throw, not return a deterministic key
        expect(() => freshGetKey()).toThrow();

        // Verify the old deterministic fallback is NOT used
        // The old vulnerable code would have returned:
        // crypto.createHash("sha256").update("oxygen_low_server_fallback_key").digest()
        const vulnerableFallback = crypto
          .createHash("sha256")
          .update("oxygen_low_server_fallback_key")
          .digest();

        // We should never get this value - the function should throw instead
        let thrownError = null;
        try {
          freshGetKey();
        } catch (e) {
          thrownError = e;
        }

        expect(thrownError).not.toBeNull();
        expect(thrownError).toBeInstanceOf(Error);
      } finally {
        mockExistsSync.mockRestore();
      }
    });

    it("prevents encryption operations when key initialization fails", async () => {
      // Remove all encryption environment variables
      delete process.env.SERVER_API_KEY_ENCRYPTION_SECRET;
      delete process.env.SERVER_ENCRYPTION_SECRET;
      delete process.env.ENCRYPTION_KEY;

      // Mock fs to throw on directory operations
      const mockExistsSync = vi.spyOn(fs, "existsSync").mockImplementation(() => {
        throw new Error("Simulated filesystem failure");
      });

      try {
        vi.resetModules();
        const { encryptServerKey: freshEncrypt } = await import("./userApiKeys.ts");

        // Encryption should fail when key is unavailable
        expect(() => freshEncrypt("sk-test-key-123")).toThrow(
          "Server encryption key is unavailable"
        );
      } finally {
        mockExistsSync.mockRestore();
      }
    });

    it("prevents decryption operations when key initialization fails", async () => {
      // First, create a valid encrypted key with a working environment
      process.env.SERVER_API_KEY_ENCRYPTION_SECRET = "test-secret-key-16chars";
      vi.resetModules();
      const { encryptServerKey: workingEncrypt } = await import("./userApiKeys.ts");
      const { encrypted_key } = workingEncrypt("sk-test-key-123");

      // Now simulate failure scenario
      delete process.env.SERVER_API_KEY_ENCRYPTION_SECRET;
      delete process.env.SERVER_ENCRYPTION_SECRET;
      delete process.env.ENCRYPTION_KEY;

      const mockExistsSync = vi.spyOn(fs, "existsSync").mockImplementation(() => {
        throw new Error("Simulated filesystem failure");
      });

      try {
        vi.resetModules();
        const { decryptServerKey: freshDecrypt } = await import("./userApiKeys.ts");

        // Decryption should fail gracefully and return null (the inner getServerEncryptionKey throws,
        // which is caught by decryptServerKey's try-catch)
        const result = freshDecrypt(encrypted_key);
        expect(result).toBeNull();
      } finally {
        mockExistsSync.mockRestore();
      }
    });

    it("ensures ciphertext created in fallback state cannot be decrypted with deterministic key", async () => {
      // This test verifies that even if an attacker has:
      // 1. Persisted encrypted data
      // 2. Source code with the old constant
      // They cannot decrypt data because the system fails closed

      // The old vulnerable deterministic key
      const vulnerableFallback = crypto
        .createHash("sha256")
        .update("oxygen_low_server_fallback_key")
        .digest();

      // Create a mock encrypted payload using the vulnerable key
      const testApiKey = "sk-test-secret-key-123456789";
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", vulnerableFallback, iv);
      const encrypted = Buffer.concat([
        cipher.update(testApiKey, "utf8"),
        cipher.final(),
      ]);
      const authTag = cipher.getAuthTag();
      const mockEncryptedKey = `v1:${iv.toString("base64")}:${authTag.toString(
        "base64"
      )}:${encrypted.toString("base64")}`;

      // Now verify that the current system cannot decrypt this
      // (because it would need the deterministic key, which is no longer returned)
      delete process.env.SERVER_API_KEY_ENCRYPTION_SECRET;
      delete process.env.SERVER_ENCRYPTION_SECRET;
      delete process.env.ENCRYPTION_KEY;

      const mockExistsSync = vi.spyOn(fs, "existsSync").mockImplementation(() => {
        throw new Error("Simulated filesystem failure");
      });

      try {
        vi.resetModules();
        const { decryptServerKey: freshDecrypt } = await import("./userApiKeys.ts");

        // Should return null (fail gracefully) instead of returning decrypted data
        // The key point is that it does NOT successfully decrypt with the old deterministic key
        const result = freshDecrypt(mockEncryptedKey);
        expect(result).toBeNull();

        // Verify that the decryption failed because getServerEncryptionKey threw,
        // not because it successfully got the deterministic key
        // If it had the deterministic key, it would have decrypted successfully
      } finally {
        mockExistsSync.mockRestore();
      }
    });

    it("requires minimum 16-character environment secret to bypass vault key", async () => {
      // Test that short secrets are rejected
      const shortSecrets = [
        "",
        "short",
        "15-chars-secret",
        "   15chars-trim   ", // 15 chars after trim
      ];

      for (const secret of shortSecrets) {
        process.env.SERVER_API_KEY_ENCRYPTION_SECRET = secret;
        delete process.env.SERVER_ENCRYPTION_SECRET;
        delete process.env.ENCRYPTION_KEY;

        // Mock fs to throw (should attempt vault key path)
        const mockExistsSync = vi.spyOn(fs, "existsSync").mockImplementation(() => {
          throw new Error("Simulated filesystem failure");
        });

        try {
          vi.resetModules();
          const { getServerEncryptionKey: freshGetKey } = await import("./userApiKeys.ts");

          // Should fail closed, not accept short secret
          expect(() => freshGetKey()).toThrow(
            "Server encryption key is unavailable"
          );
        } finally {
          mockExistsSync.mockRestore();
        }
      }
    });

    it("accepts valid 16+ character environment secret and bypasses vault key", async () => {
      // Valid secrets should work
      const validSecret = "valid-secret-key-16-chars-minimum";
      process.env.SERVER_API_KEY_ENCRYPTION_SECRET = validSecret;
      delete process.env.SERVER_ENCRYPTION_SECRET;
      delete process.env.ENCRYPTION_KEY;

      vi.resetModules();
      const { getServerEncryptionKey: freshGetKey } = await import("./userApiKeys.ts");

      // Should succeed with env secret
      const key = freshGetKey();
      expect(key).toBeInstanceOf(Buffer);
      expect(key.length).toBe(32);

      // Verify it's derived from the secret
      const expectedKey = crypto
        .createHash("sha256")
        .update(validSecret.trim())
        .digest();
      expect(key.equals(expectedKey)).toBe(true);
    });

    it("logs detailed error information when vault key setup fails", async () => {
      delete process.env.SERVER_API_KEY_ENCRYPTION_SECRET;
      delete process.env.SERVER_ENCRYPTION_SECRET;
      delete process.env.ENCRYPTION_KEY;

      const testError = new Error("Simulated filesystem failure");
      const mockExistsSync = vi.spyOn(fs, "existsSync").mockImplementation(() => {
        throw testError;
      });

      try {
        vi.resetModules();
        const { getServerEncryptionKey: freshGetKey } = await import("./userApiKeys.ts");

        try {
          freshGetKey();
        } catch (e) {
          // Expected to throw
        }

        // Verify error logging includes the original error
        expect(consoleErrorSpy).toHaveBeenCalledWith(
          "Unable to load or create the server encryption vault key:",
          testError
        );
      } finally {
        mockExistsSync.mockRestore();
      }
    });
  });
});
