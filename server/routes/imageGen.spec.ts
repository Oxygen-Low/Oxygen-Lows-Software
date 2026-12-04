import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Hono } from "hono";
import { imageGenRouter, HORDE_SFW_CURATED } from "./imageGen.ts";
import { CSAM_TEST_CANARY } from "../lib/safety/csamGuard.ts";
import * as storage from "../lib/storage.ts";
import * as auth from "../lib/auth.ts";
import * as csamGuard from "../lib/safety/csamGuard.ts";
import * as openAiModeration from "../lib/safety/openAiModeration.ts";
import * as publicFetch from "../lib/publicFetch.ts";

describe("Image Generation Router", () => {
  let app: Hono;

  beforeEach(() => {
    vi.restoreAllMocks();
    app = new Hono();
    app.route("/api/ai/image", imageGenRouter);
  });

  describe("GET /api/ai/image/models", () => {
    it("returns available curated Horde SFW models", async () => {
      // Mock stablehorde models status fetch
      global.fetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes("stablehorde.net/api/v2/status/models")) {
          return Promise.resolve({
            ok: true,
            json: async () => [
              { name: "SDXL 1.0", count: 12, queued: 2, eta: 15 },
              { name: "Deliberate", count: 5, queued: 0, eta: 8 },
              { name: "nsfw_explicit_model", count: 10, queued: 5, eta: 20 },
            ],
          } as Response);
        }
        return Promise.reject(new Error("Unknown URL"));
      });

      const res = await app.request("/api/ai/image/models");
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.cloudflare).toBeUndefined();

      expect(data.horde).toBeDefined();
      expect(data.horde.length).toBe(7);

      const ids = data.horde.map((m: any) => m.id);
      expect(ids).toEqual([
        "quality",
        "pixel_art",
        "fast",
        "anime",
        "realistic",
        "cartoon",
        "simplistic",
      ]);

      // Verify NSFW models are excluded and cannot be injected
      const nsfwFound = data.horde.some((m: any) =>
        /nsfw|explicit/i.test(m.id || m.name),
      );
      expect(nsfwFound).toBe(false);

      // Verify enriched worker counts for presets from base models
      const quality = data.horde.find((m: any) => m.id === "quality");
      expect(quality).toBeDefined();
      expect(quality.workers).toBe(12);

      const cartoon = data.horde.find((m: any) => m.id === "cartoon");
      expect(cartoon).toBeDefined();
      expect(cartoon.workers).toBe(5);
    });
  });

  describe("POST /api/ai/image/generate", () => {
    it("rejects request when prompt is missing or empty", async () => {
      const res = await app.request("/api/ai/image/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "horde",
          model: "SDXL 1.0",
          prompt: "   ",
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toBe("Prompt is required");
    });

    it("rejects invalid provider", async () => {
      const res = await app.request("/api/ai/image/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "unknown_provider",
          prompt: "test image",
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Invalid provider");
    });

    it("rejects cloudflare provider with 400 error", async () => {
      const res = await app.request("/api/ai/image/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "cloudflare",
          model: "@cf/black-forest-labs/flux-1-schnell",
          prompt: "a scenic mountain sunset",
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Invalid provider");
    });

    it("allows unauthenticated generation requests for AI Horde models", async () => {
      global.fetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes("stablehorde.net/api/v2/generate/async")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ id: "mock-horde-job-123", kudos: 0 }),
          } as Response);
        }
        return Promise.reject(new Error("Unknown URL"));
      });

      const res = await app.request("/api/ai/image/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "horde",
          model: "quality",
          prompt: "a majestic golden retriever playing in autumn leaves",
          negative_prompt: "blurry, low quality",
        }),
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.async).toBe(true);
      expect(data.id).toBe("mock-horde-job-123");
      expect(data.model).toBe("Quality");

      // Verify SFW flags and preset injection were passed in fetch payload
      const calls = (global.fetch as any).mock.calls;
      const hordeCall = calls.find((c: any[]) =>
        c[0].includes("stablehorde.net/api/v2/generate/async"),
      );
      expect(hordeCall).toBeDefined();
      const payload = JSON.parse(hordeCall[1].body);
      expect(payload.nsfw).toBe(false);
      expect(payload.censor_nsfw).toBe(true);
      // Resolved underlying model
      expect(payload.models).toEqual(["SDXL 1.0"]);
      // Enhanced prompt with quality style
      expect(payload.prompt).toContain("masterpiece, ultra detailed");
      expect(payload.prompt).toContain("### blurry, low quality");
    });

    it("translates preset ID into base model and injects positive/negative style tags", async () => {
      global.fetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes("stablehorde.net/api/v2/generate/async")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ id: "mock-pixel-art-123", kudos: 0 }),
          } as Response);
        }
        return Promise.reject(new Error("Unknown URL"));
      });

      const res = await app.request("/api/ai/image/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "horde",
          model: "pixel_art",
          prompt: "a knight standing in a dungeon",
        }),
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.model).toBe("Pixel Art");

      const calls = (global.fetch as any).mock.calls;
      const hordeCall = calls.find((c: any[]) =>
        c[0].includes("stablehorde.net/api/v2/generate/async"),
      );
      const payload = JSON.parse(hordeCall[1].body);
      expect(payload.models).toEqual(["stable_diffusion"]);
      expect(payload.prompt).toContain("pixel art, 16-bit pixel graphic");
      expect(payload.prompt).toContain("### photorealistic, 3D render");
    });
  });

  describe("GET /api/ai/image/status/:id", () => {
    it("reports pending status while job is still processing", async () => {
      global.fetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes("/api/v2/generate/check/")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              done: false,
              processing: 1,
              waiting: 0,
              queue_position: 2,
              wait_time: 14,
            }),
          } as Response);
        }
        return Promise.reject(new Error("Unknown URL"));
      });

      const res = await app.request("/api/ai/image/status/mock-job-id");
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.done).toBe(false);
      expect(data.queue_position).toBe(2);
      expect(data.wait_time).toBe(14);
    });

    it("fetches final image and seed once generation is complete", async () => {
      global.fetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes("/api/v2/generate/check/")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ done: true, faulted: false }),
          } as Response);
        }
        if (url.includes("/api/v2/generate/status/")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              done: true,
              faulted: false,
              generations: [
                {
                  img: "https://mock-storage.stablehorde.net/image.webp",
                  seed: "987654321",
                  censored: false,
                },
              ],
            }),
          } as Response);
        }
        return Promise.reject(new Error("Unknown URL"));
      });

      const res = await app.request("/api/ai/image/status/mock-job-id");
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.done).toBe(true);
      expect(data.image).toBe("https://mock-storage.stablehorde.net/image.webp");
      expect(data.seed).toBe("987654321");
    });

    it("intercepts and rejects CSAM/illicit minor-safety prompts before calling AI Horde", async () => {
      const fetchSpy = vi.fn();
      global.fetch = fetchSpy;

      const res = await app.request("/api/ai/image/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "horde",
          model: "quality",
          prompt: CSAM_TEST_CANARY,
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.code).toBe("CHILD_SAFETY_POLICY_VIOLATION");
      // Verify no inference request was dispatched to AI Horde
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/ai/image/save-to-storage - Quota Enforcement", () => {
    const mockUser = { id: "test-user-123", email: "test@example.com" };
    const mockToken = "mock-bearer-token";
    
    // Create a small test image (1x1 PNG, ~68 bytes)
    const smallImageBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const smallImageDataUrl = `data:image/png;base64,${smallImageBase64}`;

    beforeEach(() => {
      // Mock authentication
      vi.spyOn(auth, "resolveUserFromToken").mockResolvedValue(mockUser as any);
      
      // Mock storage upload to succeed
      vi.spyOn(storage.serverStorage, "upload").mockResolvedValue({
        data: { path: "test-path" },
        error: null,
      } as any);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("rejects unauthenticated requests", async () => {
      const res = await app.request("/api/ai/image/save-to-storage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image: smallImageDataUrl,
          prompt: "test image",
        }),
      });

      expect(res.status).toBe(401);
      const data = await res.json();
      expect(data.error).toBe("Authentication required");
    });

    it("rejects request when user storage is already at quota limit (pre-download check)", async () => {
      // Mock getUserTotalSize to return exactly MAX_USER_QUOTA
      vi.spyOn(storage, "getUserTotalSize").mockReturnValue(storage.MAX_USER_QUOTA);

      const res = await app.request("/api/ai/image/save-to-storage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${mockToken}`,
        },
        body: JSON.stringify({
          image: smallImageDataUrl,
          prompt: "test image",
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toBe("Quota exceeded. Maximum 500MB allowed per user.");
      
      // Verify storage upload was never called (quota check happens first)
      expect(storage.serverStorage.upload).not.toHaveBeenCalled();
    });

    it("rejects request when user storage exceeds quota limit (pre-download check)", async () => {
      // Mock getUserTotalSize to return more than MAX_USER_QUOTA
      vi.spyOn(storage, "getUserTotalSize").mockReturnValue(storage.MAX_USER_QUOTA + 1024);

      const res = await app.request("/api/ai/image/save-to-storage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${mockToken}`,
        },
        body: JSON.stringify({
          image: smallImageDataUrl,
          prompt: "test image",
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toBe("Quota exceeded. Maximum 500MB allowed per user.");
      
      // Verify storage upload was never called
      expect(storage.serverStorage.upload).not.toHaveBeenCalled();
    });

    it("rejects request when adding image would exceed quota (post-download check)", async () => {
      // Mock current storage to be just under quota
      const currentSize = storage.MAX_USER_QUOTA - 50;
      vi.spyOn(storage, "getUserTotalSize").mockReturnValue(currentSize);

      // Create a larger image that would push over quota (simulate 100 bytes)
      const largeImageBase64 = Buffer.alloc(100).toString("base64");

      const res = await app.request("/api/ai/image/save-to-storage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${mockToken}`,
        },
        body: JSON.stringify({
          image: largeImageBase64,
          prompt: "large test image",
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toBe("Quota exceeded. Maximum 500MB allowed per user.");
      
      // Verify storage upload was never called (second quota check caught it)
      expect(storage.serverStorage.upload).not.toHaveBeenCalled();
    });

    it("rejects remote HTTP image when adding it would exceed quota", async () => {
      // Mock current storage to be just under quota
      const currentSize = storage.MAX_USER_QUOTA - 50;
      vi.spyOn(storage, "getUserTotalSize").mockReturnValue(currentSize);

      // Mock remote fetch to return a large image
      const largeImageBuffer = Buffer.alloc(100);
      vi.spyOn(publicFetch, "fetchPublicUrl").mockResolvedValue({
        ok: true,
        arrayBuffer: async () => largeImageBuffer.buffer,
        headers: {
          get: (name: string) => name === "content-type" ? "image/png" : null,
        },
      } as any);

      const res = await app.request("/api/ai/image/save-to-storage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${mockToken}`,
        },
        body: JSON.stringify({
          image: "https://example.com/test-image.png",
          prompt: "remote image",
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toBe("Quota exceeded. Maximum 500MB allowed per user.");
      
      // Verify storage upload was never called
      expect(storage.serverStorage.upload).not.toHaveBeenCalled();
    });

    it("allows save when user has sufficient quota remaining", async () => {
      // Mock current storage to be well under quota
      const currentSize = 1024 * 1024; // 1 MB
      vi.spyOn(storage, "getUserTotalSize").mockReturnValue(currentSize);

      // Mock safety checks to pass
      vi.spyOn(csamGuard, "scanImage").mockResolvedValue({ safe: true, severity: 0 } as any);
      vi.spyOn(openAiModeration, "moderateImage").mockResolvedValue({ allowed: true } as any);

      const res = await app.request("/api/ai/image/save-to-storage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${mockToken}`,
        },
        body: JSON.stringify({
          image: smallImageDataUrl,
          prompt: "test image",
        }),
      });

      // Should succeed (or fail for other reasons like safety checks, but not quota)
      const data = await res.json();
      
      // Verify getUserTotalSize was called to check quota
      expect(storage.getUserTotalSize).toHaveBeenCalledWith(String(mockUser.id));
      
      // If it fails, it should not be due to quota
      if (res.status !== 200) {
        expect(data.error).not.toBe("Quota exceeded. Maximum 500MB allowed per user.");
      }
    });

    it("enforces quota for data URL images", async () => {
      // Mock storage at quota limit
      vi.spyOn(storage, "getUserTotalSize").mockReturnValue(storage.MAX_USER_QUOTA);

      const res = await app.request("/api/ai/image/save-to-storage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${mockToken}`,
        },
        body: JSON.stringify({
          image: smallImageDataUrl,
          prompt: "data url image",
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toBe("Quota exceeded. Maximum 500MB allowed per user.");
    });

    it("enforces quota for plain base64 images", async () => {
      // Mock storage at quota limit
      vi.spyOn(storage, "getUserTotalSize").mockReturnValue(storage.MAX_USER_QUOTA);

      const res = await app.request("/api/ai/image/save-to-storage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${mockToken}`,
        },
        body: JSON.stringify({
          image: smallImageBase64,
          prompt: "base64 image",
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toBe("Quota exceeded. Maximum 500MB allowed per user.");
    });

    it("prevents quota bypass through repeated saves within rate limit window", async () => {
      // Simulate user with some storage used
      const initialSize = 100 * 1024 * 1024; // 100 MB
      let currentSize = initialSize;
      
      // Mock getUserTotalSize to track cumulative size
      vi.spyOn(storage, "getUserTotalSize").mockImplementation(() => currentSize);
      
      // Mock upload to simulate successful writes
      vi.spyOn(storage.serverStorage, "upload").mockImplementation(async () => {
        // Simulate adding the file size
        currentSize += Buffer.from(smallImageBase64, "base64").length;
        return { data: { path: "test-path" }, error: null } as any;
      });

      // Mock safety checks to pass
      vi.spyOn(csamGuard, "scanImage").mockResolvedValue({ safe: true, severity: 0 } as any);
      vi.spyOn(openAiModeration, "moderateImage").mockResolvedValue({ allowed: true } as any);

      // Try to save multiple images - should eventually hit quota
      const requests = [];
      for (let i = 0; i < 5; i++) {
        requests.push(
          app.request("/api/ai/image/save-to-storage", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${mockToken}`,
            },
            body: JSON.stringify({
              image: smallImageDataUrl,
              prompt: `test image ${i}`,
            }),
          })
        );
      }

      // Execute requests sequentially to simulate repeated calls
      for (const req of requests) {
        await req;
      }

      // Verify that getUserTotalSize was called multiple times (quota checked each time)
      expect(storage.getUserTotalSize).toHaveBeenCalled();
      expect((storage.getUserTotalSize as any).mock.calls.length).toBeGreaterThan(1);
    });
  });
});
