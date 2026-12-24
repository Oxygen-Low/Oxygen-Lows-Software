import { describe, it, expect } from "vitest";
import {
  LOCALES,
  en,
  ko,
  ja,
  zhCN,
  ru,
  es,
  getLocaleDictionary,
} from "./index";
import {
  SUPPORTED_LANGUAGES,
  getLanguageOption,
  formatLanguageWithFlag,
} from "@/lib/languages";
import { createTranslator } from "@/lib/i18n";

describe("All Locales Verification", () => {
  const allLocales = [
    { code: "ko", name: "Korean", flag: "🇰🇷", countryCode: "kr", dict: ko },
    { code: "ja", name: "Japanese", flag: "🇯🇵", countryCode: "jp", dict: ja },
    {
      code: "zh-CN",
      name: "Chinese",
      flag: "🇨🇳",
      countryCode: "cn",
      dict: zhCN,
    },
    { code: "es", name: "Spanish", flag: "🇪🇸", countryCode: "es", dict: es },
    { code: "ru", name: "Russian", flag: "🇷🇺", countryCode: "ru", dict: ru },
  ];

  it("provides the admin user directory labels in all locales", () => {
    function leafKeys(dictionary: Record<string, unknown>, prefix = ""): string[] {
      return Object.entries(dictionary).flatMap(([key, value]) =>
        typeof value === "string" ? [`${prefix}${key}`] :
          leafKeys(value as Record<string, unknown>, `${prefix}${key}.`),
      );
    }

    const keys = ["admin.usersTitle", "admin.usersDesc", "titles.adminUsers", ...leafKeys(en.adminUsers, "adminUsers.")];
    for (const { dict } of allLocales) {
      for (const key of keys) {
        const value = key.split(".").reduce<unknown>((node, segment) =>
          (node as Record<string, unknown> | undefined)?.[segment], dict);
        expect(value, key).toEqual(expect.any(String));
      }
      for (const field of ["start", "end", "total"]) {
        expect(dict.adminUsers.showing).toContain(`{${field}}`);
      }
      for (const [key, field] of [
        ["trackingSince", "date"],
        ["lastUpdated", "time"],
        ["detailTitle", "username"],
      ] as const) {
        expect(dict.adminUsers[key]).toContain(`{${field}}`);
      }
    }
  });

  it("provides every character review label in every locale", () => {
    for (const { dict } of allLocales) {
      for (const key of Object.keys(en.characters.aiReview)) {
        expect(
          (dict.characters?.aiReview as Record<string, string>)?.[key],
        ).toEqual(expect.any(String));
      }
      expect(dict.characters?.aiReview?.title).toContain("{name}");
    }
  });

  it("should have all requested languages present in SUPPORTED_LANGUAGES", () => {
    allLocales.forEach(({ code, name, flag, countryCode }) => {
      const option = SUPPORTED_LANGUAGES.find((l) => l.code === code);
      expect(option).toBeDefined();
      expect(option?.name).toBe(name);
      expect(option?.flag).toBe(flag);
      expect(option?.countryCode).toBe(countryCode);
    });
  });

  it("should find language options by name, code, and aliases", () => {
    expect(getLanguageOption("Korean").code).toBe("ko");
    expect(getLanguageOption("ko").flag).toBe("🇰🇷");
    expect(getLanguageOption("Japanese").code).toBe("ja");
    expect(getLanguageOption("Chinese").code).toBe("zh-CN");
    expect(getLanguageOption("zh-CN").name).toBe("Chinese");
    expect(getLanguageOption("Spanish").code).toBe("es");
    expect(getLanguageOption("Russian").code).toBe("ru");
  });

  it("should format all languages with their flags correctly", () => {
    expect(formatLanguageWithFlag("Korean")).toBe("🇰🇷 Korean");
    expect(formatLanguageWithFlag("Japanese")).toBe("🇯🇵 Japanese");
    expect(formatLanguageWithFlag("Chinese")).toBe("🇨🇳 Chinese");
    expect(formatLanguageWithFlag("Spanish")).toBe("🇪🇸 Spanish");
    expect(formatLanguageWithFlag("Russian")).toBe("🇷🇺 Russian");
  });

  it("should have all dictionaries mapped in LOCALES registry", () => {
    allLocales.forEach(({ code, name, dict }) => {
      expect(LOCALES[code]).toBe(dict);
      expect(LOCALES[name]).toBe(dict);
      expect(getLocaleDictionary(code)).toBe(dict);
      expect(getLocaleDictionary(name)).toBe(dict);
    });
  });

  it("should correctly translate common keys and interpolate placeholders across all locales", () => {
    allLocales.forEach(({ dict }) => {
      const t = createTranslator(dict, en);
      expect(t("common.save")).toBeTruthy();
      expect(t("nav.home")).toBeTruthy();
      expect(t("apps.title")).toBeTruthy();

      // Test interpolation of variables
      const appTranslate = t("apps.signInToUse", { name: "Web Defender" });
      expect(appTranslate).toContain("Web Defender");

      const oauthTranslate = t("oauthConsent.authorizeApp", {
        app: "MyTestApp",
      });
      expect(oauthTranslate).toContain("MyTestApp");

      // Test title keys
      expect(t("titles.apps")).toBeTruthy();
      expect(t("titles.games")).toBeTruthy();
      expect(t("titles.storage")).toBeTruthy();
      expect(t("titles.security")).toBeTruthy();
      expect(t("titles.account")).toBeTruthy();
      expect(t("titles.privacy")).toBeTruthy();
      expect(t("titles.terms")).toBeTruthy();

      // Test account models customization keys
      expect(t("account.models")).toBeTruthy();
      expect(t("account.modelsSubtitle")).toBeTruthy();
      expect(t("account.addModel")).toBeTruthy();
      expect(t("account.featureDefaults")).toBeTruthy();
      expect(t("account.chatbotDefaultTitle")).toBeTruthy();
      expect(t("account.researchAgentDefaultTitle")).toBeTruthy();
      expect(t("account.researchSummarizerDefaultTitle")).toBeTruthy();
      expect(t("account.registeredModels")).toBeTruthy();
      expect(t("account.freeModels")).toBeTruthy();
      expect(t("account.backupFreeModel")).toBeTruthy();
      expect(t("account.backupBest")).toBeTruthy();
      expect(t("apps.chatbotModelBusy")).toBeTruthy();
      expect(t("account.freeModelsNotice")).toBeTruthy();
      expect(t("chatbot.authRequiredForFree")).toBeTruthy();
      expect(t("chatbot.freeLimitExceeded")).toBeTruthy();
      expect(t("account.standardModels")).toBeTruthy();
      expect(t("account.questPollenNotice")).toBeTruthy();
      expect(t("account.paidModels")).toBeTruthy();
      expect(t("account.paidPollenNotice")).toBeTruthy();
      expect(t("account.customModels")).toBeTruthy();

      // Test AI generation keys in characters
      expect(t("characters.aiGenerate.button")).toBeTruthy();
      expect(t("characters.aiGenerate.includeStats")).toBeTruthy();
      expect(t("characters.aiGenerate.generateForUniverse")).toBeTruthy();
      expect(t("characters.aiGenerate.titleCharacter")).toBeTruthy();
      expect(t("characters.aiGenerate.titleUniverse")).toBeTruthy();
      expect(t("characters.aiGenerate.subtitle")).toBeTruthy();
      expect(t("characters.aiGenerate.promptLabel")).toBeTruthy();
      expect(t("characters.aiGenerate.stepGenerating")).toBeTruthy();

      // Test Character stats keys
      expect(t("characters.statsTitle")).toBeTruthy();
      expect(t("characters.enableStats")).toBeTruthy();
      expect(t("characters.statsHelp")).toBeTruthy();
      expect(t("characters.statStr")).toBeTruthy();
      expect(t("characters.statDex")).toBeTruthy();
      expect(t("characters.statCon")).toBeTruthy();
      expect(t("characters.statInt")).toBeTruthy();
      expect(t("characters.statWis")).toBeTruthy();
      expect(t("characters.statCha")).toBeTruthy();

      // Test Game Library keys
      expect(t("apps.gameLibraryTitle")).toBeTruthy();
      expect(t("apps.gameLibraryDesc")).toBeTruthy();
      expect(t("titles.gameLibrary")).toBeTruthy();
      expect(t("gameLibrary.title")).toBeTruthy();
      expect(t("gameLibrary.subtitle")).toBeTruthy();
      expect(t("gameLibrary.platformSteam")).toBe("Steam");
      expect(t("gameLibrary.platformEpic")).toBe("Epic Games");
      expect(t("gameLibrary.play")).toBeTruthy();
      expect(t("gameLibrary.addCustomGame")).toBeTruthy();
      expect(t("gameLibrary.desktopRequiredTitle")).toBeTruthy();
      expect(t("gameLibrary.desktopRequiredMessage")).toContain(
        "Oxygen Low's Software",
      );

      // Test Support & Admin ticket keys
      expect(t("support.deleteTicket")).toBeTruthy();
      expect(t("support.deleteTicketConfirm")).toBeTruthy();
      expect(t("support.ticketDeleted")).toBeTruthy();
      expect(t("supportTicket.deleteTicket")).toBeTruthy();
      expect(t("supportTicket.deleteTicketConfirm")).toBeTruthy();
      expect(t("admin.hideClosed")).toBeTruthy();
      expect(t("admin.showClosed")).toBeTruthy();
      expect(t("admin.filterAll")).toBeTruthy();
      expect(t("admin.filterOpen")).toBeTruthy();
      expect(t("admin.filterClosed")).toBeTruthy();
      expect(t("admin.closedAutoDeleteNotice")).toBeTruthy();
      expect(t("admin.markAsOpen")).toBeTruthy();
      expect(t("admin.markAsClosed")).toBeTruthy();
      expect(t("admin.ticketMarkedOpen")).toBeTruthy();
      expect(t("admin.ticketMarkedClosed")).toBeTruthy();
      expect(t("admin.userId")).toBeTruthy();
    });
  });

  it("should verify 3D Background translation symmetry across all 6 locales", () => {
    const testKeys = [
      "apps.threeDBackgroundTitle",
      "apps.threeDBackgroundDesc",
      "titles.threeDBackground",
      "nav.threeDBackground",
      "customize.background3DTitle",
      "customize.background3DDesc",
      "customize.enable3DBackground",
      "customize.activeRoom",
      "customize.noRoomSelected",
      "customize.graphicsQuality",
      "customize.qualityLow",
      "customize.qualityMedium",
      "customize.qualityHigh",
      "customize.windSimulation",
      "customize.windSpeed",
      "customize.openStudio",
      "threeDBackground.title",
      "threeDBackground.orbitMode",
      "threeDBackground.flyMode",
      "threeDBackground.translate",
      "threeDBackground.rotate",
      "threeDBackground.scale",
      "threeDBackground.snapToGrid",
      "threeDBackground.floorAlign",
      "threeDBackground.duplicate",
      "threeDBackground.delete",
      "threeDBackground.undo",
      "threeDBackground.redo",
      "threeDBackground.templateCozyBedroomTitle",
      "threeDBackground.templateModernStudioTitle",
      "threeDBackground.templateNatureGardenTitle",
      "threeDBackground.uploadGlb",
      "threeDBackground.uploadPoster",
      "threeDBackground.presetDay",
      "threeDBackground.presetSunset",
      "threeDBackground.presetNight",
      "threeDBackground.presetStudio",
      "threeDBackground.saveRoom",
      "threeDBackground.loadRoom",
      "threeDBackground.exportJson",
      "threeDBackground.importJson",
      "threeDBackground.setAsBackground",
    ];

    allLocales.forEach(({ code, dict }) => {
      const t = createTranslator(dict, en);
      testKeys.forEach((key) => {
        const translated = t(key);
        expect(
          translated,
          `Key "${key}" in locale "${code}" should not be empty`,
        ).toBeTruthy();
        expect(typeof translated).toBe("string");
      });
    });
  });

  it("should verify Game Library cloud sync and saves translation symmetry across all 6 locales", () => {
    const testKeys = [
      "gameLibrary.supportedGamesButton",
      "gameLibrary.supportedGamesTitle",
      "gameLibrary.supportedGamesSubtitle",
      "gameLibrary.globalSyncSwitches",
      "gameLibrary.statusDetected",
      "gameLibrary.statusInstalled",
      "gameLibrary.statusPathResolved",
      "gameLibrary.statusCustomPath",
      "gameLibrary.statusPausedConflict",
      "gameLibrary.customPathsTitle",
      "gameLibrary.categoryData",
      "gameLibrary.categorySaves",
      "gameLibrary.categoryModLists",
      "gameLibrary.categoryCustomMods",
      "gameLibrary.categoryIdeologies",
      "gameLibrary.categoryXenotypes",
      "gameLibrary.categorySubmarines",
      "gameLibrary.gameRainWorld",
      "gameLibrary.gameRimWorld",
      "gameLibrary.gameLibraryOfRuina",
      "gameLibrary.gameLobotomyCorporation",
      "gameLibrary.gameOstranauts",
      "gameLibrary.gameBarotrauma",
      "gameLibrary.gameKenshi",
      "gameLibrary.gameSpaceHaven",
      "gameLibrary.savesAndModsTab",
      "gameLibrary.savesAndModsTitle",
      "gameLibrary.syncNow",
      "gameLibrary.conflictAlertTitle",
      "gameLibrary.resolveConflict",
      "gameLibrary.snapshotsTitle",
      "gameLibrary.retentionAutoSync",
      "gameLibrary.retentionPermanent",
      "gameLibrary.customModManager",
      "gameLibrary.packageAndSyncMod",
      "gameLibrary.conflictModalTitle",
      "gameLibrary.localVersionTitle",
      "gameLibrary.cloudVersionTitle",
      "gameLibrary.keepLocal",
      "gameLibrary.keepCloud",
      "gameLibrary.keepBoth",
      "gameLibrary.customModDlcProtected",
    ];

    allLocales.forEach(({ code, dict }) => {
      const t = createTranslator(dict, en);
      testKeys.forEach((key) => {
        const translated = t(key);
        expect(
          translated,
          `Key "${key}" in locale "${code}" should not be empty`,
        ).toBeTruthy();
        expect(typeof translated).toBe("string");
      });
    });
  });
});

