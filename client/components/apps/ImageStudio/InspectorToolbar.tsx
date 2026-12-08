import React, { useState } from "react";
import {
  SlidersHorizontal,
  FlipHorizontal,
  FlipVertical,
  Lock,
  Unlock,
  Copy,
  Trash2,
  BringToFront,
  SendToBack,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Bold,
  Italic,
  Underline,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Type,
  Palette,
  Sparkles,
  Crop,
  Layers,
  LayoutGrid,
  SunMedium,
  Gauge,
  Droplets,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  CanvasLayer,
  ImageLayer,
  TextLayer,
  ShapeLayer,
  BarLayer,
  DEFAULT_FILTERS,
  DEFAULT_TINT_COLOR,
  DEFAULT_TINT_STRENGTH,
  SYSTEM_FONTS,
  CustomFont,
  LayerAlignment,
  ImageFilters,
} from "./types";
import { parseColorToRgb } from "./canvasUtils";
import { useTranslation } from "@/contexts/LanguageContext";

function interpolateColors(color1: string, color2: string, steps: number): string[] {
  if (steps <= 0) return [];
  if (steps === 1) return [color1];
  const c1 = parseColorToRgb(color1);
  const c2 = parseColorToRgb(color2);
  const results: string[] = [];
  for (let i = 0; i < steps; i++) {
    const factor = i / (steps - 1);
    const r = Math.round(c1.r + (c2.r - c1.r) * factor);
    const g = Math.round(c1.g + (c2.g - c1.g) * factor);
    const b = Math.round(c1.b + (c2.b - c1.b) * factor);
    results.push(`#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`);
  }
  return results;
}

