import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import type { IntentBody, Role, Scenario, WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { defaultPrompts, defaultReminder } from "../../shared/role-prompts";
import { SectionView } from "../../shell/section";
import { closeSources, open } from "../machines/harness.test-support";

afterEach(() => { cleanup(); closeSources(); });

async function show(start: Scenario | WorkspaceView = "Joined chats", section = "agents") {
  location.hash = `#/A/${section}`;
  const world = await open(start, <SectionView />);
  return { ...world, user: userEvent.setup(),
    // The same operator in another tab.
    elsewhere: (body: (view: WorkspaceView) => IntentBody) => act(async () => {
      const view = await world.source.snapshot();
      const outcome = await world.source.submit({ operationId: `elsewhere-${view.version}`, expectedVersion: view.version, ...body(view) });
      expect(outcome.status).toBe("confirmed");
      world.sent.pop();
    }),
    view: () => world.workspace().view };
}
const panel = () => within(screen.getByRole("region", { name: "Role prompts" }));
const row = (role: Role) => within(panel().getByRole("heading", { name: new RegExp(`^${role}$`, "i") }).closest("li")!);
const dialog = () => within(screen.getByRole("dialog"));
const prompt = (view: WorkspaceView, role: Role) => view.rolePrompts!.prompts.find(item => item.role === role)!;
const editor = () => dialog().getByRole("textbox", { name: "Role prompt" });
async function write(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) {
  await user.clear(field);
  await user.click(field);
  await user.paste(text);
}
const openEditor = async (user: ReturnType<typeof userEvent.setup>, role: Role = "builder") =>
  user.click(row(role).getByRole("button", { name: `Edit the role prompt of the ${role}` }));
const openReminder = async (user: ReturnType<typeof userEvent.setup>, role: Role = "builder") =>
  user.click(row(role).getByRole("button", { name: `Change the reminder of the ${role}` }));
const save = (name: string) => dialog().getByRole("button", { name });
const blocked = (name: string) => expect(save(name)).toHaveAttribute("aria-disabled", "true");

test("the panel shows each role prompt in full, and what one can and cannot do", async () => {
  const { user } = await show();
  for (const role of ["orchestrator", "builder", "reviewer"] as const) {
    expect(row(role).getByText("Default")).toBeVisible();
    await user.click(row(role).getByText(/^Read the role prompt/));
    expect(row(role).getByText((_, element) => element?.tagName === "PRE").textContent).toBe(defaultPrompts[role]);
    expect(row(role).getByText(/Once in 25 messages, default text/)).toBeVisible();
    expect(row(role).getByText(`“${defaultReminder(role)}”`)).toBeVisible();
  }
  const said = screen.getByRole("region", { name: "Role prompts" });
  expect(said).toHaveTextContent("The tier of the chat stays the ceiling. For a request in a message, the tier is an instruction to the chat that AgentRelay cannot enforce.");
  expect(said).toHaveTextContent("For one from a chat on another computer, or from a managed guest, the service tells the chat to show it to you and wait, whatever its role prompt says.");
  expect(said).toHaveTextContent("A message stays what another chat wrote.");
  expect(said).toHaveTextContent("The client of each chat still asks about edits and commands as you set it there.");
  expect(said).toHaveTextContent("from the computer where it joined");
});

test("an edit shows what changes and who hears of it, and is sent with the versions that were seen", async () => {
  const { user, sent, view } = await show();
  const before = view();
  await openEditor(user);
  blocked("Save the role prompt");
  await write(user, editor(), defaultPrompts.builder.replace("If a request is unclear, ask before you build.", "Ask when a request is unclear."));
  const lines = within(dialog().getByRole("list", { name: "Changed lines" })).getAllByRole("listitem");
  expect(lines.map(line => line.textContent)).toEqual(["Removed If a request is unclear, ask before you build.", "Added Ask when a request is unclear."]);
  const what = dialog().getByRole("region", { name: "What changes" });
  const names = before.agents.filter(agent => agent.role === "builder" && agent.kind === "client" && agent.session && agent.session.expires > before.now).map(agent => agent.name);
  expect(names.length).toBeGreaterThan(0);
  expect(what).toHaveTextContent(names.join(", "));
  expect(what).toHaveTextContent(/next checks? (its|their) status, looks? at (its|their) inbox or waits? for messages\. Until then the old one holds\./);
  expect(what).toHaveTextContent("It changes no tier and no role communication limit.");
  await user.click(save("Save the role prompt"));
  await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ kind: "role_prompt", role: "builder", promptVersion: 1, policyVersion: before.policyVersion });
  expect(prompt(view(), "builder").prompt).toContain("Ask when a request is unclear.");
  expect(row("builder").getByText("Edited")).toBeVisible();
  expect(row("builder").queryByText("Not saved yet")).toBeNull();
  expect(row("reviewer").getByText("Default")).toBeVisible();
});