// ============================================================================
// Compile-Time Adversarial Leaf Key Parity Verification (All 6 Locales)
// ============================================================================
type ExactKeys<A, B> = [keyof A] extends [keyof B]
  ? [keyof B] extends [keyof A]
    ? true
    : false
  : false;

type AssertTrue<T extends true> = T;

// 1. Nav leaf keys exact parity across all 6 locales
type _AssertEsNav = AssertTrue<ExactKeys<typeof en.nav, typeof es.nav>>;
type _AssertJaNav = AssertTrue<ExactKeys<typeof en.nav, typeof ja.nav>>;
type _AssertKoNav = AssertTrue<ExactKeys<typeof en.nav, typeof ko.nav>>;
type _AssertRuNav = AssertTrue<ExactKeys<typeof en.nav, typeof ru.nav>>;
type _AssertZhNav = AssertTrue<ExactKeys<typeof en.nav, typeof zhCN.nav>>;

// 2. Titles leaf keys exact parity across all 6 locales
type _AssertEsTitles = AssertTrue<ExactKeys<typeof en.titles, typeof es.titles>>;
type _AssertJaTitles = AssertTrue<ExactKeys<typeof en.titles, typeof ja.titles>>;
type _AssertKoTitles = AssertTrue<ExactKeys<typeof en.titles, typeof ko.titles>>;
type _AssertRuTitles = AssertTrue<ExactKeys<typeof en.titles, typeof ru.titles>>;
type _AssertZhTitles = AssertTrue<ExactKeys<typeof en.titles, typeof zhCN.titles>>;

