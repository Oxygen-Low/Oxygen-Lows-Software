import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createHash, randomBytes } from "node:crypto";
import { resolveUserFromToken } from "../lib/auth.ts";
import { publishedCharacters } from "../lib/dataStore.ts";
import { rateLimiter } from "../lib/rateLimiter.ts";
import { isOwnedStoragePath, serverStorage } from "../lib/storage.ts";
import { socialItem } from "../../shared/socialItem.ts";

const router = new Hono();
export { router as socialImportRouter };
router.use("*", rateLimiter(120, 60000, "social-import"));
router.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});

function catalog() {
  return publishedCharacters(true).filter((r) => r.id && !r.is_race);
}

function item(row: any) {
  return {
    ...socialItem(row),
    author: row.is_anonymous ? "Anonymous" : row.author_username || "Community",
    image: isOwnedStoragePath(row.image_path, row.uploader_id)
      ? "/api/ai-social/v1/image/" + encodeURIComponent(row.id)
      : "",
  };
}

router.get("/public", (c) => {
  const kind = c.req.query("kind");
  const search = (c.req.query("q") || "").slice(0, 120).toLowerCase();
  const offset = Math.max(0, parseInt(c.req.query("offset") || "0", 10) || 0);
  const results = catalog()
    .filter(
      (r) =>
        (!kind || kind === (r.is_universe ? "universe" : "character")) &&
        [r.name, r.display_name, r.short_description, r.author_username].some(
          (s) => typeof s === "string" && s.toLowerCase().includes(search),
        ),
    )
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return c.json({
    items: results.slice(offset, offset + 20).map(item),
    more: offset + 20 < results.length,
  });
});

router.get("/public/:id", (c) => {
  const rows = catalog();
  const row = rows.find((r) => String(r.id) === c.req.param("id"));
  if (!row) return c.json({ error: "Unavailable" }, 404);
  const linked =
    row.is_universe && row.original_character_id && row.uploader_id
      ? rows.filter(
          (r) =>
            !r.is_universe &&
            String(r.uploader_id) === String(row.uploader_id) &&
            String(r.universe_id) === String(row.original_character_id),
        )
      : [];
  return c.json({ items: [row, ...linked].map(item) });
});

router.get("/image/:id", async (c) => {
  const row = catalog().find((r) => String(r.id) === c.req.param("id"));
  if (!row || !isOwnedStoragePath(row.image_path, row.uploader_id))
    return c.notFound();
  const { data } = await serverStorage.download("Storage", row.image_path);
  if (!data || data.length > 5 * 1024 * 1024) return c.notFound();
  const mime =
    data[0] === 255 && data[1] === 216
      ? "image/jpeg"
      : data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
        ? "image/png"
        : data.toString("ascii", 0, 4) === "RIFF" &&
            data.toString("ascii", 8, 12) === "WEBP"
          ? "image/webp"
          : null;
  if (!mime) return c.notFound();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Content-Type", mime);
  return c.body(new Uint8Array(data));
});

// Only opaque AES-GCM ciphertext lives here. The browser returns the key
// directly to Android and only the initiating app holds the verifier.
const transfers = new Map<
  string,
  { challenge: string; payload: string; expires: number }
>();
const valid = (s: unknown): s is string =>
  typeof s === "string" && /^[\w-]{43}$/.test(s);
router.post(
  "/transfer",
  rateLimiter(12, 60000, "social-create"),
  bodyLimit({ maxSize: 2 * 1024 * 1024 }),
  async (c) => {
    const auth = c.req.header("Authorization") || "";
    if (
      !auth.startsWith("Bearer ") ||
      !(await resolveUserFromToken(auth.slice(7)))
    )
      return c.json({ error: "Unauthorized" }, 401);
    const { challenge, payload } = (await c.req.json().catch(() => null)) || {};
    if (
      !valid(challenge) ||
      typeof payload !== "string" ||
      payload.length < 40 ||
      payload.length > 2000000 ||
      !/^[\w-]+$/.test(payload)
    )
      return c.json({ error: "Invalid transfer" }, 400);
    if (transfers.size >= 64) return c.json({ error: "Busy" }, 503);
    const id = randomBytes(32).toString("base64url");
    const ttl = 300000;
    transfers.set(id, { challenge, payload, expires: Date.now() + ttl });
    setTimeout(() => transfers.delete(id), ttl).unref();
    return c.json({ id }, 201);
  },
);

router.post("/redeem", bodyLimit({ maxSize: 1024 }), async (c) => {
  const { id, verifier } = (await c.req.json().catch(() => null)) || {};
  const entry = valid(id) && transfers.get(id);
  if (
    !entry ||
    entry.expires <= Date.now() ||
    !valid(verifier) ||
    createHash("sha256").update(verifier).digest("base64url") !==
      entry.challenge
  )
    return c.json({ error: "Unavailable" }, 404);
  transfers.delete(id);
  return c.json({ payload: entry.payload });
});
