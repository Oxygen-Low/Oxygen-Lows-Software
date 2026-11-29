/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  DEFAULT_PASSWORD_EXTENSION_SETTINGS,
  DEFAULT_PASSWORD_EXTENSION_SHORTCUT,
  PASSWORD_EXTENSION_CHANGE_EVENT,
  PASSWORD_EXTENSION_SETTINGS_KEY,
  clearPendingClipboardTimers,
  copySecretToClipboard,
  filterVaultEntries,
  formatShortcutDisplay,
  generateStrongPassword,
  getPasswordExtensionSettings,
  isPasswordExtensionEnabled,
  isPasswordExtensionIdle,
  isSameSite,
  isValidShortcut,
  lockPasswordExtension,
  matchesShortcut,
  normalizeSite,
  parseShortcut,
  registrableDomain,
  resolveCurrentSite,
  savePasswordExtensionSettings,
  secureRandomIndex,
  setPasswordExtensionEnabled,
  setStoredSite,
  getStoredSite,
  shortcutFromKeyboardEvent,
  touchPasswordExtensionActivity,
  type VaultEntry,
} from "@/lib/passwordExtension";

function entry(overrides: Partial<VaultEntry> = {}): VaultEntry {
  return {
    id: "id-1",
    user_id: "user-1",
    title: "GitHub",
    url: "https://github.com/login",
    password: "hunter2",
    notes: null,
    otp_secret: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearPendingClipboardTimers();
});

afterEach(() => {
  clearPendingClipboardTimers();
  vi.useRealTimers();
});

