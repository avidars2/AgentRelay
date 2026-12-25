// The role prompts of the simulated workspace, by the rules of the service.
import type { IntentBody, Role } from "../contracts";
import { defaultPrompts, defaultReminder, promptProblem, rolePromptBounds, tidyPrompt } from "../shared/role-prompts";
import { recordAuthority } from "./people";
import { need, type State } from "./types";

type Body<K extends IntentBody["kind"]> = Extract<IntentBody, { kind: K }>;

function seen(state: State, role: Role, version: number) {
  const row = state.view.rolePrompts?.prompts.find(item => item.role === role);
  need(row, "unavailable", "Role prompts are not connected to this workspace service.");
  need(row.version === version, "stale", "This role prompt or its reminder changed after you opened it. Look at it and decide again.");
  return row;
}
function checked(what: "role prompt" | "reminder", text: string | null, standard: string) {
  if (text === null) return standard;
  const problem = promptProblem(what, text);
  need(!problem, "invalid", problem ?? "");
  return tidyPrompt(text);
}

export function setRolePrompt(state: State, { role, promptVersion, prompt }: Body<"role_prompt">) {
  const row = seen(state, role, promptVersion);
  const text = checked("role prompt", prompt, defaultPrompts[role]);
  Object.assign(row, { prompt: text, promptIsDefault: text === defaultPrompts[role], version: row.version + 1 });
  return recordAuthority(state, "role_prompt", row.promptIsDefault ? `The ${role} has the default role prompt again.` : `Changed the role prompt of the ${role}.`, null);
}

export function setRoleReminder(state: State, { role, promptVersion, reminder, every }: Body<"role_reminder">) {
  const row = seen(state, role, promptVersion);
  const { mostEvery } = rolePromptBounds;
  need(every === null || (Number.isInteger(every) && every >= 1 && every <= mostEvery), "invalid",
    `Choose 1 to ${mostEvery.toLocaleString("en-US")} messages, or turn the reminder off.`);
  const text = checked("reminder", reminder, defaultReminder(role));
  Object.assign(row, { reminder: text, reminderIsDefault: text === defaultReminder(role), every, version: row.version + 1 });
  return recordAuthority(state, "role_reminder", every === null ? `The ${role} gets no reminder of its role prompt.`
    : `The ${role} is reminded of its role prompt ${every === 1 ? "with every message" : `once in ${every} messages`}.`, null);
}