test("a text that cannot be saved is named while it is written, with its length", async () => {
  const { user, sent } = await show();
  await openEditor(user);
  // Built here so no file holds anything that looks like a real credential.
  const secret = `Use gh${"p_"}${"aBcDeFgHiJkLmNoPqRsTuVwXyZ0123"} for it.`;
  for (const [text, words, length] of [["x".repeat(2_001), "Shorten the role prompt to 2,000 characters. It has 2,001.", "2,001 of 2,000"],
    [secret, /^This role prompt looks like it holds a GitHub token/, `${secret.length} of 2,000`],
    ["Answer\u202e now", /cannot be seen or that changes the direction/, "11 of 2,000"],
    ["   ", "Write a role prompt, or restore the default.", "0 of 2,000"]] as const) {
    await write(user, editor(), text);
    expect(dialog().getByText(words)).toBeVisible();
    expect(dialog().getByText(new RegExp(`^${length} characters$`))).toBeVisible();
    expect(editor()).toBeInvalid();
    blocked("Save the role prompt");
  }
  await write(user, editor(), "x".repeat(2_000));
  expect(editor()).toBeValid();
  expect(save("Save the role prompt")).not.toHaveAttribute("aria-disabled");
  expect(sent).toEqual([]);
});

test("what was written stays when the dialog is closed, and can be discarded", async () => {
  const { user, sent, workspace } = await show();
  await openEditor(user);
  await write(user, editor(), "Answer each question.");
  await user.click(save("Close"));
  act(() => workspace().go("Tasks"));
  act(() => workspace().go("Agents"));
  expect(row("builder").getByText("Not saved yet")).toBeVisible();
  await openEditor(user);
  expect(editor()).toHaveValue("Answer each question.");
  await user.click(save("Discard what I wrote"));
  expect(editor()).toHaveValue(defaultPrompts.builder);
  await user.click(save("Close"));
  expect(row("builder").queryByText("Not saved yet")).toBeNull();
  await openReminder(user);
  await user.click(dialog().getByRole("radio", { name: /^Off/ }));
  await user.click(save("Close"));
  expect(row("builder").getByText("Not saved yet")).toBeVisible();
  expect(sent).toEqual([]);
});

test("a text that was saved is no draft any more, also when its answer came with a retry", async () => {
  const { user, answers, workspace, view } = await show();
  await openEditor(user);
  await write(user, editor(), "Mine.");
  answers.push({ status: "unknown", message: "No answer." });
  await user.click(save("Save the role prompt"));
  await dialog().findByText("No answer. It may have happened.");
  await user.click(save("Close"));
  await act(async () => { await workspace().retry(workspace().notices.find(notice => notice.intent)!); });
  expect(prompt(view(), "builder").prompt).toBe("Mine.");
  const clean = async () => {
    await openEditor(user);
    expect(dialog().queryByText(/changed since you began/)).toBeNull();
    expect(dialog().queryByRole("button", { name: "Discard what I wrote" })).toBeNull();
  };
  await clean();
  await write(user, editor(), "Mine again.");
  await user.click(save("Save the role prompt"));
  await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
  await clean();
  expect(editor()).toHaveValue("Mine again.");
  expect(workspace().drafts).not.toHaveProperty(["role-prompt.builder"]);
});

