// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import SocialImport from "./SocialImport";

const state = vi.hoisted(() => ({ signedIn: false, locked: false }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    session: state.signedIn
      ? { user: { id: "a" }, access_token: "session" }
      : null,
  }),
}));
vi.mock("@/contexts/LanguageContext", () => ({
  useTranslation: () => ({ t: (s: string) => s }),
}));
vi.mock("@/lib/crypto", () => ({
  getActiveMasterKey: () => null,
  decryptCharacterData: async (row: any) => row,
  isEncrypted: (value: unknown) => state.locked && value === "Maya",
}));
vi.mock("@/lib/storage", () => ({ storage: {} }));
vi.mock("@/lib/db", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: async () => ({
          data: [
            { id: "w", user_id: "a", is_universe: true, name: "Harbor" },
            {
              id: "c",
              user_id: "a",
              universe_id: "w",
              name: "Maya",
              hidden_description: "private note",
            },
            { id: "x", user_id: "a", name: "Unlinked" },
            { id: "z", user_id: "b", universe_id: "w", name: "Other owner" },
            {
              id: "r",
              user_id: "a",
              universe_id: "w",
              is_race: true,
              name: "Race",
            },
          ],
        }),
      }),
    }),
  },
}));
const challenge = "a".repeat(43);
const path = "/ai-social/import?challenge=" + challenge;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  state.signedIn = state.locked = false;
});

it("preserves the original challenge across sign-in", () => {
  history.replaceState(null, "", path);
  render(<SocialImport />);
  expect(screen.getByRole("link").getAttribute("href")).toBe(
    "/auth?returnTo=" + encodeURIComponent(path),
  );
});

it("blocks export while fields are locked", async () => {
  state.signedIn = state.locked = true;
  history.replaceState(null, "", path);
  render(<SocialImport />);
  await screen.findByText("socialImport.locked");
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("encrypts only the owner's selected universe and linked cast for Android", async () => {
  state.signedIn = true;
  history.replaceState(null, "", path);
  vi.stubGlobal("crypto", webcrypto);
  const send = vi.fn(async (_url: string, _opts: RequestInit) => ({
    ok: true,
    json: async () => ({ id: "i".repeat(43) }),
  }));
  vi.stubGlobal("fetch", send);
  render(<SocialImport />);
  fireEvent.click(await screen.findByText("Harbor"));
  expect(screen.getAllByRole("checkbox")).toHaveLength(3);
  fireEvent.click(screen.getByRole("button"));
  const link = new URL(
    ((await screen.findByRole("link")) as HTMLAnchorElement).href,
  );
  expect(link.searchParams.get("challenge")).toBe(challenge);
  const body = JSON.parse(String(send.mock.calls[0][1].body));
  expect(Object.keys(body).sort()).toEqual(["challenge", "payload"]);
  const key = await webcrypto.subtle.importKey(
    "raw",
    Buffer.from(link.hash.slice(1), "base64url"),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  const data = Buffer.from(body.payload, "base64url");
  const plain = await webcrypto.subtle.decrypt(
    { name: "AES-GCM", iv: data.subarray(0, 12) },
    key,
    data.subarray(12),
  );
  const text = new TextDecoder().decode(plain);
  expect(JSON.parse(text).items.map((r: any) => r.name)).toEqual([
    "Harbor",
    "Maya",
  ]);
  expect(text).not.toContain("private note");
});
