// The role prompts and their reminders. They tell a chat what to do with messages
// and give it no authority, so the policy version stays. Neither the receipt nor the
// history holds a text.
import type { Role } from "../../../dashboard/src/contracts.js";
import { promptProblem, rolePromptBounds } from "../../../dashboard/src/shared/role-prompts.js";
import type { RolePrompts } from "../text/role-prompts.js";
import type { Committed } from "./ledger.js";
import { checkPolicy, need } from "./refusal.js";
import type { Body, Step } from "./tasks.js";

export type RolePromptControls = Pick<RolePrompts, "of" | "setPrompt" | "setReminder">;
export const noPrompts = "Role prompts are not connected to this workspace service.";

function seen(prompts: RolePromptControls, role: Role, version: number) {
  need(prompts.of(role).version === version, "stale", "This role prompt or its reminder changed after you opened it. Look at it and decide again.");
}
function check(what: "role prompt" | "reminder", text: string | null) {
  const problem = text === null ? null : promptProblem(what, text);
  need(!problem, "invalid", problem!);
}

export function rolePrompt({ tx }: Step, { role, promptVersion, prompt, policyVersion }: Body<"role_prompt">, prompts: RolePromptControls): Committed {
  checkPolicy(tx, policyVersion);
  seen(prompts, role, promptVersion);
  check("role prompt", prompt);
  const now = prompts.setPrompt(role, prompt);
  return { target: role, result: { promptVersion: now.version, isDefault: now.promptIsDefault },
    summary: now.promptIsDefault ? `The ${role} has the default role prompt again.` : `Changed the role prompt of the ${role}.` };
}

export function roleReminder({ tx }: Step, { role, promptVersion, reminder, every, policyVersion }: Body<"role_reminder">,
  prompts: RolePromptControls): Committed {
  checkPolicy(tx, policyVersion);
  seen(prompts, role, promptVersion);
  const most = rolePromptBounds.mostEvery;
  need(every === null || (every >= 1 && every <= most), "invalid", `Choose 1 to ${most.toLocaleString("en-US")} messages, or turn the reminder off.`);
  check("reminder", reminder);
  const now = prompts.setReminder(role, reminder, every);
  return { target: role, result: { promptVersion: now.version, isDefault: now.reminderIsDefault, every },
    summary: every === null ? `The ${role} gets no reminder of its role prompt.`
      : `The ${role} is reminded of its role prompt ${every === 1 ? "with every message" : `once in ${every} messages`}.` };
}
