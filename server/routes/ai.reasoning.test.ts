import { afterEach, describe, expect, it, vi } from "vitest";
import { aiRouter } from "./ai.ts";

const MODEL = "deepseek/deepseek-v4.1-flash-1017";

function sseResponse(): Response {
  return new Response(
    'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n',
    {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    },
  );
}

function proxyRequest(reasoning: "on" | "off") {
  return aiRouter.request("/proxy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "pollinations",
      model: MODEL,
      messages: [{ role: "user", content: "Hello" }],
      stream: true,
      reasoning,
    }),
  });
}

describe("aiRouter /proxy native reasoning", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends reasoning_effort medium when reasoning is on", async () => {
    const bodies: any[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init: any) => {
      bodies.push(JSON.parse(init.body));
      return sseResponse();
    });

    const res = await proxyRequest("on");
    expect(res.status).toBe(200);
    expect(bodies).toHaveLength(1);
    expect(bodies[0].reasoning_effort).toBe("medium");
  });

  it("sends reasoning_effort none when reasoning is off", async () => {
    const bodies: any[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init: any) => {
      bodies.push(JSON.parse(init.body));
      return sseResponse();
    });

    const res = await proxyRequest("off");
    expect(res.status).toBe(200);
    expect(bodies).toHaveLength(1);
    expect(bodies[0].reasoning_effort).toBe("none");
  });

  it("retries the same model with reasoning disabled when enablement is rejected", async () => {
    const bodies: any[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init: any) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      if (bodies.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: "unsupported reasoning_effort" } }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      return sseResponse();
    });

    const res = await proxyRequest("on");
    expect(res.status).toBe(200);
    expect(bodies).toHaveLength(2);
    expect(bodies[0].reasoning_effort).toBe("medium");
    expect(bodies[1].reasoning_effort).toBe("none");
  });
});
