import { useCallback, useEffect, useState } from "react";
import { KeyRound, Monitor, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useTranslation } from "@/contexts/LanguageContext";
import { toast } from "sonner";
import { isDesktopHostAvailable } from "@/lib/desktopBridge";
import {
  PASSWORD_EXTENSION_CHANGE_EVENT,
  formatShortcutDisplay,
  getPasswordExtensionSettings,
  openPasswordExtensionPanel,
  savePasswordExtensionSettings,
  type PasswordExtensionSettings,
} from "@/lib/passwordExtension";
import { ShortcutRecorder } from "./ShortcutRecorder";

/**
 * Toggle + shortcut settings for the desktop quick-access overlay.
 * Lives inside the Password Manager app, which is the feature's home.
 */
export function PasswordExtensionCard() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<PasswordExtensionSettings>(() =>
    getPasswordExtensionSettings(),
  );
  const desktopAvailable = isDesktopHostAvailable();

  useEffect(() => {
    const sync = () => setSettings(getPasswordExtensionSettings());
    window.addEventListener(PASSWORD_EXTENSION_CHANGE_EVENT, sync);
    return () =>
      window.removeEventListener(PASSWORD_EXTENSION_CHANGE_EVENT, sync);
  }, []);

  const update = useCallback((patch: Partial<PasswordExtensionSettings>) => {
    setSettings(savePasswordExtensionSettings(patch));
  }, []);

  const handleToggle = useCallback(() => {
    const next = !settings.enabled;
    if (next && !desktopAvailable) {
      toast.error(
        t(
          "passwordExtension.desktopOnlyToast",
          undefined,
          "The overlay only runs inside the desktop app.",
        ),
      );
      return;
    }
    update({ enabled: next });
    toast.success(
      next
        ? t(
            "passwordExtension.enabledToast",
            undefined,
            "Quick access overlay enabled",
          )
        : t(
            "passwordExtension.disabledToast",
            undefined,
            "Quick access overlay disabled",
          ),
    );
  }, [desktopAvailable, settings.enabled, t, update]);

  const handleShortcutChange = useCallback(
    (shortcut: string) => {
      update({ shortcut });
      toast.success(
        t(
          "passwordExtension.shortcutUpdatedToast",
          undefined,
          "Shortcut updated",
        ),
      );
    },
    [t, update],
  );

  const shortcutLabel = formatShortcutDisplay(settings.shortcut);

  return (
    <div
      className="mb-4 rounded-xl border border-cyan-500/20 bg-gradient-to-br from-cyan-500/10 to-slate-900/40 p-3.5"
      data-testid="password-extension-card"
    >
      <div className="flex items-start gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
          <KeyRound className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-xs font-semibold text-white">
              {t(
                "passwordExtension.cardTitle",
                undefined,
                "Quick Access Overlay",
              )}
            </h3>
            <Badge
              variant="outline"
              className="border-white/15 bg-white/5 px-1.5 py-0 text-[10px] text-slate-300"
            >
              <Monitor className="mr-0.5 h-2.5 w-2.5" />
              {t("apps.desktopOnly", undefined, "Desktop only")}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
            {t(
              "passwordExtension.cardDesc",
              undefined,
              "Open your vault from anywhere in the desktop app. Copy passwords and 2FA codes without leaving the page.",
            )}
          </p>

          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/20 px-2.5 py-2">
            <span className="text-[11px] font-medium text-slate-200">
              {t("passwordExtension.enableToggle", undefined, "Enable overlay")}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={settings.enabled}
              aria-label={t(
                "passwordExtension.enableToggle",
                undefined,
                "Enable overlay",
              )}
              onClick={handleToggle}
              data-testid="password-extension-toggle"
              className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${
                settings.enabled
                  ? "border-cyan-400/60 bg-cyan-500"
                  : "border-white/20 bg-slate-700"
              }`}
            >
              <span
                className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-all ${
                  settings.enabled ? "left-[18px]" : "left-0.5"
                }`}
              />
            </button>
          </div>

          {settings.enabled && (
            <div className="mt-2.5 space-y-2">
              <div>
                <span className="text-[10px] uppercase tracking-wider text-slate-500">
                  {t("passwordExtension.shortcut", undefined, "Shortcut")}
                </span>
                <div className="mt-1">
                  <ShortcutRecorder
                    value={settings.shortcut}
                    onChange={handleShortcutChange}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={openPasswordExtensionPanel}
                className="flex items-center gap-1 text-[11px] font-medium text-cyan-400 transition hover:text-cyan-300"
              >
                <ExternalLink className="h-3 w-3" />
                {t("passwordExtension.openNow", undefined, "Open now")}
              </button>
            </div>
          )}

          {!settings.enabled && desktopAvailable && (
            <p className="mt-2 text-[10px] text-slate-500">
              {t(
                "passwordExtension.enableHint",
                { shortcut: shortcutLabel },
                `Turn on to open the overlay with ${shortcutLabel}.`,
              )}
            </p>
          )}

          {!desktopAvailable && (
            <p className="mt-2 text-[10px] text-slate-500">
              {t(
                "passwordExtension.desktopOnlyHint",
                undefined,
                "Available in the desktop app",
              )}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export default PasswordExtensionCard;
