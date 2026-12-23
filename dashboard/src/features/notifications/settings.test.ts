import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { defaults, isQuiet, readPreferences, savePreferences } from "./settings";

const key = "agentrelay.notifications";
const at = (hour: number, minute = 0) => new Date(2026, 8, 14, hour, minute);

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

test("quiet hours follow the given clock, also past midnight", () => {
  const night = { enabled: true, start: "22:00", end: "07:00" };
  expect([21, 22, 23, 0, 6, 7, 12].map(hour => isQuiet(night, at(hour)))).toEqual(
    [false, true, true, true, true, false, false]);
  expect(isQuiet(night, at(21, 59))).toBe(false);
  expect(isQuiet(night, at(6, 59))).toBe(true);
  const noon = { enabled: true, start: "12:30", end: "14:00" };
  expect([at(12, 29), at(12, 30), at(13, 59), at(14, 0)].map(now => isQuiet(noon, now))).toEqual(
    [false, true, true, false]);
  expect(isQuiet({ ...night, enabled: false }, at(23))).toBe(false);
  // The same start and end is no window, not a whole day.
  expect(isQuiet({ enabled: true, start: "09:00", end: "09:00" }, at(9))).toBe(false);
});

test("preferences start off and survive in this browser", () => {
  expect(readPreferences()).toEqual({ desktop: false, quiet: { enabled: false, start: "22:00", end: "07:00" } });
  savePreferences({ desktop: true, quiet: { enabled: true, start: "23:15", end: "06:45" } });
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(readPreferences());
  expect(readPreferences().quiet.start).toBe("23:15");
  // The same stored text gives the same object, so nothing draws again for it.
  expect(readPreferences()).toBe(readPreferences());
});

test("stored text is checked before it is used", () => {
  for (const text of ["{", "null", "7", "\"on\"", "[]", "{\"desktop\":\"yes\",\"quiet\":\"always\"}",
    "{\"desktop\":1,\"quiet\":{\"enabled\":\"true\",\"start\":\"25:00\",\"end\":\"7am\"}}"]) {
    localStorage.setItem(key, text);
    expect(readPreferences()).toEqual(defaults);
  }
  localStorage.setItem(key, "{\"desktop\":true,\"quiet\":{\"enabled\":true,\"start\":\"08:05\",\"end\":\"99:99\"},\"extra\":1}");
  expect(readPreferences()).toEqual({ desktop: true, quiet: { enabled: true, start: "08:05", end: "07:00" } });
});

test("a browser that refuses storage keeps the settings for this page only", async () => {
  const refuse = () => { throw new DOMException("Storage is disabled.", "SecurityError"); };
  vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse });
  const fresh = await import("./settings");
  expect(fresh.readPreferences()).toEqual(defaults);
  expect(fresh.preferencesAreKept()).toBe(false);
  fresh.savePreferences({ ...defaults, desktop: true });
  expect(fresh.readPreferences().desktop).toBe(true);

  // Reading works but writing is refused, for example when the quota is full.
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: refuse });
  const full = await import("./settings");
  expect(full.preferencesAreKept()).toBe(true);
  full.savePreferences({ ...defaults, quiet: { ...defaults.quiet, enabled: true } });
  expect(full.preferencesAreKept()).toBe(false);
  expect(full.readPreferences().quiet.enabled).toBe(true);
});
