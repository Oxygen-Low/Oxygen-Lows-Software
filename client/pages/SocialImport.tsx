import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/contexts/LanguageContext";
import {
  decryptCharacterData,
  getActiveMasterKey,
  isEncrypted,
} from "@/lib/crypto";
import { supabase } from "@/lib/db";
import { storage } from "@/lib/storage";
import { socialItem } from "../../shared/socialItem";

function encode(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192)
    s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

type Entry = ReturnType<typeof socialItem> & { parent: string; path: string };
async function prepare({ parent, path, ...item }: Entry) {
  if (!path) return item;
  const { data } = await storage
    .from("Storage")
    .createSignedUrl(path, 900)
    .catch(() => ({ data: null }));
  return { ...item, image: data?.signedUrl || "" };
}

export default function SocialImport() {
  const { session } = useAuth();
  const { t } = useTranslation();
  const params = new URLSearchParams(location.search);
  const challenge = params.get("challenge") || "";
  const valid = /^[\w-]{43}$/.test(challenge);
  const token = session?.access_token;
  const owner = session?.user?.id;
  const [rows, setRows] = useState<Entry[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [status, setStatus] = useState("common.loading");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setRows([]);
    setChosen([]);
    setLink("");
    setStatus("common.loading");
    if (!owner || !valid) return;
    async function load() {
      const { data, error } = await supabase
        .from("characters")
        .select("*")
        .eq("user_id", owner);
      if (error) throw error;
      const result: Entry[] = [];
      const key = getActiveMasterKey();
      for (const rec of data || []) {
        if (rec.is_race || String(rec.user_id) !== String(owner)) continue;
        const row = await decryptCharacterData(rec, key);
        if (
          [
            "name",
            "display_name",
            "short_description",
            "personality",
            "backstory",
            "appearance",
            "situation",
            "description",
            "lore",
          ].some((field) => isEncrypted(row[field]))
        ) {
          if (active) setStatus("socialImport.locked");
          return;
        }
        result.push({
          ...socialItem(row),
          parent: String(row.universe_id || ""),
          path: row.image_path || "",
        });
      }
      if (active) {
        setRows(result);
        setStatus(result.length ? "" : "socialImport.empty");
      }
    }
    load().catch(() => {
      if (active) setStatus("socialImport.failed");
    });
    return () => {
      active = false;
    };
  }, [owner, valid, challenge]);

  function toggle(row: Entry) {
    if (chosen.includes(row.id)) {
      setChosen(chosen.filter((id) => id !== row.id));
    } else if (row.universe) {
      setChosen(
        rows
          .filter(
            (r) => r.id === row.id || (!r.universe && r.parent === row.id),
          )
          .map((r) => r.id),
      );
    } else setChosen([...chosen, row.id]);
  }

  async function send() {
    setBusy(true);
    setStatus("");
    try {
      const items = await Promise.all(
        rows.filter((r) => chosen.includes(r.id)).map(prepare),
      );
      const secret = crypto.getRandomValues(new Uint8Array(32));
      const key = await crypto.subtle.importKey(
        "raw",
        secret,
        "AES-GCM",
        false,
        ["encrypt"],
      );
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plain = new TextEncoder().encode(JSON.stringify({ items }));
      const encrypted = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        key,
        plain,
      );
      const bytes = new Uint8Array(12 + encrypted.byteLength);
      bytes.set(iv);
      bytes.set(new Uint8Array(encrypted), 12);
      const res = await fetch("/api/ai-social/v1/transfer", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ challenge, payload: encode(bytes) }),
      });
      if (!res.ok) throw new Error();
      const { id } = await res.json();
      setLink(
        "aisocialmedia://oxygen/import?id=" +
          id +
          "&challenge=" +
          challenge +
          "#" +
          encode(secret),
      );
    } catch {
      setStatus("socialImport.failed");
    } finally {
      setBusy(false);
    }
  }

  const action =
    "block rounded-lg bg-cyan-300 text-slate-950 font-semibold px-5 py-3 text-center disabled:opacity-50";
  return (
    <main className="mx-auto max-w-xl p-6 space-y-5">
      <h1 className="text-2xl font-semibold">AI Social Media</h1>
      {!valid ? (
        t("socialImport.failed")
      ) : !token ? (
        <a
          className={action}
          href={
            "/auth?returnTo=" +
            encodeURIComponent(location.pathname + location.search)
          }
        >
          {t("oauthAuthorize.loginButton")}
        </a>
      ) : link ? (
        <a className={action} href={link}>
          {t("socialImport.open")}
        </a>
      ) : (
        <>
          <p>{t("socialImport.notice")}</p>
          {status && <p role="status">{t(status)}</p>}
          {[true, false].map((universe) => (
            <fieldset key={String(universe)} disabled={busy}>
              <legend className="font-semibold mb-2">
                {t(
                  universe
                    ? "characters.universesTab"
                    : "characters.charactersTab",
                )}
              </legend>
              {rows
                .filter((r) => r.universe === universe)
                .map((row) => (
                  <label
                    key={row.id}
                    className="flex items-center gap-3 border-b py-3"
                  >
                    <input
                      type="checkbox"
                      checked={chosen.includes(row.id)}
                      onChange={() => toggle(row)}
                    />
                    <span>
                      {row.name}
                      <small className="block opacity-70 line-clamp-2">
                        {row.bio}
                      </small>
                    </span>
                  </label>
                ))}
            </fieldset>
          ))}
          <button
            className={action}
            disabled={busy || !chosen.length}
            onClick={send}
          >
            {busy ? t("common.loading") : t("socialImport.send")} (
            {chosen.length})
          </button>
        </>
      )}
    </main>
  );
}