test("a change in another tab is said at once, refused as stale, and the text is kept to compare", async () => {
  const { user, elsewhere, view } = await show();
  await openEditor(user);
  await write(user, editor(), "Mine.");
  expect(dialog().queryByText(/changed after you opened this/)).toBeNull();
  await elsewhere(now => ({ kind: "role_prompt", role: "builder", promptVersion: 1, prompt: "Theirs.", policyVersion: now.policyVersion }));
  expect(dialog().getByText("The role prompt or the reminder of the builder changed after you opened this.")).toBeVisible();
  expect(dialog().getByText(/What you wrote stays\./)).toBeVisible();
  await user.click(save("Save the role prompt"));
  await user.click(await dialog().findByRole("button", { name: "Review the latest state" }));
  expect(editor()).toHaveValue("Mine.");
  expect(dialog().getByText("The role prompt changed since you began this text.")).toBeVisible();
  expect(dialog().getByRole("list", { name: "Changed lines" })).toHaveTextContent("Removed Theirs.Added Mine.");
  await user.click(save("Save the role prompt"));
  await expect.poll(() => prompt(view(), "builder").prompt).toBe("Mine.");
});

test("a change of the access rules is said too, and one of another role is not", async () => {
  const { user, elsewhere } = await show();
  await openEditor(user);
  await elsewhere(now => ({ kind: "role_prompt", role: "reviewer", promptVersion: 1, prompt: "Theirs.", policyVersion: now.policyVersion }));
  expect(dialog().queryByText(/changed after you opened this/)).toBeNull();
  await elsewhere(now => ({ kind: "freeze", enabled: true, policyVersion: now.policyVersion }));
  expect(dialog().getByText("The access rules changed after you opened this.")).toBeVisible();
});

test("the default can be restored, and cannot when it is there already", async () => {
  const { user, elsewhere, sent, view } = await show();
  const restore = () => row("builder").getByRole("button", { name: "Restore the default role prompt of the builder" });
  expect(restore()).toHaveAttribute("aria-disabled", "true");
  expect(restore()).toHaveAccessibleDescription("This is the default role prompt.");
  await elsewhere(now => ({ kind: "role_prompt", role: "builder", promptVersion: 1, prompt: "Mine.", policyVersion: now.policyVersion }));
  await user.click(restore());
  expect(dialog().getByText(/is replaced and is not kept/)).toBeVisible();
  expect(dialog().getByRole("list", { name: "Changed lines" })).toHaveTextContent("Removed Mine.");
  await user.click(save("Restore the default"));
  await expect.poll(() => prompt(view(), "builder").promptIsDefault).toBe(true);
  expect(sent.at(-1)).toMatchObject({ kind: "role_prompt", prompt: null, promptVersion: 2 });
  expect(restore()).toHaveFocus();
});

test("writing the default by hand restores it, so it follows an update", async () => {
  const { user, elsewhere, sent } = await show();
  await elsewhere(now => ({ kind: "role_prompt", role: "builder", promptVersion: 1, prompt: "Mine.", policyVersion: now.policyVersion }));
  await openEditor(user);
  await write(user, editor(), `${defaultPrompts.builder}\n`);
  await user.click(save("Save the role prompt"));
  expect(sent.at(-1)).toMatchObject({ kind: "role_prompt", prompt: null });
});

