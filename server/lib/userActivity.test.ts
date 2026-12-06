import { afterEach, expect, it, vi } from "vitest";
import {
  getUserActivity,
  recordUserLogin,
  touchUserActivity,
} from "./userActivity.ts";

const { records, writeJsonFile } = vi.hoisted(() => {
  const records = new Map<string, unknown>();
  return {
    records,
    writeJsonFile: vi.fn((file: string, data: unknown) =>
      records.set(file, data),
    ),
  };
});

vi.mock("./dataStore.ts", () => ({
  DATA_DIR: "Data",
  getUserById: (id: string) => (id === "suspended" ? { suspended: true } : {}),
  readJsonFile: (file: string, fallback: unknown) =>
    records.get(file) ?? fallback,
  writeJsonFile,
}));

afterEach(() => {
  vi.useRealTimers();
  writeJsonFile.mockClear();
  records.clear();
});

it("records successful sign-ins separately from account data and skips suspended accounts", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-06T00:00:00Z"));
  expect(getUserActivity("2").last_login_at).toBeNull();
  expect(recordUserLogin("2", "password")).toBe(true);
  expect(recordUserLogin("2", "passkey")).toBe(true);
  expect(recordUserLogin("suspended", "password")).toBe(false);
  expect(getUserActivity("2")).toEqual({
    last_login_at: "2026-12-06T00:00:00.000Z",
    last_active_at: "2026-12-06T00:00:00.000Z",
    last_login_method: "passkey",
    login_count: 2,
  });
  expect([...records.keys()]).toEqual([
    expect.stringMatching(/activity\.json$/),
  ]);
});

it("records authenticated activity hourly without inventing a sign-in", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-06T00:00:00Z"));
  touchUserActivity("3");
  vi.advanceTimersByTime(3_599_999);
  touchUserActivity("3");
  expect(writeJsonFile).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  touchUserActivity("3");
  expect(writeJsonFile).toHaveBeenCalledTimes(2);
  expect(getUserActivity("3")).toMatchObject({
    last_login_at: null,
    login_count: 0,
    last_active_at: "2026-12-06T01:00:00.000Z",
  });
});