function hslToHex(h: number, s: number, l: number): string {
  l /= 100;
  const a = (s * Math.min(l, 1 - l)) / 100;
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function generateRainbowColors(steps: number): string[] {
  if (steps <= 0) return [];
  const results: string[] = [];
  for (let i = 0; i < steps; i++) {
    const hue = Math.round((i / Math.max(1, steps)) * 360);
    results.push(hslToHex(hue, 90, 55));
  }
  return results;
}

export interface CharacterColorsPopoverProps {
  textLayer: TextLayer;
  onUpdateLayer: (id: string, updates: Partial<CanvasLayer>) => void;
}

export const CharacterColorsPopover: React.FC<CharacterColorsPopoverProps> = ({
  textLayer,
  onUpdateLayer,
}) => {
  const { t } = useTranslation();
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [lastClickedIndex, setLastClickedIndex] = useState<number | null>(null);
  const [currentColor, setCurrentColor] = useState<string>("#38bdf8");
  const [gradientStart, setGradientStart] = useState<string>("#38bdf8");
  const [gradientEnd, setGradientEnd] = useState<string>("#ec4899");

  const text = textLayer.text || "";
  const charColors = textLayer.charColors || {};
  const hasCustomColors = Object.keys(charColors).length > 0;

  const characters = Array.from(text);

  const toggleSelect = (index: number, e: React.MouseEvent) => {
    if (e.shiftKey && lastClickedIndex !== null) {
      const start = Math.min(lastClickedIndex, index);
      const end = Math.max(lastClickedIndex, index);
      const range: number[] = [];
      for (let i = start; i <= end; i++) {
        range.push(i);
      }
      setSelectedIndices(Array.from(new Set([...selectedIndices, ...range])));
    } else if (e.ctrlKey || e.metaKey) {
      if (selectedIndices.includes(index)) {
        setSelectedIndices(selectedIndices.filter((i) => i !== index));
      } else {
        setSelectedIndices([...selectedIndices, index]);
      }
    } else {
      if (selectedIndices.length === 1 && selectedIndices[0] === index) {
        setSelectedIndices([]);
      } else {
        setSelectedIndices([index]);
      }
    }
    setLastClickedIndex(index);
    if (charColors[index]) {
      setCurrentColor(charColors[index]);
    } else {
      setCurrentColor(textLayer.color || "#ffffff");
    }
  };

  const handleSelectAll = () => {
    setSelectedIndices(characters.map((_, i) => i));
  };

  const handleDeselectAll = () => {
    setSelectedIndices([]);
  };

  const handleApplyColor = (colorToApply: string) => {
    setCurrentColor(colorToApply);
    const targetIndices =
      selectedIndices.length > 0 ? selectedIndices : characters.map((_, i) => i);
    const nextCharColors = { ...charColors };
    targetIndices.forEach((idx) => {
      nextCharColors[idx] = colorToApply;
    });
    onUpdateLayer(textLayer.id, { charColors: nextCharColors });
  };

  const handleApplyGradient = () => {
    const targetIndices =
      selectedIndices.length > 0 ? selectedIndices : characters.map((_, i) => i);
    const sorted = [...targetIndices].sort((a, b) => a - b);
    const colors = interpolateColors(gradientStart, gradientEnd, sorted.length);
    const nextCharColors = { ...charColors };
    sorted.forEach((charIdx, i) => {
      nextCharColors[charIdx] = colors[i];
    });
    onUpdateLayer(textLayer.id, { charColors: nextCharColors });
  };

  const handleApplyRainbow = () => {
    const targetIndices =
      selectedIndices.length > 0 ? selectedIndices : characters.map((_, i) => i);
    const sorted = [...targetIndices].sort((a, b) => a - b);
    const colors = generateRainbowColors(sorted.length);
    const nextCharColors = { ...charColors };
    sorted.forEach((charIdx, i) => {
      nextCharColors[charIdx] = colors[i];
    });
    onUpdateLayer(textLayer.id, { charColors: nextCharColors });
  };

  const handleResetColors = () => {
    onUpdateLayer(textLayer.id, { charColors: {} });
    setSelectedIndices([]);
  };

  const swatches = [
    "#ffffff",
    "#f87171",
    "#fb923c",
    "#facc15",
    "#4ade80",
    "#34d399",
    "#22d3ee",
    "#38bdf8",
    "#818cf8",
    "#a855f7",
    "#ec4899",
    "#f43f5e",
    "#94a3b8",
    "#000000",
  ];

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={`h-8 gap-1.5 text-xs border-border bg-background ${
            hasCustomColors ? "border-cyan-500/60 text-cyan-400 bg-cyan-950/20" : ""
          }`}
          title={t("imageStudio.colorCharacters", undefined, "Color Specific Characters")}
        >
          <Palette className="w-3.5 h-3.5 text-cyan-400" />
          <span>{t("imageStudio.colorCharacters", undefined, "Color Characters")}</span>
          {hasCustomColors && (
            <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-cyan-500/20 text-[10px] text-cyan-400 font-mono">
              {Object.keys(charColors).length}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 sm:w-96 p-3 bg-popover border-border space-y-3 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-border pb-2">
          <div>
            <div className="text-xs font-semibold text-foreground">
              {t("imageStudio.characterColors", undefined, "Character Colors")}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {selectedIndices.length > 0
                ? t("imageStudio.selectedCount", { count: selectedIndices.length }, `${selectedIndices.length} selected`)
                : t("imageStudio.selectCharactersToColor", undefined, "Click to select characters")}
            </div>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleSelectAll}
              className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
            >
              {t("imageStudio.selectAll", undefined, "All")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleDeselectAll}
              className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
            >
              {t("imageStudio.deselectAll", undefined, "None")}
            </Button>
            {hasCustomColors && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleResetColors}
                className="h-6 px-1.5 text-[11px] text-rose-400 hover:text-rose-300 hover:bg-rose-500/10"
              >
                <RotateCcw className="w-3 h-3 mr-1" />
                {t("imageStudio.clearCharColors", undefined, "Reset")}
              </Button>
            )}
          </div>
        </div>

        {/* Character Grid */}
        <div className="p-2 rounded-lg bg-card/60 border border-border max-h-48 overflow-y-auto">
          <div className="flex flex-wrap gap-1 items-center">
            {characters.map((char, idx) => {
              if (char === "\n") {
                return (
                  <div key={idx} className="w-full flex items-center gap-1 my-0.5 text-[10px] text-muted-foreground/60 select-none">
                    <span className="h-[1px] flex-1 bg-border/50" />
                    <span>↵</span>
                    <span className="h-[1px] flex-1 bg-border/50" />
                  </div>
                );
              }

              const isSelected = selectedIndices.includes(idx);
              const charColor = charColors[idx] || textLayer.color || "#ffffff";
              const isSpace = char === " ";

              return (
                <button
                  key={idx}
                  onClick={(e) => toggleSelect(idx, e)}
                  className={`min-w-[24px] h-7 px-1.5 rounded flex items-center justify-center font-mono text-xs font-semibold transition-all select-none ${
                    isSelected
                      ? "ring-2 ring-cyan-400 bg-cyan-950/60 border border-cyan-400"
                      : "bg-background/80 hover:bg-accent border border-border/60 hover:border-border"
                  }`}
                  style={{
                    color: charColor,
                    fontFamily: textLayer.fontFamily || "monospace",
                  }}
                  title={`Character #${idx + 1}: '${char}' (${charColor})`}
                >
                  {isSpace ? <span className="opacity-40 text-[10px]">␣</span> : char}
                </button>
              );
            })}
          </div>
        </div>

        {/* Color Palette & Custom Picker */}
        <div className="space-y-2 pt-1 border-t border-border">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-muted-foreground">
              {selectedIndices.length > 0
                ? t("imageStudio.applyColorToSelected", undefined, "Apply Color to Selected")
                : t("imageStudio.applyColorToSelected", undefined, "Apply Color")}
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                value={currentColor}
                onChange={(e) => handleApplyColor(e.target.value)}
                className="w-6 h-6 rounded border border-border cursor-pointer bg-transparent"
              />
              <Input
                value={currentColor}
                onChange={(e) => handleApplyColor(e.target.value)}
                className="h-6 w-20 text-[11px] font-mono bg-background px-1 text-center"
              />
            </div>
          </div>

          {/* Quick Swatches */}
          <div className="grid grid-cols-7 gap-1">
            {swatches.map((color) => (
              <button
                key={color}
                onClick={() => handleApplyColor(color)}
                className="h-6 rounded border border-border/80 hover:scale-110 hover:border-white transition-all shadow-sm"
                style={{ backgroundColor: color }}
                title={color}
              />
            ))}
          </div>
        </div>

        {/* Gradients & Rainbow */}
        <div className="space-y-2 pt-2 border-t border-border">
          <div className="text-[11px] font-medium text-muted-foreground">
            {t("imageStudio.gradientAcrossText", undefined, "Gradient Across Text")}
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1">
              <span className="text-[10px] text-muted-foreground">{t("imageStudio.gradientStart", undefined, "Start")}:</span>
              <input
                type="color"
                value={gradientStart}
                onChange={(e) => setGradientStart(e.target.value)}
                className="w-5 h-5 rounded border border-border cursor-pointer bg-transparent"
              />
            </div>
            <div className="flex items-center gap-1">
              <span className="text-[10px] text-muted-foreground">{t("imageStudio.gradientEnd", undefined, "End")}:</span>
              <input
                type="color"
                value={gradientEnd}
                onChange={(e) => setGradientEnd(e.target.value)}
                className="w-5 h-5 rounded border border-border cursor-pointer bg-transparent"
              />
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleApplyGradient}
              className="ml-auto h-7 text-xs border-border bg-background hover:bg-accent"
            >
              {t("imageStudio.applyGradient", undefined, "Apply Gradient")}
            </Button>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <Button
              variant="outline"
              size="sm"
              onClick={handleApplyRainbow}
              className="w-full h-7 text-xs border-border bg-gradient-to-r from-red-500/20 via-yellow-500/20 via-green-500/20 via-blue-500/20 to-purple-500/20 hover:opacity-90 font-medium"
            >
              🌈 {t("imageStudio.rainbow", undefined, "Rainbow Effect")}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
};

