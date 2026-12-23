import { useSyncExternalStore } from "react";

// Kept in this browser only. Never sent anywhere and no part of the
// workspace, so a scenario reset or another workspace leaves them alone.
export type Preferences = {
  // The operator asked for desktop notifications. The browser decides too.
  desktop: boolean;
  quiet: { enabled: boolean; start: string; end: string };
};
export const defaults: Preferences = { desktop: false, quiet: { enabled: false, start: "22:00", end: "07:00" } };

const key = "agentrelay.notifications";
const timeOfDay = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTimeOfDay = (value: unknown): value is string => typeof value === "string" && timeOfDay.test(value);
const listeners = new Set<() => void>();
// Set once the browser refuses its storage. From then on this page keeps
// its own copy, and the settings end with the page.
let memory: string | null | undefined;
let cache: { raw: string | null; value: Preferences } | undefined;

function readRaw() {
  if (memory !== undefined) return memory;
  try {
    return localStorage.getItem(key);
  } catch {
    return memory = null;
  }
}

// Stored text is data from outside. Anything unexpected becomes the default.
function parse(raw: string | null): Preferences {
  let data: { desktop?: unknown; quiet?: { enabled?: unknown; start?: unknown; end?: unknown } } | null = null;
  try {
    data = raw === null ? null : JSON.parse(raw);
  } catch { /* Unreadable text is treated like no text. */ }
  const time = (value: unknown, fallback: string) => isTimeOfDay(value) ? value : fallback;
  return {
    desktop: data?.desktop === true,
    quiet: {
      enabled: data?.quiet?.enabled === true,
      start: time(data?.quiet?.start, defaults.quiet.start),
      end: time(data?.quiet?.end, defaults.quiet.end)
    }
  };
}

export function readPreferences(): Preferences {
  const raw = readRaw();
  if (!cache || cache.raw !== raw) cache = { raw, value: parse(raw) };
  return cache.value;
}

export function savePreferences(next: Preferences) {
  const raw = JSON.stringify(next);
  if (memory === undefined) {
    try {
      localStorage.setItem(key, raw);
    } catch {
      memory = raw;
    }
  } else memory = raw;
  for (const call of [...listeners]) call();
}

// False when the browser refused to store them.
export const preferencesAreKept = () => memory === undefined;

function subscribe(call: () => void) {
  listeners.add(call);
  // Another tab of the same browser changed them.
  addEventListener("storage", call);
  return () => {
    listeners.delete(call);
    removeEventListener("storage", call);
  };
}
export const usePreferences = () => useSyncExternalStore(subscribe, readPreferences);

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

// now is the operator's own wall clock, because quiet hours are about the
// operator's day. A window may pass midnight. Equal times mean no window.
export function isQuiet({ enabled, start, end }: Preferences["quiet"], now: Date) {
  if (!enabled || start === end) return false;
  const at = now.getHours() * 60 + now.getMinutes();
  const from = minutes(start), to = minutes(end);
  return from < to ? at >= from && at < to : at >= from || at < to;
}