// 3. Customize leaf keys exact parity across all 6 locales
type _AssertEsCustomize = AssertTrue<ExactKeys<typeof en.customize, typeof es.customize>>;
type _AssertJaCustomize = AssertTrue<ExactKeys<typeof en.customize, typeof ja.customize>>;
type _AssertKoCustomize = AssertTrue<ExactKeys<typeof en.customize, typeof ko.customize>>;
type _AssertRuCustomize = AssertTrue<ExactKeys<typeof en.customize, typeof ru.customize>>;
type _AssertZhCustomize = AssertTrue<ExactKeys<typeof en.customize, typeof zhCN.customize>>;

// 4. Apps leaf keys exact parity across all 6 locales
type _AssertEsApps = AssertTrue<ExactKeys<typeof en.apps, typeof es.apps>>;
type _AssertJaApps = AssertTrue<ExactKeys<typeof en.apps, typeof ja.apps>>;
type _AssertKoApps = AssertTrue<ExactKeys<typeof en.apps, typeof ko.apps>>;
type _AssertRuApps = AssertTrue<ExactKeys<typeof en.apps, typeof ru.apps>>;
type _AssertZhApps = AssertTrue<ExactKeys<typeof en.apps, typeof zhCN.apps>>;

// 5. threeDBackground leaf keys exact parity across all 6 locales
type _AssertEsThreeD = AssertTrue<ExactKeys<typeof en.threeDBackground, typeof es.threeDBackground>>;
type _AssertJaThreeD = AssertTrue<ExactKeys<typeof en.threeDBackground, typeof ja.threeDBackground>>;
type _AssertKoThreeD = AssertTrue<ExactKeys<typeof en.threeDBackground, typeof ko.threeDBackground>>;
type _AssertRuThreeD = AssertTrue<ExactKeys<typeof en.threeDBackground, typeof ru.threeDBackground>>;
type _AssertZhThreeD = AssertTrue<ExactKeys<typeof en.threeDBackground, typeof zhCN.threeDBackground>>;

