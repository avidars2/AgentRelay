import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import type { IntentBody, Outcome, Role, Scenario, WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { defaultPrompts, defaultReminder } from "../../shared/role-prompts";
import { SectionView } from "../../shell/section";
import { stillDirects } from "./model";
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
    // The next action waits. Call the result to let it go, or to answer it with this.
    hold() {
      const { submit } = world.source;
      let go!: (answer?: Outcome) => void;
      const gate = new Promise<Outcome | undefined>(done => { go = done; });
      world.source.submit = async intent => {
        world.source.submit = submit;
        return await gate ?? submit(intent);
      };
      return (answer?: Outcome) => act(async () => { go(answer); await gate; await new Promise(done => setTimeout(done, 20)); });
    },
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
// A line of the default that is there once.
const line = defaultPrompts.builder.split("\n").filter(Boolean)[3]!;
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
  expect(said).toHaveTextContent("It gives no permission. For a request of an orchestrator the lowest of three holds: its tier, the tier of the chat that reads it, and the role communication limit between them. Spending and uploads always need you, at every tier. The service names the limit with the message. It is an instruction to the chat, and AgentRelay cannot enforce it.");
  expect(said).toHaveTextContent("To let only the primary orchestrator give out work, say so in the role prompts of the builder and the reviewer too. They decide what those chats do with a request of a supporting orchestrator.");
  expect(said).toHaveTextContent("For one from a chat on another computer that is not marked as your own, or from a chat whose working session ended or was revoked, the service tells the chat to show it to you and wait, whatever its role prompt says.");
  expect(said).toHaveTextContent("It asks a chat to answer or start work without a word from you in that chat. Whether the chat does so is up to its model.");
  expect(screen.getByRole("region", { name: "Delegation hierarchy" })).toHaveTextContent("Tasks go from each agent to the ones below it. In messages every orchestrator on this computer directs work, a supporting one too, and no order between them is enforced. So does one on another computer that is marked as your own on both computers. One on any other computer does not direct work here.");
  expect(said).toHaveTextContent("A message stays what another chat wrote.");
  expect(said).toHaveTextContent("The client of each chat still asks about edits and commands as you set it there.");
  expect(said).toHaveTextContent("from the computer where it joined");
});

test("an edit shows what changes and who hears of it, and is sent with the versions that were seen", async () => {
  const { user, sent, view } = await show();
  const before = view();
  await openEditor(user);
  blocked("Save the role prompt");
  await write(user, editor(), defaultPrompts.builder.replace(line, "Ask when a request is unclear."));
  const lines = within(dialog().getByRole("list", { name: "Changed lines" })).getAllByRole("listitem");
  expect(lines.map(item => item.textContent)).toEqual([`Removed ${line}`, "Added Ask when a request is unclear."]);
  const what = dialog().getByRole("region", { name: "What changes" });
  const names = before.agents.filter(agent => agent.role === "builder" && agent.kind === "client" && agent.session && agent.session.expires! > before.now).map(agent => agent.name);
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
  for (const [text, words, length] of [["x".repeat(10_001), "Shorten the role prompt to 10,000 characters. It has 10,001.", "10,001 of 10,000"],
    [secret, /^This role prompt looks like it holds a GitHub token/, `${secret.length} of 10,000`],
    ["Answer\u202e now", /cannot be seen or that changes the direction/, "11 of 10,000"],
    ["   ", "Write a role prompt, or restore the default.", "0 of 10,000"]] as const) {
    await write(user, editor(), text);
    expect(dialog().getByText(words)).toBeVisible();
    expect(dialog().getByText(new RegExp(`^${length} characters$`))).toBeVisible();
    expect(editor()).toBeInvalid();
    blocked("Save the role prompt");
  }
  await write(user, editor(), "x".repeat(10_000));
  expect(editor()).toBeValid();
  expect(save("Save the role prompt")).not.toHaveAttribute("aria-disabled");
  expect(sent).toEqual([]);
});