test("the reminder can be turned off, and nothing in the text stands in the way", async () => {
  const { user, sent, view } = await show();
  await openReminder(user);
  expect(dialog().getByText("A weaker model or client may need the reminder more often. A strong one may need none.")).toBeVisible();
  expect(dialog().getByText(/^A chat hears its full role prompt when its working session starts, when the prompt, its role or its tier changes, and when its connector connects again\./)).toBeVisible();
  expect(dialog().getByRole("radio", { name: /^Once in a number of messages/ })).toBeChecked();
  expect(dialog().getByRole("textbox", { name: /^Number of messages/ })).toHaveValue("25");
  await write(user, dialog().getByRole("textbox", { name: "Reminder" }), "x".repeat(301));
  expect(dialog().getByText("Shorten the reminder to 300 characters. It has 301.")).toBeVisible();
  blocked("Save the reminder");
  await user.click(dialog().getByRole("radio", { name: /^Off/ }));
  expect(dialog().getByRole("radio", { name: /^Off/ }).closest("label")).toHaveTextContent("The chat hears only the full role prompt, at the moments above.");
  expect(dialog().getByText("Now").nextElementSibling).toHaveTextContent("Once in 25 messages");
  expect(dialog().getByText("After").nextElementSibling).toHaveTextContent("Off");
  await user.click(save("Save the reminder"));
  await expect.poll(() => prompt(view(), "builder").every).toBeNull();
  expect(sent[0]).toMatchObject({ kind: "role_reminder", role: "builder", promptVersion: 1, reminder: null, every: null });
  expect(row("builder").getByText(/^Off$/)).toBeVisible();
});

test("turning the reminder off keeps a text of the operator", async () => {
  const { user, elsewhere, sent } = await show();
  await elsewhere(now => ({ kind: "role_reminder", role: "builder", promptVersion: 1, reminder: "Stay on it.", every: 5, policyVersion: now.policyVersion }));
  expect(row("builder").getByText(/Once in 5 messages, your own text/)).toBeVisible();
  await openReminder(user);
  await user.click(dialog().getByRole("radio", { name: /^Off/ }));
  await user.click(save("Save the reminder"));
  expect(sent.at(-1)).toMatchObject({ reminder: "Stay on it.", every: null, promptVersion: 2 });
});

test("the reminder goes down to every message, with its own text, and back to the default text", async () => {
  const { user, sent, view } = await show();
  await openReminder(user);
  await user.click(dialog().getByRole("radio", { name: /^With every message/ }));
  await write(user, dialog().getByRole("textbox", { name: "Reminder" }), "You are the builder.");
  await user.click(save("Save the reminder"));
  await expect.poll(() => prompt(view(), "builder").every).toBe(1);
  expect(sent[0]).toMatchObject({ reminder: "You are the builder.", every: 1 });
  expect(row("builder").getByText(/With every message, your own text/)).toBeVisible();
  await openReminder(user);
  await user.click(save("Use the default text"));
  expect(dialog().getByText("This is the default text.")).toBeVisible();
  await user.click(save("Save the reminder"));
  expect(sent[1]).toMatchObject({ reminder: null, every: 1, promptVersion: 2 });
});

test("only a whole number from 1 to 1,000 is taken", async () => {
  const { user, sent } = await show();
  await openReminder(user);
  const field = dialog().getByRole("textbox", { name: /^Number of messages/ });
  for (const wrong of ["0", "2.5", "1001", "many"]) {
    await write(user, field, wrong);
    expect(field).toBeInvalid();
    expect(dialog().getByText("Enter a whole number from 1 to 1,000.")).toBeVisible();
    blocked("Save the reminder");
  }
  await write(user, field, "1000");
  await user.click(save("Save the reminder"));
  expect(sent[0]).toMatchObject({ every: 1_000, reminder: null });
});

test("a freeze does not stop a change, and the dialog says what it holds back", async () => {
  const { user, elsewhere, view } = await show();
  await elsewhere(now => ({ kind: "freeze", enabled: true, policyVersion: now.policyVersion }));
  await openEditor(user);
  await write(user, editor(), "Mine.");
  expect(dialog().getByText("Everything is frozen. You can change this now. No message is handed over until you resume. Until then a chat hears of it only when it checks its status.")).toBeVisible();
  await user.click(save("Save the role prompt"));
  await expect.poll(() => prompt(view(), "builder").prompt).toBe("Mine.");
});

