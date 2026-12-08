// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { drawBar, drawLayer } from "./canvasUtils";
import { BarLayer } from "./types";

function createCtx() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    ellipse: vi.fn(),
    stroke: vi.fn(),
    strokeStyle: "",
    lineWidth: 0,
    lineCap: "butt",
    globalAlpha: 1,
  } as unknown as CanvasRenderingContext2D;
}

function createBarLayer(overrides: Partial<BarLayer> = {}): BarLayer {
  return {
    id: "bar-test-1",
    type: "bar",
    name: "Circle Bar",
    barType: "circle",
    x: 0,
    y: 0,
    width: 320,
    height: 320,
    rotation: 0,
    opacity: 1,
    isLocked: false,
    isVisible: true,
    fillness: 50,
    thickness: 24,
    fillColor: "#22d3ee",
    trackColor: "#334155",
    showTrack: true,
    roundedCaps: true,
    fillDirection: "clockwise",
    ...overrides,
  };
}

describe("drawBar", () => {
  it("draws a track and a clockwise progress arc from the top", () => {
    const ctx = createCtx();
    const ellipse = vi.mocked(ctx.ellipse);

    drawBar(ctx, createBarLayer());

    const radius = 320 / 2 - 24 / 2;
    expect(ellipse).toHaveBeenNthCalledWith(1, 0, 0, radius, radius, 0, 0, Math.PI * 2);
    expect(ellipse).toHaveBeenNthCalledWith(
      2,
      0,
      0,
      radius,
      radius,
      0,
      -Math.PI / 2,
      Math.PI / 2,
      false,
    );
    expect(ctx.lineCap).toBe("round");
  });

  it("draws anticlockwise when the fill direction is anticlockwise", () => {
    const ctx = createCtx();
    const ellipse = vi.mocked(ctx.ellipse);

    drawBar(ctx, createBarLayer({ fillDirection: "anticlockwise", fillness: 50 }));

    expect(ellipse).toHaveBeenNthCalledWith(
      2,
      0,
      0,
      148,
      148,
      0,
      -Math.PI / 2,
      -Math.PI / 2 - Math.PI,
      true,
    );
  });

  it("clamps fillness so it never exceeds a full circle", () => {
    const ctx = createCtx();
    const ellipse = vi.mocked(ctx.ellipse);

    drawBar(ctx, createBarLayer({ fillness: 150 }));

    expect(ellipse).toHaveBeenNthCalledWith(
      2,
      0,
      0,
      148,
      148,
      0,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2,
      false,
    );
  });

  it("only draws the track when fillness is zero", () => {
    const ctx = createCtx();
    const ellipse = vi.mocked(ctx.ellipse);

    drawBar(ctx, createBarLayer({ fillness: 0 }));

    expect(ellipse).toHaveBeenCalledTimes(1);
    expect(ellipse).toHaveBeenCalledWith(0, 0, 148, 148, 0, 0, Math.PI * 2);
  });

  it("skips the track when it is disabled", () => {
    const ctx = createCtx();
    const ellipse = vi.mocked(ctx.ellipse);

    drawBar(ctx, createBarLayer({ showTrack: false }));

    expect(ellipse).toHaveBeenCalledTimes(1);
  });

  it("draws bar layers through drawLayer", () => {
    const ctx = createCtx();

    drawLayer(ctx, createBarLayer());
    expect(ctx.ellipse).toHaveBeenCalledTimes(2);

    drawLayer(ctx, createBarLayer({ isVisible: false }));
    expect(ctx.ellipse).toHaveBeenCalledTimes(2);
  });
});