test("a text that is too long, or has too many lines, is not compared line by line", async () => {
  const { user } = await show();
  await openEditor(user);
  const not = "The changes are not listed, because one of the two texts is too long or has too many lines.";
  await write(user, editor(), "x\n".repeat(20_000));
  expect(dialog().getByText(not)).toBeVisible();
  expect(dialog().queryByRole("list", { name: "Changed lines" })).toBeNull();
  // The refusal still says why.
  expect(dialog().getByText("Shorten the role prompt to 10,000 characters. It has 39,999.")).toBeVisible();
  blocked("Save the role prompt");
  // Within the length it can be saved without the list.
  await write(user, editor(), "x\n".repeat(1_001) + "x");
  expect(dialog().getByText(not)).toBeVisible();
  expect(save("Save the role prompt")).not.toHaveAttribute("aria-disabled");
  await write(user, editor(), "One line.");
  expect(dialog().queryByText(not)).toBeNull();
  expect(dialog().getByRole("list", { name: "Changed lines" })).toHaveTextContent("One line.");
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
  expect(dialog().getByText("The role prompt changed since you began.")).toBeVisible();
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
  const { user, elsewhere, sent, view } = await show();
  await elsewhere(now => ({ kind: "role_prompt", role: "builder", promptVersion: 1, prompt: "Mine.", policyVersion: now.policyVersion }));
  await openEditor(user);
  await write(user, editor(), `${defaultPrompts.builder}\n`);
  await user.click(save("Save the role prompt"));
  expect(sent.at(-1)).toMatchObject({ kind: "role_prompt", prompt: defaultPrompts.builder });
  await expect.poll(() => prompt(view(), "builder").promptIsDefault).toBe(true);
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

const refusal: Outcome = { status: "denied", code: "stale", message: "It changed." };

test.each([["confirmed", undefined], ["refused", refusal]] as const)("a role prompt that is written on while its save waits is kept when it is %s", async (_, answer) => {
  const { user, hold, view } = await show();
  const go = hold();
  await openEditor(user);
  await write(user, editor(), "First.");
  await user.click(save("Save the role prompt"));
  await user.type(editor(), " More.");
  await go(answer);
  expect(prompt(view(), "builder").prompt).toBe(answer ? defaultPrompts.builder : "First.");
  if (answer) await user.click(save("Close"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(row("builder").getByText("Not saved yet")).toBeVisible();
  await openEditor(user);
  expect(editor()).toHaveValue("First. More.");
  // Its own save is no change by somebody else.
  expect(dialog().queryByText(/changed since you began/)).toBeNull();
});

test.each([["confirmed", undefined], ["refused", refusal]] as const)("a reminder that is changed while its save waits is kept when it is %s", async (_, answer) => {
  const { user, hold, view } = await show();
  const go = hold();
  const field = () => dialog().getByRole("textbox", { name: "Reminder" });
  await openReminder(user);
  await user.click(dialog().getByRole("radio", { name: /^With every message/ }));
  await write(user, field(), "First.");
  await user.click(save("Save the reminder"));
  await user.type(field(), " More.");
  await go(answer);
  expect(prompt(view(), "builder")).toMatchObject(answer ? { every: 25, reminderIsDefault: true } : { every: 1, reminder: "First." });
  if (answer) await user.click(save("Close"));
  expect(row("builder").getByText("Not saved yet")).toBeVisible();
  await openReminder(user);
  expect(field()).toHaveValue("First. More.");
  expect(dialog().getByRole("radio", { name: /^With every message/ })).toBeChecked();
  expect(dialog().queryByText(/changed since you began/)).toBeNull();
});

test("a number that is changed while the reminder is saved is kept", async () => {
  const { user, hold, view } = await show();
  const go = hold();
  const field = () => dialog().getByRole("textbox", { name: /^Number of messages/ });
  await openReminder(user);
  await write(user, field(), "10");
  await user.click(save("Save the reminder"));
  await write(user, field(), "12");
  await go();
  expect(prompt(view(), "builder").every).toBe(10);
  expect(row("builder").getByText("Not saved yet")).toBeVisible();
  await openReminder(user);
  expect(field()).toHaveValue("12");
  expect(dialog().queryByText(/changed since you began/)).toBeNull();
});

test("only a default that did not come from this text is named as a change since", async () => {
  const { user, hold, elsewhere, view } = await show();
  const mine = () => elsewhere(now => ({ kind: "role_prompt", role: "builder", promptVersion: prompt(now, "builder").version, prompt: "Mine.", policyVersion: now.policyVersion }));
  await mine();
  const go = hold();
  await openEditor(user);
  await write(user, editor(), defaultPrompts.builder);
  await user.click(save("Save the role prompt"));
  await user.type(editor(), " More.");
  await go();
  expect(prompt(view(), "builder").promptIsDefault).toBe(true);
  await openEditor(user);
  expect(editor()).toHaveValue(`${defaultPrompts.builder} More.`);
  expect(dialog().queryByText(/changed since you began/)).toBeNull();
  await user.click(save("Discard what I wrote"));
  await user.click(save("Close"));
  // A draft on top of "Mine.", and then the other dialog restores the default.
  await mine();
  await openEditor(user);
  await user.type(editor(), " More.");
  await user.click(save("Close"));
  await user.click(row("builder").getByRole("button", { name: "Restore the default role prompt of the builder" }));
  await user.click(save("Restore the default"));
  await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
  await openEditor(user);
  expect(editor()).toHaveValue("Mine. More.");
  expect(dialog().getByText("The role prompt changed since you began.")).toBeVisible();
});

test("a newer text survives an answer that comes to a closed dialog, in another section too", async () => {
  const { user, hold, workspace } = await show();
  const go = hold();
  await openEditor(user);
  await write(user, editor(), "First.");
  await user.click(save("Save the role prompt"));
  await user.click(save("Close"));
  await openEditor(user);
  await write(user, editor(), "Newer text.");
  await user.click(save("Close"));
  act(() => workspace().go("Tasks"));
  await go();
  act(() => workspace().go("Agents"));
  expect(row("builder").getByText("Not saved yet")).toBeVisible();
  await openEditor(user);
  expect(editor()).toHaveValue("Newer text.");
});

test("a reopened dialog is not emptied by the answer to the first save", async () => {
  const { user, hold } = await show();
  const go = hold();
  await openEditor(user);
  await write(user, editor(), "First.");
  await user.click(save("Save the role prompt"));
  await user.click(save("Close"));
  await openEditor(user);
  await go();
  expect(editor()).toHaveValue("First.");
  expect(dialog().getByText(/changed after you opened this/)).toBeVisible();
  await user.click(save("Close"));
  expect(row("builder").queryByText("Not saved yet")).toBeNull();
});

test("a new reminder text is saved with Off, and is there when it is on again", async () => {
  const { user, sent, view } = await show();
  await openReminder(user);
  await write(user, dialog().getByRole("textbox", { name: "Reminder" }), "My new words.");
  await user.click(dialog().getByRole("radio", { name: /^Off/ }));
  expect(dialog().getByRole("list", { name: "Changed lines" })).toHaveTextContent("Added My new words.");
  expect(dialog().getByText("This text is kept for when you turn the reminder on again.")).toBeVisible();
  await user.click(save("Save the reminder"));
  expect(sent[0]).toMatchObject({ reminder: "My new words.", every: null });
  await expect.poll(() => prompt(view(), "builder").every).toBeNull();
  await openReminder(user);
  await user.click(dialog().getByRole("radio", { name: /^With every message/ }));
  expect(dialog().getByRole("textbox", { name: "Reminder" })).toHaveValue("My new words.");
});

test("a reminder text that cannot be saved stays as a draft when the reminder is turned off", async () => {
  const { user, sent, view } = await show();
  await openReminder(user);
  await write(user, dialog().getByRole("textbox", { name: "Reminder" }), "x".repeat(301));
  await user.click(dialog().getByRole("radio", { name: /^Off/ }));
  expect(dialog().getByText(/^The text you wrote is not saved with this\. Shorten the reminder to 300 characters\. It has 301\. It stays here as a draft\.$/)).toBeVisible();
  expect(dialog().getByText("The stored text is kept for when you turn the reminder on again.")).toBeVisible();
  await user.click(save("Save the reminder"));
  expect(sent[0]).toMatchObject({ reminder: null, every: null });
  await expect.poll(() => prompt(view(), "builder").every).toBeNull();
  await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
  expect(row("builder").getByText("Not saved yet")).toBeVisible();
  await openReminder(user);
  blocked("Save the reminder");
  await user.click(dialog().getByRole("radio", { name: /^With every message/ }));
  expect(dialog().getByRole("textbox", { name: "Reminder" })).toHaveValue("x".repeat(301));
});

test("a reminder draft says that the reminder changed since, and takes over what was not touched", async () => {
  const { user, elsewhere, sent, source } = await show();
  await openReminder(user);
  await user.click(dialog().getByRole("radio", { name: /^With every message/ }));
  await user.click(save("Close"));
  await elsewhere(now => ({ kind: "role_reminder", role: "builder", promptVersion: 1, reminder: "Theirs.", every: 7, policyVersion: now.policyVersion }));
  await openReminder(user);
  expect(dialog().getByText("The reminder changed since you began.")).toBeVisible();
  expect(dialog().getByRole("textbox", { name: "Reminder" })).toHaveValue("Theirs.");
  await user.click(save("Save the reminder"));
  expect(sent.at(-1)).toMatchObject({ reminder: "Theirs.", every: 1 });
  // The preview refuses an old version, as the service does.
  const now = await source.snapshot();
  expect(await source.submit({ operationId: "late", expectedVersion: now.version, kind: "role_reminder", role: "builder", promptVersion: 1,
    reminder: null, every: 3, policyVersion: now.policyVersion })).toMatchObject({ status: "denied", code: "stale" });
});

test("the reminder and the restore dialog say that the role changed after they were opened", async () => {
  const { user, elsewhere } = await show();
  const notice = "The role prompt or the reminder of the builder changed after you opened this.";
  await openReminder(user);
  expect(dialog().queryByText(notice)).toBeNull();
  await elsewhere(now => ({ kind: "role_prompt", role: "builder", promptVersion: 1, prompt: "Theirs.", policyVersion: now.policyVersion }));
  expect(dialog().getByText(notice)).toBeVisible();
  await user.click(save("Close"));
  await user.click(row("builder").getByRole("button", { name: "Restore the default role prompt of the builder" }));
  expect(dialog().queryByText(notice)).toBeNull();
  await elsewhere(now => ({ kind: "role_prompt", role: "builder", promptVersion: 2, prompt: "Theirs again.", policyVersion: now.policyVersion }));
  expect(dialog().getByText(notice)).toBeVisible();
});

test("a text that a retry saved does not come back as a draft after a later change", async () => {
  const { user, answers, elsewhere, workspace } = await show();
  const again = async () => {
    await dialog().findByText("No answer. It may have happened.");
    await user.click(save("Close"));
    // The answer comes while the section is gone.
    act(() => workspace().go("Tasks"));
    await act(async () => { await workspace().retry(workspace().notices.find(notice => notice.intent)!); });
  };
  answers.push({ status: "unknown", message: "No answer." });
  await openEditor(user);
  await write(user, editor(), "Mine.");
  await user.click(save("Save the role prompt"));
  await again();
  await elsewhere(now => ({ kind: "role_prompt", role: "builder", promptVersion: 2, prompt: "Theirs.", policyVersion: now.policyVersion }));
  act(() => workspace().go("Agents"));
  answers.push({ status: "unknown", message: "No answer." });
  await openReminder(user);
  await user.click(dialog().getByRole("radio", { name: /^With every message/ }));
  await user.click(save("Save the reminder"));
  await again();
  await elsewhere(now => ({ kind: "role_reminder", role: "builder", promptVersion: 4, reminder: null, every: 9, policyVersion: now.policyVersion }));
  act(() => workspace().go("Agents"));
  expect(row("builder").queryByText("Not saved yet")).toBeNull();
  await openEditor(user);
  expect(editor()).toHaveValue("Theirs.");
  await user.click(save("Close"));
  await openReminder(user);
  expect(dialog().getByRole("textbox", { name: /^Number of messages/ })).toHaveValue("9");
});

test("ended sessions and managed guests are not named, and a guest has no link", async () => {
  const view = fixture("Joined chats");
  const [ended, guest] = view.agents.filter(agent => agent.role === "builder" && agent.kind === "client");
  ended!.session!.expires = view.now - 1;
  guest!.kind = "guest";
  const { user, workspace } = await show(view);
  await openEditor(user);
  const what = dialog().getByRole("region", { name: "What changes" });
  expect(what).not.toHaveTextContent(ended!.name);
  expect(what).not.toHaveTextContent(guest!.name);
  await user.click(save("Close"));
  act(() => workspace().select({ agent: guest!.id }));
  expect(screen.getByRole("region", { name: `Details of ${guest!.name}` })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Read its role prompt" })).toBeNull();
});

test("a field names its length and its problem, and Discard leads back to it", async () => {
  const { user } = await show();
  await openEditor(user);
  await write(user, editor(), "x".repeat(10_001));
  expect(editor()).toHaveAccessibleDescription(/10,001 of 10,000 characters.*Shorten the role prompt/);
  await user.click(save("Discard what I wrote"));
  expect(editor()).toHaveFocus();
  await user.type(editor(), "  ");
  expect(dialog().getByText("The text stays as it is.")).toBeVisible();
  await write(user, editor(), defaultPrompts.builder.replaceAll("\n\n", "\n"));
  expect(dialog().getByText("Only spaces or empty lines change.")).toBeVisible();
});

test("the reminder that is stored cannot be saved again, and 1,000 may be written as the hint does", async () => {
  const { user, sent } = await show();
  await openReminder(user);
  blocked("Save the reminder");
  await user.click(dialog().getByRole("radio", { name: /^Off/ }));
  await user.click(dialog().getByRole("radio", { name: /^Once in/ }));
  expect(dialog().getByText("Nothing yet.")).toBeVisible();
  blocked("Save the reminder");
  await user.click(save("Close"));
  expect(row("builder").queryByText("Not saved yet")).toBeNull();
  await openReminder(user);
  await write(user, dialog().getByRole("textbox", { name: /^Number of messages/ }), "1,000");
  await user.click(save("Save the reminder"));
  expect(sent[0]).toMatchObject({ every: 1_000 });
});

test("a link is used once, a change of one's own is no warning, and History names a changed reminder", async () => {
  const { user, workspace, view } = await show();
  await user.click(within(screen.getByRole("region", { name: "Roles" })).getByRole("button", { name: "Role prompt of the reviewer" }));
  act(() => workspace().go("Tasks"));
  act(() => workspace().go("Agents"));
  expect(row("reviewer").getByText(/^Read the role prompt/).closest("details")).not.toHaveAttribute("open");
  // The view can bring the change before the answer comes.
  const { submit } = workspace().source;
  let go!: () => void;
  const gate = new Promise<void>(done => { go = done; });
  workspace().source.submit = async intent => { const answer = await submit(intent); await gate; return answer; };
  await openReminder(user);
  await user.click(dialog().getByRole("radio", { name: /^Off/ }));
  await user.click(save("Save the reminder"));
  await expect.poll(() => prompt(view(), "builder").every).toBeNull();
  expect(dialog().queryByText(/changed after you opened this/)).toBeNull();
  await act(async () => { go(); await gate; });
  await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
  act(() => workspace().go("History"));
  await expect.poll(() => screen.getAllByText("The builder gets no reminder of its role prompt.").map(item => item.closest(".history-entry")?.textContent).join())
    .toContain("Reminder changed");
});

test("while a dialog is open, its role is marked as not saved only when something differs", async () => {
  const { user } = await show();
  // Taken before: an open dialog hides the page from a search by role.
  const builder = row("builder");
  await openEditor(user);
  await user.type(editor(), " More.");
  expect(builder.getByText("Not saved yet")).toBeInTheDocument();
  await write(user, editor(), defaultPrompts.builder);
  expect(builder.queryByText("Not saved yet")).toBeNull();
  await user.click(save("Close"));
  await openReminder(user);
  await user.click(dialog().getByRole("radio", { name: /^Off/ }));
  expect(builder.getByText("Not saved yet")).toBeInTheDocument();
  await user.click(dialog().getByRole("radio", { name: /^Once in/ }));
  expect(builder.queryByText("Not saved yet")).toBeNull();
});

const goesOn = "Iris goes on directing work in messages until it is paused, revoked, given another role or its working session ends.";
async function menu(user: ReturnType<typeof userEvent.setup>, agent: string, item: string) {
  await user.click(within(screen.getByRole("region", { name: "Delegation hierarchy" })).getByRole("button", { name: `Actions for ${agent}` }));
  await user.click(screen.getByRole("menuitem", { name: item }));
  await screen.findByRole("dialog");
}

test("the dialogs that take the primary place from an orchestrator say that it goes on directing", async () => {
  const { user, elsewhere } = await show();
  await elsewhere(view => ({ kind: "role", agentId: "sable", role: "orchestrator", primary: false, policyVersion: view.policyVersion }));
  const changes = () => dialog().getByRole("region", { name: "What changes" });
  await menu(user, "Sable", "Make primary orchestrator");
  expect(changes()).toHaveTextContent(`Iris stops being primary orchestrator and becomes supporting. ${goesOn}`);
  await user.click(dialog().getByRole("button", { name: "Keep as is" }));
  await menu(user, "Iris", "Replace Iris");
  await user.selectOptions(dialog().getByLabelText(/^Replacement/), "sable");
  expect(changes()).toHaveTextContent(`Iris stops being primary and becomes supporting. ${goesOn}`);
  await user.click(dialog().getByRole("button", { name: "Keep as is" }));
  // A paused one directs nothing already.
  await elsewhere(view => ({ kind: "pause", agentId: "iris", paused: true, policyVersion: view.policyVersion }));
  await menu(user, "Sable", "Make primary orchestrator");
  expect(changes()).toHaveTextContent("Iris stops being primary orchestrator and becomes supporting.");
  expect(changes()).not.toHaveTextContent("goes on directing");
});

test("it says nothing about directing for another role", async () => {
  const { user } = await show();
  await menu(user, "Sable", "Make primary builder");
  expect(dialog().getByRole("region", { name: "What changes" })).not.toHaveTextContent("goes on directing");
});

test("a primary orchestrator that is made supporting goes on directing, and nothing is said of one that is not a chat of this computer", async () => {
  const { user, elsewhere, view } = await show();
  const changes = () => dialog().getByRole("region", { name: "What changes" });
  await menu(user, "Iris", "Make supporting orchestrator");
  expect(changes()).toHaveTextContent("No agent becomes primary orchestrator in its place.");
  expect(changes()).toHaveTextContent(goesOn);
  await user.click(dialog().getByRole("button", { name: "Keep as is" }));
  await menu(user, "Iris", "Change role or position");
  await user.selectOptions(dialog().getByLabelText("Role"), "reviewer");
  expect(changes()).not.toHaveTextContent("goes on directing");
  await user.click(dialog().getByRole("button", { name: "Keep as is" }));
  await elsewhere(seen => ({ kind: "role", agentId: "sable", role: "orchestrator", primary: false, policyVersion: seen.policyVersion }));
  const iris = view().agents.find(agent => agent.id === "iris")!;
  expect(stillDirects(view(), iris, "orchestrator")).toBe(goesOn);
  for (const kind of ["remote", "guest"] as const) expect(stillDirects(view(), { ...iris, kind }, "orchestrator")).toBeNull();
});
