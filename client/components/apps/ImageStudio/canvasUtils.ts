import {
  CanvasBackground,
  CanvasLayer,
  ImageLayer,
  TextLayer,
  ShapeLayer,
  BarLayer,
  ImageFilters,
} from "./types";

export function getFilterString(filters?: ImageFilters, scale = 1): string {
  if (!filters) return "none";
  const parts: string[] = [];
  if (filters.brightness !== 100) parts.push(`brightness(${filters.brightness}%)`);
  if (filters.contrast !== 100) parts.push(`contrast(${filters.contrast}%)`);
  if (filters.saturation !== 100) parts.push(`saturate(${filters.saturation}%)`);
  if (filters.blur > 0) parts.push(`blur(${filters.blur * scale}px)`);
  if (filters.grayscale > 0) parts.push(`grayscale(${filters.grayscale}%)`);
  if (filters.sepia > 0) parts.push(`sepia(${filters.sepia}%)`);
  if (filters.invert > 0) parts.push(`invert(${filters.invert}%)`);
  return parts.length > 0 ? parts.join(" ") : "none";
}

export function drawBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bg: CanvasBackground,
  transparentCheckerboard = false,
) {
  if (bg.type === "transparent") {
    if (transparentCheckerboard) {
      // Draw checkerboard pattern
      const size = 20;
      for (let y = 0; y < height; y += size) {
        for (let x = 0; x < width; x += size) {
          const isEven = (Math.floor(x / size) + Math.floor(y / size)) % 2 === 0;
          ctx.fillStyle = isEven ? "#242938" : "#1a1f2c";
          ctx.fillRect(x, y, size, size);
        }
      }
    } else {
      ctx.clearRect(0, 0, width, height);
    }
    return;
  }

  if (bg.type === "color") {
    ctx.fillStyle = bg.color || "#ffffff";
    ctx.fillRect(0, 0, width, height);
    return;
  }

  if (bg.type === "gradient") {
    const { type, angle, startColor, endColor } = bg.gradient;
    if (type === "linear") {
      const rad = ((angle - 90) * Math.PI) / 180;
      const cx = width / 2;
      const cy = height / 2;
      const r = Math.sqrt(cx * cx + cy * cy);
      const x0 = cx - Math.cos(rad) * r;
      const y0 = cy - Math.sin(rad) * r;
      const x1 = cx + Math.cos(rad) * r;
      const y1 = cy + Math.sin(rad) * r;

      const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
      gradient.addColorStop(0, startColor);
      gradient.addColorStop(1, endColor);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);
    } else {
      const cx = width / 2;
      const cy = height / 2;
      const r = Math.max(width, height) / 2;
      const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      gradient.addColorStop(0, startColor);
      gradient.addColorStop(1, endColor);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);
    }
  }
}

export function parseColorToRgb(color: string): { r: number; g: number; b: number } {
  if (!color) return { r: 6, g: 182, b: 212 };
  const trimmed = color.trim();
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0] + hex[0], 16) || 0,
        g: parseInt(hex[1] + hex[1], 16) || 0,
        b: parseInt(hex[2] + hex[2], 16) || 0,
      };
    }
    if (hex.length >= 6) {
      return {
        r: parseInt(hex.slice(0, 2), 16) || 0,
        g: parseInt(hex.slice(2, 4), 16) || 0,
        b: parseInt(hex.slice(4, 6), 16) || 0,
      };
    }
  }
  const rgbMatch = trimmed.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (rgbMatch) {
    return {
      r: Math.min(255, Math.max(0, parseInt(rgbMatch[1], 10))),
      g: Math.min(255, Math.max(0, parseInt(rgbMatch[2], 10))),
      b: Math.min(255, Math.max(0, parseInt(rgbMatch[3], 10))),
    };
  }
  return { r: 6, g: 182, b: 212 };
}

