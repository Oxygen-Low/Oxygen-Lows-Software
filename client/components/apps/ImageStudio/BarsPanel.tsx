import React from "react";
import { BarType } from "./types";
import { useTranslation } from "@/contexts/LanguageContext";

interface BarsPanelProps {
  onAddBar: (barType: BarType) => void;
}

const PREVIEW_RADIUS = 18;
const PREVIEW_CIRCUMFERENCE = 2 * Math.PI * PREVIEW_RADIUS;

export const BarsPanel: React.FC<BarsPanelProps> = ({ onAddBar }) => {
  const { t } = useTranslation();

  const bars: {
    type: BarType;
    label: string;
    description: string;
  }[] = [
    {
      type: "circle",
      label: t("imageStudio.circleBar", undefined, "Circle Bar"),
      description: t(
        "imageStudio.circleBarDesc",
        undefined,
        "Circular outline that drains anticlockwise",
      ),
    },
  ];

  return (
    <div className="space-y-4 p-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {t(
          "imageStudio.progressBars",
          undefined,
          "Progress Bars & Gauges",
        )}
      </div>

      <div className="grid grid-cols-1 gap-2">
        {bars.map((bar) => (
          <button
            key={bar.type}
            onClick={() => onAddBar(bar.type)}
            className="flex items-center gap-3 p-3 rounded-xl border border-border bg-card/60 hover:bg-accent text-foreground hover:border-primary/60 transition-all hover:scale-[1.02] text-left group"
          >
            <div className="w-14 h-14 shrink-0 rounded-lg bg-background/60 flex items-center justify-center">
              <svg
                viewBox="0 0 48 48"
                className="w-11 h-11 text-muted-foreground/40 group-hover:text-cyan-400/50 transition-colors"
                aria-hidden="true"
              >
                <circle
                  cx="24"
                  cy="24"
                  r={PREVIEW_RADIUS}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="6"
                />
                <circle
                  cx="24"
                  cy="24"
                  r={PREVIEW_RADIUS}
                  fill="none"
                  stroke="#22d3ee"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={`${PREVIEW_CIRCUMFERENCE * 0.72} ${PREVIEW_CIRCUMFERENCE}`}
                  transform="rotate(-90 24 24)"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <span className="block text-xs font-medium">{bar.label}</span>
              <span className="block text-[11px] leading-snug text-muted-foreground mt-1">
                {bar.description}
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
};
