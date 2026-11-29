import { useCallback, useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { useTranslation } from "@/contexts/LanguageContext";
import { isDesktopHostAvailable } from "@/lib/desktopBridge";
import {
  PASSWORD_EXTENSION_CHANGE_EVENT,
  PASSWORD_EXTENSION_OPEN_EVENT,
  formatShortcutDisplay,
  getPasswordExtensionSettings,
  matchesShortcut,
  type PasswordExtensionSettings,
} from "@/lib/passwordExtension";
import { PasswordExtensionPanel } from "./PasswordExtensionPanel";

/**
 * Floating entry point for the Password Manager quick-access overlay.
 *
 * Rendered once by `Layout`, so it is reachable from every page in the desktop
 * client. It only exists while the feature is toggled on in the Password
 * Manager, and it listens on the user-configured shortcut.
 */
export function PasswordExtensionLauncher() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<PasswordExtensionSettings>(() =>
    getPasswordExtensionSettings(),
  );
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const sync = () => setSettings(getPasswordExtensionSettings());
    const openPanel = () => {
      if (getPasswordExtensionSettings().enabled) setOpen(true);
    };

    window.addEventListener(PASSWORD_EXTENSION_CHANGE_EVENT, sync);
    window.addEventListener(PASSWORD_EXTENSION_OPEN_EVENT, openPanel);
    return () => {
      window.removeEventListener(PASSWORD_EXTENSION_CHANGE_EVENT, sync);
      window.removeEventListener(PASSWORD_EXTENSION_OPEN_EVENT, openPanel);
    };
  }, []);

  useEffect(() => {
    if (!settings.enabled) setOpen(false);
  }, [settings.enabled]);

  useEffect(() => {
    if (!settings.enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!matchesShortcut(event, settings.shortcut)) return;
      event.preventDefault();
      setOpen((prev) => !prev);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settings.enabled, settings.shortcut]);

  const close = useCallback(() => setOpen(false), []);

  if (!settings.enabled || !isDesktopHostAvailable()) return null;

  const shortcutLabel = formatShortcutDisplay(settings.shortcut);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={t(
          "passwordExtension.launcherLabel",
          undefined,
          "Open Password Manager overlay",
        )}
        title={t(
          "passwordExtension.launcherTitle",
          { shortcut: shortcutLabel },
          `Password Manager (${shortcutLabel})`,
        )}
        className="fixed bottom-5 right-5 z-[70] flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-500/30 bg-slate-900/90 text-cyan-400 shadow-lg shadow-black/50 backdrop-blur-md transition hover:scale-105 hover:border-cyan-400/60 hover:text-cyan-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/60"
        data-testid="password-extension-launcher"
      >
        <KeyRound className="h-5 w-5" />
      </button>

      {open && <PasswordExtensionPanel onClose={close} />}
    </>
  );
}

export default PasswordExtensionLauncher;