// 6. gameLibrary leaf keys exact parity across all 6 locales
type _AssertEsGameLibrary = AssertTrue<ExactKeys<typeof en.gameLibrary, typeof es.gameLibrary>>;
type _AssertJaGameLibrary = AssertTrue<ExactKeys<typeof en.gameLibrary, typeof ja.gameLibrary>>;
type _AssertKoGameLibrary = AssertTrue<ExactKeys<typeof en.gameLibrary, typeof ko.gameLibrary>>;
type _AssertRuGameLibrary = AssertTrue<ExactKeys<typeof en.gameLibrary, typeof ru.gameLibrary>>;
type _AssertZhGameLibrary = AssertTrue<ExactKeys<typeof en.gameLibrary, typeof zhCN.gameLibrary>>;

// 7. threatLookup leaf keys exact parity across all 6 locales
type _AssertEsThreatLookup = AssertTrue<ExactKeys<typeof en.threatLookup, typeof es.threatLookup>>;
type _AssertJaThreatLookup = AssertTrue<ExactKeys<typeof en.threatLookup, typeof ja.threatLookup>>;
type _AssertKoThreatLookup = AssertTrue<ExactKeys<typeof en.threatLookup, typeof ko.threatLookup>>;
type _AssertRuThreatLookup = AssertTrue<ExactKeys<typeof en.threatLookup, typeof ru.threatLookup>>;
type _AssertZhThreatLookup = AssertTrue<ExactKeys<typeof en.threatLookup, typeof zhCN.threatLookup>>;

