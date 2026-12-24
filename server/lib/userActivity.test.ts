import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  flushPendingActivity,
  getDailyActivity,
  getUserActivity,
  recordUserLogin,
  recordUserPageView,
  resetUserActivityState,
  summarizeActivity,
  touchUserActivity,
} from "./userActivity.ts";

const { records, writeJsonFile } = vi.hoisted(() => {
  const records = new Map<string, unknown>();
  return {
    records,
    writeJsonFile: vi.fn((file: string, data: unknown) => {
      records.set(file, JSON.parse(JSON.stringify(data)));
    }),
  };
});

vi.mock("./dataStore.ts", () => ({
  DATA_DIR: "Data",
  getUserById: (id: string) => {
    if (id === "suspended") return { suspended: true };
    if (id === "missing") return null;
    return { auth_verifier: "verifier", status: "active" };
  },
  readJsonFile: (file: string, fallback: unknown) =>
    records.has(file) ? records.get(file) : fallback,
  writeJsonFile,
}));

afterEach(() => {
  resetUserActivityState();
  vi.useRealTimers();
  writeJsonFile.mockClear();
  records.clear();
});

describe("user activity", () => {
  it("records sign-ins separately from page views, normalizes paths, and deduplicates retries", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));

    expect(recordUserLogin("2", "password")).toBe(true);
    let activity = getUserActivity("2");
    expect(activity).toMatchObject({
      last_login_at: "2026-12-23T00:00:00.000Z",
      last_login_method: "password",
      login_count: 1,
      last_seen_at: "2026-12-23T00:00:00.000Z",
      last_page_view_at: null,
      page_view_count: 0,
      visit_count: 0,
    });
    expect(activity.daily["2026-12-23"]).toMatchObject({
      signIns: 1,
      pageViews: 0,
      visits: 0,
    });

    expect(
      recordUserPageView("2", "/apps/chatbot?token=secret#fragment", "evt-1"),
    ).toBe("recorded");
    expect(recordUserPageView("2", "/apps/chatbot", "evt-1")).toBe("duplicate");
    expect(recordUserPageView("suspended", "/apps/chatbot")).toBe("rejected");
    expect(recordUserPageView("missing", "/apps/chatbot")).toBe("rejected");
    expect(recordUserPageView("2", "/auth?token=secret")).toBe("rejected");

    activity = getUserActivity("2");
    expect(activity).toMatchObject({
      last_page_view_at: "2026-12-23T00:00:00.000Z",
      last_page: "/apps/chatbot",
      page_view_count: 1,
      visit_count: 1,
      login_count: 1,
    });
    expect(activity.daily["2026-12-23"]).toMatchObject({
      signIns: 1,
      pageViews: 1,
      visits: 1,
    });
    expect(activity.daily["2026-12-23"].pages).toEqual({
      "/apps/chatbot": 1,
    });
    expect(activity.recent[0]).toMatchObject({
      type: "page_view",
      path: "/apps/chatbot",
      id: "evt-1",
    });
    expect(JSON.stringify(activity)).not.toContain("secret");

    flushPendingActivity();
    const file = path.join("Data", "2", "activity.json");
    expect(writeJsonFile).toHaveBeenCalled();
    expect(JSON.stringify(records.get(file))).toContain("/apps/chatbot");
  });

  it("starts a new visit after 30 minutes of inactivity and prunes old daily data", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));
    recordUserPageView("2", "/apps/a");
    vi.advanceTimersByTime(29 * 60_000 + 59_000);
    recordUserPageView("2", "/apps/a");
    expect(getUserActivity("2")).toMatchObject({
      page_view_count: 2,
      visit_count: 1,
    });

    vi.advanceTimersByTime(30 * 60_000);
    recordUserPageView("2", "/apps/b");
    expect(getUserActivity("2")).toMatchObject({
      page_view_count: 3,
      visit_count: 2,
    });

    vi.setSystemTime(new Date("2027-03-25T00:00:00Z"));
    recordUserPageView("2", "/apps/c");
    const activity = getUserActivity("2");
    expect(activity.daily["2026-12-23"]).toBeUndefined();
    expect(activity.daily["2027-03-25"]).toBeDefined();
    expect(activity.recent.length).toBeLessThanOrEqual(50);
  });

  it("records authenticated app activity hourly without inventing sign-ins or page views", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));

    touchUserActivity("3");
    touchUserActivity("3");
    expect(writeJsonFile).not.toHaveBeenCalled();
    expect(getUserActivity("3")).toMatchObject({
      last_login_at: null,
      login_count: 0,
      last_page_view_at: null,
      page_view_count: 0,
      visit_count: 0,
      last_api_activity_at: "2026-12-23T00:00:00.000Z",
      last_seen_at: "2026-12-23T00:00:00.000Z",
    });
    expect(getUserActivity("3").daily["2026-12-23"].apiActive).toBe(true);

    flushPendingActivity();
    expect(writeJsonFile).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(3_599_999);
    touchUserActivity("3");
    flushPendingActivity();
    expect(writeJsonFile).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    touchUserActivity("3");
    flushPendingActivity();
    expect(writeJsonFile).toHaveBeenCalledTimes(2);
    expect(getUserActivity("3")).toMatchObject({
      last_api_activity_at: "2026-12-23T01:00:00.000Z",
      last_login_at: null,
      page_view_count: 0,
    });
  });

  it("summarizes activity for a requested range and picks the top page", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T10:00:00Z"));
    recordUserPageView("2", "/apps/a");
    recordUserPageView("2", "/apps/a");
    recordUserPageView("2", "/apps/b");

    vi.setSystemTime(new Date("2026-12-22T10:00:00Z"));
    recordUserLogin("2", "github");

    vi.setSystemTime(new Date("2026-12-23T10:00:00Z"));
    recordUserPageView("2", "/games/x");

    const activity = getUserActivity("2");
    expect(summarizeActivity(activity, 7, Date.now())).toEqual({
      pageViews: 4,
      visits: 2,
      signIns: 1,
      activeDays: 3,
      topPage: "/apps/a",
    });
    expect(summarizeActivity(activity, 1, Date.now())).toEqual({
      pageViews: 1,
      visits: 1,
      signIns: 0,
      activeDays: 1,
      topPage: "/games/x",
    });
    const daily = getDailyActivity(activity, 3, Date.now());
    expect(daily.map((point) => point.date)).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
    ]);
    expect(daily.every((point) => point.active)).toBe(true);
  });

  it("reads legacy activity files without inventing history", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));
    records.set(path.join("Data", "2", "activity.json"), {
      last_login_at: "2026-12-01T00:00:00.000Z",
      last_login_method: "github",
      login_count: 3,
      last_active_at: "2026-12-02T00:00:00.000Z",
    });

    const activity = getUserActivity("2");
    expect(activity).toMatchObject({
      version: 2,
      last_login_at: "2026-12-01T00:00:00.000Z",
      login_count: 3,
      last_seen_at: "2026-12-02T00:00:00.000Z",
      last_page_view_at: null,
      last_api_activity_at: null,
      page_view_count: 0,
      visit_count: 0,
    });
    expect(activity.daily).toEqual({});
    expect(activity.recent).toEqual([]);
  });
});
