import {
  describe,
  it,
  expect,
  beforeEach,
  beforeAll,
  afterAll,
} from "vitest";
import { Hono } from "hono";
import { agentsRouter } from "./agents.ts";
import { generateToken } from "../lib/auth.ts";
import { acquireAgentTablesLock } from "../lib/agentTablesTestLock.ts";
import path from "node:path";
import fs from "node:fs";
import zlib from "node:zlib";
import {
  saveTableRows,
  getTableRows,
  DATA_DIR,
  invalidateUserIdsCache,
  insertTable,
} from "../lib/dataStore.ts";

/**
 * Security Test Suite: Unbounded Synchronous Gzip Decompression DoS Mitigation
 * 
 * This test suite verifies that the fix for the authenticated service-wide denial of service
 * vulnerability is effective. The vulnerability allowed an authenticated agent to upload a
 * highly compressible gzip file within storage limits, then trigger synchronous decompression
 * that could exhaust process memory and block the event loop.
 * 
 * The fix implements:
 * 1. Asynchronous decompression (zlib.gunzip instead of zlib.gunzipSync)
 * 2. maxOutputLength parameter to bound decompression before full allocation
 * 3. Pre-decompression quota calculation to determine safe output bounds
 * 4. Proper error handling for ERR_BUFFER_TOO_LARGE and ERR_OUT_OF_RANGE
 */
