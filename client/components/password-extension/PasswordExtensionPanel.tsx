import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  KeyRound,
  Lock,
  Unlock,
  Copy,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Search,
  Globe,
  ShieldCheck,
  ShieldAlert,
  Clock,
  Settings,
  X,
  Plus,
  RefreshCw,
  ArrowLeft,
  Power,
  LogIn,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/contexts/LanguageContext";
import { toast } from "sonner";
import {
  deriveEncryptionKeyFromPassword,
  getActiveMasterKey,
  isCategoryEncryptionEnabled,
  isValidMasterKeyString,
  parseMasterKeyString,
  setActiveMasterKey,
} from "@/lib/crypto";
import {
  formatOtpCode,
  generateTotp,
  getTotpProgress,
  getTotpTimeRemaining,
  validateTotpSecret,
} from "@/lib/totp";
import { cn } from "@/lib/utils";
import {
  copySecretToClipboard,
  createVaultEntry,
  fetchVaultEntries,
  filterVaultEntries,
  generateStrongPassword,
  getPasswordExtensionSettings,
  isPasswordExtensionIdle,
  isPasswordExtensionReady,
  isSameSite,
  lockPasswordExtension,
  normalizeSite,
  resolveCurrentSite,
  savePasswordExtensionSettings,
  setPasswordExtensionEnabled,
  setStoredSite,
  touchPasswordExtensionActivity,
  updateVaultEntry,
  verifyVaultKey,
  type PasswordExtensionSettings,
  type VaultEntry,
} from "@/lib/passwordExtension";
import { ShortcutRecorder } from "./ShortcutRecorder";

type Stage = "login" | "setup" | "unlock" | "vault";
type View = "list" | "save" | "settings";

const OTP_TICK_MS = 1000;
const IDLE_CHECK_MS = 15_000;

// ─── Live 2FA code ────────────────────────────────────────────────────────────

