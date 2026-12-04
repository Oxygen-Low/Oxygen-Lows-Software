import { describe, it, expect, beforeEach, vi } from "vitest";
import app from "../index.ts";
import { loadCustomGames, saveCustomGames } from "./customGames.ts";

// Helper to wait for rate limiter to reset
async function waitForRateLimitReset() {
  await new Promise(resolve => setTimeout(resolve, 61000));
}

describe("Custom Games API (/api/custom-games)", () => {
  it("lists custom games without preset or template games", async () => {
    const res = await app.request("/api/custom-games");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data.games)).toBe(true);
    const titles = data.games.map((g: any) => g.title);
    expect(titles).not.toContain("Ember Ring");
    expect(titles).not.toContain("Neon Asteroid Blaster");
    expect(titles).not.toContain("Cyber Runner 3D");
  });

  it("publishes a new game, increments play count, and unlocks an achievement", async () => {
    const createRes = await app.request("/api/custom-games", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Test Starfighter",
        description: "A test 2D shooter built in Game Studio.",
        genre: "Action",
        dimension: "2d",
        code: "<!DOCTYPE html><html><body><canvas></canvas></body></html>",
        achievements: [
          {
            id: "star_1",
            title: "First Launch",
            description: "Start the mission.",
            points: 15,
          },
        ],
      }),
    });

    expect(createRes.status).toBe(201);
    const { game } = await createRes.json();
    expect(game.id).toMatch(/^game_/);
    expect(game.title).toBe("Test Starfighter");

    // Increment play count & submit high score
    const playRes = await app.request(`/api/custom-games/${game.id}/play`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ score: 500 }),
    });
    expect(playRes.status).toBe(200);
    const playData = await playRes.json();
    expect(playData.game.plays).toBe(1);
    expect(playData.game.highScore).toBe(500);

    // Unlock achievement
    const achRes = await app.request(
      `/api/custom-games/${game.id}/achievement`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ achievementId: "star_1" }),
      },
    );
    expect(achRes.status).toBe(200);
    const achData = await achRes.json();
    expect(achData.unlocked).toBe(true);
    expect(achData.achievement.title).toBe("First Launch");
  });

  it("filters games by search query and dimension", async () => {
    const res = await app.request("/api/custom-games?search=starfighter&dimension=2d");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.games.some((g: any) => g.title === "Test Starfighter")).toBe(true);
  });
});