describe("site normalization", () => {
  it("reduces URLs, hostnames and pasted addresses to a bare host", () => {
    expect(normalizeSite("https://www.GitHub.com/login?x=1")).toBe(
      "github.com",
    );
    expect(normalizeSite("github.com")).toBe("github.com");
    expect(normalizeSite("http://accounts.google.com:8080/path")).toBe(
      "accounts.google.com",
    );
    expect(normalizeSite("  ")).toBe("");
    expect(normalizeSite(null)).toBe("");
  });

  it("groups subdomains under the registrable domain", () => {
    expect(registrableDomain("accounts.google.com")).toBe("google.com");
    expect(registrableDomain("github.com")).toBe("github.com");
    expect(registrableDomain("mail.bbc.co.uk")).toBe("bbc.co.uk");
    expect(registrableDomain("localhost")).toBe("localhost");
  });

  it("matches subdomains but not unrelated sites", () => {
    expect(isSameSite("https://login.github.com", "github.com")).toBe(true);
    expect(isSameSite("https://github.com", "https://www.github.com/")).toBe(
      true,
    );
    expect(isSameSite("https://gitlab.com", "github.com")).toBe(false);
    expect(isSameSite("", "github.com")).toBe(false);
    expect(isSameSite(null, null)).toBe(false);
  });

  it("remembers the current site for the session only", () => {
    setStoredSite("https://www.example.com/x");
    expect(getStoredSite()).toBe("example.com");
    expect(localStorage.length).toBe(0);

    setStoredSite("");
    expect(getStoredSite()).toBe("");
  });

  it("never treats the app shell host as the current site", () => {
    // jsdom serves tests from http://localhost/ – that is the app, not a site.
    expect(resolveCurrentSite()).toBe("");
    expect(resolveCurrentSite(["localhost"])).toBe("");
  });

  it("prefers a remembered site over the page host", () => {
    setStoredSite("github.com");
    expect(resolveCurrentSite()).toBe("github.com");
    setStoredSite("");
  });

  it("honours an explicit ?site= parameter", () => {
    window.history.replaceState({}, "", "/?site=gitlab.com");
    try {
      expect(resolveCurrentSite()).toBe("gitlab.com");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });
});

describe("feature toggle", () => {
  it("is off by default", () => {
    expect(isPasswordExtensionEnabled()).toBe(false);
    expect(DEFAULT_PASSWORD_EXTENSION_SETTINGS.enabled).toBe(false);
    expect(DEFAULT_PASSWORD_EXTENSION_SETTINGS.shortcut).toBe(
      DEFAULT_PASSWORD_EXTENSION_SHORTCUT,
    );
  });

  it("toggles on and off, notifying listeners", () => {
    const listener = vi.fn();
    window.addEventListener(PASSWORD_EXTENSION_CHANGE_EVENT, listener);

    setPasswordExtensionEnabled(true);
    expect(isPasswordExtensionEnabled()).toBe(true);
    expect(getPasswordExtensionSettings().enabled).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    setPasswordExtensionEnabled(false);
    expect(isPasswordExtensionEnabled()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    window.removeEventListener(PASSWORD_EXTENSION_CHANGE_EVENT, listener);
  });

  it("keeps the session master key when the overlay is turned off", () => {
    sessionStorage.setItem("oxygen_active_master_key", "00".repeat(32));

    setPasswordExtensionEnabled(true);
    setPasswordExtensionEnabled(false);

    expect(getPasswordExtensionSettings().enabled).toBe(false);
    // Turning off a UI feature must not end the vault session.
    expect(sessionStorage.getItem("oxygen_active_master_key")).not.toBeNull();
    sessionStorage.removeItem("oxygen_active_master_key");
  });
});

describe("keyboard shortcut", () => {
  it("parses modifier combos", () => {
    expect(parseShortcut("Ctrl+Shift+L")).toEqual({
      ctrl: true,
      shift: true,
      alt: false,
      meta: false,
      key: "l",
    });
    expect(parseShortcut("alt+f5")).toMatchObject({ alt: true, key: "f5" });
    expect(parseShortcut("Cmd+Space")).toMatchObject({
      meta: true,
      key: "space",
    });
  });

  it("rejects invalid or modifier-less shortcuts", () => {
    expect(parseShortcut("")).toBeNull();
    expect(parseShortcut("L")).toBeNull();
    expect(parseShortcut("Ctrl")).toBeNull();
    expect(parseShortcut("Ctrl+L+M")).toBeNull();
    expect(isValidShortcut("Ctrl+Shift+L")).toBe(true);
    expect(isValidShortcut("L")).toBe(false);
  });

  it("formats a shortcut for display", () => {
    expect(formatShortcutDisplay("Ctrl+Shift+L")).toBe("Ctrl + Shift + L");
    expect(formatShortcutDisplay("Alt+F5")).toBe("Alt + F5");
    expect(formatShortcutDisplay("Ctrl+ArrowUp")).toBe("Ctrl + ArrowUp");
  });

  it("builds shortcuts from keydown events", () => {
    expect(
      shortcutFromKeyboardEvent({
        key: "l",
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
        metaKey: false,
      }),
    ).toBe("Ctrl+Shift+L");
    expect(
      shortcutFromKeyboardEvent({
        key: "p",
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      }),
    ).toBeNull();
    expect(
      shortcutFromKeyboardEvent({
        key: "Control",
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      }),
    ).toBeNull();
    expect(
      shortcutFromKeyboardEvent({
        key: "Escape",
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      }),
    ).toBeNull();
  });

  it("matches only the exact combo", () => {
    const event = {
      key: "l",
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
    };
    expect(matchesShortcut(event, "Ctrl+Shift+L")).toBe(true);
    expect(matchesShortcut(event, "Ctrl+L")).toBe(false);
    expect(matchesShortcut(event, "Alt+Shift+L")).toBe(false);
    expect(matchesShortcut({ ...event, key: "k" }, "Ctrl+Shift+L")).toBe(false);
    expect(matchesShortcut(event, "not-a-shortcut")).toBe(false);
  });

  it("supports multi-word keys and space", () => {
    const arrow = {
      key: "ArrowUp",
      ctrlKey: true,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    };
    expect(matchesShortcut(arrow, "Ctrl+ArrowUp")).toBe(true);
    expect(
      shortcutFromKeyboardEvent({
        key: "ArrowUp",
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      }),
    ).toBe("Ctrl+ArrowUp");
  });
});

describe("settings", () => {
  it("returns secure defaults when nothing is stored", () => {
    expect(getPasswordExtensionSettings()).toEqual(
      DEFAULT_PASSWORD_EXTENSION_SETTINGS,
    );
    expect(DEFAULT_PASSWORD_EXTENSION_SETTINGS.maskSecrets).toBe(true);
    expect(DEFAULT_PASSWORD_EXTENSION_SETTINGS.autoLockMinutes).toBeGreaterThan(
      0,
    );
    expect(
      DEFAULT_PASSWORD_EXTENSION_SETTINGS.clipboardClearSeconds,
    ).toBeGreaterThan(0);
  });

  it("persists and clamps out-of-range values", () => {
    const saved = savePasswordExtensionSettings({
      autoLockMinutes: 9999,
      clipboardClearSeconds: -5,
      maskSecrets: false,
    });
    expect(saved.autoLockMinutes).toBe(120);
    expect(saved.clipboardClearSeconds).toBe(0);
    expect(saved.maskSecrets).toBe(false);
    expect(getPasswordExtensionSettings()).toEqual(saved);
  });

  it("ignores corrupt stored JSON", () => {
    localStorage.setItem(PASSWORD_EXTENSION_SETTINGS_KEY, "{not json");
    expect(getPasswordExtensionSettings()).toEqual(
      DEFAULT_PASSWORD_EXTENSION_SETTINGS,
    );
  });

  it("falls back to the default shortcut when the stored one is invalid", () => {
    const saved = savePasswordExtensionSettings({ shortcut: "L" });
    expect(saved.shortcut).toBe(DEFAULT_PASSWORD_EXTENSION_SHORTCUT);

    localStorage.setItem(
      PASSWORD_EXTENSION_SETTINGS_KEY,
      JSON.stringify({ shortcut: "nope", enabled: true }),
    );
    expect(getPasswordExtensionSettings().shortcut).toBe(
      DEFAULT_PASSWORD_EXTENSION_SHORTCUT,
    );
    expect(getPasswordExtensionSettings().enabled).toBe(true);
  });

  it("persists a custom shortcut", () => {
    const saved = savePasswordExtensionSettings({ shortcut: "Alt+Shift+P" });
    expect(saved.shortcut).toBe("Alt+Shift+P");
    expect(getPasswordExtensionSettings().shortcut).toBe("Alt+Shift+P");
  });
});

describe("idle lock", () => {
  it("locks after the configured idle window", () => {
    touchPasswordExtensionActivity();
    expect(isPasswordExtensionIdle(5)).toBe(false);
    expect(isPasswordExtensionIdle(5, Date.now() + 6 * 60_000)).toBe(true);
  });

  it("never locks when auto-lock is disabled", () => {
    touchPasswordExtensionActivity();
    expect(isPasswordExtensionIdle(0, Date.now() + 24 * 60 * 60_000)).toBe(
      false,
    );
  });
});

describe("password generation", () => {
  it("produces a password of the requested length from the allowed alphabet", () => {
    const password = generateStrongPassword(24);
    expect(password).toHaveLength(24);
    expect(password).toMatch(/^[A-Za-z0-9!@#$%^&*()\-_=+[\]{}|;:,.<>?]+$/);
  });

  it("clamps the requested length to a safe range", () => {
    expect(generateStrongPassword(1)).toHaveLength(8);
    expect(generateStrongPassword(10_000)).toHaveLength(128);
  });

  it("does not repeat across calls", () => {
    const samples = new Set(
      Array.from({ length: 25 }, () => generateStrongPassword(20)),
    );
    expect(samples.size).toBe(25);
  });

  it("keeps secureRandomIndex inside its bound", () => {
    for (let i = 0; i < 200; i++) {
      const value = secureRandomIndex(7);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(7);
    }
    expect(() => secureRandomIndex(0)).toThrow();
  });
});

describe("clipboard auto-clear", () => {
  it("writes the secret and wipes it after the timeout", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue("s3cret");
    Object.assign(navigator, { clipboard: { writeText, readText } });

    vi.useFakeTimers();
    await copySecretToClipboard("s3cret", 30);
    expect(writeText).toHaveBeenCalledWith("s3cret");

    await vi.advanceTimersByTimeAsync(30_000);
    expect(writeText).toHaveBeenLastCalledWith("");
  });

  it("leaves the clipboard alone when something else was copied later", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue("user wrote something else");
    Object.assign(navigator, { clipboard: { writeText, readText } });

    vi.useFakeTimers();
    await copySecretToClipboard("s3cret", 10);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it("does not schedule a wipe when auto-clear is disabled", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText, readText: vi.fn() },
    });

    vi.useFakeTimers();
    await copySecretToClipboard("s3cret", 0);
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it("ignores empty secrets", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText, readText: vi.fn() },
    });

    await copySecretToClipboard("", 30);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("wipes a pending secret immediately when the vault locks", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue("s3cret");
    Object.assign(navigator, { clipboard: { writeText, readText } });

    vi.useFakeTimers();
    await copySecretToClipboard("s3cret", 60);
    lockPasswordExtension();
    await vi.advanceTimersByTimeAsync(0);

    expect(writeText).toHaveBeenLastCalledWith("");

    // The cancelled timer must not fire a second wipe later.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it("does not wipe on lock when the user copied something else", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue("something else");
    Object.assign(navigator, { clipboard: { writeText, readText } });

    vi.useFakeTimers();
    await copySecretToClipboard("s3cret", 60);
    lockPasswordExtension();
    await vi.advanceTimersByTimeAsync(0);

    expect(writeText).toHaveBeenCalledTimes(1);
  });
});

