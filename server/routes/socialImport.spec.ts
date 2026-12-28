import { describe, it, expect, vi } from "vitest";
import { createHash } from "node:crypto";
import { socialImportRouter as app } from "./socialImport.ts";

vi.mock("../lib/auth.ts", () => ({
  resolveUserFromToken: async (token: string) =>
    token === "ok" ? { id: "owner" } : null,
}));
vi.mock("../lib/dataStore.ts", () => ({
  DATA_DIR: "Data",
  publishedCharacters: (strict: boolean) =>
    strict
      ? [
          {
            id: "w",
            name: "Harbor",
            is_universe: true,
            uploader_id: "a",
            original_character_id: "world",
          },
          {
            id: "c",
            name: "Maya",
            uploader_id: "a",
            universe_id: "world",
            is_anonymous: true,
            hidden_description: "secret",
            image_path: "b/private.png",
            author_username: "private",
          },
          { id: "other", name: "Bob", uploader_id: "b", universe_id: "world" },
          { id: "race", is_race: true, uploader_id: "a", universe_id: "world" },
        ]
      : [],
}));
const post = (route: string, body: object, token = "ok") =>
  app.request(route, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
const verifier = "a".repeat(43);
const challenge = createHash("sha256").update(verifier).digest("base64url");
const payload = "B".repeat(120);

describe("AI Social Media", () => {
  it("exports published cast from the same owner and excludes private fields", async () => {
    const res = await app.request("/public/w");
    const { items } = await res.json();
    expect(items.map((r: any) => r.id)).toEqual(["w", "c"]);
    expect(items[1]).toMatchObject({ author: "Anonymous", image: "" });
    expect(JSON.stringify(items)).not.toMatch(/secret|private|uploader_id/);
    expect((await app.request("/image/c")).status).toBe(404);
    expect((await app.request("/public/race")).status).toBe(404);
    expect(
      (await (await app.request("/public?kind=character&q=maya")).json()).items,
    ).toEqual([items[1]]);
  });
  it("requires sign-in, binds redemption to the verifier and rejects reuse", async () => {
    expect(
      (await post("/transfer", { challenge, payload }, "bad")).status,
    ).toBe(401);
    const { id } = await (
      await post("/transfer", { challenge, payload })
    ).json();
    expect(
      (await post("/redeem", { id, verifier: "b".repeat(43) })).status,
    ).toBe(404);
    expect(await (await post("/redeem", { id, verifier })).json()).toEqual({
      payload,
    });
    expect((await post("/redeem", { id, verifier })).status).toBe(404);
  });
  it("expires after five minutes", async () => {
    vi.useFakeTimers();
    try {
      const { id } = await (
        await post("/transfer", { challenge, payload })
      ).json();
      expect(id).toBeTruthy();
      vi.advanceTimersByTime(300001);
      expect((await post("/redeem", { id, verifier })).status).toBe(404);
    } finally {
      vi.useRealTimers();
    }
  });
});
