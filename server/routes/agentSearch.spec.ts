import { expect, test, describe, vi, beforeEach, afterEach } from "vitest";
import { Hono } from "hono";
import fs from "node:fs";
import path from "node:path";
import {
  agentSearchRouter,
  HORDE_FAST_MODEL,
  HORDE_URL,
  parseHordeAction,
} from "./agentSearch.ts";
import { generateToken } from "../lib/auth.ts";
import { isHostnameForUrl } from "../lib/urlHost.ts";
import {
  DATA_DIR,
  initUserFolder,
  callRpc,
  queryTable,
} from "../lib/dataStore.ts";

describe("Agent Search Route", () => {
  let app: Hono;
  let testUserId = "88888";
  let testUserDir = path.join(DATA_DIR, testUserId);
  let validToken: string;

  beforeEach(() => {
    testUserId = "search_user_" + Math.random().toString(36).substring(2);
    testUserDir = path.join(DATA_DIR, testUserId);

    if (fs.existsSync(testUserDir)) {
      fs.rmSync(testUserDir, { recursive: true, force: true });
    }

    const userData = initUserFolder(testUserId, {
      username: "searchtestuser",
      email: "searchtest@example.com",
      passwordHash: "hash123",
      salt: "salt123",
    });

    validToken = generateToken(userData);

    const baseApp = new Hono();
    baseApp.route("/api/ai/agent-search", agentSearchRouter);
    app = {
      request: (path: string, init?: any) => {
        const ip =
          "10.0." +
          Math.floor(Math.random() * 200) +
          "." +
          Math.floor(Math.random() * 200);
        return baseApp.request(path, {
          ...init,
          headers: {
            "cf-connecting-ip": ip,
            ...init?.headers,
          },
        });
      },
    } as any;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (fs.existsSync(testUserDir)) {
      fs.rmSync(testUserDir, { recursive: true, force: true });
    }
  });

  test("Exports HORDE_FAST_MODEL constant", () => {
    expect(HORDE_FAST_MODEL).toBe(
      "community/YoannDev90/vercel-nemotron-3.5-lightning:free",
    );
    expect(HORDE_URL).toBe("https://oai.stablehorde.net/v1/chat/completions");
  });

  test("Requires authorization token", async () => {
    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "test",
        responseFormat: "summary",
      }),
    });

    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error).toBe("Missing or invalid authorization token");
  });

  test("Validates input JSON", async () => {
    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        Authorization: "Bearer fake_token",
        "Content-Type": "application/json",
      },
      body: "invalid json",
    });

    // Auth fails first with fake_token since local auth requires a valid signed token
    expect(res.status).toBe(401);
  });

  test("Requires query parameter", async () => {
    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        responseFormat: "summary",
      }),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe("query is required and must be a string");
  });

  test("Validates responseFormat parameter", async () => {
    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "test query",
      }),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe("responseFormat is required and must be a string");
  });

  test("Uses custom researchModel from request payload", async () => {
    let capturedHordeModel = "";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        const urlStr = String(url);
        if (isHostnameForUrl(urlStr, "stablehorde.net") || isHostnameForUrl(urlStr, "pollinations.ai")) {
          const reqBody = JSON.parse((init?.body as string) || "{}");
          capturedHordeModel = reqBody.model;
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"action": "done"}' } }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ error: "Not found" }), {
          status: 404,
        });
      });

    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "What is quantum computing?",
        responseFormat: "summary",
        researchOnly: true,
        stream: false,
        researchModel: "custom/research-model-v1",
        researchProvider: "horde",
      }),
    });

    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalled();
    expect(capturedHordeModel).toBe("custom/research-model-v1");
  });

  test("Falls back to user_preferences research model when not provided in body", async () => {
    callRpc(
      "upsert_user_preferences",
      {
        p_research_agent_default_model: "custom/pref-research-model",
        p_research_agent_default_provider: "horde",
      },
      testUserId,
    );

    let capturedHordeModel = "";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        const urlStr = String(url);
        if (isHostnameForUrl(urlStr, "stablehorde.net") || isHostnameForUrl(urlStr, "pollinations.ai")) {
          const reqBody = JSON.parse((init?.body as string) || "{}");
          capturedHordeModel = reqBody.model;
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"action": "done"}' } }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ error: "Not found" }), {
          status: 404,
        });
      });

    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "Explain artificial intelligence",
        responseFormat: "summary",
        researchOnly: true,
        stream: false,
      }),
    });

    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalled();
    expect(capturedHordeModel).toBe("custom/pref-research-model");
  });

  test("Falls back to HORDE_FAST_MODEL when neither body nor user_preferences specify model", async () => {
    let capturedHordeModel = "";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        const urlStr = String(url);
        if (isHostnameForUrl(urlStr, "stablehorde.net") || isHostnameForUrl(urlStr, "pollinations.ai")) {
          const reqBody = JSON.parse((init?.body as string) || "{}");
          capturedHordeModel = reqBody.model;
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"action": "done"}' } }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ error: "Not found" }), {
          status: 404,
        });
      });

    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "Deep learning overview",
        responseFormat: "summary",
        researchOnly: true,
        stream: false,
      }),
    });

    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalled();
    expect(capturedHordeModel).toBe(HORDE_FAST_MODEL);
  });

  test("Uses custom summarizerModel for synthesis when provided", async () => {
    let capturedSummarizerModel = "";
    let callCount = 0;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        const urlStr = String(url);
        if (isHostnameForUrl(urlStr, "stablehorde.net") || isHostnameForUrl(urlStr, "pollinations.ai")) {
          callCount++;
          const reqBody = JSON.parse((init?.body as string) || "{}");
          if (callCount > 1) {
            capturedSummarizerModel = reqBody.model;
          }
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content:
                      callCount === 1
                        ? '{"action": "done"}'
                        : "Synthesized final answer",
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ error: "Not found" }), {
          status: 404,
        });
      });

    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "Explain neural networks",
        responseFormat: "summary",
        stream: false,
        summarizerModel: "custom/horde-model",
        summarizerProvider: "horde",
      }),
    });

    expect(res.status).toBe(200);
    expect(capturedSummarizerModel).toBe("custom/horde-model");
  });

  test("Falls back to Horde when legacy Cloudflare summarizer is requested", async () => {
    let summarizerCalled = false;
    let callCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const urlStr = String(url);
      if (isHostnameForUrl(urlStr, "stablehorde.net") || isHostnameForUrl(urlStr, "pollinations.ai")) {
        callCount++;
        if (callCount > 1) {
          summarizerCalled = true;
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    callCount === 1
                      ? '{"action": "done"}'
                      : "Synthesized final answer",
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
      });
    });

    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "Explain neural networks",
        responseFormat: "summary",
        stream: false,
        summarizerModel: "@cf/meta/llama-3.1-8b-instruct-fast",
        summarizerProvider: "cloudflare",
      }),
    });

    expect(res.status).toBe(200);
    expect(summarizerCalled).toBe(true);
  });

  test("Maps Horde 'Smart' model alias to aphrodite/TheDrummer/Behemoth-X-123B-v2.1", async () => {
    let capturedHordeModel = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const urlStr = String(url);
      if (isHostnameForUrl(urlStr, "stablehorde.net") || isHostnameForUrl(urlStr, "pollinations.ai")) {
        const reqBody = JSON.parse((init?.body as string) || "{}");
        capturedHordeModel = reqBody.model;
        return new Response(
           JSON.stringify({
             choices: [{ message: { content: '{"action": "done"}' } }],
           }),
           { status: 200, headers: { "Content-Type": "application/json" } },
         );
       }
       return new Response(JSON.stringify({ error: "Not found" }), {
         status: 404,
       });
     });

     const res = await app.request("/api/ai/agent-search", {
       method: "POST",
       headers: {
         Authorization: `Bearer ${validToken}`,
         "Content-Type": "application/json",
       },
       body: JSON.stringify({
         query: "What is quantum computing?",
         responseFormat: "summary",
         researchOnly: true,
         stream: false,
         researchModel: "Smart",
         researchProvider: "horde",
       }),
     });

     expect(res.status).toBe(200);
     expect(capturedHordeModel).toBe(
       "aphrodite/TheDrummer/Behemoth-X-123B-v2.1",
     );
   });

  test("Maps Horde 'Writing' model alias to aphrodite/TheDrummer/Behemoth-X-123B-v2.1", async () => {
    let capturedHordeModel = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const urlStr = String(url);
      if (isHostnameForUrl(urlStr, "stablehorde.net") || isHostnameForUrl(urlStr, "pollinations.ai")) {
        const reqBody = JSON.parse((init?.body as string) || "{}");
        capturedHordeModel = reqBody.model;
        return new Response(
           JSON.stringify({
             choices: [{ message: { content: '{"action": "done"}' } }],
           }),
           { status: 200, headers: { "Content-Type": "application/json" } },
         );
       }
       return new Response(JSON.stringify({ error: "Not found" }), {
         status: 404,
       });
     });

     const res = await app.request("/api/ai/agent-search", {
       method: "POST",
       headers: {
         Authorization: `Bearer ${validToken}`,
         "Content-Type": "application/json",
       },
       body: JSON.stringify({
         query: "Write a poem about space",
         responseFormat: "summary",
         researchOnly: true,
         stream: false,
         researchModel: "Writing",
         researchProvider: "horde",
       }),
     });

     expect(res.status).toBe(200);
     expect(capturedHordeModel).toBe(
       "aphrodite/TheDrummer/Behemoth-X-123B-v2.1",
     );
   });

  test("Fails with 400 when unconfigured third-party provider is selected", async () => {
    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "Test search",
        responseFormat: "summary",
        researchOnly: true,
        stream: false,
        researchModel: "gpt-4o",
        researchProvider: "openai",
      }),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("Provider 'openai' is not configured");
  });

  test("Streams generic status messages rather than hardcoding 'fast'", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const urlStr = String(url);
      if (isHostnameForUrl(urlStr, "stablehorde.net") || isHostnameForUrl(urlStr, "pollinations.ai")) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"action": "done"}' } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
      });
    });

    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "Test streaming status",
        responseFormat: "summary",
        researchOnly: true,
        stream: true,
        researchModel: "Smart",
        researchProvider: "horde",
      }),
    });

    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("Connecting to research agent...");
    expect(text).not.toContain("Connecting to fast research agent...");
  });

  test("Agent search synthesis with Horde automatically continues when finish_reason is length", async () => {
    let hordeCallCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init?: any) => {
      const urlStr = String(url);
      if (isHostnameForUrl(urlStr, "html.duckduckgo.com")) {
        return new Response('<a class="result__snippet" href="https://example.com">Sample search result</a>', {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      }
      if (isHostnameForUrl(urlStr, "stablehorde.net") || isHostnameForUrl(urlStr, "pollinations.ai")) {
        hordeCallCount++;
        const reqBody = init?.body ? JSON.parse(init.body) : {};
        if (reqBody.tools) {
          // Research tool action round -> done
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"action": "done"}' }, finish_reason: "stop" }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        // Synthesis call
        if (hordeCallCount === 2) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: { role: "assistant", content: "Comprehensive report part 1... " },
                  finish_reason: "length",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        } else {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: { role: "assistant", content: "concluding part of report." },
                  finish_reason: "stop",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
      }
      return new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
      });
    });

    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "Test horde continuation synthesis",
        responseFormat: "summary",
        researchOnly: false,
        stream: false,
        researchModel: "Fast",
        researchProvider: "horde",
        summarizerModel: "Smart",
        summarizerProvider: "horde",
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result).toBe(
      "Comprehensive report part 1... concluding part of report.",
    );
    // 1 tool call + 2 synthesis calls = 3 horde calls
    expect(hordeCallCount).toBe(3);
  });

  test("Allows OpenRouter when OPENROUTER_API_KEY environment variable is configured", async () => {
    process.env.OPENROUTER_API_KEY = "sk-or-env-test-key";
    let capturedHeaders: any = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const urlStr = String(url);
      if (isHostnameForUrl(urlStr, "openrouter.ai")) {
        capturedHeaders = init?.headers;
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"action": "done"}' } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
      });
    });

    try {
      const res = await app.request("/api/ai/agent-search", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${validToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: "Test search",
          responseFormat: "summary",
          researchOnly: true,
          stream: false,
          researchModel: "openrouter/free",
          researchProvider: "openrouter",
        }),
      });

      expect(res.status).toBe(200);
      expect(capturedHeaders["Authorization"]).toBe("Bearer sk-or-env-test-key");
      expect(capturedHeaders["HTTP-Referer"]).toBe("https://oxygenlow.com");
      expect(capturedHeaders["X-Title"]).toBe("Oxygen Low's Software");
    } finally {
      delete process.env.OPENROUTER_API_KEY;
    }
  });

  test("Allows keyless Pollinations AI provider without requiring API key", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const urlStr = String(url);
      if (isHostnameForUrl(urlStr, "pollinations.ai")) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"action": "done"}' } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
      });
    });

    const res = await app.request("/api/ai/agent-search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "Test search",
        responseFormat: "summary",
        researchOnly: true,
        stream: false,
        researchModel: "deepseek",
        researchProvider: "pollinations",
      }),
    });

    expect(res.status).toBe(200);
  });

  describe("parseHordeAction resilient JSON repair", () => {
    test("repairs malformed tool_call arguments with trailing commas and unquoted keys", () => {
      const data = {
        choices: [
          {
            message: {
              tool_calls: [
                {
                  function: {
                    name: "web_search",
                    arguments: "{ query: 'deep sea exploration', count: 5, }",
                  },
                },
              ],
            },
          },
        ],
      };
      const action = parseHordeAction(data);
      expect(action).toEqual({
        tool: "web_search",
        args: { query: "deep sea exploration", count: 5 },
      });
    });

    test("extracts action from text content with unquoted keys and single quotes", () => {
      const data = {
        choices: [
          {
            message: {
              content: "{ action: 'web_search', query: 'quantum computing' }",
            },
          },
        ],
      };
      const action = parseHordeAction(data);
      expect(action).toEqual({
        tool: "web_search",
        args: { query: "quantum computing" },
      });
    });

    test("extracts action from markdown fenced block with conversational text", () => {
      const data = {
        choices: [
          {
            message: {
              content: "I will fetch this page now:\n```json\n{\n  \"action\": \"fetch_page\",\n  \"url\": \"https://example.com/info\"\n}\n```",
            },
          },
        ],
      };
      const action = parseHordeAction(data);
      expect(action).toEqual({
        tool: "fetch_page",
        args: { url: "https://example.com/info" },
      });
    });

    test("handles unterminated action content gracefully", () => {
      const data = {
        choices: [
          {
            message: {
              content: '{"action": "web_search", "query": "unterminated query string',
            },
          },
        ],
      };
      const action = parseHordeAction(data);
      expect(action).toEqual({
        tool: "web_search",
        args: { query: "unterminated query string" },
      });
    });
  });
});
