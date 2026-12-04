import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { Hono } from "hono";
import { datasetsRouter, convertRawItemsToDatasetRows } from "./datasets.ts";
import {
  DATASETS_STORAGE_DIR,
  getUserDatasetsSize,
  getUserTotalSize,
} from "../lib/storage.ts";

const TEST_USER_ID = "test-datasets-user-123";
const TEST_TOKEN = "valid-test-token-datasets";

vi.mock("../lib/auth.ts", () => ({
  resolveUserFromToken: vi.fn(async (token: string) => {
    if (token === TEST_TOKEN) {
      return { id: TEST_USER_ID, email: "test@example.com", username: "testuser" };
    }
    return null;
  }),
}));

describe("Datasets API Routes & Parquet Storage", () => {
  const app = new Hono();
  app.route("/api/datasets", datasetsRouter);

  const userDir = path.join(DATASETS_STORAGE_DIR, TEST_USER_ID);
  const metaFile = path.join(DATASETS_STORAGE_DIR, `${TEST_USER_ID}.json`);

  beforeEach(() => {
    if (fs.existsSync(userDir)) {
      fs.rmSync(userDir, { recursive: true, force: true });
    }
    if (fs.existsSync(metaFile)) {
      fs.unlinkSync(metaFile);
    }
  });

  afterEach(() => {
    if (fs.existsSync(userDir)) {
      fs.rmSync(userDir, { recursive: true, force: true });
    }
    if (fs.existsSync(metaFile)) {
      fs.unlinkSync(metaFile);
    }
  });

  it("rejects unauthenticated requests with 401", async () => {
    const res = await app.request("/api/datasets");
    expect(res.status).toBe(401);
  });

  it("saves, lists, reads rows, edits rows, downloads Parquet & JSONL, archives, unarchives, and deletes a standard dataset", async () => {
    const initialRows = [
      {
        instruction: "Explain recursion",
        input: "In Python",
        output: "A function that calls itself with a base case.",
      },
      {
        instruction: "What is 2 + 2?",
        input: "",
        output: "4",
      },
    ];

    // 1. Save dataset
    const saveRes = await app.request("/api/datasets/save", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify({
        name: "Python Basics",
        description: "Test dataset for Python",
        rows: initialRows,
        model: "openai/gpt-6-luna",
        prompt: "Generate Python questions",
        datasetType: "standard",
      }),
    });

    expect(saveRes.status).toBe(200);
    const saveData = await saveRes.json();
    expect(saveData.success).toBe(true);
    const datasetId = saveData.datasetId || saveData.metadata.id;
    expect(datasetId).toBeDefined();
    expect(saveData.metadata.rowCount).toBe(2);
    expect(saveData.metadata.bytesOnDisk).toBeGreaterThan(0);

    // Verify storage quota includes dataset size
    const datasetsBytes = getUserDatasetsSize(TEST_USER_ID);
    expect(datasetsBytes).toBeGreaterThan(0);
    expect(getUserTotalSize(TEST_USER_ID)).toBeGreaterThanOrEqual(datasetsBytes);

    // 2. Duplicate active name returns 409
    const dupRes = await app.request("/api/datasets/save", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify({
        name: "Python Basics",
        description: "Duplicate",
        rows: initialRows,
      }),
    });
    expect(dupRes.status).toBe(409);

    // 3. List datasets
    const listRes = await app.request("/api/datasets", {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.datasets).toHaveLength(1);
    expect(listData.datasets[0].id).toBe(datasetId);

    // 4. Read rows from Parquet
    const rowsRes = await app.request(`/api/datasets/${datasetId}/rows`, {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(rowsRes.status).toBe(200);
    const rowsData = await rowsRes.json();
    expect(rowsData.rows).toHaveLength(2);
    expect(rowsData.rows[0].instruction).toBe("Explain recursion");

    // 5. Update rows
    const updatedRows = [
      ...initialRows,
      {
        instruction: "What is a list comprehension?",
        input: "[x for x in range(5)]",
        output: "A concise way to create lists.",
      },
    ];
    const putRes = await app.request(`/api/datasets/${datasetId}/rows`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify({ rows: updatedRows }),
    });
    expect(putRes.status).toBe(200);
    const putData = await putRes.json();
    expect(putData.metadata.rowCount).toBe(3);

    // 6. Download Parquet & JSONL via token query param
    const dlParquet = await app.request(
      `/api/datasets/${datasetId}/download?token=${TEST_TOKEN}`,
    );
    expect(dlParquet.status).toBe(200);
    const parquetBuf = Buffer.from(await dlParquet.arrayBuffer());
    expect(parquetBuf.subarray(0, 4).toString("ascii")).toBe("PAR1");

    const dlJsonl = await app.request(
      `/api/datasets/${datasetId}/download?format=jsonl&token=${TEST_TOKEN}`,
    );
    expect(dlJsonl.status).toBe(200);
    const jsonlText = await dlJsonl.text();
    expect(jsonlText.trim().split("\n")).toHaveLength(3);

    // 7. Archive & Unarchive
    const archiveRes = await app.request(`/api/datasets/${datasetId}/archive`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(archiveRes.status).toBe(200);
    const archiveData = await archiveRes.json();
    expect(archiveData.metadata.archived).toBe(true);

    const unarchiveRes = await app.request(
      `/api/datasets/${datasetId}/unarchive`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${TEST_TOKEN}` },
      },
    );
    expect(unarchiveRes.status).toBe(200);
    const unarchiveData = await unarchiveRes.json();
    expect(unarchiveData.metadata.archived).toBe(false);

    // Verify rows survived archive/unarchive cycle
    const rowsAfterUnarchive = await app.request(
      `/api/datasets/${datasetId}/rows`,
      {
        headers: { Authorization: `Bearer ${TEST_TOKEN}` },
      },
    );
    const rowsAfterData = await rowsAfterUnarchive.json();
    expect(rowsAfterData.rows).toHaveLength(3);

    // 8. Delete dataset
    const delRes = await app.request(`/api/datasets/${datasetId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(delRes.status).toBe(200);
    expect(getUserDatasetsSize(TEST_USER_ID)).toBe(0);
  });

  it("correctly maps HuggingFace raw items to dataset rows", () => {
    // 1. Alpaca style
    const alpaca = convertRawItemsToDatasetRows([
      { instruction: "Say hi", input: "", output: "Hello!" },
    ]);
    expect(alpaca.detectedType).toBe("standard");
    expect(alpaca.datasetType).toBe("standard");
    expect((alpaca.rows[0] as any).output).toBe("Hello!");

    // 2. DPO Post-Training style
    const dpo = convertRawItemsToDatasetRows([
      { prompt: "Write a poem", chosen: "Roses are red...", rejected: "No." },
    ]);
    expect(dpo.detectedType).toBe("post-training");
    expect(dpo.datasetType).toBe("post-training");
    expect((dpo.rows[0] as any).chosen).toBe("Roses are red...");

    // 3. Question/Answer style
    const qa = convertRawItemsToDatasetRows([
      { question: "Capital of France?", context: "Europe", answer: "Paris" },
    ]);
    expect(qa.detectedType).toBe("standard");
    expect(qa.datasetType).toBe("standard");
    expect((qa.rows[0] as any).instruction).toBe("Capital of France?");
    expect((qa.rows[0] as any).output).toBe("Paris");
  });

  it("generates dataset rows with contextLimit and prior entries anti-repetition memory", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify([
                  {
                    instruction: "Calculate derivative of x^2",
                    input: "with respect to x",
                    output: "2x",
                  },
                ]),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const genRes = await app.request("/api/datasets/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify({
        prompt: "Generate math calculus problems",
        model: "openai/gpt-6-luna",
        targetTokens: 1000,
        contextTokens: 2000,
        existingRows: [
          { instruction: "What is 2 + 2?", input: "", output: "4" },
        ],
      }),
    });

    expect(genRes.status).toBe(200);
    const genData = await genRes.json();
    expect(genData.success).toBe(true);
    expect(genData.rows).toHaveLength(1);

    // Verify LLM request body included the anti-repetition requirement
    expect(fetchSpy).toHaveBeenCalled();
    const lastCallBody = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string);
    const userPrompt = lastCallBody.messages[0].content;
    expect(userPrompt).toContain("CRITICAL ANTI-REPETITION REQUIREMENT");
    expect(userPrompt).toContain("What is 2 + 2?");
    fetchSpy.mockRestore();
  });

  it("SECURITY: import-huggingface must NOT use deployment HF_TOKEN when user provides no token", async () => {
    // This test verifies the confused-deputy vulnerability is fixed.
    // The endpoint should only use credentials belonging to the requesting user.
    
    // Save the original HF_TOKEN if it exists
    const originalHfToken = process.env.HF_TOKEN;
    
    // Set a deployment-wide HF_TOKEN to simulate the vulnerable configuration
    process.env.HF_TOKEN = "hf_deployment_secret_token_12345";
    
    try {
      const fetchSpy = vi.spyOn(global, "fetch");
      
      // Mock HuggingFace API responses for a private dataset
      fetchSpy.mockImplementation(async (url: string | URL | Request, options?: any) => {
        const urlStr = typeof url === "string" ? url : url.toString();
        
        // Check if Authorization header is present
        const authHeader = options?.headers?.["Authorization"];
        
        if (urlStr.includes("datasets-server.huggingface.co")) {
          // If no auth header, return 403 (private dataset)
          if (!authHeader) {
            return new Response(
              JSON.stringify({ error: "Access denied" }),
              { status: 403, headers: { "Content-Type": "application/json" } }
            );
          }
          
          // If deployment token is used, this is the vulnerability
          if (authHeader === "Bearer hf_deployment_secret_token_12345") {
            // This should NEVER happen after the fix
            throw new Error("SECURITY VIOLATION: Deployment HF_TOKEN was used for user-selected repository!");
          }
          
          // For any other token, return 403 (simulating private dataset)
          return new Response(
            JSON.stringify({ error: "Access denied" }),
            { status: 403, headers: { "Content-Type": "application/json" } }
          );
        }
        
        return new Response("Not found", { status: 404 });
      });
      
      // Attempt to import a private dataset without providing a token
      const importRes = await app.request("/api/datasets/import-huggingface", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({
          datasetId: "private-org/private-dataset",
          name: "Private Dataset",
          split: "train",
          maxRows: 100,
          // Critically: NO hfToken provided
        }),
      });
      
      // The request should fail with 403 because:
      // 1. No user token was provided
      // 2. User has no stored HuggingFace key
      // 3. Deployment token must NOT be used (security fix)
      expect(importRes.status).toBe(403);
      const importData = await importRes.json();
      expect(importData.success).toBe(false);
      expect(importData.error).toContain("Access denied");
      
      // Verify that fetch was called without the deployment token
      const hfCalls = fetchSpy.mock.calls.filter(call => {
        const url = typeof call[0] === "string" ? call[0] : call[0].toString();
        return url.includes("datasets-server.huggingface.co");
      });
      
      // Should have made at least one call to HuggingFace
      expect(hfCalls.length).toBeGreaterThan(0);
      
      // Verify none of the calls used the deployment token
      for (const call of hfCalls) {
        const options = call[1];
        const authHeader = options?.headers?.["Authorization"];
        expect(authHeader).not.toBe("Bearer hf_deployment_secret_token_12345");
      }
      
      fetchSpy.mockRestore();
    } finally {
      // Restore original HF_TOKEN
      if (originalHfToken !== undefined) {
        process.env.HF_TOKEN = originalHfToken;
      } else {
        delete process.env.HF_TOKEN;
      }
    }
  });

  it("SECURITY: import-huggingface uses user-provided token when supplied", async () => {
    // This test verifies that when a user provides their own token,
    // it is correctly used for the HuggingFace API request.
    
    const userProvidedToken = "hf_user_personal_token_67890";
    
    const fetchSpy = vi.spyOn(global, "fetch");
    
    // Mock HuggingFace API responses
    fetchSpy.mockImplementation(async (url: string | URL | Request, options?: any) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      const authHeader = options?.headers?.["Authorization"];
      
      if (urlStr.includes("datasets-server.huggingface.co/splits")) {
        // Verify the user's token is being used
        if (authHeader === `Bearer ${userProvidedToken}`) {
          return new Response(
            JSON.stringify({
              splits: [{ config: "default", split: "train" }]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({ error: "Unauthorized" }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      }
      
      if (urlStr.includes("datasets-server.huggingface.co/rows")) {
        if (authHeader === `Bearer ${userProvidedToken}`) {
          return new Response(
            JSON.stringify({
              rows: [
                { instruction: "Test", input: "", output: "Response" }
              ],
              features: [
                { feature_idx: 0, name: "instruction", type: { dtype: "string" } },
                { feature_idx: 1, name: "input", type: { dtype: "string" } },
                { feature_idx: 2, name: "output", type: { dtype: "string" } }
              ]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({ error: "Unauthorized" }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      }
      
      return new Response("Not found", { status: 404 });
    });
    
    // Import with user-provided token
    const importRes = await app.request("/api/datasets/import-huggingface", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify({
        datasetId: "test-org/test-dataset",
        name: "Test Dataset",
        split: "train",
        maxRows: 100,
        hfToken: userProvidedToken, // User provides their own token
      }),
    });
    
    expect(importRes.status).toBe(200);
    const importData = await importRes.json();
    expect(importData.success).toBe(true);
    
    // Verify the user's token was used in HuggingFace API calls
    const hfCalls = fetchSpy.mock.calls.filter(call => {
      const url = typeof call[0] === "string" ? call[0] : call[0].toString();
      return url.includes("datasets-server.huggingface.co");
    });
    
    expect(hfCalls.length).toBeGreaterThan(0);
    
    // All HuggingFace calls should use the user's token
    for (const call of hfCalls) {
      const options = call[1];
      const authHeader = options?.headers?.["Authorization"];
      expect(authHeader).toBe(`Bearer ${userProvidedToken}`);
    }
    
    fetchSpy.mockRestore();
  });

  it("SECURITY: import-huggingface rejects access to private datasets without proper authorization", async () => {
    // This test verifies that attempting to access a private/gated dataset
    // without credentials results in a proper 403 error, not a confused-deputy bypass.
    
    const fetchSpy = vi.spyOn(global, "fetch");
    
    // Mock HuggingFace API to return 403 for private dataset
    fetchSpy.mockImplementation(async (url: string | URL | Request, options?: any) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      
      if (urlStr.includes("datasets-server.huggingface.co")) {
        // Simulate private/gated dataset response
        return new Response(
          JSON.stringify({ error: "Access denied. Dataset is private or gated." }),
          { status: 403, headers: { "Content-Type": "application/json" } }
        );
      }
      
      return new Response("Not found", { status: 404 });
    });
    
    // Attempt to import without credentials
    const importRes = await app.request("/api/datasets/import-huggingface", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify({
        datasetId: "private-org/gated-dataset",
        name: "Gated Dataset",
        split: "train",
        maxRows: 100,
        // No hfToken provided
      }),
    });
    
    // Should return 403 with appropriate error message
    expect(importRes.status).toBe(403);
    const importData = await importRes.json();
    expect(importData.success).toBe(false);
    expect(importData.error).toMatch(/Access denied.*private or gated/i);
    
    fetchSpy.mockRestore();
  });
});
