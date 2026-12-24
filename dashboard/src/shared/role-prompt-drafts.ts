// What the operator wrote for a role prompt or a reminder and has not saved. It is kept
// with the drafts of the workspace, so it outlives the dialog and the section.
import type { Intent, Role, RolePrompt } from "../contracts";
import { defaultPrompts, defaultReminder, firstEvery, tidyPrompt } from "./role-prompts";

// saved: the service has exactly this, so it goes as soon as its dialog is closed.
export type PromptDraft = { text: string; base: string; saved?: true };
export type Often = "some" | "every" | "off";
// Only what the operator touched. The rest follows the stored reminder.
export type ReminderDraft = { text?: string; mode?: Often; every?: string; saved?: true;
  base: { text: string; every: number | null } };
export const promptKey = (role: Role) => `role-prompt.${role}`;
export const reminderKey = (role: Role) => `role-reminder.${role}`;

export const stored = (row: Pick<RolePrompt, "reminder" | "every">) => ({ text: row.reminder,
  mode: (row.every === null ? "off" : row.every === 1 ? "every" : "some") as Often,
  every: String(row.every && row.every > 1 ? row.every : firstEvery) });
// The number as it was typed, also as "1,000". Null: no whole number above 0.
export function everyOf(mode: Often, typed: string) {
  if (mode !== "some") return mode === "off" ? null : 1;
  const value = Number(typed.trim().replace(/^(\d),(\d{3})$/, "$1$2") || NaN);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

// A confirmed action settles what it sent and nothing that was written since. This runs
// for each answer, so also for a retry, a closed dialog and another section.
export function settleDrafts(drafts: Record<string, unknown>, intent: Intent): Record<string, unknown> {
  if (intent.kind === "role_prompt") {
    const key = promptKey(intent.role), draft = drafts[key] as PromptDraft | undefined;
    if (!draft) return drafts;
    const sent = intent.prompt ?? defaultPrompts[intent.role];
    if (tidyPrompt(draft.text) === sent) return { ...drafts, [key]: { ...draft, base: sent, saved: true } };
    // Null is sent only by the dialog that restores the default. This text began on what was there before.
    return intent.prompt === null ? drafts : { ...drafts, [key]: { ...draft, base: sent } };
  }
  if (intent.kind !== "role_reminder") return drafts;
  const key = reminderKey(intent.role), draft = drafts[key] as ReminderDraft | undefined;
  if (!draft) return drafts;
  const base = { text: intent.reminder ?? defaultReminder(intent.role), every: intent.every };
  const now = { ...stored({ reminder: base.text, every: base.every }), ...draft };
  const text = tidyPrompt(now.text) !== base.text, often = everyOf(now.mode, now.every) !== base.every;
  if (!text && !often) return { ...drafts, [key]: { ...draft, base, saved: true } };
  return { ...drafts, [key]: { base, ...text && { text: now.text }, ...often && { mode: now.mode, every: now.every } } satisfies ReminderDraft };
}
