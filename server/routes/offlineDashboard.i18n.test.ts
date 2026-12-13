import { describe, expect, it } from "vitest";
import {
  OFFLINE_DASH_LOCALES,
  OFFLINE_SETTING_KEYS,
  resolveOfflineDashLocale,
} from "./offlineDashboard.i18n.ts";

function flatKeys(dictionary: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(dictionary).flatMap(([key, value]) =>
    typeof value === "string"
      ? [`${prefix}${key}`]
      : flatKeys(value as Record<string, unknown>, `${prefix}${key}.`),
  );
}

describe("offline dashboard localisation", () => {
  it("defines the same strings in every locale", () => {
    const reference = flatKeys(OFFLINE_DASH_LOCALES.en as unknown as Record<string, unknown>).sort();
    expect(reference.length).toBeGreaterThan(50);

    for (const [code, dictionary] of Object.entries(OFFLINE_DASH_LOCALES)) {
      const keys = flatKeys(dictionary as unknown as Record<string, unknown>).sort();
      expect(keys, `locale ${code}`).toEqual(reference);
    }
  });

  it("labels every rendered setting in every locale", () => {
    for (const [code, dictionary] of Object.entries(OFFLINE_DASH_LOCALES)) {
      for (const key of OFFLINE_SETTING_KEYS) {
        const label = (dictionary.settings as Record<string, string>)[key];
        expect(label, `${code}.settings.${key}`).toBeTruthy();
      }
      for (const section of Object.keys(OFFLINE_DASH_LOCALES.en.sections)) {
        expect(
          (dictionary.sections as Record<string, string>)[section],
          `${code}.sections.${section}`,
        ).toBeTruthy();
      }
    }
  });

  it("resolves Accept-Language headers", () => {
    expect(resolveOfflineDashLocale(undefined)).toBe("en");
    expect(resolveOfflineDashLocale("")).toBe("en");
    expect(resolveOfflineDashLocale("en-GB,en;q=0.9")).toBe("en");
    expect(resolveOfflineDashLocale("ja")).toBe("ja");
    expect(resolveOfflineDashLocale("ko-KR,ko;q=0.9")).toBe("ko");
    expect(resolveOfflineDashLocale("zh-CN,zh;q=0.9")).toBe("zh-CN");
    expect(resolveOfflineDashLocale("zh-Hans-CN")).toBe("zh-CN");
    expect(resolveOfflineDashLocale("es-ES,es;q=0.8")).toBe("es");
    expect(resolveOfflineDashLocale("ru-RU")).toBe("ru");
  });

  it("honours q-values and ignores unknown languages", () => {
    expect(resolveOfflineDashLocale("fr-FR")).toBe("en");
    expect(resolveOfflineDashLocale("fr;q=1, ja;q=0.8")).toBe("ja");
    expect(resolveOfflineDashLocale("ja;q=0, es;q=0.4")).toBe("es");
    expect(resolveOfflineDashLocale("de-DE,de;q=0.9,ru;q=0.5")).toBe("ru");
    expect(resolveOfflineDashLocale("*")).toBe("en");
  });
});