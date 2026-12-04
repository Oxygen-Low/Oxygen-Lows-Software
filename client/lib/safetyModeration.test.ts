// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { handleSafetyModeration } from "./safetyModeration";
import { toast } from "sonner";

vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    error: vi.fn(),
  },
}));

// `lazyToast` loads sonner via a dynamic import, so toast calls resolve
// asynchronously after `handleSafetyModeration` returns.
const flushToasts = () =>
  vi.waitFor(() => {
    expect(
      (toast.info as any).mock.calls.length + (toast.error as any).mock.calls.length,
    ).toBeGreaterThan(0);
  });

describe("client safetyModeration", () => {
  let openSpy: any;

  beforeEach(() => {
    vi.clearAllMocks();
    openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
  });

  afterEach(() => {
    openSpy.mockRestore();
  });

  it("ignores non-moderation errors", () => {
    const handled = handleSafetyModeration({ error: "Network timeout", code: "TIMEOUT" });
    expect(handled).toBe(false);
    expect(openSpy).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("handles self-harm code by opening redirect URL in a new tab", async () => {
    const handled = handleSafetyModeration({
      code: "SELF_HARM_DETECTED",
      redirectUrl: "https://findahelpline.com/",
    });
    await flushToasts();

    expect(handled).toBe(true);
    expect(openSpy).toHaveBeenCalledWith(
      "https://findahelpline.com/",
      "_blank",
      "noopener,noreferrer",
    );
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining("Find A Helpline"),
      expect.any(Object),
    );
  });

  it("rejects non-http redirect URLs and falls back to the helpline", async () => {
    const handled = handleSafetyModeration({
      code: "SELF_HARM_DETECTED",
      redirectUrl: "javascript:alert(1)",
    });
    await flushToasts();

    expect(handled).toBe(true);
    expect(openSpy).toHaveBeenCalledWith(
      "https://findahelpline.com/",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("rejects redirect URLs on other hosts", async () => {
    const handled = handleSafetyModeration({
      code: "SELF_HARM_DETECTED",
      redirectUrl: "https://evil.example/phishing",
    });
    await flushToasts();

    expect(handled).toBe(true);
    expect(openSpy).toHaveBeenCalledWith(
      "https://findahelpline.com/",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("uses provided translation function for self-harm notice", async () => {
    const mockT = vi.fn().mockReturnValue("Translated Crisis Help Notice");
    const handled = handleSafetyModeration(
      {
        code: "SELF_HARM_DETECTED",
        redirectUrl: "https://findahelpline.com/",
      },
      mockT,
    );
    await flushToasts();

    expect(handled).toBe(true);
    expect(mockT).toHaveBeenCalledWith("safety.selfHarmSupportNotice");
    expect(toast.info).toHaveBeenCalledWith("Translated Crisis Help Notice", expect.any(Object));
  });

  it("handles child safety policy violation response", async () => {
    const handled = handleSafetyModeration({
      code: "CHILD_SAFETY_POLICY_VIOLATION",
      error: "Child safety violation",
    });
    await flushToasts();

    expect(handled).toBe(true);
    expect(toast.error).toHaveBeenCalledWith("Child safety violation", expect.any(Object));
  });

  it("handles standard content policy violation response", async () => {
    const handled = handleSafetyModeration({
      code: "CONTENT_POLICY_VIOLATION",
      category: "hate",
      error: "Hate speech blocked",
    });
    await flushToasts();

    expect(handled).toBe(true);
    expect(toast.error).toHaveBeenCalledWith("Hate speech blocked", expect.any(Object));
  });

  it("handles moderation service unavailable response", async () => {
    const handled = handleSafetyModeration({
      code: "MODERATION_SERVICE_UNAVAILABLE",
      error: "Safety moderation service is temporarily unavailable. Please try again shortly.",
    });
    await flushToasts();

    expect(handled).toBe(true);
    expect(toast.error).toHaveBeenCalledWith(
      "Safety moderation service is temporarily unavailable. Please try again shortly.",
      expect.any(Object),
    );
  });
});