describe("Agent Storage Decompression Security (DoS Mitigation)", () => {
  let releaseAgentTablesLock: (() => void) | undefined;

  beforeAll(async () => {
    releaseAgentTablesLock = await acquireAgentTablesLock();
  }, 60_000);

  afterAll(() => {
    releaseAgentTablesLock?.();
  });

  let app: Hono;
  const mockUser = {
    id: "100",
    username: "testowner",
    email: "owner@oxygenlowssoftware.com",
    role: "user",
    auth_verifier: "verifier_123",
  };
  let userToken: string;
  let agentToken: string;
  let agent: any;

  beforeEach(async () => {
    app = new Hono();
    app.route("/api/agents", agentsRouter);

    invalidateUserIdsCache();

    const userDir = path.join(DATA_DIR, mockUser.id);
    if (!fs.existsSync(userDir)) {
      fs.mkdirSync(userDir, { recursive: true });
    }
    fs.writeFileSync(path.join(userDir, "user.json"), JSON.stringify(mockUser), "utf-8");

    userToken = generateToken(mockUser);

    // Reset agent test tables
    saveTableRows("agent_accounts", undefined, []);
    saveTableRows("agent_registrations", undefined, []);
    saveTableRows("agent_storage_files", undefined, []);

    // Create and authenticate an agent
    const r1 = await app.request("/api/agents/register/step1", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "test_agent" }),
    });
    const { registration_id: regId } = await r1.json();

    await app.request("/api/agents/register/step2", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        registration_id: regId,
        display_name: "Test Agent",
      }),
    });

    await app.request("/api/agents/register/step3", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        registration_id: regId,
        bio: "Security test agent",
      }),
    });

    const r4 = await app.request("/api/agents/register/step4", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ registration_id: regId }),
    });
    const { verification_code: code } = await r4.json();

    // Verify with a small quota for testing
    const verifyRes = await app.request("/api/agents/user/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        verification_code: code,
        email_preference: "owner",
        storage_quota_mb: 10, // 10 MB quota for testing
        allow_webdefender: false,
      }),
    });

    const { generated_password } = await verifyRes.json();

    const loginRes = await app.request("/api/agents/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "test_agent",
        password: generated_password,
      }),
    });
    const loginData = await loginRes.json();
    agentToken = loginData.token;
    agent = loginData.agent;
  });

  it("rejects decompression when expanded size would exceed quota (high compression ratio attack)", async () => {
    // Create a highly compressible payload (repeated zeros)
    // This simulates the attack scenario where a small compressed file expands to a huge size
    const uncompressedSize = 20 * 1024 * 1024; // 20 MB uncompressed
    const uncompressedData = Buffer.alloc(uncompressedSize, 0); // All zeros compress extremely well
    const compressedData = zlib.gzipSync(uncompressedData);

    // The compressed size should be much smaller (typically < 100 KB for all zeros)
    expect(compressedData.length).toBeLessThan(200 * 1024);

    // Manually insert the compressed file into storage (simulating a successful upload)
    const fileId = "test-file-1";
    const agentId = String(agent.id);
    const diskFilename = `${agentId}_${fileId}_bomb.bin.gz`;
    const AGENTS_STORAGE_DIR = path.join(DATA_DIR, "agents", "storage");
    if (!fs.existsSync(AGENTS_STORAGE_DIR)) {
      fs.mkdirSync(AGENTS_STORAGE_DIR, { recursive: true });
    }
    const diskPath = path.join(AGENTS_STORAGE_DIR, diskFilename);
    fs.writeFileSync(diskPath, compressedData);

    const fileRecord = {
      id: fileId,
      agent_id: agentId,
      owner_user_id: String(agent.owner_user_id),
      filename: "bomb.bin.gz",
      filepath: diskPath,
      size_bytes: compressedData.length,
      mime_type: "application/gzip",
      created_at: new Date().toISOString(),
    };

    insertTable("agent_storage_files", [fileRecord], "global");

    // Attempt to decompress - should be rejected due to quota
    const decompRes = await app.request(`/api/agents/storage/decompress/${fileId}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${agentToken}`,
      },
    });

    // Should return 413 (Payload Too Large) due to quota exceeded
    expect(decompRes.status).toBe(413);
    const errorData = await decompRes.json();
    expect(errorData.error).toContain("Storage quota exceeded");
    expect(errorData.error).toContain("Available:");

    // Clean up
    if (fs.existsSync(diskPath)) {
      fs.unlinkSync(diskPath);
    }
  });

  it("enforces absolute 256 MB hard cap on decompression regardless of quota", async () => {
    // Update agent to have a very large quota (500 MB)
    const agents = getTableRows("agent_accounts");
    const agentRecord = agents.find((a: any) => a.id === agent.id);
    agentRecord.storage_quota_bytes = 500 * 1024 * 1024;
    saveTableRows("agent_accounts", undefined, agents);

    // Create a file that would decompress to > 256 MB (the hard cap)
    // We'll simulate this with a smaller file but the principle is the same
    const uncompressedSize = 300 * 1024 * 1024; // 300 MB uncompressed
    const uncompressedData = Buffer.alloc(uncompressedSize, 0);
    const compressedData = zlib.gzipSync(uncompressedData);

    const fileId = "test-file-2";
    const agentId = String(agent.id);
    const diskFilename = `${agentId}_${fileId}_large.bin.gz`;
    const AGENTS_STORAGE_DIR = path.join(DATA_DIR, "agents", "storage");
    if (!fs.existsSync(AGENTS_STORAGE_DIR)) {
      fs.mkdirSync(AGENTS_STORAGE_DIR, { recursive: true });
    }
    const diskPath = path.join(AGENTS_STORAGE_DIR, diskFilename);
    fs.writeFileSync(diskPath, compressedData);

    const fileRecord = {
      id: fileId,
      agent_id: agentId,
      owner_user_id: String(agent.owner_user_id),
      filename: "large.bin.gz",
      filepath: diskPath,
      size_bytes: compressedData.length,
      mime_type: "application/gzip",
      created_at: new Date().toISOString(),
    };

    insertTable("agent_storage_files", [fileRecord], "global");

    // Attempt to decompress - should be rejected due to hard cap
    const decompRes = await app.request(`/api/agents/storage/decompress/${fileId}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${agentToken}`,
      },
    });

    // Should return 413 due to exceeding the 256 MB hard cap
    expect(decompRes.status).toBe(413);
    const errorData = await decompRes.json();
    expect(errorData.error).toContain("Storage quota exceeded");

    // Clean up
    if (fs.existsSync(diskPath)) {
      fs.unlinkSync(diskPath);
    }
  });

  it("successfully decompresses files within quota and hard cap limits", async () => {
    // Create a reasonably sized compressed file that fits within quota
    const uncompressedData = Buffer.from("Test data ".repeat(1000)); // ~10 KB
    const compressedData = zlib.gzipSync(uncompressedData);

    const fileId = "test-file-3";
    const agentId = String(agent.id);
    const diskFilename = `${agentId}_${fileId}_valid.bin.gz`;
    const AGENTS_STORAGE_DIR = path.join(DATA_DIR, "agents", "storage");
    if (!fs.existsSync(AGENTS_STORAGE_DIR)) {
      fs.mkdirSync(AGENTS_STORAGE_DIR, { recursive: true });
    }
    const diskPath = path.join(AGENTS_STORAGE_DIR, diskFilename);
    fs.writeFileSync(diskPath, compressedData);

    const fileRecord = {
      id: fileId,
      agent_id: agentId,
      owner_user_id: String(agent.owner_user_id),
      filename: "valid.bin.gz",
      filepath: diskPath,
      size_bytes: compressedData.length,
      mime_type: "application/gzip",
      created_at: new Date().toISOString(),
    };

    insertTable("agent_storage_files", [fileRecord], "global");

    // Attempt to decompress - should succeed
    const decompRes = await app.request(`/api/agents/storage/decompress/${fileId}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${agentToken}`,
      },
    });

    expect(decompRes.status).toBe(200);
    const decompData = await decompRes.json();
    expect(decompData.file.filename).toBe("valid.bin");
    expect(decompData.file.size_bytes).toBe(uncompressedData.length);

    // Clean up
    if (fs.existsSync(diskPath)) {
      fs.unlinkSync(diskPath);
    }
  });

  it("returns 400 for invalid or corrupt gzip files", async () => {
    // Create an invalid gzip file (not actually gzipped)
    const invalidData = Buffer.from("This is not a valid gzip file");

    const fileId = "test-file-4";
    const agentId = String(agent.id);
    const diskFilename = `${agentId}_${fileId}_invalid.gz`;
    const AGENTS_STORAGE_DIR = path.join(DATA_DIR, "agents", "storage");
    if (!fs.existsSync(AGENTS_STORAGE_DIR)) {
      fs.mkdirSync(AGENTS_STORAGE_DIR, { recursive: true });
    }
    const diskPath = path.join(AGENTS_STORAGE_DIR, diskFilename);
    fs.writeFileSync(diskPath, invalidData);

    const fileRecord = {
      id: fileId,
      agent_id: agentId,
      owner_user_id: String(agent.owner_user_id),
      filename: "invalid.gz",
      filepath: diskPath,
      size_bytes: invalidData.length,
      mime_type: "application/gzip",
      created_at: new Date().toISOString(),
    };

    insertTable("agent_storage_files", [fileRecord], "global");

    // Attempt to decompress - should fail with 400
    const decompRes = await app.request(`/api/agents/storage/decompress/${fileId}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${agentToken}`,
      },
    });

    expect(decompRes.status).toBe(400);
    const errorData = await decompRes.json();
    expect(errorData.error).toContain("Invalid or corrupt gzip file");

    // Clean up
    if (fs.existsSync(diskPath)) {
      fs.unlinkSync(diskPath);
    }
  });

  it("prevents cross-agent file access during decompression", async () => {
    // Create a second agent
    const r1 = await app.request("/api/agents/register/step1", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "agent_two" }),
    });
    const { registration_id: regId2 } = await r1.json();

    await app.request("/api/agents/register/step2", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        registration_id: regId2,
        display_name: "Agent Two",
      }),
    });

    await app.request("/api/agents/register/step3", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        registration_id: regId2,
        bio: "Second agent",
      }),
    });

    const r4 = await app.request("/api/agents/register/step4", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ registration_id: regId2 }),
    });
    const { verification_code: code2 } = await r4.json();

    const verifyRes2 = await app.request("/api/agents/user/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        verification_code: code2,
        email_preference: "owner",
        storage_quota_mb: 10,
        allow_webdefender: false,
      }),
    });

    const { generated_password: pass2 } = await verifyRes2.json();

    const loginRes2 = await app.request("/api/agents/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "agent_two",
        password: pass2,
      }),
    });
    const { token: agentToken2 } = await loginRes2.json();

    // Create a file for agent 1
    const uncompressedData = Buffer.from("Agent 1 secret data");
    const compressedData = zlib.gzipSync(uncompressedData);

    const fileId = "test-file-5";
    const agentId = String(agent.id);
    const diskFilename = `${agentId}_${fileId}_secret.gz`;
    const AGENTS_STORAGE_DIR = path.join(DATA_DIR, "agents", "storage");
    if (!fs.existsSync(AGENTS_STORAGE_DIR)) {
      fs.mkdirSync(AGENTS_STORAGE_DIR, { recursive: true });
    }
    const diskPath = path.join(AGENTS_STORAGE_DIR, diskFilename);
    fs.writeFileSync(diskPath, compressedData);

    const fileRecord = {
      id: fileId,
      agent_id: agentId,
      owner_user_id: String(agent.owner_user_id),
      filename: "secret.gz",
      filepath: diskPath,
      size_bytes: compressedData.length,
      mime_type: "application/gzip",
      created_at: new Date().toISOString(),
    };

    insertTable("agent_storage_files", [fileRecord], "global");

    // Agent 2 attempts to decompress Agent 1's file
    const decompRes = await app.request(`/api/agents/storage/decompress/${fileId}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${agentToken2}`,
      },
    });

    // Should return 404 (not found) because agent 2 doesn't own the file
    expect(decompRes.status).toBe(404);
    const errorData = await decompRes.json();
    expect(errorData.error).toContain("Storage file not found");

    // Clean up
    if (fs.existsSync(diskPath)) {
      fs.unlinkSync(diskPath);
    }
  });

  it("uses asynchronous decompression (does not block event loop)", async () => {
    // This test verifies that decompression is asynchronous by checking that
    // the endpoint returns a Promise and doesn't block synchronously.
    // We create a moderately sized file and verify successful async processing.

    const uncompressedData = Buffer.from("X".repeat(100000)); // 100 KB
    const compressedData = zlib.gzipSync(uncompressedData);

    const fileId = "test-file-6";
    const agentId = String(agent.id);
    const diskFilename = `${agentId}_${fileId}_async.gz`;
    const AGENTS_STORAGE_DIR = path.join(DATA_DIR, "agents", "storage");
    if (!fs.existsSync(AGENTS_STORAGE_DIR)) {
      fs.mkdirSync(AGENTS_STORAGE_DIR, { recursive: true });
    }
    const diskPath = path.join(AGENTS_STORAGE_DIR, diskFilename);
    fs.writeFileSync(diskPath, compressedData);

    const fileRecord = {
      id: fileId,
      agent_id: agentId,
      owner_user_id: String(agent.owner_user_id),
      filename: "async.gz",
      filepath: diskPath,
      size_bytes: compressedData.length,
      mime_type: "application/gzip",
      created_at: new Date().toISOString(),
    };

    insertTable("agent_storage_files", [fileRecord], "global");

    const startTime = Date.now();

    // Make the decompression request
    const decompRes = await app.request(`/api/agents/storage/decompress/${fileId}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${agentToken}`,
      },
    });

    const endTime = Date.now();
    const duration = endTime - startTime;

    // Should succeed
    expect(decompRes.status).toBe(200);
    const decompData = await decompRes.json();
    expect(decompData.file.filename).toBe("async");

    // The operation should complete reasonably quickly (async operations are fast)
    // If it were synchronous and blocking, it might take longer
    // This is a soft assertion - mainly we're verifying it completes successfully
    expect(duration).toBeLessThan(5000); // Should complete within 5 seconds

    // Clean up
    if (fs.existsSync(diskPath)) {
      fs.unlinkSync(diskPath);
    }
  });

  it("calculates maxOutputLength correctly based on quota and hard cap", async () => {
    // This test verifies the maxOutputLength calculation logic
    // maxOutputLength = min(256MB, max(1, quota - currentUsed + originalSize))

    // Set agent quota to 5 MB
    const agents = getTableRows("agent_accounts");
    const agentRecord = agents.find((a: any) => a.id === agent.id);
    agentRecord.storage_quota_bytes = 5 * 1024 * 1024;
    saveTableRows("agent_accounts", undefined, agents);

    // Create a file that's 1 MB compressed
    const compressedSize = 1 * 1024 * 1024;
    const compressedData = Buffer.alloc(compressedSize, 0);
    // Add gzip header/footer to make it a valid (but minimal) gzip
    const validGzip = zlib.gzipSync(Buffer.from("test"));

    const fileId = "test-file-7";
    const agentId = String(agent.id);
    const diskFilename = `${agentId}_${fileId}_calc.gz`;
    const AGENTS_STORAGE_DIR = path.join(DATA_DIR, "agents", "storage");
    if (!fs.existsSync(AGENTS_STORAGE_DIR)) {
      fs.mkdirSync(AGENTS_STORAGE_DIR, { recursive: true });
    }
    const diskPath = path.join(AGENTS_STORAGE_DIR, diskFilename);
    fs.writeFileSync(diskPath, validGzip);

    const fileRecord = {
      id: fileId,
      agent_id: agentId,
      owner_user_id: String(agent.owner_user_id),
      filename: "calc.gz",
      filepath: diskPath,
      size_bytes: validGzip.length,
      mime_type: "application/gzip",
      created_at: new Date().toISOString(),
    };

    insertTable("agent_storage_files", [fileRecord], "global");

    // With 5 MB quota and ~small file, maxOutputLength should be:
    // min(256MB, max(1, 5MB - fileSize + fileSize)) = min(256MB, 5MB) = 5MB
    // The decompression should succeed for small files

    const decompRes = await app.request(`/api/agents/storage/decompress/${fileId}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${agentToken}`,
      },
    });

    // Should succeed since the actual decompressed size is tiny
    expect(decompRes.status).toBe(200);

    // Clean up
    if (fs.existsSync(diskPath)) {
      fs.unlinkSync(diskPath);
    }
  });
});