function ExtensionOtpCode({
  secret,
  masked,
  onCopy,
}: {
  secret: string;
  masked: boolean;
  onCopy: (code: string) => void;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  const [remaining, setRemaining] = useState(() => getTotpTimeRemaining(30));
  const [progress, setProgress] = useState(() => getTotpProgress(30));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let mounted = true;
    let current = "";

    const refresh = async () => {
      try {
        if (!validateTotpSecret(secret)) {
          if (mounted) setFailed(true);
          return;
        }
        const next = await generateTotp(secret);
        current = next;
        if (mounted) {
          setCode(next);
          setFailed(false);
        }
      } catch {
        if (mounted) setFailed(true);
      }
    };

    refresh();
    const interval = setInterval(() => {
      const rem = getTotpTimeRemaining(30);
      setRemaining(rem);
      setProgress(getTotpProgress(30));
      if (rem === 30 || !current) refresh();
    }, OTP_TICK_MS);

    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [secret]);

  if (failed || !secret) return null;

  return (
    <div className="flex items-center gap-1.5">
      <span
        className={cn(
          "font-mono text-sm font-bold tracking-widest tabular-nums",
          remaining <= 5 ? "text-amber-300" : "text-cyan-300",
        )}
        data-testid="extension-otp-code"
      >
        {masked ? "••• •••" : formatOtpCode(code) || "— — —"}
      </span>
      <span
        className="relative h-1 w-6 overflow-hidden rounded-full bg-white/10"
        aria-hidden="true"
      >
        <span
          className={cn(
            "absolute inset-y-0 left-0 rounded-full transition-[width] duration-1000 ease-linear",
            remaining <= 5 ? "bg-amber-400" : "bg-cyan-400",
          )}
          style={{ width: `${Math.round(progress * 100)}%` }}
        />
      </span>
      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
        {remaining}s
      </span>
      <button
        type="button"
        onClick={() => onCopy(code)}
        disabled={!code}
        className="rounded-md p-1 text-cyan-300 transition hover:bg-cyan-500/20 hover:text-white disabled:opacity-40"
        title={t("passwordExtension.copyCode", undefined, "Copy 2FA code")}
        aria-label={t("passwordExtension.copyCode", undefined, "Copy 2FA code")}
      >
        <Copy className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

// ─── Panel ────────────────────────────────────────────────────────────────────

export interface PasswordExtensionPanelProps {
  onClose: () => void;
}

export function PasswordExtensionPanel({
  onClose,
}: PasswordExtensionPanelProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { session, signIn } = useAuth();

  const [settings, setSettings] = useState<PasswordExtensionSettings>(() =>
    getPasswordExtensionSettings(),
  );
  const [view, setView] = useState<View>("list");
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Unlock state
  const [locked, setLocked] = useState(() => !isPasswordExtensionReady());
  const [unlockMode, setUnlockMode] = useState<"password" | "key">("password");
  const [unlockSecret, setUnlockSecret] = useState("");
  const [showUnlockSecret, setShowUnlockSecret] = useState(false);

  // Login state
  const [loginId, setLoginId] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Vault state
  const [search, setSearch] = useState("");
  const [site, setSite] = useState(() => resolveCurrentSite());
  const [onlyThisSite, setOnlyThisSite] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Quick save / edit
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formTitle, setFormTitle] = useState("");
  const [formUrl, setFormUrl] = useState("");
  const [formPassword, setFormPassword] = useState("");
  const [formOtp, setFormOtp] = useState("");
  const [showFormPassword, setShowFormPassword] = useState(false);

  const panelRef = useRef<HTMLDivElement | null>(null);

  // Category encryption may hydrate asynchronously from account preferences,
  // so an already-unlocked session also counts as an encrypted vault.
  const encryptionEnabled =
    isCategoryEncryptionEnabled("passwords") || getActiveMasterKey() !== null;
  const stage: Stage = !session
    ? "login"
    : !encryptionEnabled
      ? "setup"
      : locked
        ? "unlock"
        : "vault";

  const touch = useCallback(() => {
    touchPasswordExtensionActivity();
  }, []);

  // On open, honour the idle window that elapsed while the panel was closed.
  useEffect(() => {
    if (
      isPasswordExtensionIdle(getPasswordExtensionSettings().autoLockMinutes)
    ) {
      lockPasswordExtension();
      setLocked(true);
      setEntries([]);
    }
    touch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Lock / activity ───────────────────────────────────────────────────────
  useEffect(() => {
    const interval = setInterval(() => {
      if (isPasswordExtensionIdle(settings.autoLockMinutes)) {
        lockPasswordExtension();
        setLocked(true);
        setEntries([]);
        setRevealed({});
        setView("list");
        setError(null);
        toast.info(
          t(
            "passwordExtension.autoLockedToast",
            undefined,
            "Vault locked after inactivity",
          ),
        );
      }
    }, IDLE_CHECK_MS);
    return () => clearInterval(interval);
  }, [settings.autoLockMinutes, t]);

  // ── Load vault ────────────────────────────────────────────────────────────
  const loadVault = useCallback(async () => {
    const userId = session?.user?.id;
    if (!userId) return;
    setLoading(true);
    try {
      const rows = await fetchVaultEntries(userId);
      setEntries(rows);
    } catch (err: any) {
      setError(
        err?.message ||
          t(
            "passwordExtension.loadError",
            undefined,
            "Could not load your vault",
          ),
      );
    } finally {
      setLoading(false);
    }
  }, [session?.user?.id, t]);

  useEffect(() => {
    if (stage === "vault") loadVault();
    if (stage !== "vault") setEntries([]);
  }, [stage, loadVault]);

  useEffect(() => {
    return () => {
      // Never leave decrypted records behind when the panel unmounts.
      setEntries([]);
    };
  }, []);

  // ── Escape to close ───────────────────────────────────────────────────────
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // ── Handlers ──────────────────────────────────────────────────────────────
  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!loginId.trim() || !loginPassword) return;
    setBusy(true);
    setError(null);
    try {
      const result: any = await signIn(loginId.trim(), loginPassword);
      if (result?.needsMigration) {
        setError(
          t(
            "passwordExtension.migrationRequired",
            undefined,
            "Finish the account security upgrade in the web app, then try again.",
          ),
        );
        return;
      }
      setLoginPassword("");
      const userId = result?.session?.user?.id;
      if (userId && getActiveMasterKey()) {
        const ok = await verifyVaultKey(userId);
        if (!ok) {
          setActiveMasterKey(null);
          setLocked(true);
          setError(
            t(
              "passwordExtension.invalidKeyError",
              undefined,
              "That password did not unlock your vault.",
            ),
          );
          return;
        }
      }
      setLocked(!isPasswordExtensionReady());
      touch();
    } catch (err: any) {
      setError(
        err?.message ||
          t("passwordExtension.loginError", undefined, "Sign in failed"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (event: React.FormEvent) => {
    event.preventDefault();
    const userId = session?.user?.id;
    const secret = unlockSecret.trim();
    if (!userId || !secret) return;

    setBusy(true);
    setError(null);
    try {
      let keyBytes: Uint8Array;
      if (unlockMode === "key") {
        if (!isValidMasterKeyString(secret)) {
          throw new Error(
            t(
              "passwordExtension.invalidKeyFormat",
              undefined,
              "Enter a 64-character hex key or a base64 256-bit key.",
            ),
          );
        }
        keyBytes = parseMasterKeyString(secret);
      } else {
        const salt = (
          session?.user?.email ||
          session?.user?.username ||
          userId
        ).toLowerCase();
        keyBytes = await deriveEncryptionKeyFromPassword(secret, salt);
      }

      setActiveMasterKey(keyBytes);
      const ok = await verifyVaultKey(userId);
      if (!ok) {
        setActiveMasterKey(null);
        throw new Error(
          t(
            "passwordExtension.invalidKeyError",
            undefined,
            "That password did not unlock your vault.",
          ),
        );
      }

      setUnlockSecret("");
      setLocked(false);
      touch();
      toast.success(
        t("passwordExtension.unlockedToast", undefined, "Vault unlocked"),
      );
    } catch (err: any) {
      setError(
        err?.message ||
          t(
            "passwordExtension.unlockError",
            undefined,
            "Could not unlock vault",
          ),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleLock = () => {
    lockPasswordExtension();
    setLocked(true);
    setEntries([]);
    setRevealed({});
    setView("list");
    setEditingId(null);
    setUnlockSecret("");
    setError(null);
    toast.success(
      t("passwordExtension.lockedToast", undefined, "Vault locked"),
    );
  };

  const copyWithFeedback = useCallback(
    async (key: string, value: string) => {
      try {
        await copySecretToClipboard(value, settings.clipboardClearSeconds);
        setCopiedKey(key);
        setTimeout(
          () => setCopiedKey((prev) => (prev === key ? null : prev)),
          1600,
        );
        toast.success(
          settings.clipboardClearSeconds > 0
            ? t(
                "passwordExtension.copiedClearsToast",
                { seconds: settings.clipboardClearSeconds },
                `Copied – clipboard clears in ${settings.clipboardClearSeconds}s`,
              )
            : t(
                "passwordExtension.copiedToast",
                undefined,
                "Copied to clipboard",
              ),
        );
      } catch {
        toast.error(
          t(
            "passwordExtension.copyFailed",
            undefined,
            "Could not copy to clipboard",
          ),
        );
      }
    },
    [settings.clipboardClearSeconds, t],
  );

  const startQuickSave = useCallback(() => {
    setEditingId(null);
    setFormTitle("");
    setFormUrl(site ? `https://${site}` : "");
    setFormPassword(generateStrongPassword(20));
    setFormOtp("");
    setShowFormPassword(false);
    setError(null);
    setView("save");
    touch();
  }, [site, touch]);

  const startEdit = useCallback(
    (entry: VaultEntry) => {
      setEditingId(entry.id);
      setFormTitle(entry.title || "");
      setFormUrl(entry.url || "");
      setFormPassword(entry.password);
      setFormOtp(entry.otp_secret || "");
      setShowFormPassword(false);
      setError(null);
      setView("save");
      touch();
    },
    [touch],
  );

  const handleSaveEntry = async (event: React.FormEvent) => {
    event.preventDefault();
    const userId = session?.user?.id;
    if (!userId) return;
    if (!formPassword.trim()) {
      setError(
        t("passwords.passwordRequired", undefined, "Password is required"),
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = {
        title: formTitle,
        url: formUrl,
        password: formPassword,
        otp_secret: formOtp,
      };
      if (editingId) {
        await updateVaultEntry(editingId, payload);
        toast.success(
          t("passwords.updatedToast", undefined, "Password updated"),
        );
      } else {
        await createVaultEntry(userId, payload);
        toast.success(t("passwords.savedToast", undefined, "Password saved"));
      }
      setEditingId(null);
      setView("list");
      await loadVault();
    } catch (err: any) {
      setError(
        err?.message ||
          t("passwords.saveError", undefined, "Failed to save password"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSiteChange = (value: string) => {
    setSite(value);
    setStoredSite(value);
    touch();
  };

  const handleDisableOverlay = () => {
    setPasswordExtensionEnabled(false);
    onClose();
    toast.success(
      t(
        "passwordExtension.disabledToast",
        undefined,
        "Quick access overlay disabled",
      ),
    );
  };

  const updateSettings = (patch: Partial<PasswordExtensionSettings>) => {
    setSettings(savePasswordExtensionSettings(patch));
    touch();
  };

  // ── Derived ───────────────────────────────────────────────────────────────
  const visibleEntries = useMemo(
    () =>
      filterVaultEntries(entries, {
        search,
        site,
        onlyThisSite,
      }),
    [entries, search, site, onlyThisSite],
  );

  const siteEntryCount = useMemo(
    () =>
      site ? entries.filter((entry) => isSameSite(entry.url, site)).length : 0,
    [entries, site],
  );

  const headerTitle =
    stage === "login"
      ? t("passwordExtension.signInTitle", undefined, "Sign in")
      : stage === "unlock"
        ? t("passwordExtension.unlockTitle", undefined, "Unlock vault")
        : stage === "setup"
          ? t("passwordExtension.setupTitle", undefined, "Encryption required")
          : t("passwordExtension.title", undefined, "Password Manager");

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-end p-3 sm:items-center sm:justify-center"
      role="dialog"
      aria-modal="true"
      aria-label={t("passwordExtension.title", undefined, "Password Manager")}
    >
      <button
        type="button"
        aria-label={t("passwordExtension.close", undefined, "Close")}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-slate-950/60 backdrop-blur-sm"
        tabIndex={-1}
      />

      <div
        ref={panelRef}
        onPointerDown={touch}
        onKeyDown={touch}
        className="relative flex max-h-[min(680px,92vh)] w-full max-w-[400px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-slate-900/95 shadow-2xl shadow-black/60 backdrop-blur-xl"
        data-testid="password-extension-panel"
      >
        {/* Header */}
        <div className="flex items-center gap-2.5 border-b border-white/10 bg-gradient-to-r from-cyan-500/10 to-transparent px-4 py-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
            <KeyRound className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold text-white">
              {headerTitle}
            </h2>
            <p className="truncate text-[10px] text-slate-500">
              {t(
                "passwordExtension.subtitle",
                undefined,
                "Zero-knowledge · AES-256-GCM",
              )}
            </p>
          </div>
          {stage === "vault" && (
            <>
              <button
                type="button"
                onClick={() =>
                  setView(view === "settings" ? "list" : "settings")
                }
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
                title={t("passwordExtension.settings", undefined, "Settings")}
                aria-label={t(
                  "passwordExtension.settings",
                  undefined,
                  "Settings",
                )}
              >
                <Settings className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleLock}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
                title={t("passwordExtension.lockNow", undefined, "Lock now")}
                aria-label={t(
                  "passwordExtension.lockNow",
                  undefined,
                  "Lock now",
                )}
              >
                <Lock className="h-4 w-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
            title={t("passwordExtension.close", undefined, "Close")}
            aria-label={t("passwordExtension.close", undefined, "Close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Error banner */}
        {error && (
          <div className="flex items-start gap-2 border-b border-rose-500/20 bg-rose-500/10 px-4 py-2 text-[11px] text-rose-200">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="flex-1">{error}</span>
          </div>
        )}

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {stage === "login" && (
            <form onSubmit={handleLogin} className="space-y-3 p-4">
              <p className="text-xs leading-relaxed text-slate-400">
                {t(
                  "passwordExtension.signInDesc",
                  undefined,
                  "Sign in to unlock your vault. Your password never leaves this device.",
                )}
              </p>
              <div className="space-y-1.5">
                <Label className="text-[11px] text-slate-400">
                  {t(
                    "passwordExtension.loginIdentifier",
                    undefined,
                    "Username or email",
                  )}
                </Label>
                <Input
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="h-9 border-slate-800 bg-slate-950 text-sm text-slate-100"
                  placeholder="you@example.com"
                  autoFocus
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-[11px] text-slate-400">
                  {t("passwordExtension.password", undefined, "Password")}
                </Label>
                <div className="relative">
                  <Input
                    type={showLoginPassword ? "text" : "password"}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    autoComplete="current-password"
                    className="h-9 border-slate-800 bg-slate-950 pr-9 text-sm text-slate-100"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 transition hover:text-white"
                    aria-label={
                      showLoginPassword
                        ? t("passwordExtension.hide", undefined, "Hide")
                        : t("passwordExtension.show", undefined, "Show")
                    }
                  >
                    {showLoginPassword ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
              <Button
                type="submit"
                disabled={busy || !loginId.trim() || !loginPassword}
                className="h-9 w-full gap-1.5 bg-cyan-600 text-xs text-white hover:bg-cyan-500"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <LogIn className="h-3.5 w-3.5" />
                )}
                {t("passwordExtension.signInButton", undefined, "Sign in")}
              </Button>
            </form>
          )}

          {stage === "setup" && (
            <div className="space-y-3 p-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <h3 className="text-sm font-semibold text-white">
                {t(
                  "passwordExtension.setupHeading",
                  undefined,
                  "Turn on password encryption first",
                )}
              </h3>
              <p className="text-xs leading-relaxed text-slate-400">
                {t(
                  "passwordExtension.setupDesc",
                  undefined,
                  "The overlay only works with an encrypted vault. Enable password encryption in the Password Manager, then come back.",
                )}
              </p>
              <Button
                onClick={() => {
                  onClose();
                  navigate("/apps/password-manager");
                }}
                className="h-9 w-full gap-1.5 bg-cyan-600 text-xs text-white hover:bg-cyan-500"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {t(
                  "passwordExtension.openPasswordManager",
                  undefined,
                  "Open Password Manager",
                )}
              </Button>
            </div>
          )}

          {stage === "unlock" && (
            <form onSubmit={handleUnlock} className="space-y-3 p-4">
              <div className="flex items-center justify-center gap-2 text-xs text-slate-400">
                <Lock className="h-3.5 w-3.5 text-amber-400" />
                {t(
                  "passwordExtension.unlockDesc",
                  undefined,
                  "Enter your encryption key to decrypt your vault for this session.",
                )}
              </div>

              <div className="flex rounded-lg border border-white/10 bg-black/30 p-0.5 text-[11px]">
                {(["password", "key"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setUnlockMode(mode);
                      setUnlockSecret("");
                      setError(null);
                    }}
                    className={cn(
                      "flex-1 rounded-md px-2 py-1.5 font-medium transition",
                      unlockMode === mode
                        ? "bg-cyan-500 text-black"
                        : "text-slate-400 hover:text-white",
                    )}
                  >
                    {mode === "password"
                      ? t(
                          "passwordExtension.unlockWithPassword",
                          undefined,
                          "Account password",
                        )
                      : t(
                          "passwordExtension.unlockWithKey",
                          undefined,
                          "Master key",
                        )}
                  </button>
                ))}
              </div>

              <div className="relative">
                <Input
                  type={showUnlockSecret ? "text" : "password"}
                  value={unlockSecret}
                  onChange={(e) => setUnlockSecret(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="h-9 border-slate-800 bg-slate-950 pr-9 font-mono text-xs text-slate-100"
                  placeholder={
                    unlockMode === "key"
                      ? t(
                          "passwordExtension.keyPlaceholder",
                          undefined,
                          "64-character hex or base64 key",
                        )
                      : t(
                          "passwordExtension.passwordPlaceholder",
                          undefined,
                          "Your account password",
                        )
                  }
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowUnlockSecret((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 transition hover:text-white"
                  aria-label={
                    showUnlockSecret
                      ? t("passwordExtension.hide", undefined, "Hide")
                      : t("passwordExtension.show", undefined, "Show")
                  }
                >
                  {showUnlockSecret ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              <Button
                type="submit"
                disabled={busy || !unlockSecret.trim()}
                className="h-9 w-full gap-1.5 bg-cyan-600 text-xs text-white hover:bg-cyan-500"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Unlock className="h-3.5 w-3.5" />
                )}
                {t(
                  "passwordExtension.unlockButton",
                  undefined,
                  "Unlock & Decrypt",
                )}
              </Button>

              <p className="text-center text-[10px] leading-relaxed text-slate-500">
                {t(
                  "passwordExtension.zeroKnowledgeNote",
                  undefined,
                  "Key derivation happens locally. Nothing is sent to a server.",
                )}
              </p>
            </form>
          )}

          {stage === "vault" && view === "settings" && (
            <div className="space-y-4 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <Settings className="h-3.5 w-3.5 text-cyan-400" />
                {t("passwordExtension.settings", undefined, "Settings")}
              </div>

              <div className="space-y-1.5">
                <Label className="text-[11px] text-slate-400">
                  {t(
                    "passwordExtension.autoLockLabel",
                    undefined,
                    "Auto-lock after inactivity",
                  )}
                </Label>
                <select
                  value={settings.autoLockMinutes}
                  onChange={(e) =>
                    updateSettings({ autoLockMinutes: Number(e.target.value) })
                  }
                  className="h-9 w-full rounded-md border border-slate-800 bg-slate-950 px-2 text-xs text-slate-100"
                >
                  {[1, 2, 5, 10, 15, 30].map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {t(
                        "passwordExtension.minutes",
                        { count: minutes },
                        `${minutes} minutes`,
                      )}
                    </option>
                  ))}
                  <option value={0}>
                    {t("passwordExtension.never", undefined, "Never")}
                  </option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-[11px] text-slate-400">
                  {t(
                    "passwordExtension.clipboardLabel",
                    undefined,
                    "Clear clipboard after",
                  )}
                </Label>
                <select
                  value={settings.clipboardClearSeconds}
                  onChange={(e) =>
                    updateSettings({
                      clipboardClearSeconds: Number(e.target.value),
                    })
                  }
                  className="h-9 w-full rounded-md border border-slate-800 bg-slate-950 px-2 text-xs text-slate-100"
                >
                  {[10, 20, 30, 60, 120].map((seconds) => (
                    <option key={seconds} value={seconds}>
                      {t(
                        "passwordExtension.seconds",
                        { count: seconds },
                        `${seconds} seconds`,
                      )}
                    </option>
                  ))}
                  <option value={0}>
                    {t("passwordExtension.never", undefined, "Never")}
                  </option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-[11px] text-slate-400">
                  {t("passwordExtension.shortcut", undefined, "Shortcut")}
                </Label>
                <ShortcutRecorder
                  value={settings.shortcut}
                  onChange={(shortcut) => updateSettings({ shortcut })}
                />
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/20 px-3 py-2.5">
                <span className="text-[11px] text-slate-300">
                  {t(
                    "passwordExtension.maskLabel",
                    undefined,
                    "Hide secrets until revealed",
                  )}
                </span>
                <input
                  type="checkbox"
                  checked={settings.maskSecrets}
                  onChange={(e) =>
                    updateSettings({ maskSecrets: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-white/20 bg-black/40 text-cyan-500 focus:ring-0"
                />
              </label>

              <div className="space-y-2 border-t border-white/10 pt-3">
                <Button
                  variant="outline"
                  onClick={handleLock}
                  className="h-9 w-full gap-1.5 border-white/10 text-xs text-slate-300 hover:bg-white/10 hover:text-white"
                >
                  <Lock className="h-3.5 w-3.5" />
                  {t("passwordExtension.lockNow", undefined, "Lock now")}
                </Button>
                <Button
                  variant="outline"
                  onClick={handleDisableOverlay}
                  className="h-9 w-full gap-1.5 border-rose-500/30 text-xs text-rose-300 hover:bg-rose-500/10 hover:text-rose-200"
                >
                  <Power className="h-3.5 w-3.5" />
                  {t(
                    "passwordExtension.turnOffOverlay",
                    undefined,
                    "Turn off overlay",
                  )}
                </Button>
              </div>
            </div>
          )}

          {stage === "vault" && view === "save" && (
            <form onSubmit={handleSaveEntry} className="space-y-3 p-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setView("list");
                    setEditingId(null);
                    setError(null);
                  }}
                  className="rounded-lg p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
                  aria-label={t("passwordExtension.back", undefined, "Back")}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <h3 className="text-xs font-semibold text-white">
                  {editingId
                    ? t("passwords.editPassword", undefined, "Edit Password")
                    : t("passwordExtension.quickSave", undefined, "Quick save")}
                </h3>
              </div>

              <div className="space-y-1.5">
                <Label className="text-[11px] text-slate-400">
                  {t("passwordExtension.siteLabel", undefined, "Site")}
                </Label>
                <Input
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                  className="h-9 border-slate-800 bg-slate-950 text-xs text-slate-100"
                  placeholder="https://example.com"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-[11px] text-slate-400">
                  {t("passwords.titleLabel", undefined, "Title")}
                </Label>
                <Input
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  className="h-9 border-slate-800 bg-slate-950 text-xs text-slate-100"
                  placeholder={t(
                    "passwords.titlePlaceholder",
                    undefined,
                    "e.g. GitHub Account",
                  )}
                  autoComplete="off"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-[11px] text-slate-400">
                    {t("passwords.passwordLabel", undefined, "Password")}
                  </Label>
                  <button
                    type="button"
                    onClick={() => setFormPassword(generateStrongPassword(20))}
                    className="flex items-center gap-1 text-[10px] font-medium text-cyan-400 transition hover:text-cyan-300"
                  >
                    <RefreshCw className="h-3 w-3" />
                    {t("passwordExtension.generate", undefined, "Generate")}
                  </button>
                </div>
                <div className="relative">
                  <Input
                    type={showFormPassword ? "text" : "password"}
                    value={formPassword}
                    onChange={(e) => setFormPassword(e.target.value)}
                    autoComplete="new-password"
                    spellCheck={false}
                    className="h-9 border-slate-800 bg-slate-950 pr-16 font-mono text-xs text-slate-100"
                    placeholder="••••••••"
                  />
                  <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => setShowFormPassword((v) => !v)}
                      className="rounded p-1 text-slate-500 transition hover:text-white"
                      aria-label={
                        showFormPassword
                          ? t("passwordExtension.hide", undefined, "Hide")
                          : t("passwordExtension.show", undefined, "Show")
                      }
                    >
                      {showFormPassword ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyWithFeedback("form", formPassword)}
                      className="rounded p-1 text-cyan-300 transition hover:text-white"
                      aria-label={t(
                        "passwords.copy",
                        undefined,
                        "Copy password",
                      )}
                    >
                      {copiedKey === "form" ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-[11px] text-slate-400">
                  {t(
                    "passwords.otpSecretLabel",
                    undefined,
                    "2FA secret (optional)",
                  )}
                </Label>
                <Input
                  value={formOtp}
                  onChange={(e) => setFormOtp(e.target.value)}
                  className="h-9 border-slate-800 bg-slate-950 font-mono text-xs text-slate-100"
                  placeholder={t(
                    "passwords.otpSecretPlaceholder",
                    undefined,
                    "JBSWY3DPEHPK3PXP",
                  )}
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  autoComplete="off"
                />
              </div>

              <Button
                type="submit"
                disabled={busy || !formPassword.trim()}
                className="h-9 w-full gap-1.5 bg-cyan-600 text-xs text-white hover:bg-cyan-500"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                {editingId
                  ? t("passwords.updateButton", undefined, "Update Password")
                  : t("passwords.saveButton", undefined, "Save Password")}
              </Button>
            </form>
          )}

          {stage === "vault" && view === "list" && (
            <div className="flex h-full flex-col">
              {/* Site + search */}
              <div className="space-y-2 border-b border-white/5 p-3">
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <Globe className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                    <Input
                      value={site}
                      onChange={(e) => handleSiteChange(e.target.value)}
                      placeholder={t(
                        "passwordExtension.sitePlaceholder",
                        undefined,
                        "Current site (e.g. github.com)",
                      )}
                      className="h-8 border-slate-800 bg-slate-950 pl-8 text-xs text-slate-100"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOnlyThisSite((v) => !v);
                      touch();
                    }}
                    disabled={!normalizeSite(site)}
                    className={cn(
                      "flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[10px] font-semibold transition",
                      onlyThisSite
                        ? "border-cyan-500/50 bg-cyan-500/20 text-cyan-200"
                        : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white",
                      !normalizeSite(site) && "opacity-40",
                    )}
                    title={t(
                      "passwordExtension.savedToThisSite",
                      undefined,
                      "Saved to this site",
                    )}
                    aria-label={t(
                      "passwordExtension.savedToThisSite",
                      undefined,
                      "Saved to this site",
                    )}
                    aria-pressed={onlyThisSite}
                  >
                    <ShieldCheck className="h-3 w-3" />
                    {t(
                      "passwordExtension.savedToThisSite",
                      undefined,
                      "Saved to this site",
                    )}
                    {siteEntryCount > 0 && (
                      <span className="rounded bg-black/30 px-1 tabular-nums">
                        {siteEntryCount}
                      </span>
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={t(
                        "passwords.searchPlaceholder",
                        undefined,
                        "Search by title or URL...",
                      )}
                      className="h-8 border-slate-800 bg-slate-950 pl-8 text-xs text-slate-100"
                      autoComplete="off"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={startQuickSave}
                    className="flex h-8 shrink-0 items-center gap-1 rounded-md bg-cyan-600 px-2.5 text-[10px] font-semibold text-white transition hover:bg-cyan-500"
                    title={t(
                      "passwordExtension.quickSave",
                      undefined,
                      "Quick save",
                    )}
                  >
                    <Plus className="h-3 w-3" />
                    {t("passwordExtension.save", undefined, "Save")}
                  </button>
                </div>
              </div>

              {/* List */}
              <div className="min-h-[120px] flex-1 overflow-y-auto p-2">
                {loading ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
                    {t(
                      "passwordExtension.loading",
                      undefined,
                      "Decrypting vault…",
                    )}
                  </div>
                ) : visibleEntries.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                    <KeyRound className="h-7 w-7 text-slate-600" />
                    <p className="text-xs text-slate-400">
                      {onlyThisSite && normalizeSite(site)
                        ? t(
                            "passwordExtension.noSiteEntries",
                            { site: normalizeSite(site) },
                            `Nothing saved for ${normalizeSite(site)} yet.`,
                          )
                        : entries.length === 0
                          ? t(
                              "passwordExtension.emptyVault",
                              undefined,
                              "Your vault is empty. Use Quick save to add your first login.",
                            )
                          : t(
                              "passwords.noResults",
                              undefined,
                              "No passwords match your search.",
                            )}
                    </p>
                    <Button
                      onClick={startQuickSave}
                      className="mt-1 h-8 gap-1.5 bg-cyan-600 text-[11px] text-white hover:bg-cyan-500"
                    >
                      <Plus className="h-3 w-3" />
                      {t(
                        "passwordExtension.quickSave",
                        undefined,
                        "Quick save",
                      )}
                    </Button>
                  </div>
                ) : (
                  <ul className="space-y-1.5">
                    {visibleEntries.map((entry) => {
                      const isRevealed = !!revealed[entry.id];
                      const masked = settings.maskSecrets && !isRevealed;
                      return (
                        <li
                          key={entry.id}
                          className="group rounded-xl border border-white/5 bg-white/[0.03] p-2.5 transition hover:border-cyan-500/30 hover:bg-white/[0.06]"
                        >
                          <div className="flex items-start gap-2">
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-black/30 text-cyan-400">
                              <KeyRound className="h-3.5 w-3.5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <p className="truncate text-xs font-semibold text-white">
                                  {entry.title ||
                                    normalizeSite(entry.url) ||
                                    t(
                                      "passwords.untitled",
                                      undefined,
                                      "Untitled Password",
                                    )}
                                </p>
                                {entry.otp_secret && (
                                  <span className="shrink-0 rounded border border-cyan-500/30 bg-cyan-500/10 px-1 text-[9px] font-semibold text-cyan-300">
                                    2FA
                                  </span>
                                )}
                              </div>
                              {entry.url && (
                                <p className="truncate text-[10px] text-slate-500">
                                  {normalizeSite(entry.url)}
                                </p>
                              )}

                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                <span
                                  className={cn(
                                    "max-w-[130px] truncate rounded border border-white/10 bg-black/40 px-1.5 py-0.5 font-mono text-[11px]",
                                    masked
                                      ? "text-slate-500"
                                      : "text-slate-200",
                                  )}
                                >
                                  {masked ? "••••••••" : entry.password}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevealed((prev) => ({
                                      ...prev,
                                      [entry.id]: !prev[entry.id],
                                    }))
                                  }
                                  className="rounded p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
                                  aria-label={
                                    isRevealed
                                      ? t(
                                          "passwordExtension.hide",
                                          undefined,
                                          "Hide",
                                        )
                                      : t(
                                          "passwordExtension.show",
                                          undefined,
                                          "Show",
                                        )
                                  }
                                >
                                  {isRevealed ? (
                                    <EyeOff className="h-3 w-3" />
                                  ) : (
                                    <Eye className="h-3 w-3" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyWithFeedback(
                                      `pw:${entry.id}`,
                                      entry.password,
                                    )
                                  }
                                  className="rounded p-1 text-cyan-300 transition hover:bg-cyan-500/20 hover:text-white"
                                  aria-label={t(
                                    "passwords.copy",
                                    undefined,
                                    "Copy password",
                                  )}
                                >
                                  {copiedKey === `pw:${entry.id}` ? (
                                    <Check className="h-3 w-3 text-emerald-400" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startEdit(entry)}
                                  className="rounded p-1 text-slate-500 opacity-0 transition hover:bg-white/10 hover:text-white group-hover:opacity-100"
                                  aria-label={t(
                                    "passwords.edit",
                                    undefined,
                                    "Edit",
                                  )}
                                >
                                  <RefreshCw className="h-3 w-3" />
                                </button>
                              </div>

                              {entry.otp_secret && (
                                <div className="mt-1.5">
                                  <ExtensionOtpCode
                                    secret={entry.otp_secret}
                                    masked={settings.maskSecrets && !isRevealed}
                                    onCopy={(code) =>
                                      copyWithFeedback(`otp:${entry.id}`, code)
                                    }
                                  />
                                </div>
                              )}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Footer */}
              <div className="flex items-center justify-between gap-2 border-t border-white/10 bg-black/20 px-3 py-2 text-[10px] text-slate-500">
                <span className="flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {settings.autoLockMinutes > 0
                    ? t(
                        "passwordExtension.autoLockFooter",
                        { count: settings.autoLockMinutes },
                        `Auto-locks in ${settings.autoLockMinutes} min idle`,
                      )
                    : t(
                        "passwordExtension.autoLockOff",
                        undefined,
                        "Auto-lock off",
                      )}
                </span>
                <span className="tabular-nums">
                  {t(
                    "passwordExtension.entryCount",
                    { count: visibleEntries.length },
                    `${visibleEntries.length} entries`,
                  )}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
