import { describe, it, expect, beforeEach } from "vitest";
import {
  encryptServerKey,
  decryptServerKey,
  maskApiKey,
  setUserApiKey,
  getUserApiKey,
  getAllUserApiKeys,
  deleteUserApiKey,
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
});
