import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";
import { Hono } from "hono";
import fs from "node:fs";
import { encryptedAccessRouter } from "./encryptedAccess.ts";
import { generateToken } from "../lib/auth.ts";
import {
  initUserFolder,
  insertTable,
  getTableRows,
} from "../lib/dataStore.ts";
import { ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX } from "../../shared/encryptedApi.ts";

const testDataDir = vi.hoisted(() => {
  const base = process.env.TEMP || process.env.TMPDIR || "/tmp";
  const dir = `${base}/oxygen-session-keys-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  process.env.OXYGEN_DATA_DIR = dir;
  process.env.AUTH_SECRET = "test-session-keys-secret";
  return dir;
});

const app = new Hono();
app.route("/api/encrypted-access", encryptedAccessRouter);

const testUser = {
  id: "2001",
  username: "sessionuser",
  email: "sessionuser@example.com",
  role: "user",
};
const otherUser = {
  id: "2002",
  username: "othersessionuser",
  email: "othersessionuser@example.com",
  role: "user",
};

const userToken = generateToken(testUser);
const otherUserToken = generateToken(otherUser);

beforeEach(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
  for (const user of [testUser, otherUser]) {
    initUserFolder(user.id, {
      username: user.username,
      email: user.email,
      authVerifier: "test_verifier_hash",
      authSalt: "test_salt",
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

describe("server-managed session data keys", () => {
  it("encrypts and decrypts category rows without a client master key", async () => {
    insertTable(
      "characters",
      {
        id: "char-1",
        user_id: testUser.id,
        name: "Alice",
        short_description: "Curious",
      },
      testUser.id,
    );

    const enableRes = await app.request(
      "/api/encrypted-access/session-keys/characters",
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({ enabled: true }),
      },
    );
    expect(enableRes.status).toBe(200);
    const enabled = await enableRes.json();
    expect(enabled.updatedCount).toBe(1);

    const stored = getTableRows("characters", testUser.id)[0] as any;
    expect(stored.name.startsWith(ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX)).toBe(
      true,
    );
    expect(
      stored.short_description.startsWith(ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX),
    ).toBe(true);

    const keyRes = await app.request(
      "/api/encrypted-access/session-keys/characters/key",
      { headers: { Authorization: `Bearer ${userToken}` } },
    );
    expect(keyRes.status).toBe(200);
    const { key } = await keyRes.json();
    expect(Buffer.from(key, "base64")).toHaveLength(32);

    // Another account must not receive this user's key.
    const otherKeyRes = await app.request(
      "/api/encrypted-access/session-keys/characters/key",
      { headers: { Authorization: `Bearer ${otherUserToken}` } },
    );
    expect(otherKeyRes.status).toBe(404);

    const disableRes = await app.request(
      "/api/encrypted-access/session-keys/characters",
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({ enabled: false }),
      },
    );
    expect(disableRes.status).toBe(200);
    const decrypted = getTableRows("characters", testUser.id)[0] as any;
    expect(decrypted.name).toBe("Alice");
    expect(decrypted.short_description).toBe("Curious");
  });

  it("reports needsPassword instead of overwriting existing ciphertext", async () => {
    insertTable(
      "characters",
      {
        id: "char-legacy",
        user_id: testUser.id,
        name: `${ENCRYPTED_DATA_KEY_ENVELOPE_PREFIX}AAAA`,
      },
      testUser.id,
    );

    const res = await app.request("/api/encrypted-access/session-keys/sync", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ keys: { characters: null } }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.needsPassword).toContain("characters");
    expect(data.status.characters).toBe(false);
  });
});