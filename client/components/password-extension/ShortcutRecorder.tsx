import { useEffect, useState } from "react";
import { useTranslation } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import {
  formatShortcutDisplay,
  shortcutFromKeyboardEvent,
} from "@/lib/passwordExtension";

export interface ShortcutRecorderProps {
  value: string;
  onChange: (shortcut: string) => void;
  disabled?: boolean;
}

/**
 * Captures a keyboard shortcut. Click "Change", press the combo, done.
 * Escape cancels and combinations without a modifier are rejected.
 */
export function ShortcutRecorder({
  value,
  onChange,
  disabled = false,
}: ShortcutRecorderProps) {
  const { t } = useTranslation();
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!recording) return;

    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();

      if (event.key === "Escape") {
        setRecording(false);
        setError(false);
        return;
      }

      const next = shortcutFromKeyboardEvent(event);
      if (!next) {
        setError(true);
        return;
      }

      onChange(next);
      setRecording(false);
      setError(false);
    };

    // Capture phase so recording never triggers the overlay's own hotkey.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recording, onChange]);

  useEffect(() => {
    if (disabled) setRecording(false);
  }, [disabled]);

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        <kbd
          className={cn(
            "rounded-md border px-2 py-1 font-mono text-[11px] tracking-wide",
            recording
              ? "animate-pulse border-cyan-500/60 bg-cyan-500/10 text-cyan-200"
              : "border-white/15 bg-black/30 text-slate-200",
          )}
        >
          {recording ? "…" : formatShortcutDisplay(value)}
        </kbd>
        <button
          type="button"
          onClick={() => {
            setRecording((prev) => !prev);
            setError(false);
          }}
          disabled={disabled}
          className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
        >
          {recording
            ? t("passwordExtension.shortcutRecording", undefined, "Press keys…")
            : t("passwordExtension.shortcutChange", undefined, "Change")}
        </button>
      </div>
      {error && (
        <p className="text-[10px] leading-tight text-rose-300">
          {t(
            "passwordExtension.shortcutHint",
            undefined,
            "Use at least one modifier (Ctrl, Alt or Shift).",
          )}
        </p>
      )}
    </div>
  );
}

export default ShortcutRecorder;
