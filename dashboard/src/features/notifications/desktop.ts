import { useEffect, useRef, useState } from "react";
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
    const note = new Notification(preview ? "AgentRelay preview" : "AgentRelay", { body, tag: "agentrelay-alerts" });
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

// One desktop notification for each new cause, never one for each view. The
// first view of a workspace is what the operator opened, so it announces
// nothing. A cause that arises in quiet hours is announced when they end, if
// it is still there.
export function useDesktopAlerts(alerts: Alert[], workspace: string, preview: boolean, quiet: boolean) {
  const { desktop } = usePreferences();
  const announced = useRef<{ workspace: string; keys: Set<string> }>(undefined);
  const keys = JSON.stringify(alerts.map(alert => alert.key));
  useEffect(() => {
    const now: string[] = JSON.parse(keys);
    const known = announced.current;
    if (!known || known.workspace !== workspace) {
      announced.current = { workspace, keys: new Set(now) };
      return;
    }
    const fresh = now.filter(key => !known.keys.has(key)).length;
    // A cause that left is forgotten, so its return counts as new.
    known.keys = new Set(quiet ? now.filter(key => known.keys.has(key)) : now);
    if (quiet || !fresh || !desktop) return;
    showDesktop(fresh === 1 ? "1 new alert needs your attention."
      : `${fresh} new alerts need your attention.`, preview);
  }, [keys, workspace, preview, quiet, desktop]);
}
