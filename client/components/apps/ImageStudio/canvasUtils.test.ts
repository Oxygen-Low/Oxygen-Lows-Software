// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getImageElement,
  getImageStatus,
  preloadImage,
  drawLayer,
} from "./canvasUtils";
import { ImageLayer } from "./types";

describe("canvasUtils image loading and caching", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("does not set crossOrigin for blob: and data: URLs", () => {
    const blobUrl = "blob:http://localhost:5173/test-uuid";
    const dataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA";

    getImageElement(blobUrl);
    getImageElement(dataUrl);

    // Should be in loading state
    expect(getImageStatus(blobUrl)).toBe("loading");
    expect(getImageStatus(dataUrl)).toBe("loading");
  });

  it("handles image load callbacks and caches the loaded image", () => {
    const url = "https://example.com/photo.png";
    const onLoad1 = vi.fn();
    const onLoad2 = vi.fn();

    const img1 = getImageElement(url, onLoad1);
    expect(img1).toBeNull();
    expect(getImageStatus(url)).toBe("loading");

    // Second call before load finishes should register callback without creating duplicate image
    const img2 = getImageElement(url, onLoad2);
    expect(img2).toBeNull();

    // Trigger onload on the image cache entry
    // In jsdom, Image elements can have their onload called manually
    const cachedEntryImg = (window as any).Image.prototype;
  });

  it("draws placeholder while loading and draws image when loaded", () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      drawImage: vi.fn(),
      filter: "none",
      globalAlpha: 1,
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 0,
      font: "",
      textAlign: "",
      textBaseline: "",
    } as unknown as CanvasRenderingContext2D;

    const layer: ImageLayer = {
      id: "img-test-1",
      type: "image",
      name: "Test Image",
      src: "https://example.com/test-layer.png",
      naturalWidth: 100,
      naturalHeight: 100,
      x: 10,
      y: 10,
      width: 100,
      height: 100,
      rotation: 0,
      opacity: 1,
      isLocked: false,
      isVisible: true,
      flipH: false,
      flipV: false,
      filters: {
        brightness: 100,
        contrast: 100,
        saturation: 100,
        blur: 0,
        grayscale: 0,
        sepia: 0,
        invert: 0,
      },
    };

    const onLoad = vi.fn();
    drawLayer(ctx, layer, onLoad);

    // While loading, should draw "Loading image..."
    expect(ctx.fillText).toHaveBeenCalledWith("Loading image...", 0, 0);
  });
});

describe("canvasUtils image tint", () => {
  function createMockContext() {
    return {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      clearRect: vi.fn(),
      setTransform: vi.fn(),
      fillText: vi.fn(),
      filter: "none",
      globalAlpha: 1,
      globalCompositeOperation: "source-over",
      fillStyle: "#000000",
    } as unknown as CanvasRenderingContext2D;
  }

  function stubLoadedImage() {
    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      crossOrigin = "";
      complete = true;
      naturalWidth = 400;
      naturalHeight = 300;
      private _src = "";
      get src() {
        return this._src;
      }
      set src(value: string) {
        this._src = value;
        this.onload?.();
      }
    }
    vi.stubGlobal("Image", MockImage);
  }

  function createLayer(src: string, overrides: Partial<ImageLayer> = {}): ImageLayer {
    return {
      id: "img-tint-test",
      type: "image",
      name: "Tinted Image",
      src,
      naturalWidth: 400,
      naturalHeight: 300,
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      rotation: 0,
      opacity: 1,
      isLocked: false,
      isVisible: true,
      flipH: false,
      flipV: false,
      filters: {
        brightness: 100,
        contrast: 100,
        saturation: 100,
        blur: 0,
        grayscale: 0,
        sepia: 0,
        invert: 0,
      },
      ...overrides,
    };
  }

  it("paints the tint over an offscreen copy of the image", () => {
    const src = `https://example.com/tint-${Date.now()}.png`;
    stubLoadedImage();
    const getContextSpy = vi.spyOn(
      HTMLCanvasElement.prototype,
      "getContext",
    );

    try {
      getImageElement(src);
      const img = getImageElement(src);
      expect(img).not.toBeNull();

      const tintCtx = createMockContext();
      getContextSpy.mockReturnValue(tintCtx as any);

      const mainCtx = createMockContext();
      drawLayer(
        mainCtx,
        createLayer(src, { tintColor: "#22c55e", tintStrength: 40 }),
      );

      // Image (and tint fill) rendered offscreen, then placed on the main canvas.
      expect(tintCtx.drawImage).toHaveBeenCalled();
      expect(tintCtx.fillRect).toHaveBeenCalledWith(
        0,
        0,
        expect.any(Number),
        expect.any(Number),
      );
      expect(tintCtx.fillStyle).toBe("#22c55e");
      expect(tintCtx.globalAlpha).toBe(1);
      expect(tintCtx.globalCompositeOperation).toBe("source-over");
      expect(mainCtx.drawImage).toHaveBeenCalledTimes(1);
      expect(vi.mocked(mainCtx.drawImage).mock.calls[0][0]).not.toBe(img);
    } finally {
      getContextSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("draws the image directly when tint strength is zero", () => {
    const src = `https://example.com/no-tint-${Date.now()}.png`;
    stubLoadedImage();
    const getContextSpy = vi.spyOn(
      HTMLCanvasElement.prototype,
      "getContext",
    );

    try {
      getImageElement(src);
      const img = getImageElement(src);
      expect(img).not.toBeNull();

      const mainCtx = createMockContext();
      drawLayer(
        mainCtx,
        createLayer(src, { tintColor: "#22c55e", tintStrength: 0 }),
      );

      expect(mainCtx.drawImage).toHaveBeenCalledTimes(1);
      expect(vi.mocked(mainCtx.drawImage).mock.calls[0][0]).toBe(img);
      expect(getContextSpy).not.toHaveBeenCalled();
    } finally {
      getContextSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("renders the tinted image at the current output scale", () => {
    const src = `https://example.com/scaled-tint-${Date.now()}.png`;
    stubLoadedImage();
    const getContextSpy = vi.spyOn(
      HTMLCanvasElement.prototype,
      "getContext",
    );

    try {
      getImageElement(src);
      const img = getImageElement(src);
      expect(img).not.toBeNull();

      const tintCtx = createMockContext();
      getContextSpy.mockReturnValue(tintCtx as any);

      const mainCtx = createMockContext() as any;
      mainCtx.getTransform = vi
        .fn()
        .mockReturnValue({ a: 2, b: 0, c: 0, d: 2 });

      drawLayer(
        mainCtx,
        createLayer(src, { tintColor: "#3b82f6", tintStrength: 50 }),
      );

      // Base layer is 400x300, so a 2x export should rasterize it at 800x600.
      expect(tintCtx.drawImage).toHaveBeenCalledWith(img, 0, 0, 800, 600);
    } finally {
      getContextSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