describe("filterVaultEntries", () => {
  const entries = [
    entry({ id: "a", title: "GitHub", url: "https://github.com/login" }),
    entry({
      id: "b",
      title: "GitHub Enterprise",
      url: "https://ghe.github.com",
    }),
    entry({ id: "c", title: "Google", url: "https://accounts.google.com" }),
    entry({ id: "d", title: "No URL", url: null }),
  ];

  it("returns everything by default", () => {
    expect(filterVaultEntries(entries)).toHaveLength(4);
  });

  it("filters to entries saved for the current site", () => {
    const result = filterVaultEntries(entries, {
      site: "github.com",
      onlyThisSite: true,
    });
    expect(result.map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("combines the site filter with search", () => {
    const result = filterVaultEntries(entries, {
      site: "github.com",
      onlyThisSite: true,
      search: "enterprise",
    });
    expect(result.map((item) => item.id)).toEqual(["b"]);
  });

  it("searches titles, urls and hosts", () => {
    expect(
      filterVaultEntries(entries, { search: "google" }).map((i) => i.id),
    ).toEqual(["c"]);
    expect(
      filterVaultEntries(entries, { search: "accounts." }).map((i) => i.id),
    ).toEqual(["c"]);
  });

  it("does not filter by site when no site is provided", () => {
    expect(
      filterVaultEntries(entries, { site: "", onlyThisSite: true }),
    ).toHaveLength(4);
  });
});