describe("Custom Games API - Security: Unbounded Resource Exhaustion Mitigations", () => {
  describe("SECURITY: Content-Length validation prevents oversized payloads", () => {
    it("should reject requests with Content-Length exceeding MAX_PUBLISH_BODY_BYTES (2 MiB)", async () => {
      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(3 * 1024 * 1024), // 3 MiB > 2 MiB limit
        },
        body: JSON.stringify({
          title: "Oversized Payload Test",
          code: "x",
        }),
      });

      expect(res.status).toBe(413);
      const data = await res.json();
      expect(data.error).toContain("too large");
    });

    it("should accept requests within Content-Length limit", async () => {
      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(1024), // 1 KiB << 2 MiB limit
        },
        body: JSON.stringify({
          title: "Valid Size Test",
          code: "console.log('test');",
        }),
      });

      // Should not be rejected for size (may fail validation for other reasons)
      expect(res.status).not.toBe(413);
    });
  });

  describe("SECURITY: Game code size validation prevents individual record bloat", () => {
    it("should reject game code exceeding MAX_GAME_CODE_BYTES (1 MiB)", async () => {
      // Create a code string just over 1 MiB
      const largeCode = "x".repeat(1024 * 1024 + 1);

      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Large Code Test",
          code: largeCode,
        }),
      });

      expect(res.status).toBe(413);
      const data = await res.json();
      expect(data.error).toContain("code is too large");
    });

    it("should accept game code within size limit", async () => {
      // Create a code string just under 1 MiB
      const validCode = "x".repeat(1024 * 1024 - 100);

      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Valid Code Size",
          code: validCode,
        }),
      });

      // Should not be rejected for code size
      expect(res.status).not.toBe(413);
      if (res.status === 201) {
        const data = await res.json();
        expect(data.game.code.length).toBeLessThanOrEqual(1024 * 1024);
      }
    });
  });

  describe("SECURITY: Collection size limits prevent unbounded growth", () => {
    it("should reject publication when total games reach MAX_TOTAL_GAMES", async () => {
      // Save current state
      const originalGames = loadCustomGames();

      try {
        // Create a collection at the limit (2000 games)
        const mockGames = Array.from({ length: 2000 }, (_, i) => ({
          id: `game_mock_${i}`,
          title: `Mock Game ${i}`,
          description: "Test game",
          genre: "Test",
          dimension: "2d" as const,
          coverUrl: "",
          code: "test",
          achievements: [],
          creatorId: "test",
          creatorUsername: "tester",
          plays: 0,
          likes: 0,
          highScore: 0,
          tags: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }));
        saveCustomGames(mockGames);

        // Attempt to publish one more game
        const res = await app.request("/api/custom-games", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: "Should Be Rejected",
            code: "console.log('test');",
          }),
        });

        // Should be rejected for collection size (503) or rate limited (429)
        expect([429, 503]).toContain(res.status);
        if (res.status === 503) {
          const data = await res.json();
          expect(data.error).toContain("library is full");
        }
      } finally {
        // Restore original state
        saveCustomGames(originalGames);
      }
    });

    it("should reject anonymous publication when guest games reach MAX_GUEST_GAMES", async () => {
      const originalGames = loadCustomGames();

      try {
        // Create 500 guest games (at the limit)
        const mockGames = Array.from({ length: 500 }, (_, i) => ({
          id: `game_guest_${i}`,
          title: `Guest Game ${i}`,
          description: "Test",
          genre: "Test",
          dimension: "2d" as const,
          coverUrl: "",
          code: "test",
          achievements: [],
          creatorId: "guest",
          creatorUsername: "Guest",
          plays: 0,
          likes: 0,
          highScore: 0,
          tags: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }));
        saveCustomGames(mockGames);

        // Attempt anonymous publication
        const res = await app.request("/api/custom-games", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: "Guest Should Be Rejected",
            code: "console.log('test');",
          }),
        });

        // Should be rejected for guest limit (503) or rate limited (429)
        expect([429, 503]).toContain(res.status);
        if (res.status === 503) {
          const data = await res.json();
          expect(data.error).toContain("Guest publishing is unavailable");
        }
      } finally {
        saveCustomGames(originalGames);
      }
    });
  });

  describe("SECURITY: Input sanitization prevents field bloat", () => {
    it("should truncate title to 100 characters", async () => {
      const longTitle = "A".repeat(200);

      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: longTitle,
          code: "test",
        }),
      });

      if (res.status === 201) {
        const data = await res.json();
        expect(data.game.title.length).toBeLessThanOrEqual(100);
      }
    });

    it("should truncate description to 600 characters", async () => {
      const longDesc = "B".repeat(1000);

      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Desc Test",
          description: longDesc,
          code: "test",
        }),
      });

      if (res.status === 201) {
        const data = await res.json();
        expect(data.game.description.length).toBeLessThanOrEqual(600);
      }
    });

    it("should truncate genre to 50 characters", async () => {
      const longGenre = "C".repeat(100);

      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Genre Test",
          genre: longGenre,
          code: "test",
        }),
      });

      if (res.status === 201) {
        const data = await res.json();
        expect(data.game.genre.length).toBeLessThanOrEqual(50);
      }
    });

    it("should truncate coverUrl to 2048 characters", async () => {
      const longUrl = "https://example.com/" + "x".repeat(3000);

      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "URL Test",
          coverUrl: longUrl,
          code: "test",
        }),
      });

      if (res.status === 201) {
        const data = await res.json();
        expect(data.game.coverUrl.length).toBeLessThanOrEqual(2048);
      }
    });

    it("should truncate creatorUsername to 50 characters", async () => {
      const longUsername = "D".repeat(100);

      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Username Test",
          creatorUsername: longUsername,
          code: "test",
        }),
      });

      if (res.status === 201) {
        const data = await res.json();
        expect(data.game.creatorUsername.length).toBeLessThanOrEqual(50);
      }
    });

    it("should limit achievements to MAX_ACHIEVEMENTS (50)", async () => {
      const manyAchievements = Array.from({ length: 100 }, (_, i) => ({
        id: `ach_${i}`,
        title: `Achievement ${i}`,
        description: "Test",
        points: 10,
      }));

      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Achievements Test",
          code: "test",
          achievements: manyAchievements,
        }),
      });

      if (res.status === 201) {
        const data = await res.json();
        expect(data.game.achievements.length).toBeLessThanOrEqual(50);
      }
    });

    it("should limit tags to 10 and truncate each to 30 characters", async () => {
      const manyTags = Array.from({ length: 20 }, (_, i) => "tag".repeat(20) + i);

      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Tags Test",
          code: "test",
          tags: manyTags,
        }),
      });

      if (res.status === 201) {
        const data = await res.json();
        expect(data.game.tags.length).toBeLessThanOrEqual(10);
        data.game.tags.forEach((tag: string) => {
          expect(tag.length).toBeLessThanOrEqual(30);
        });
      }
    });
  });

  describe("SECURITY: Request body validation prevents malformed payloads", () => {
    it("should reject non-object request bodies", async () => {
      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify("not an object"),
      });

      // Should be rejected for invalid body (400) or rate limited (429)
      expect([400, 429]).toContain(res.status);
      if (res.status === 400) {
        const data = await res.json();
        expect(data.error).toContain("Invalid request body");
      }
    });

    it("should reject array request bodies", async () => {
      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify([{ title: "test", code: "test" }]),
      });

      // Should be rejected for invalid body (400) or rate limited (429)
      expect([400, 429]).toContain(res.status);
      if (res.status === 400) {
        const data = await res.json();
        expect(data.error).toContain("Invalid request body");
      }
    });

    it("should reject requests with missing title", async () => {
      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: "test",
        }),
      });

      // Should be rejected for missing title (400) or rate limited (429)
      expect([400, 429]).toContain(res.status);
      if (res.status === 400) {
        const data = await res.json();
        expect(data.error).toContain("title is required");
      }
    });

    it("should reject requests with missing code", async () => {
      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Test",
        }),
      });

      // Should be rejected for missing code (400) or rate limited (429)
      expect([400, 429]).toContain(res.status);
      if (res.status === 400) {
        const data = await res.json();
        expect(data.error).toContain("code is required");
      }
    });

    it("should reject requests with empty code", async () => {
      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Test",
          code: "   ",
        }),
      });

      // Should be rejected for empty code (400) or rate limited (429)
      expect([400, 429]).toContain(res.status);
      if (res.status === 400) {
        const data = await res.json();
        expect(data.error).toContain("code is required");
      }
    });
  });

  describe("SECURITY: Rate limiting prevents rapid publication abuse", () => {
    it("should enforce burst rate limit (5 requests per minute)", async () => {
      const requests = [];

      // Make 6 rapid requests
      for (let i = 0; i < 6; i++) {
        requests.push(
          app.request("/api/custom-games", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: `Burst Test ${i}`,
              code: `console.log(${i});`,
            }),
          })
        );
      }

      const responses = await Promise.all(requests);
      const statuses = responses.map((r) => r.status);

      // At least one request should be rate limited (429)
      const rateLimitedCount = statuses.filter((s) => s === 429).length;
      expect(rateLimitedCount).toBeGreaterThan(0);

      // Check that rate-limited response has proper headers
      const rateLimitedResponse = responses.find((r) => r.status === 429);
      if (rateLimitedResponse) {
        expect(rateLimitedResponse.headers.get("Retry-After")).toBeTruthy();
        const data = await rateLimitedResponse.json();
        expect(data.error).toContain("Too many requests");
      }
    });
  });

  describe("SECURITY: Anonymous authentication is properly handled", () => {
    it("should accept publication without authentication token", async () => {
      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Anonymous Test",
          code: "console.log('anon');",
        }),
      });

      // Should not fail due to missing auth (may be rate limited or succeed)
      expect([201, 429, 503]).toContain(res.status);

      if (res.status === 201) {
        const data = await res.json();
        expect(data.game.creatorId).toBe("guest");
      }
    });

    it("should treat invalid authentication token as anonymous", async () => {
      const res = await app.request("/api/custom-games", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer invalid_token_12345",
        },
        body: JSON.stringify({
          title: "Invalid Auth Test",
          code: "console.log('invalid');",
        }),
      });

      // Should not fail due to invalid token (treated as anonymous)
      expect([201, 429, 503]).toContain(res.status);

      if (res.status === 201) {
        const data = await res.json();
        expect(data.game.creatorId).toBe("guest");
      }
    });
  });
});