// 8. pixelArtStudio leaf keys exact parity across all 6 locales
type _AssertEsPixelArtStudio = AssertTrue<ExactKeys<typeof en.pixelArtStudio, typeof es.pixelArtStudio>>;
type _AssertJaPixelArtStudio = AssertTrue<ExactKeys<typeof en.pixelArtStudio, typeof ja.pixelArtStudio>>;
type _AssertKoPixelArtStudio = AssertTrue<ExactKeys<typeof en.pixelArtStudio, typeof ko.pixelArtStudio>>;
type _AssertRuPixelArtStudio = AssertTrue<ExactKeys<typeof en.pixelArtStudio, typeof ru.pixelArtStudio>>;
type _AssertZhPixelArtStudio = AssertTrue<ExactKeys<typeof en.pixelArtStudio, typeof zhCN.pixelArtStudio>>;

// 9. games leaf keys exact parity across all 6 locales
type _AssertEsGames = AssertTrue<ExactKeys<typeof en.games, typeof es.games>>;
type _AssertJaGames = AssertTrue<ExactKeys<typeof en.games, typeof ja.games>>;
type _AssertKoGames = AssertTrue<ExactKeys<typeof en.games, typeof ko.games>>;
type _AssertRuGames = AssertTrue<ExactKeys<typeof en.games, typeof ru.games>>;
type _AssertZhGames = AssertTrue<ExactKeys<typeof en.games, typeof zhCN.games>>;

// 10. models leaf keys exact parity across all 6 locales
type _AssertEsModels = AssertTrue<ExactKeys<typeof en.models, typeof es.models>>;
type _AssertJaModels = AssertTrue<ExactKeys<typeof en.models, typeof ja.models>>;
type _AssertKoModels = AssertTrue<ExactKeys<typeof en.models, typeof ko.models>>;
type _AssertRuModels = AssertTrue<ExactKeys<typeof en.models, typeof ru.models>>;
type _AssertZhModels = AssertTrue<ExactKeys<typeof en.models, typeof zhCN.models>>;

// 11. musicStudio leaf keys exact parity across all 6 locales
type _AssertEsMusicStudio = AssertTrue<ExactKeys<typeof en.musicStudio, typeof es.musicStudio>>;
type _AssertJaMusicStudio = AssertTrue<ExactKeys<typeof en.musicStudio, typeof ja.musicStudio>>;
type _AssertKoMusicStudio = AssertTrue<ExactKeys<typeof en.musicStudio, typeof ko.musicStudio>>;
type _AssertRuMusicStudio = AssertTrue<ExactKeys<typeof en.musicStudio, typeof ru.musicStudio>>;
type _AssertZhMusicStudio = AssertTrue<ExactKeys<typeof en.musicStudio, typeof zhCN.musicStudio>>;

// 12. datasets leaf keys exact parity across all 6 locales
type _AssertEsDatasets = AssertTrue<ExactKeys<typeof en.datasets, typeof es.datasets>>;
type _AssertJaDatasets = AssertTrue<ExactKeys<typeof en.datasets, typeof ja.datasets>>;
type _AssertKoDatasets = AssertTrue<ExactKeys<typeof en.datasets, typeof ko.datasets>>;
type _AssertRuDatasets = AssertTrue<ExactKeys<typeof en.datasets, typeof ru.datasets>>;
type _AssertZhDatasets = AssertTrue<ExactKeys<typeof en.datasets, typeof zhCN.datasets>>;