interface InspectorToolbarProps {
  layer: CanvasLayer | null;
  customFonts: CustomFont[];
  onUpdateLayer: (id: string, updates: Partial<CanvasLayer>) => void;
  onBringForward: (id: string) => void;
  onSendBackward: (id: string) => void;
  onBringToFront: (id: string) => void;
  onSendToBack: (id: string) => void;
  onDuplicateLayer: (id: string) => void;
  onDeleteLayer: (id: string) => void;
  onAlignLayer?: (id: string, alignment: LayerAlignment) => void;
  onOpenCrop?: (layer: ImageLayer) => void;
}

const FILTER_PRESETS: { name: string; filters: ImageFilters }[] = [
  {
    name: "Normal",
    filters: { ...DEFAULT_FILTERS },
  },
  {
    name: "B&W",
    filters: { ...DEFAULT_FILTERS, grayscale: 100, contrast: 110 },
  },
  {
    name: "Vintage",
    filters: {
      ...DEFAULT_FILTERS,
      sepia: 60,
      contrast: 115,
      brightness: 95,
      saturation: 85,
    },
  },
  {
    name: "Cyberpunk",
    filters: {
      ...DEFAULT_FILTERS,
      contrast: 135,
      saturation: 160,
      invert: 10,
    },
  },
  {
    name: "Noir",
    filters: {
      ...DEFAULT_FILTERS,
      grayscale: 100,
      contrast: 160,
      brightness: 90,
    },
  },
  {
    name: "Warm",
    filters: {
      ...DEFAULT_FILTERS,
      sepia: 30,
      saturation: 125,
      brightness: 105,
    },
  },
  {
    name: "Cool",
    filters: {
      ...DEFAULT_FILTERS,
      contrast: 110,
      saturation: 90,
      brightness: 98,
    },
  },
];

const TINT_SWATCHES = [
  "#f43f5e",
  "#f97316",
  "#facc15",
  "#22c55e",
  "#14b8a6",
  "#22d3ee",
  "#38bdf8",
  "#3b82f6",
  "#6366f1",
  "#a855f7",
  "#ec4899",
  "#ffffff",
  "#94a3b8",
  "#000000",
];