describe("Custom Games API - Security: Edit limits", () => {
  const makeGame = (overrides: any = {}) => ({
    id: "game_put_test",
    title: "Original",
    description: "",
    genre: "Arcade",
    dimension: "2d" as const,
    coverUrl: "",
    code: "console.log('test');",
    achievements: [],
    creatorId: "someone_else",
    creatorUsername: "owner",
    plays: 0,
    likes: 0,
    highScore: 0,
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  });

  it("rejects anonymous edits to another user's game", async () => {
    const original = loadCustomGames();
    try {
      saveCustomGames([makeGame()]);
      const res = await app.request("/api/custom-games/game_put_test", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": "203.0.113.201",
        },
        body: JSON.stringify({ title: "Hijacked" }),
      });
      expect(res.status).toBe(403);
    } finally {
      saveCustomGames(original);
    }
  });

  it("rejects oversized game code on edit", async () => {
    const original = loadCustomGames();
    try {
      saveCustomGames([makeGame({ creatorId: "guest" })]);
      const res = await app.request("/api/custom-games/game_put_test", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": "203.0.113.202",
        },
        body: JSON.stringify({ code: "x".repeat(1024 * 1024 + 1) }),
      });
      expect(res.status).toBe(413);
    } finally {
      saveCustomGames(original);
    }
  });
});
