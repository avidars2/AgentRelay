import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "../../shared/workspace";
import type { Alert } from "./alerts";
import { isQuiet, usePreferences } from "./settings";

export type Clock = () => Date;
export const wallClock: Clock = () => new Date();

export type DesktopState = NotificationPermission | "unsupported";
export function desktopState(): DesktopState {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

// Opens the browser prompt. Call this only from a click on the opt-in control.
// The answer is what the browser itself records afterwards.
export async function askForDesktop(): Promise<DesktopState> {
  if (typeof Notification === "undefined") return "unsupported";
  try {
    // Older browsers answer through the callback and return nothing.
    await new Promise<unknown>((done, failed) => {
      Notification.requestPermission(done)?.then(done, failed);
    });
  } catch { /* A prompt that cannot open leaves the permission as it was. */ }
  return desktopState();
}

// The text is fixed. It never carries a task, an agent, a machine, message
// text or an instruction, because other people may see the desktop.
export function showDesktop(body: string, preview: boolean) {
  if (desktopState() !== "granted") return false;
  try {
    // One tag keeps one notification on screen. A newer one must still be noticed.
    const options: NotificationOptions & { renotify: boolean } = { body, tag: "agentrelay-alerts", renotify: true };
    const note = new Notification(preview ? "AgentRelay preview" : "AgentRelay", options);
    note.onclick = () => {
      window.focus();
      note.close();
    };
    return true;
  } catch {
    // Some browsers grant the permission but only let a service worker show them.
    return false;
  }
}

// Re-reads the wall clock every minute while quiet hours are in use.
export function useQuietHours(clock: Clock) {
  const { quiet } = usePreferences();
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!quiet.enabled) return;
    const timer = setInterval(() => setTick(count => count + 1), 60_000);
    return () => clearInterval(timer);
  }, [quiet.enabled]);
  return { active: isQuiet(quiet, clock()), until: quiet.end };
}

export const newsText = (count: number) => count === 1 ? "1 new alert needs your attention."
  : `${count} new alerts need your attention.`;

// Calls tell once for each new cause, never once for each view. The first view
// of a workspace is what the operator opened, so nothing in it is new. A cause
// that is not ready, because of quiet hours, is told later if it is still there.
export function useNewAlerts(alerts: Alert[], ready: (alert: Alert) => boolean, tell: (count: number) => void) {
  const { view, scenario } = useWorkspace();
  const known = useRef<{ place: string; version: number; keys: Set<string> }>(undefined);
  useEffect(() => {
    const before = known.current;
    const place = JSON.stringify([view.id, scenario]);
    const now = { place, version: view.version, keys: new Set(alerts.map(alert => alert.key)) };
    known.current = now;
    // In the preview a lower version is a reset. A live service that started
    // again keeps its work, so what is new after that still counts.
    if (!before || before.place !== place || (scenario !== null && view.version < before.version)) return;
    const fresh = alerts.filter(alert => !before.keys.has(alert.key));
    // A cause that left is forgotten, so its return counts as new.
    for (const alert of fresh) if (!ready(alert)) now.keys.delete(alert.key);
    const count = fresh.filter(ready).length;
    if (count) tell(count);
  });
}