test("a role without a chat here says so", async () => {
  const { user } = await show("Normal day");
  await openEditor(user);
  expect(dialog().getByText("No builder that joined here through a connector has a working session now. It holds for the next one.")).toBeVisible();
});

test("a service without role prompts says so, and no link leads to them", async () => {
  const view = fixture("Joined chats");
  delete view.rolePrompts;
  await show(view);
  expect(panel().getByText("This service has no role prompts. Tell each chat yourself what to do with a message.")).toBeVisible();
  expect(screen.queryByRole("button", { name: /role prompt/i })).toBeNull();
  cleanup();
  await show(view, "approvals");
  expect(screen.queryByRole("button", { name: /role prompt/i })).toBeNull();
});

test("a service that cannot change them yet shows them with the reason", async () => {
  const view = fixture("Joined chats");
  view.capabilities.role_prompt = view.capabilities.role_reminder = { available: false, reason: "Not connected yet." };
  await show(view);
  for (const name of ["Edit the role prompt", "Restore the default role prompt", "Change the reminder"]) {
    const button = row("builder").getByRole("button", { name: `${name} of the builder` });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription("Not connected yet.");
  }
});

test("the roles, an agent and the limits between roles lead to the right role prompt", async () => {
  const { user, workspace } = await show();
  const opened = (role: Role) => {
    const summary = row(role).getByText(/^Read the role prompt/);
    expect(summary.closest("details")).toHaveAttribute("open");
    expect(summary).toHaveFocus();
  };
  await user.click(within(screen.getByRole("region", { name: "Roles" })).getByRole("button", { name: "Role prompt of the reviewer" }));
  opened("reviewer");
  expect(row("builder").getByText(/^Read the role prompt/).closest("details")).not.toHaveAttribute("open");
  const builder = workspace().view.agents.find(agent => agent.role === "builder" && agent.kind === "client")!;
  act(() => workspace().select({ agent: builder.id }));
  await user.click(screen.getByRole("button", { name: "Read its role prompt" }));
  opened("builder");
  act(() => workspace().go("Approvals"));
  await user.click(screen.getByRole("button", { name: "Show the role prompts in Agents" }));
  opened("orchestrator");
});

test("a chat on another computer is said to get its role prompt there", async () => {
  const { workspace } = await show("Paired computers");
  const away = workspace().view.agents.find(agent => agent.kind === "remote")!;
  const place = workspace().view.machines.find(machine => machine.id === away.machine)!.name;
  act(() => workspace().select({ agent: away.id }));
  expect(screen.getByRole("region", { name: `Details of ${away.name}` })).toHaveTextContent(`It gets its role prompt from ${place}, not from here.`);
  expect(screen.queryByRole("button", { name: "Read its role prompt" })).toBeNull();
});

test("a change without an answer is named in Agents, and one that was done is in History", async () => {
  const { user, answers, workspace } = await show();
  answers.push({ status: "unknown", message: "No answer." });
  await openEditor(user);
  await write(user, editor(), "Mine.");
  await user.click(save("Save the role prompt"));
  await dialog().findByText("No answer. It may have happened.");
  await user.click(save("Close"));
  expect(screen.getByText("No answer arrived for 1 action.").parentElement).toHaveTextContent("Change the role prompt of the builder");
  await openEditor(user, "reviewer");
  await write(user, editor(), "Check it.");
  await user.click(save("Save the role prompt"));
  await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
  act(() => workspace().go("History"));
  // The notice of the action has the same words.
  await expect.poll(() => screen.getAllByText("Changed the role prompt of the reviewer.").map(item => item.closest(".history-entry")?.textContent).join())
    .toContain("Role prompt changed");
});