export function drawShape(
  ctx: CanvasRenderingContext2D,
  layer: ShapeLayer,
) {
  const { width, height, shapeType, fill, fillType, strokeColor, strokeWidth, cornerRadius } = layer;

  // Prepare fill style
  if (fillType === "gradient") {
    const rad = (((layer.gradientAngle || 0) - 90) * Math.PI) / 180;
    const x0 = -width / 2 + (width / 2) * (1 - Math.cos(rad));
    const y0 = -height / 2 + (height / 2) * (1 - Math.sin(rad));
    const x1 = width / 2 + (width / 2) * Math.cos(rad);
    const y1 = height / 2 + (height / 2) * Math.sin(rad);
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, layer.gradientStart || "#06b6d4");
    grad.addColorStop(1, layer.gradientEnd || "#3b82f6");
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = fill || "#06b6d4";
  }

  ctx.strokeStyle = strokeColor || "transparent";
  ctx.lineWidth = strokeWidth || 0;

  ctx.beginPath();

  const hw = width / 2;
  const hh = height / 2;

  switch (shapeType) {
    case "rectangle":
      ctx.rect(-hw, -hh, width, height);
      break;

    case "rounded-rectangle": {
      const radius = Math.min(cornerRadius ?? 16, hw, hh);
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(-hw, -hh, width, height, radius);
      } else {
        ctx.rect(-hw, -hh, width, height);
      }
      break;
    }

    case "circle":
      ctx.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2);
      break;

    case "triangle":
      ctx.moveTo(0, -hh);
      ctx.lineTo(hw, hh);
      ctx.lineTo(-hw, hh);
      ctx.closePath();
      break;

    case "star": {
      const points = 5;
      const outerR = Math.min(hw, hh);
      const innerR = outerR * 0.45;
      for (let i = 0; i < points * 2; i++) {
        const r = i % 2 === 0 ? outerR : innerR;
        const angle = (i * Math.PI) / points - Math.PI / 2;
        const x = Math.cos(angle) * r;
        const y = Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }

    case "line":
      ctx.moveTo(-hw, 0);
      ctx.lineTo(hw, 0);
      break;

    case "arrow": {
      const arrowHead = Math.min(width * 0.25, 30);
      ctx.moveTo(-hw, -hh * 0.35);
      ctx.lineTo(hw - arrowHead, -hh * 0.35);
      ctx.lineTo(hw - arrowHead, -hh * 0.8);
      ctx.lineTo(hw, 0);
      ctx.lineTo(hw - arrowHead, hh * 0.8);
      ctx.lineTo(hw - arrowHead, hh * 0.35);
      ctx.lineTo(-hw, hh * 0.35);
      ctx.closePath();
      break;
    }

    case "badge": {
      // 8-point ribbon/badge
      const outerR = Math.min(hw, hh);
      const innerR = outerR * 0.85;
      const points = 8;
      for (let i = 0; i < points * 2; i++) {
        const r = i % 2 === 0 ? outerR : innerR;
        const angle = (i * Math.PI) / points;
        const x = Math.cos(angle) * r;
        const y = Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }

    case "background-light": {
      ctx.save();
      // Scale coordinates so the radial gradient unit circle fills the (-hw, -hh, width, height) bounding box
      ctx.scale(hw, hh);
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);

      const baseColor = fill || "#06b6d4";
      const { r, g, b } = parseColorToRgb(baseColor);

      if (fillType === "gradient") {
        const startRgb = parseColorToRgb(layer.gradientStart || baseColor);
        const endRgb = parseColorToRgb(layer.gradientEnd || "#3b82f6");
        grad.addColorStop(0, `rgba(${startRgb.r}, ${startRgb.g}, ${startRgb.b}, 1)`);
        grad.addColorStop(0.2, `rgba(${startRgb.r}, ${startRgb.g}, ${startRgb.b}, 0.85)`);
        grad.addColorStop(0.45, `rgba(${Math.round((startRgb.r + endRgb.r) / 2)}, ${Math.round((startRgb.g + endRgb.g) / 2)}, ${Math.round((startRgb.b + endRgb.b) / 2)}, 0.5)`);
        grad.addColorStop(0.7, `rgba(${endRgb.r}, ${endRgb.g}, ${endRgb.b}, 0.2)`);
        grad.addColorStop(0.9, `rgba(${endRgb.r}, ${endRgb.g}, ${endRgb.b}, 0.05)`);
        grad.addColorStop(1, `rgba(${endRgb.r}, ${endRgb.g}, ${endRgb.b}, 0)`);
      } else {
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 1)`);
        grad.addColorStop(0.2, `rgba(${r}, ${g}, ${b}, 0.85)`);
        grad.addColorStop(0.45, `rgba(${r}, ${g}, ${b}, 0.5)`);
        grad.addColorStop(0.7, `rgba(${r}, ${g}, ${b}, 0.2)`);
        grad.addColorStop(0.9, `rgba(${r}, ${g}, ${b}, 0.05)`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      }

      ctx.fillStyle = grad;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
      break;
    }
  }

  if (shapeType !== "line" && shapeType !== "background-light") {
    ctx.fill();
  }
  if (strokeWidth && strokeWidth > 0 && strokeColor && strokeColor !== "transparent") {
    if (shapeType === "background-light") {
      ctx.strokeRect(-hw, -hh, width, height);
    } else {
      ctx.stroke();
    }
  }
}

export function drawBar(
  ctx: CanvasRenderingContext2D,
  layer: BarLayer,
) {
  const thickness = Math.max(1, layer.thickness || 1);
  const inset = thickness / 2;

  // Keep the outline inside the layer's bounding box.
  const rx = Math.max(0.5, layer.width / 2 - inset);
  const ry = Math.max(0.5, layer.height / 2 - inset);

  ctx.lineWidth = thickness;
  ctx.lineCap = layer.roundedCaps ? "round" : "butt";

  // Full circular track behind the progress arc.
  if (layer.showTrack && layer.trackColor && layer.trackColor !== "transparent") {
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.strokeStyle = layer.trackColor;
    ctx.stroke();
  }

  const fillness = Math.max(0, Math.min(100, layer.fillness ?? 0));
  if (fillness <= 0 || !layer.fillColor || layer.fillColor === "transparent") {
    return;
  }

  const anticlockwise = layer.fillDirection === "anticlockwise";
  const startAngle = -Math.PI / 2; // start at 12 o'clock
  const sweep = Math.PI * 2 * (fillness / 100);
  const endAngle = anticlockwise ? startAngle - sweep : startAngle + sweep;

  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, startAngle, endAngle, anticlockwise);
  ctx.strokeStyle = layer.fillColor;
  ctx.stroke();
}

export function drawText(
  ctx: CanvasRenderingContext2D,
  layer: TextLayer,
) {
  const {
    text,
    fontFamily,
    fontSize,
    fontWeight,
    fontStyle,
    color,
    charColors,
    textAlign,
    lineHeight,
    letterSpacing = 0,
    strokeColor,
    strokeWidth,
    shadowColor,
    shadowBlur,
    shadowOffsetX,
    shadowOffsetY,
    width,
  } = layer;

  ctx.font = `${fontStyle || "normal"} ${fontWeight || "normal"} ${fontSize}px ${fontFamily || "sans-serif"}`;
  ctx.textBaseline = "middle";

  if (shadowColor && shadowBlur) {
    ctx.shadowColor = shadowColor;
    ctx.shadowBlur = shadowBlur;
    ctx.shadowOffsetX = shadowOffsetX || 0;
    ctx.shadowOffsetY = shadowOffsetY || 0;
  }

  const lines = text.split("\n");
  const computedLineHeight = fontSize * (lineHeight || 1.2);
  const totalTextHeight = lines.length * computedLineHeight;
  const startY = -totalTextHeight / 2 + computedLineHeight / 2;

  let globalCharIndex = 0;

  lines.forEach((line, lineIndex) => {
    const y = startY + lineIndex * computedLineHeight;
    const chars = Array.from(line);

    // Calculate width of each character in this line
    const charWidths = chars.map((char) =>
      typeof ctx.measureText === "function"
        ? ctx.measureText(char)?.width || fontSize * 0.6
        : fontSize * 0.6,
    );
    const totalLineWidth =
      charWidths.reduce((sum, w) => sum + w, 0) +
      (chars.length > 1 ? (chars.length - 1) * letterSpacing : 0);

    let startX = 0;
    if (textAlign === "left") {
      startX = -width / 2;
    } else if (textAlign === "right") {
      startX = width / 2 - totalLineWidth;
    } else {
      startX = -totalLineWidth / 2;
    }

    ctx.textAlign = "left";

    let curX = startX;
    chars.forEach((char, charIdx) => {
      const charGlobalIdx = globalCharIndex + charIdx;
      const charColor =
        (charColors && charColors[charGlobalIdx]) || color || "#ffffff";
      const charWidth = charWidths[charIdx];

      if (strokeWidth && strokeWidth > 0 && strokeColor) {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = strokeWidth;
        ctx.strokeText(char, curX, y);
      }

      ctx.fillStyle = charColor;
      ctx.fillText(char, curX, y);

      curX += charWidth + letterSpacing;
    });

    globalCharIndex += line.length + 1;
  });
}

// Global Image Cache for instant rendering
interface ImageCacheEntry {
  img: HTMLImageElement;
  status: "loading" | "loaded" | "error";
  callbacks: Array<() => void>;
}

const imageCache: Map<string, ImageCacheEntry> = new Map();

export function getImageStatus(src: string): "loading" | "loaded" | "error" | "none" {
  const entry = imageCache.get(src);
  if (!entry) return "none";
  return entry.status;
}

export function preloadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const existing = getImageElement(src, () => {
      const el = getImageElement(src);
      resolve(el);
    });
    if (existing) {
      resolve(existing);
    } else {
      const status = getImageStatus(src);
      if (status === "error") {
        resolve(null);
      }
    }
  });
}

export function getImageElement(src: string, onLoad?: () => void): HTMLImageElement | null {
  if (!src) return null;

  const entry = imageCache.get(src);
  if (entry) {
    if (entry.status === "loaded" && entry.img.complete && entry.img.naturalWidth > 0) {
      return entry.img;
    }
    if (entry.status === "error") {
      return null;
    }
    // If currently loading, attach callback if provided and not already registered
    if (onLoad && !entry.callbacks.includes(onLoad)) {
      entry.callbacks.push(onLoad);
    }
    return null;
  }

  // Create new entry
  const newEntry: ImageCacheEntry = {
    img: new Image(),
    status: "loading",
    callbacks: onLoad ? [onLoad] : [],
  };
  imageCache.set(src, newEntry);

  const img = newEntry.img;
  const isBlobOrData = src.startsWith("blob:") || src.startsWith("data:");

  const handleSuccess = () => {
    newEntry.status = "loaded";
    const callbacks = [...newEntry.callbacks];
    newEntry.callbacks = [];
    callbacks.forEach((cb) => {
      try {
        cb();
      } catch (err) {
        console.error("Error in image onLoad callback:", err);
      }
    });
  };

  const handleError = () => {
    // If crossOrigin was set and this isn't a blob/data URL, retry once without crossOrigin
    if (img.crossOrigin && !isBlobOrData) {
      const retryImg = new Image();
      newEntry.img = retryImg;
      retryImg.onload = handleSuccess;
      retryImg.onerror = () => {
        newEntry.status = "error";
        const callbacks = [...newEntry.callbacks];
        newEntry.callbacks = [];
        callbacks.forEach((cb) => {
          try {
            cb();
          } catch {}
        });
      };
      retryImg.src = src;
      return;
    }

    newEntry.status = "error";
    const callbacks = [...newEntry.callbacks];
    newEntry.callbacks = [];
    callbacks.forEach((cb) => {
      try {
        cb();
      } catch {}
    });
  };

  // Do NOT set crossOrigin on blob: or data: URLs to avoid browser CORS errors
  if (!isBlobOrData) {
    img.crossOrigin = "anonymous";
  }

  img.onload = handleSuccess;
  img.onerror = handleError;
  img.src = src;

  return null;
}

let tintCanvasCache: HTMLCanvasElement | null = null;

function getTintCanvas(width: number, height: number) {
  if (typeof document === "undefined") return null;
  if (!tintCanvasCache) {
    tintCanvasCache = document.createElement("canvas");
  }
  if (tintCanvasCache.width !== width) tintCanvasCache.width = width;
  if (tintCanvasCache.height !== height) tintCanvasCache.height = height;
  const ctx = tintCanvasCache.getContext("2d");
  if (!ctx) return null;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.clearRect(0, 0, width, height);

  return { canvas: tintCanvasCache, ctx };
}

function getContextScale(ctx: CanvasRenderingContext2D): number {
  if (typeof ctx.getTransform !== "function") return 1;
  try {
    const transform = ctx.getTransform();
    const scale = Math.max(
      Math.hypot(transform.a, transform.b),
      Math.hypot(transform.c, transform.d),
    );
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
  } catch {
    return 1;
  }
}

function drawImageLayer(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  imgLayer: ImageLayer,
) {
  // Render the image at the effective output resolution (e.g. 2x/3x exports)
  // so tinting doesn't rasterize it at the base canvas size first.
  const outputScale = Math.min(4, Math.max(1, getContextScale(ctx)));
  const filterStr = getFilterString(imgLayer.filters, outputScale);
  const tintColor = imgLayer.tintColor?.trim();
  const tintStrength = Math.max(0, Math.min(100, imgLayer.tintStrength ?? 0));

  // No tint (or an incomplete color while typing): draw directly as before.
  if (
    !tintColor ||
    tintStrength <= 0 ||
    !/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(tintColor)
  ) {
    if (filterStr !== "none") ctx.filter = filterStr;
    ctx.drawImage(
      img,
      -imgLayer.width / 2,
      -imgLayer.height / 2,
      imgLayer.width,
      imgLayer.height,
    );
    return;
  }

  // Render the image (with filters) to an offscreen canvas so the tint only
  // affects the image's own pixels, not the layers or background behind it.
  const drawWidth = Math.max(1, imgLayer.width);
  const drawHeight = Math.max(1, imgLayer.height);
  const blur = Math.max(0, imgLayer.filters?.blur ?? 0);
  // Leave room for blur bleed so the filter isn't clipped at the edges.
  const padding = Math.ceil(blur * outputScale * 3);
  const scaledWidth = drawWidth * outputScale;
  const scaledHeight = drawHeight * outputScale;
  const canvasWidth = Math.max(1, Math.ceil(scaledWidth + padding * 2));
  const canvasHeight = Math.max(1, Math.ceil(scaledHeight + padding * 2));

  const target = getTintCanvas(canvasWidth, canvasHeight);
  if (!target) {
    // Extremely defensive fallback: draw the image without the tint.
    if (filterStr !== "none") ctx.filter = filterStr;
    ctx.drawImage(
      img,
      -imgLayer.width / 2,
      -imgLayer.height / 2,
      imgLayer.width,
      imgLayer.height,
    );
    return;
  }

  const { canvas: tintCanvas, ctx: tintCtx } = target;
  if (filterStr !== "none") tintCtx.filter = filterStr;
  tintCtx.drawImage(img, padding, padding, scaledWidth, scaledHeight);
  tintCtx.filter = "none";

  // source-atop keeps the image's transparency and paints the tint only over
  // pixels that are actually part of the image.
  tintCtx.globalCompositeOperation = "source-atop";
  tintCtx.globalAlpha = tintStrength / 100;
  tintCtx.fillStyle = tintColor;
  tintCtx.fillRect(0, 0, canvasWidth, canvasHeight);
  tintCtx.globalAlpha = 1;
  tintCtx.globalCompositeOperation = "source-over";

  ctx.drawImage(
    tintCanvas,
    -drawWidth / 2 - padding / outputScale,
    -drawHeight / 2 - padding / outputScale,
    canvasWidth / outputScale,
    canvasHeight / outputScale,
  );
}

export function drawLayer(
  ctx: CanvasRenderingContext2D,
  layer: CanvasLayer,
  onImageLoad?: () => void,
) {
  if (!layer.isVisible) return;

  ctx.save();

  // Position at center of layer for intuitive rotation & scaling
  const cx = layer.x + layer.width / 2;
  const cy = layer.y + layer.height / 2;

  ctx.translate(cx, cy);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity ?? 1));

  if (layer.type === "image") {
    const imgLayer = layer as ImageLayer;
    const img = getImageElement(imgLayer.src, onImageLoad);
    const status = getImageStatus(imgLayer.src);

    if (img && img.complete && img.naturalWidth > 0) {
      ctx.save();
      const scaleX = imgLayer.flipH ? -1 : 1;
      const scaleY = imgLayer.flipV ? -1 : 1;
      ctx.scale(scaleX, scaleY);

      drawImageLayer(ctx, img, imgLayer);
      ctx.restore();
    } else if (status === "error") {
      // Error state indicator
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(-layer.width / 2, -layer.height / 2, layer.width, layer.height);
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 1;
      ctx.strokeRect(-layer.width / 2, -layer.height / 2, layer.width, layer.height);
      ctx.fillStyle = "#f87171";
      ctx.font = "14px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Failed to load image", 0, 0);
    } else {
      // Placeholder while loading
      ctx.fillStyle = "#334155";
      ctx.fillRect(-layer.width / 2, -layer.height / 2, layer.width, layer.height);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "14px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Loading image...", 0, 0);
    }
  } else if (layer.type === "text") {
    drawText(ctx, layer as TextLayer);
  } else if (layer.type === "shape") {
    drawShape(ctx, layer as ShapeLayer);
  } else if (layer.type === "bar") {
    drawBar(ctx, layer as BarLayer);
  }

  ctx.restore();
}
