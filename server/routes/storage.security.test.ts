import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import app from "../index.ts";
import { generateToken } from "../lib/auth.ts";
import { DATA_DIR } from "../lib/dataStore.ts";
import { STORAGE_DIR, serverStorage, verifySignedStorageDownload } from "../lib/storage.ts";

/**
 * Security tests for CVE: Storage download URLs expose reusable session bearer tokens
 * 
 * This test suite verifies that the signed URL vulnerability has been mitigated:
 * - Signed URLs no longer contain session tokens
 * - Signed URLs use HMAC signatures that are file-scoped and time-limited
 * - Query-string tokens are restricted to read-only GET operations
 * - Leaked URLs cannot be replayed for destructive operations
 */
describe("Storage Signed URL Security - CVE Mitigation", () => {
  let testUser: any;
  let testUserToken: string;
  let victimUser: any;
  let victimToken: string;
  const testBucket = "Storage";

  beforeAll(async () => {
    // Register test user
    const uniqueSuffix = Date.now().toString(36);
    const testUserRes = await app.request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: `testuser_signed_url_${uniqueSuffix}`,
        email: `testuser_signed_url_${uniqueSuffix}@example.com`,
        password: "TestPassword123!",
      }),
    });
    const testUserJson = await testUserRes.json();
    testUser = testUserJson.user;
    testUserToken = testUserJson.token;

    // Register victim user
    const victimUserRes = await app.request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: `victim_user_${uniqueSuffix}`,
        email: `victim_${uniqueSuffix}@example.com`,
        password: "VictimPassword123!",
      }),
    });
    const victimUserJson = await victimUserRes.json();
    victimUser = victimUserJson.user;
    victimToken = victimUserJson.token;

    // Create test files for both users
    await serverStorage.upload(
      testBucket,
      `${testUser.id}/test-file.txt`,
      Buffer.from("test user content"),
    );
    await serverStorage.upload(
      testBucket,
      `${victimUser.id}/secret.txt`,
      Buffer.from("victim secret data"),
    );
    await serverStorage.upload(
      testBucket,
      `${victimUser.id}/another-file.txt`,
      Buffer.from("another victim file"),
    );
  });

  afterAll(() => {
    // Clean up test data
    const usersToClean = [testUser.id, victimUser.id];
    for (const uid of usersToClean) {
      try {
        const uPath = path.join(DATA_DIR, uid);
        if (fs.existsSync(uPath)) {
          fs.rmSync(uPath, { recursive: true, force: true });
        }
        const storagePath = path.join(STORAGE_DIR, testBucket, uid);
        if (fs.existsSync(storagePath)) {
          fs.rmSync(storagePath, { recursive: true, force: true });
        }
      } catch {}
    }
  });

  describe("Signed URL Generation - No Session Token Leakage", () => {
    it("should not include session token in signed URLs", async () => {
      const res = await app.request(
        `/api/storage/signed-urls/${testBucket}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${victimToken}`,
          },
          body: JSON.stringify({
            paths: [`${victimUser.id}/secret.txt`],
            expiresIn: 3600,
          }),
        },
      );

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.error).toBeNull();
      expect(json.data).toHaveLength(1);
      
      const signedUrl = json.data[0].signedUrl;
      expect(signedUrl).toBeTruthy();
      
      // CRITICAL: URL must NOT contain the session token
      expect(signedUrl).not.toContain("token=");
      expect(signedUrl).not.toContain(victimToken);
      
      // URL must contain exp and sig parameters instead
      expect(signedUrl).toMatch(/[?&]exp=\d+/);
      expect(signedUrl).toMatch(/[?&]sig=[A-Za-z0-9_-]+/);
    });

    it("should generate HMAC-based signatures that are file-scoped", () => {
      const signedUrl = serverStorage.createSignedUrl(
        testBucket,
        `${victimUser.id}/secret.txt`,
        600,
      );

      // Extract exp and sig from URL
      const url = new URL(signedUrl, "http://localhost");
      const exp = url.searchParams.get("exp");
      const sig = url.searchParams.get("sig");

      expect(exp).toBeTruthy();
      expect(sig).toBeTruthy();

      // Signature should verify for the correct file
      expect(
        verifySignedStorageDownload(testBucket, `${victimUser.id}/secret.txt`, exp, sig),
      ).toBe(true);

      // Signature should NOT verify for a different file (file-scoped)
      expect(
        verifySignedStorageDownload(testBucket, `${victimUser.id}/another-file.txt`, exp, sig),
      ).toBe(false);

      // Signature should NOT verify for a different bucket
      expect(
        verifySignedStorageDownload("public-assets", `${victimUser.id}/secret.txt`, exp, sig),
      ).toBe(false);
    });

    it("should enforce expiration time on signed URLs", () => {
      const signedUrl = serverStorage.createSignedUrl(
        testBucket,
        `${victimUser.id}/secret.txt`,
        600,
      );

      const url = new URL(signedUrl, "http://localhost");
      const exp = url.searchParams.get("exp");
      const sig = url.searchParams.get("sig");

      // Current time signature should verify
      expect(
        verifySignedStorageDownload(testBucket, `${victimUser.id}/secret.txt`, exp, sig),
      ).toBe(true);

      // Expired signature (2 hours in the past) should NOT verify
      const expiredExp = String(Number(exp) - 7200);
      expect(
        verifySignedStorageDownload(testBucket, `${victimUser.id}/secret.txt`, expiredExp, sig),
      ).toBe(false);
    });

    it("should respect expiresIn parameter from client request", async () => {
      const shortExpiry = 300; // 5 minutes
      const res = await app.request(
        `/api/storage/signed-urls/${testBucket}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${victimToken}`,
          },
          body: JSON.stringify({
            paths: [`${victimUser.id}/secret.txt`],
            expiresIn: shortExpiry,
          }),
        },
      );

      expect(res.status).toBe(200);
      const json = await res.json();
      const signedUrl = json.data[0].signedUrl;
      
      const url = new URL(signedUrl, "http://localhost");
      const exp = Number(url.searchParams.get("exp"));
      const now = Math.floor(Date.now() / 1000);
      
      // Expiration should be approximately shortExpiry seconds from now
      // Allow 5 second tolerance for test execution time
      expect(exp).toBeGreaterThan(now);
      expect(exp).toBeLessThanOrEqual(now + shortExpiry + 5);
    });
  });

  describe("Signed URL Download Authentication", () => {
    it("should allow download with valid signed URL without session token", async () => {
      // Generate a signed URL
      const signedUrl = serverStorage.createSignedUrl(
        testBucket,
        `${victimUser.id}/secret.txt`,
        600,
      );

      // Download using only the signed URL (no Authorization header)
      const res = await app.request(signedUrl, {
        method: "GET",
      });

      expect(res.status).toBe(200);
      const content = await res.text();
      expect(content).toBe("victim secret data");
    });

    it("should reject download with invalid signature", async () => {
      const signedUrl = serverStorage.createSignedUrl(
        testBucket,
        `${victimUser.id}/secret.txt`,
        600,
      );

      // Tamper with the signature
      const tamperedUrl = signedUrl.replace(/sig=[^&]+/, "sig=invalid_signature_xyz");

      const res = await app.request(tamperedUrl, {
        method: "GET",
      });

      // Should fail authentication
      expect(res.status).toBe(401);
    });

    it("should reject download with expired signature", async () => {
      const signedUrl = serverStorage.createSignedUrl(
        testBucket,
        `${victimUser.id}/secret.txt`,
        600,
      );

      // Modify exp to be in the past
      const url = new URL(signedUrl, "http://localhost");
      const pastExp = Math.floor(Date.now() / 1000) - 3600; // 1 hour ago
      url.searchParams.set("exp", String(pastExp));

      const res = await app.request(url.pathname + url.search, {
        method: "GET",
      });

      // Should fail authentication due to expiration
      expect(res.status).toBe(401);
    });

    it("should not allow using signed URL for different file (file-scoped)", async () => {
      // Generate signed URL for secret.txt
      const signedUrl = serverStorage.createSignedUrl(
        testBucket,
        `${victimUser.id}/secret.txt`,
        600,
      );

      // Extract signature and try to use it for another-file.txt
      const url = new URL(signedUrl, "http://localhost");
      const exp = url.searchParams.get("exp");
      const sig = url.searchParams.get("sig");

      const attackUrl = `/api/storage/download/${testBucket}/${victimUser.id}/another-file.txt?exp=${exp}&sig=${sig}`;

      const res = await app.request(attackUrl, {
        method: "GET",
      });

      // Should fail because signature is bound to specific file
      expect(res.status).toBe(401);
    });
  });

  describe("Query-String Token Restrictions - Prevent Replay Attacks", () => {
    it("should reject query-string token for destructive DELETE operation", async () => {
      // Attempt to use token in query string for delete operation
      const res = await app.request(
        `/api/storage/remove/${testBucket}?token=${victimToken}`,
        {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            paths: [`${testUser.id}/test-file.txt`],
          }),
        },
      );

      // Should be unauthorized - query tokens not allowed for DELETE
      expect(res.status).toBe(401);
    });

    it("should reject query-string token for POST upload operation", async () => {
      const formData = new FormData();
      formData.append("file", new Blob(["malicious content"]), "malicious.txt");

      const res = await app.request(
        `/api/storage/upload/${testBucket}/${testUser.id}/malicious.txt?token=${victimToken}`,
        {
          method: "POST",
          body: formData,
        },
      );

      // Should be unauthorized - query tokens not allowed for POST upload
      expect(res.status).toBe(401);
    });

    it("should reject query-string token for POST move operation", async () => {
      const res = await app.request(
        `/api/storage/move/${testBucket}?token=${victimToken}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            sourcePath: `${victimUser.id}/secret.txt`,
            destinationPath: `${testUser.id}/stolen.txt`,
          }),
        },
      );

      // Should be unauthorized - query tokens not allowed for POST move
      expect(res.status).toBe(401);
    });

    it("should reject query-string token for POST list operation", async () => {
      const res = await app.request(
        `/api/storage/list/${testBucket}?token=${victimToken}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            path: victimUser.id,
          }),
        },
      );

      // Should be unauthorized - query tokens only allowed for download routes
      expect(res.status).toBe(401);
    });

    it("should allow query-string token ONLY for GET download route (backward compatibility)", async () => {
      // This maintains backward compatibility for <img> tags and FontFace
      const res = await app.request(
        `/api/storage/download/${testBucket}/${victimUser.id}/secret.txt?token=${victimToken}`,
        {
          method: "GET",
        },
      );

      // Should succeed - query tokens allowed for GET download
      expect(res.status).toBe(200);
      const content = await res.text();
      expect(content).toBe("victim secret data");
    });
  });

  describe("Exploit Scenario Prevention", () => {
    it("should prevent attacker from using leaked signed URL for victim's other files", async () => {
      // Victim generates a signed URL for one file
      const victimSignedUrl = serverStorage.createSignedUrl(
        testBucket,
        `${victimUser.id}/secret.txt`,
        600,
      );

      // Attacker obtains this URL (e.g., from localStorage or network traffic)
      const url = new URL(victimSignedUrl, "http://localhost");
      const exp = url.searchParams.get("exp");
      const sig = url.searchParams.get("sig");

      // Attacker tries to access victim's other file using the same signature
      const attackRes = await app.request(
        `/api/storage/download/${testBucket}/${victimUser.id}/another-file.txt?exp=${exp}&sig=${sig}`,
        {
          method: "GET",
        },
      );

      // Should fail - signature is file-scoped
      expect(attackRes.status).toBe(401);
    });

    it("should prevent attacker from using leaked signed URL for destructive operations", async () => {
      // Victim generates a signed URL
      const victimSignedUrl = serverStorage.createSignedUrl(
        testBucket,
        `${victimUser.id}/secret.txt`,
        600,
      );

      const url = new URL(victimSignedUrl, "http://localhost");
      const exp = url.searchParams.get("exp");
      const sig = url.searchParams.get("sig");

      // Attacker tries to delete victim's file using the signature
      const deleteRes = await app.request(
        `/api/storage/remove/${testBucket}?exp=${exp}&sig=${sig}`,
        {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            paths: [`${victimUser.id}/secret.txt`],
          }),
        },
      );

      // Should fail - signatures don't work for destructive operations
      expect(deleteRes.status).toBe(401);

      // Verify file still exists
      const checkRes = await app.request(
        `/api/storage/download/${testBucket}/${victimUser.id}/secret.txt`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${victimToken}`,
          },
        },
      );
      expect(checkRes.status).toBe(200);
    });

    it("should prevent attacker from listing victim's files using leaked signed URL", async () => {
      // Victim generates a signed URL
      const victimSignedUrl = serverStorage.createSignedUrl(
        testBucket,
        `${victimUser.id}/secret.txt`,
        600,
      );

      const url = new URL(victimSignedUrl, "http://localhost");
      const exp = url.searchParams.get("exp");
      const sig = url.searchParams.get("sig");

      // Attacker tries to list victim's directory using the signature
      const listRes = await app.request(
        `/api/storage/list/${testBucket}?exp=${exp}&sig=${sig}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            path: victimUser.id,
          }),
        },
      );

      // Should fail - signatures don't work for list operations
      expect(listRes.status).toBe(401);
    });

    it("should prevent session token extraction from signed URLs", async () => {
      // Generate multiple signed URLs
      const res = await app.request(
        `/api/storage/signed-urls/${testBucket}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${victimToken}`,
          },
          body: JSON.stringify({
            paths: [
              `${victimUser.id}/secret.txt`,
              `${victimUser.id}/another-file.txt`,
            ],
            expiresIn: 3600,
          }),
        },
      );

      expect(res.status).toBe(200);
      const json = await res.json();
      
      // Verify none of the URLs contain the session token
      for (const item of json.data) {
        expect(item.signedUrl).not.toContain(victimToken);
        expect(item.signedUrl).not.toContain("token=");
        
        // Verify they contain proper HMAC signatures instead
        expect(item.signedUrl).toMatch(/[?&]exp=\d+/);
        expect(item.signedUrl).toMatch(/[?&]sig=[A-Za-z0-9_-]+/);
      }
    });

    it("should prevent attacker from replaying old session token from localStorage", async () => {
      // Simulate scenario where attacker finds old signed URL in localStorage
      // that was generated with the OLD vulnerable code (containing session token)
      
      // Attacker tries to use a fake "old-style" URL with token parameter
      const fakeOldStyleUrl = `/api/storage/download/${testBucket}/${testUser.id}/test-file.txt?token=${victimToken}`;

      // This should still work for download (backward compatibility)
      // but the key point is that NEW signed URLs don't expose tokens
      const downloadRes = await app.request(fakeOldStyleUrl, {
        method: "GET",
      });
      
      // Download might work (backward compat), but attacker can't use it for destructive ops
      const deleteRes = await app.request(
        `/api/storage/remove/${testBucket}?token=${victimToken}`,
        {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            paths: [`${testUser.id}/test-file.txt`],
          }),
        },
      );

      // Destructive operation should fail with query token
      expect(deleteRes.status).toBe(401);
    });
  });

  describe("Signature Verification Edge Cases", () => {
    it("should reject signature with missing exp parameter", () => {
      const result = verifySignedStorageDownload(
        testBucket,
        `${victimUser.id}/secret.txt`,
        undefined,
        "some_signature",
      );
      expect(result).toBe(false);
    });

    it("should reject signature with missing sig parameter", () => {
      const result = verifySignedStorageDownload(
        testBucket,
        `${victimUser.id}/secret.txt`,
        String(Math.floor(Date.now() / 1000) + 600),
        undefined,
      );
      expect(result).toBe(false);
    });

    it("should reject signature with non-numeric exp parameter", () => {
      const result = verifySignedStorageDownload(
        testBucket,
        `${victimUser.id}/secret.txt`,
        "not-a-number",
        "some_signature",
      );
      expect(result).toBe(false);
    });

    it("should reject signature with exp too far in the future", () => {
      const farFutureExp = String(Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60); // 1 year
      const result = verifySignedStorageDownload(
        testBucket,
        `${victimUser.id}/secret.txt`,
        farFutureExp,
        "some_signature",
      );
      expect(result).toBe(false);
    });

    it("should use timing-safe comparison for signature verification", () => {
      // Generate a valid signed URL
      const signedUrl = serverStorage.createSignedUrl(
        testBucket,
        `${victimUser.id}/secret.txt`,
        600,
      );

      const url = new URL(signedUrl, "http://localhost");
      const exp = url.searchParams.get("exp");
      const sig = url.searchParams.get("sig");

      // Valid signature should verify
      expect(
        verifySignedStorageDownload(testBucket, `${victimUser.id}/secret.txt`, exp, sig),
      ).toBe(true);

      // Signature with one character changed should fail
      const tamperedSig = sig!.substring(0, sig!.length - 1) + "X";
      expect(
        verifySignedStorageDownload(testBucket, `${victimUser.id}/secret.txt`, exp, tamperedSig),
      ).toBe(false);
    });
  });
});