export const InspectorToolbar: React.FC<InspectorToolbarProps> = ({
  layer,
  customFonts,
  onUpdateLayer,
  onBringForward,
  onSendBackward,
  onBringToFront,
  onSendToBack,
  onDuplicateLayer,
  onDeleteLayer,
  onAlignLayer,
  onOpenCrop,
}) => {
  const { t } = useTranslation();

  if (!layer) {
    return null;
  }

  const isImage = layer.type === "image";
  const isText = layer.type === "text";
  const isShape = layer.type === "shape";
  const isBar = layer.type === "bar";

  const imgLayer = isImage ? (layer as ImageLayer) : null;
  const textLayer = isText ? (layer as TextLayer) : null;
  const shapeLayer = isShape ? (layer as ShapeLayer) : null;
  const barLayer = isBar ? (layer as BarLayer) : null;

  const tintStrength = imgLayer
    ? Math.max(0, Math.min(100, imgLayer.tintStrength ?? 0))
    : 0;
  const tintColor = imgLayer?.tintColor || DEFAULT_TINT_COLOR;
  const hasTint = Boolean(imgLayer?.tintColor) && tintStrength > 0;
  const hasTintConfig = Boolean(imgLayer?.tintColor) || tintStrength > 0;

  const applyTintColor = (color: string) => {
    if (!imgLayer) return;
    onUpdateLayer(imgLayer.id, {
      tintColor: color,
      tintStrength: tintStrength > 0 ? tintStrength : DEFAULT_TINT_STRENGTH,
    });
  };

  const removeTint = () => {
    if (!imgLayer) return;
    onUpdateLayer(imgLayer.id, { tintColor: undefined, tintStrength: 0 });
  };

  return (
    <div className="h-12 border-b border-border bg-card/95 backdrop-blur px-3 flex items-center justify-between gap-2 overflow-x-auto text-xs shrink-0 z-20">
      {/* Left side: Type-specific controls */}
      <div className="flex items-center gap-2">
        {/* TEXT SPECIFIC CONTROLS */}
        {isText && textLayer && (
          <div className="flex items-center gap-1.5">
            {/* Font Family */}
            <Select
              value={textLayer.fontFamily}
              onValueChange={(val) =>
                onUpdateLayer(textLayer.id, { fontFamily: val })
              }
            >
              <SelectTrigger className="h-8 w-32 sm:w-40 text-xs bg-background">
                <SelectValue placeholder="Font" />
              </SelectTrigger>
              <SelectContent className="bg-popover border-border max-h-56">
                {customFonts.length > 0 && (
                  <>
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {t("imageStudio.customFonts", undefined, "Custom Fonts")}
                    </div>
                    {customFonts.map((cf) => (
                      <SelectItem key={cf.name} value={cf.name}>
                        <span style={{ fontFamily: cf.name }}>{cf.name}</span>
                      </SelectItem>
                    ))}
                  </>
                )}
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {t("imageStudio.standardFonts", undefined, "Standard Fonts")}
                </div>
                {SYSTEM_FONTS.map((f) => (
                  <SelectItem key={f.name} value={f.name}>
                    <span style={{ fontFamily: f.font }}>{f.name}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Font Size */}
            <Input
              type="number"
              value={textLayer.fontSize}
              onChange={(e) => {
                const s = parseInt(e.target.value, 10);
                if (!isNaN(s) && s > 4) {
                  onUpdateLayer(textLayer.id, { fontSize: s });
                }
              }}
              className="h-8 w-16 text-xs bg-background"
            />

            {/* Color */}
            <div className="flex items-center gap-1">
              <input
                type="color"
                value={textLayer.color}
                onChange={(e) =>
                  onUpdateLayer(textLayer.id, { color: e.target.value })
                }
                className="w-7 h-7 rounded border border-border cursor-pointer bg-transparent"
                title={t("imageStudio.textColor", undefined, "Text Color")}
              />
            </div>

            {/* Per-Character Colors */}
            <CharacterColorsPopover
              textLayer={textLayer}
              onUpdateLayer={onUpdateLayer}
            />

            {/* Bold / Italic / Underline */}
            <div className="flex items-center gap-0.5 border border-border rounded p-0.5 bg-background/50">
              <Button
                variant="ghost"
                size="icon"
                onClick={() =>
                  onUpdateLayer(textLayer.id, {
                    fontWeight:
                      textLayer.fontWeight === "bold" ? "normal" : "bold",
                  })
                }
                title={t("imageStudio.bold", undefined, "Bold")}
                className={`h-7 w-7 ${
                  textLayer.fontWeight === "bold"
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Bold className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() =>
                  onUpdateLayer(textLayer.id, {
                    fontStyle:
                      textLayer.fontStyle === "italic" ? "normal" : "italic",
                  })
                }
                title={t("imageStudio.italic", undefined, "Italic")}
                className={`h-7 w-7 ${
                  textLayer.fontStyle === "italic"
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Italic className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() =>
                  onUpdateLayer(textLayer.id, {
                    underline: !textLayer.underline,
                  })
                }
                title={t("imageStudio.underline", undefined, "Underline")}
                className={`h-7 w-7 ${
                  textLayer.underline
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Underline className="w-3.5 h-3.5" />
              </Button>
            </div>

            {/* Alignment */}
            <div className="flex items-center gap-0.5 border border-border rounded p-0.5 bg-background/50">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => onUpdateLayer(textLayer.id, { textAlign: "left" })}
                className={`h-7 w-7 ${
                  textLayer.textAlign === "left"
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <AlignLeft className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() =>
                  onUpdateLayer(textLayer.id, { textAlign: "center" })
                }
                className={`h-7 w-7 ${
                  textLayer.textAlign === "center"
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <AlignCenter className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() =>
                  onUpdateLayer(textLayer.id, { textAlign: "right" })
                }
                className={`h-7 w-7 ${
                  textLayer.textAlign === "right"
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <AlignRight className="w-3.5 h-3.5" />
              </Button>
            </div>

            {/* Typography & Effects Popover */}
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1 text-xs border-border bg-background"
                >
                  <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
                  <span>{t("imageStudio.textEffects", undefined, "Effects")}</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-72 p-3 bg-popover border-border space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t("imageStudio.typography", undefined, "Typography & Effects")}
                </div>

                {/* Line Height */}
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>{t("imageStudio.lineHeight", undefined, "Line Height")}</span>
                    <span>{textLayer.lineHeight ?? 1.2}</span>
                  </div>
                  <Slider
                    value={[(textLayer.lineHeight ?? 1.2) * 10]}
                    min={8}
                    max={25}
                    step={1}
                    onValueChange={([val]) =>
                      onUpdateLayer(textLayer.id, { lineHeight: val / 10 })
                    }
                  />
                </div>

                {/* Letter Spacing */}
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>{t("imageStudio.letterSpacing", undefined, "Letter Spacing")}</span>
                    <span>{textLayer.letterSpacing ?? 0}px</span>
                  </div>
                  <Slider
                    value={[textLayer.letterSpacing ?? 0]}
                    min={-2}
                    max={20}
                    step={1}
                    onValueChange={([val]) =>
                      onUpdateLayer(textLayer.id, { letterSpacing: val })
                    }
                  />
                </div>

                {/* Stroke / Outline */}
                <div className="pt-2 border-t border-border space-y-2">
                  <Label className="text-xs text-muted-foreground">
                    {t("imageStudio.textOutline", undefined, "Text Outline")}
                  </Label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={textLayer.strokeColor || "#000000"}
                      onChange={(e) =>
                        onUpdateLayer(textLayer.id, { strokeColor: e.target.value })
                      }
                      className="w-7 h-7 rounded border border-border cursor-pointer bg-transparent"
                    />
                    <Input
                      type="number"
                      value={textLayer.strokeWidth || 0}
                      min={0}
                      max={20}
                      onChange={(e) => {
                        const sw = parseInt(e.target.value, 10);
                        onUpdateLayer(textLayer.id, {
                          strokeWidth: isNaN(sw) ? 0 : sw,
                        });
                      }}
                      className="h-8 w-16 text-xs bg-background"
                      placeholder="px"
                    />
                    <span className="text-[11px] text-muted-foreground">px</span>
                  </div>
                </div>

                {/* Shadow */}
                <div className="pt-2 border-t border-border space-y-2">
                  <Label className="text-xs text-muted-foreground">
                    {t("imageStudio.textShadow", undefined, "Text Shadow")}
                  </Label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={
                        textLayer.shadowColor && textLayer.shadowColor.startsWith("#")
                          ? textLayer.shadowColor
                          : "#000000"
                      }
                      onChange={(e) =>
                        onUpdateLayer(textLayer.id, { shadowColor: e.target.value })
                      }
                      className="w-7 h-7 rounded border border-border cursor-pointer bg-transparent"
                    />
                    <div className="flex-1 space-y-1">
                      <div className="flex justify-between text-[11px] text-muted-foreground">
                        <span>{t("imageStudio.blur", undefined, "Blur")}</span>
                        <span>{textLayer.shadowBlur || 0}px</span>
                      </div>
                      <Slider
                        value={[textLayer.shadowBlur || 0]}
                        min={0}
                        max={40}
                        step={1}
                        onValueChange={([val]) =>
                          onUpdateLayer(textLayer.id, { shadowBlur: val })
                        }
                      />
                    </div>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        )}

        {/* IMAGE SPECIFIC CONTROLS */}
        {isImage && imgLayer && (
          <div className="flex items-center gap-1.5">
            {/* Filters Popover */}
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 text-xs border-border bg-background"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
                  <span>{t("imageStudio.filters", undefined, "Image Filters")}</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-72 p-3 bg-popover border-border space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {t("imageStudio.filters", undefined, "Adjustments")}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      onUpdateLayer(imgLayer.id, {
                        filters: { ...DEFAULT_FILTERS },
                      })
                    }
                    className="h-6 text-[11px] gap-1 hover:bg-accent text-muted-foreground hover:text-foreground"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {t("imageStudio.reset", undefined, "Reset")}
                  </Button>
                </div>

                {/* Filter Style Presets */}
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    {t("imageStudio.stylePresets", undefined, "Presets")}
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {FILTER_PRESETS.map((p) => (
                      <button
                        key={p.name}
                        onClick={() =>
                          onUpdateLayer(imgLayer.id, { filters: { ...p.filters } })
                        }
                        className="py-1 px-1 rounded border border-border bg-card/60 hover:bg-accent text-[10px] text-center font-medium truncate"
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Sliders */}
                <div className="space-y-2 text-xs pt-1 border-t border-border">
                  <div>
                    <div className="flex justify-between text-muted-foreground mb-1">
                      <span>{t("imageStudio.brightness", undefined, "Brightness")}</span>
                      <span>{imgLayer.filters.brightness}%</span>
                    </div>
                    <Slider
                      value={[imgLayer.filters.brightness]}
                      min={0}
                      max={200}
                      step={1}
                      onValueChange={([val]) =>
                        onUpdateLayer(imgLayer.id, {
                          filters: { ...imgLayer.filters, brightness: val },
                        })
                      }
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-muted-foreground mb-1">
                      <span>{t("imageStudio.contrast", undefined, "Contrast")}</span>
                      <span>{imgLayer.filters.contrast}%</span>
                    </div>
                    <Slider
                      value={[imgLayer.filters.contrast]}
                      min={0}
                      max={200}
                      step={1}
                      onValueChange={([val]) =>
                        onUpdateLayer(imgLayer.id, {
                          filters: { ...imgLayer.filters, contrast: val },
                        })
                      }
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-muted-foreground mb-1">
                      <span>{t("imageStudio.saturation", undefined, "Saturation")}</span>
                      <span>{imgLayer.filters.saturation}%</span>
                    </div>
                    <Slider
                      value={[imgLayer.filters.saturation]}
                      min={0}
                      max={200}
                      step={1}
                      onValueChange={([val]) =>
                        onUpdateLayer(imgLayer.id, {
                          filters: { ...imgLayer.filters, saturation: val },
                        })
                      }
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-muted-foreground mb-1">
                      <span>{t("imageStudio.blur", undefined, "Blur")}</span>
                      <span>{imgLayer.filters.blur}px</span>
                    </div>
                    <Slider
                      value={[imgLayer.filters.blur]}
                      min={0}
                      max={30}
                      step={1}
                      onValueChange={([val]) =>
                        onUpdateLayer(imgLayer.id, {
                          filters: { ...imgLayer.filters, blur: val },
                        })
                      }
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-muted-foreground mb-1">
                      <span>{t("imageStudio.grayscale", undefined, "Grayscale")}</span>
                      <span>{imgLayer.filters.grayscale}%</span>
                    </div>
                    <Slider
                      value={[imgLayer.filters.grayscale]}
                      min={0}
                      max={100}
                      step={1}
                      onValueChange={([val]) =>
                        onUpdateLayer(imgLayer.id, {
                          filters: { ...imgLayer.filters, grayscale: val },
                        })
                      }
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-muted-foreground mb-1">
                      <span>{t("imageStudio.sepia", undefined, "Sepia")}</span>
                      <span>{imgLayer.filters.sepia ?? 0}%</span>
                    </div>
                    <Slider
                      value={[imgLayer.filters.sepia ?? 0]}
                      min={0}
                      max={100}
                      step={1}
                      onValueChange={([val]) =>
                        onUpdateLayer(imgLayer.id, {
                          filters: { ...imgLayer.filters, sepia: val },
                        })
                      }
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-muted-foreground mb-1">
                      <span>{t("imageStudio.invert", undefined, "Invert")}</span>
                      <span>{imgLayer.filters.invert ?? 0}%</span>
                    </div>
                    <Slider
                      value={[imgLayer.filters.invert ?? 0]}
                      min={0}
                      max={100}
                      step={1}
                      onValueChange={([val]) =>
                        onUpdateLayer(imgLayer.id, {
                          filters: { ...imgLayer.filters, invert: val },
                        })
                      }
                    />
                  </div>
                </div>
              </PopoverContent>
            </Popover>

            {/* Tint Popover */}
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className={`h-8 gap-1.5 text-xs border-border bg-background ${
                    hasTint ? "border-cyan-500/60 text-cyan-400 bg-cyan-950/20" : ""
                  }`}
                  title={t("imageStudio.tint", undefined, "Tint")}
                >
                  <Droplets className="w-3.5 h-3.5 text-cyan-400" />
                  <span>{t("imageStudio.tint", undefined, "Tint")}</span>
                  {hasTint && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-cyan-500/20 text-[10px] text-cyan-400 font-mono">
                      {Math.round(tintStrength)}%
                    </span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-72 p-3 bg-popover border-border space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {t("imageStudio.imageTint", undefined, "Image Tint")}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {t(
                        "imageStudio.tintHint",
                        undefined,
                        "Wash the image with a color.",
                      )}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={removeTint}
                    disabled={!hasTintConfig}
                    className="h-6 text-[11px] gap-1 hover:bg-accent text-muted-foreground hover:text-foreground disabled:opacity-40"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {t("imageStudio.reset", undefined, "Reset")}
                  </Button>
                </div>

                {/* Tint color */}
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={tintColor}
                    onChange={(e) => applyTintColor(e.target.value)}
                    className="w-8 h-8 rounded border border-border cursor-pointer bg-transparent"
                    title={t("imageStudio.tintColor", undefined, "Tint Color")}
                  />
                  <Input
                    value={imgLayer.tintColor ?? ""}
                    onChange={(e) => {
                      const color = e.target.value;
                      onUpdateLayer(imgLayer.id, {
                        tintColor: color,
                        tintStrength:
                          tintStrength > 0 ? tintStrength : DEFAULT_TINT_STRENGTH,
                      });
                    }}
                    placeholder={DEFAULT_TINT_COLOR}
                    className="h-8 text-xs font-mono bg-background"
                    aria-label={t(
                      "imageStudio.tintColor",
                      undefined,
                      "Tint Color",
                    )}
                  />
                </div>

                {/* Quick color swatches */}
                <div className="grid grid-cols-7 gap-1">
                  {TINT_SWATCHES.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => applyTintColor(color)}
                      className={`h-6 rounded border transition-all shadow-sm hover:scale-110 ${
                        imgLayer.tintColor?.toLowerCase() === color
                          ? "border-white ring-1 ring-white/70"
                          : "border-border/80 hover:border-white"
                      }`}
                      style={{ backgroundColor: color }}
                      title={color}
                      aria-label={color}
                    />
                  ))}
                </div>

                {/* Tint strength */}
                <div className="space-y-1 pt-2 border-t border-border">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>
                      {t("imageStudio.tintStrength", undefined, "Strength")}
                    </span>
                    <span className="font-mono text-foreground">
                      {Math.round(tintStrength)}%
                    </span>
                  </div>
                  <Slider
                    value={[tintStrength]}
                    min={0}
                    max={100}
                    step={1}
                    onValueChange={([val]) =>
                      onUpdateLayer(imgLayer.id, {
                        tintColor: imgLayer.tintColor || DEFAULT_TINT_COLOR,
                        tintStrength: val,
                      })
                    }
                  />
                  <p className="text-[10px] leading-snug text-muted-foreground/80">
                    {t(
                      "imageStudio.tintStrengthHint",
                      undefined,
                      "0% keeps the original image colors.",
                    )}
                  </p>
                </div>

                {hasTintConfig && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={removeTint}
                    className="w-full h-7 text-xs gap-1.5 border-border bg-background hover:bg-accent"
                  >
                    <Droplets className="w-3.5 h-3.5" />
                    {t("imageStudio.removeTint", undefined, "Remove Tint")}
                  </Button>
                )}
              </PopoverContent>
            </Popover>

            {/* Crop tool */}
            {onOpenCrop && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onOpenCrop(imgLayer)}
                className="h-8 gap-1 text-xs border-border bg-background"
                title={t("imageStudio.cropImage", undefined, "Crop Image")}
              >
                <Crop className="w-3.5 h-3.5 text-cyan-400" />
                <span className="hidden sm:inline">
                  {t("imageStudio.crop", undefined, "Crop")}
                </span>
              </Button>
            )}

            {/* Flip Horizontal / Vertical */}
            <Button
              variant="outline"
              size="icon"
              onClick={() =>
                onUpdateLayer(imgLayer.id, { flipH: !imgLayer.flipH })
              }
              title={t("imageStudio.flipH", undefined, "Flip Horizontal")}
              className={`h-8 w-8 ${
                imgLayer.flipH
                  ? "bg-primary/20 text-primary border-primary/50"
                  : "bg-background"
              }`}
            >
              <FlipHorizontal className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={() =>
                onUpdateLayer(imgLayer.id, { flipV: !imgLayer.flipV })
              }
              title={t("imageStudio.flipV", undefined, "Flip Vertical")}
              className={`h-8 w-8 ${
                imgLayer.flipV
                  ? "bg-primary/20 text-primary border-primary/50"
                  : "bg-background"
              }`}
            >
              <FlipVertical className="w-3.5 h-3.5" />
            </Button>
          </div>
        )}

        {/* SHAPE SPECIFIC CONTROLS */}
        {isShape && shapeLayer && (
          <div className="flex items-center gap-1.5">
            {/* Fill Mode: Solid vs Gradient */}
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 text-xs border-border bg-background"
                >
                  <Palette className="w-3.5 h-3.5 text-cyan-400" />
                  <span>
                    {shapeLayer.fillType === "gradient"
                      ? t("imageStudio.gradient", undefined, "Gradient")
                      : t("imageStudio.fill", undefined, "Fill")}
                  </span>
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-64 p-3 bg-popover border-border space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t("imageStudio.shapeFill", undefined, "Shape Fill")}
                </div>

                {/* Fill type tabs */}
                <div className="grid grid-cols-2 gap-1 p-1 bg-card/60 rounded border border-border text-xs">
                  <button
                    onClick={() =>
                      onUpdateLayer(shapeLayer.id, { fillType: "solid" })
                    }
                    className={`py-1 rounded font-medium ${
                      shapeLayer.fillType !== "gradient"
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t("imageStudio.solidColor", undefined, "Solid")}
                  </button>
                  <button
                    onClick={() =>
                      onUpdateLayer(shapeLayer.id, { fillType: "gradient" })
                    }
                    className={`py-1 rounded font-medium ${
                      shapeLayer.fillType === "gradient"
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t("imageStudio.gradient", undefined, "Gradient")}
                  </button>
                </div>

                {shapeLayer.fillType !== "gradient" ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={shapeLayer.fill}
                      onChange={(e) =>
                        onUpdateLayer(shapeLayer.id, { fill: e.target.value })
                      }
                      className="w-8 h-8 rounded border border-border cursor-pointer bg-transparent"
                    />
                    <Input
                      value={shapeLayer.fill}
                      onChange={(e) =>
                        onUpdateLayer(shapeLayer.id, { fill: e.target.value })
                      }
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                ) : (
                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">
                        {t("imageStudio.startColor", undefined, "Start Color")}:
                      </span>
                      <input
                        type="color"
                        value={shapeLayer.gradientStart || "#06b6d4"}
                        onChange={(e) =>
                          onUpdateLayer(shapeLayer.id, {
                            gradientStart: e.target.value,
                          })
                        }
                        className="w-7 h-7 rounded border border-border cursor-pointer bg-transparent"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">
                        {t("imageStudio.endColor", undefined, "End Color")}:
                      </span>
                      <input
                        type="color"
                        value={shapeLayer.gradientEnd || "#3b82f6"}
                        onChange={(e) =>
                          onUpdateLayer(shapeLayer.id, {
                            gradientEnd: e.target.value,
                          })
                        }
                        className="w-7 h-7 rounded border border-border cursor-pointer bg-transparent"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-muted-foreground mb-1">
                        <span>{t("imageStudio.gradientAngle", undefined, "Angle")}</span>
                        <span>{shapeLayer.gradientAngle ?? 90}°</span>
                      </div>
                      <Slider
                        value={[shapeLayer.gradientAngle ?? 90]}
                        min={0}
                        max={360}
                        step={5}
                        onValueChange={([val]) =>
                          onUpdateLayer(shapeLayer.id, { gradientAngle: val })
                        }
                      />
                    </div>
                  </div>
                )}
              </PopoverContent>
            </Popover>

            {/* Stroke Color & Width */}
            <div className="flex items-center gap-1 ml-1">
              <Label className="text-[11px] text-muted-foreground mr-1">
                {t("imageStudio.stroke", undefined, "Border")}:
              </Label>
              <input
                type="color"
                value={
                  shapeLayer.strokeColor && shapeLayer.strokeColor !== "transparent"
                    ? shapeLayer.strokeColor
                    : "#06b6d4"
                }
                onChange={(e) =>
                  onUpdateLayer(shapeLayer.id, { strokeColor: e.target.value })
                }
                className="w-7 h-7 rounded border border-border cursor-pointer bg-transparent"
              />
              <Input
                type="number"
                value={shapeLayer.strokeWidth || 0}
                min={0}
                max={40}
                onChange={(e) => {
                  const sw = parseInt(e.target.value, 10);
                  onUpdateLayer(shapeLayer.id, {
                    strokeWidth: isNaN(sw) ? 0 : sw,
                  });
                }}
                className="h-8 w-14 text-xs bg-background"
              />
            </div>

            {/* Corner Radius for rounded-rectangle */}
            {shapeLayer.shapeType === "rounded-rectangle" && (
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs border-border bg-background"
                  >
                    <span>{shapeLayer.cornerRadius ?? 16}px</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-48 p-3 bg-popover border-border space-y-2">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>{t("imageStudio.cornerRadius", undefined, "Corner Radius")}</span>
                    <span>{shapeLayer.cornerRadius ?? 16}px</span>
                  </div>
                  <Slider
                    value={[shapeLayer.cornerRadius ?? 16]}
                    min={0}
                    max={100}
                    step={1}
                    onValueChange={([val]) =>
                      onUpdateLayer(shapeLayer.id, { cornerRadius: val })
                    }
                  />
                </PopoverContent>
              </Popover>
            )}
          </div>
        )}

        {/* BAR SPECIFIC CONTROLS */}
        {isBar && barLayer && (
          <div className="flex items-center gap-1.5">
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 text-xs border-border bg-background"
                >
                  <Gauge className="w-3.5 h-3.5 text-cyan-400" />
                  <span>
                    {t("imageStudio.barSettings", undefined, "Bar Settings")}
                  </span>
                  <span className="text-[10px] font-mono text-muted-foreground">
                    {Math.round(barLayer.fillness)}%
                  </span>
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-80 p-3 bg-popover border-border space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t("imageStudio.circleBar", undefined, "Circle Bar")}
                </div>

                {/* Fillness */}
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>{t("imageStudio.fillness", undefined, "Fillness")}</span>
                    <span className="font-mono text-foreground">
                      {Math.round(barLayer.fillness)}%
                    </span>
                  </div>
                  <Slider
                    value={[barLayer.fillness]}
                    min={0}
                    max={100}
                    step={1}
                    onValueChange={([val]) =>
                      onUpdateLayer(barLayer.id, { fillness: val })
                    }
                  />
                </div>

                {/* Thickness */}
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>{t("imageStudio.thickness", undefined, "Thickness")}</span>
                    <span className="font-mono">{barLayer.thickness}px</span>
                  </div>
                  <Slider
                    value={[barLayer.thickness]}
                    min={1}
                    max={80}
                    step={1}
                    onValueChange={([val]) =>
                      onUpdateLayer(barLayer.id, { thickness: val })
                    }
                  />
                </div>

                {/* Colors */}
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border">
                  <label className="space-y-1">
                    <span className="block text-[11px] text-muted-foreground">
                      {t("imageStudio.progressColor", undefined, "Progress Color")}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        value={barLayer.fillColor}
                        onChange={(e) =>
                          onUpdateLayer(barLayer.id, { fillColor: e.target.value })
                        }
                        className="w-7 h-7 rounded border border-border cursor-pointer bg-transparent"
                      />
                      <Input
                        value={barLayer.fillColor}
                        onChange={(e) =>
                          onUpdateLayer(barLayer.id, { fillColor: e.target.value })
                        }
                        className="h-7 text-[11px] font-mono bg-background px-1"
                      />
                    </div>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11px] text-muted-foreground">
                      {t("imageStudio.trackColor", undefined, "Track Color")}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        value={barLayer.trackColor}
                        onChange={(e) =>
                          onUpdateLayer(barLayer.id, { trackColor: e.target.value })
                        }
                        className="w-7 h-7 rounded border border-border cursor-pointer bg-transparent"
                      />
                      <Input
                        value={barLayer.trackColor}
                        onChange={(e) =>
                          onUpdateLayer(barLayer.id, { trackColor: e.target.value })
                        }
                        className="h-7 text-[11px] font-mono bg-background px-1"
                      />
                    </div>
                  </label>
                </div>

                {/* Toggles */}
                <div className="space-y-1.5 pt-2 border-t border-border">
                  <label className="flex items-center justify-between text-[11px] text-muted-foreground cursor-pointer">
                    <span>
                      {t("imageStudio.transparentBack", undefined, "Transparent Back")}
                    </span>
                    <input
                      type="checkbox"
                      checked={!barLayer.showTrack}
                      onChange={(e) =>
                        onUpdateLayer(barLayer.id, { showTrack: !e.target.checked })
                      }
                      className="w-4 h-4 accent-primary cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between text-[11px] text-muted-foreground cursor-pointer">
                    <span>{t("imageStudio.roundedCaps", undefined, "Rounded Caps")}</span>
                    <input
                      type="checkbox"
                      checked={barLayer.roundedCaps}
                      onChange={(e) =>
                        onUpdateLayer(barLayer.id, {
                          roundedCaps: e.target.checked,
                        })
                      }
                      className="w-4 h-4 accent-primary cursor-pointer"
                    />
                  </label>
                </div>

                {/* Fill direction */}
                <div className="space-y-1 pt-2 border-t border-border">
                  <div className="text-[11px] text-muted-foreground">
                    {t("imageStudio.fillDirection", undefined, "Fill Direction")}
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-card/60 rounded border border-border text-xs">
                    <button
                      onClick={() =>
                        onUpdateLayer(barLayer.id, {
                          fillDirection: "clockwise",
                        })
                      }
                      className={`py-1 rounded font-medium ${
                        barLayer.fillDirection !== "anticlockwise"
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {t("imageStudio.clockwise", undefined, "Clockwise")}
                    </button>
                    <button
                      onClick={() =>
                        onUpdateLayer(barLayer.id, {
                          fillDirection: "anticlockwise",
                        })
                      }
                      className={`py-1 rounded font-medium ${
                        barLayer.fillDirection === "anticlockwise"
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {t("imageStudio.anticlockwise", undefined, "Anticlockwise")}
                    </button>
                  </div>
                  <p className="text-[10px] leading-snug text-muted-foreground/80">
                    {t(
                      "imageStudio.fillDirectionHint",
                      undefined,
                      "The bar fills in this direction and drains in the opposite direction.",
                    )}
                  </p>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        )}
      </div>

      {/* Right side: Universal transform & arrangement controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Canvas Alignment Tool */}
        {onAlignLayer && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1 border-border bg-background"
                title={t("imageStudio.alignToCanvas", undefined, "Align to Canvas")}
              >
                <LayoutGrid className="w-3.5 h-3.5 text-muted-foreground" />
                <span className="hidden md:inline">
                  {t("imageStudio.align", undefined, "Align")}
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="bg-popover border-border text-xs">
              <DropdownMenuLabel>
                {t("imageStudio.alignToCanvas", undefined, "Align to Canvas")}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onAlignLayer(layer.id, "left")}>
                {t("imageStudio.alignLeft", undefined, "Align Left")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onAlignLayer(layer.id, "center-h")}
              >
                {t("imageStudio.alignCenterH", undefined, "Center Horizontally")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onAlignLayer(layer.id, "right")}>
                {t("imageStudio.alignRight", undefined, "Align Right")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onAlignLayer(layer.id, "top")}>
                {t("imageStudio.alignTop", undefined, "Align Top")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onAlignLayer(layer.id, "center-v")}
              >
                {t("imageStudio.alignCenterV", undefined, "Center Vertically")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onAlignLayer(layer.id, "bottom")}>
                {t("imageStudio.alignBottom", undefined, "Align Bottom")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {/* Opacity slider popover */}
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs gap-1 border-border bg-background"
            >
              <span>{Math.round((layer.opacity ?? 1) * 100)}%</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-48 p-3 bg-popover border-border space-y-2">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{t("imageStudio.opacity", undefined, "Opacity")}</span>
              <span>{Math.round((layer.opacity ?? 1) * 100)}%</span>
            </div>
            <Slider
              value={[(layer.opacity ?? 1) * 100]}
              min={0}
              max={100}
              step={1}
              onValueChange={([val]) =>
                onUpdateLayer(layer.id, { opacity: val / 100 })
              }
            />
          </PopoverContent>
        </Popover>

        {/* Depth ordering */}
        <div className="flex items-center gap-0.5 border border-border rounded p-0.5 bg-background">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onBringForward(layer.id)}
            title={t("imageStudio.bringForward", undefined, "Bring Forward")}
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onSendBackward(layer.id)}
            title={t("imageStudio.sendBackward", undefined, "Send Backward")}
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onBringToFront(layer.id)}
            title={t("imageStudio.bringToFront", undefined, "Bring to Front")}
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
          >
            <BringToFront className="w-3.5 h-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onSendToBack(layer.id)}
            title={t("imageStudio.sendToBack", undefined, "Send to Back")}
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
          >
            <SendToBack className="w-3.5 h-3.5" />
          </Button>
        </div>

        {/* Lock / Unlock */}
        <Button
          variant="outline"
          size="icon"
          onClick={() => onUpdateLayer(layer.id, { isLocked: !layer.isLocked })}
          title={
            layer.isLocked
              ? t("imageStudio.unlock", undefined, "Unlock layer")
              : t("imageStudio.lock", undefined, "Lock layer")
          }
          className={`h-8 w-8 ${
            layer.isLocked
              ? "bg-amber-500/20 text-amber-400 border-amber-500/50"
              : "bg-background"
          }`}
        >
          {layer.isLocked ? (
            <Lock className="w-3.5 h-3.5" />
          ) : (
            <Unlock className="w-3.5 h-3.5" />
          )}
        </Button>

        {/* Duplicate */}
        <Button
          variant="outline"
          size="icon"
          onClick={() => onDuplicateLayer(layer.id)}
          title={t("imageStudio.duplicate", undefined, "Duplicate")}
          className="h-8 w-8 bg-background hover:bg-accent"
        >
          <Copy className="w-3.5 h-3.5" />
        </Button>

        {/* Delete */}
        <Button
          variant="outline"
          size="icon"
          onClick={() => onDeleteLayer(layer.id)}
          title={t("imageStudio.delete", undefined, "Delete")}
          className="h-8 w-8 bg-background hover:bg-rose-500/20 text-muted-foreground hover:text-rose-400"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );
};
