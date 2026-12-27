// The page of a remote browser: which buttons are off, what they say, and what the dialogs say before
// anything is sent. The engine of the preview answers, behind the same rule as the service.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { IntentBody, Scenario, Section, WorkspaceView } from "../contracts";
import { fixture } from "../fixtures";
import { closeSources, open } from "../features/machines/harness.test-support";
import { rejectedForNow } from "../features/approvals/model";
import { likely, offered } from "../features/tasks/model";
import { createPreview } from "../preview";
import { previewSource } from "../preview/source";
import { plainSent, stricterSent } from "../shared/remote-view";
import { ShellBar } from "./bar";
import { SectionView } from "./section";

afterEach(() => { cleanup(); closeSources(); });
beforeEach(() => { location.hash = ""; });
const user = userEvent.setup();
const madeUp = `ghp_${"a1".repeat(12)}`;
const needsProof = "This needs your passkey.";

async function at(start: Scenario | WorkspaceView, section: Section, remote: "full" | "stricter" | null = "full") {
  location.hash = `#/A/${section.toLowerCase()}`;
  return open(start, <SectionView />, remote);
}
const isOff = (button: HTMLElement) => button.getAttribute("aria-disabled") === "true";
const button = (name: string | RegExp, inside: HTMLElement = document.body) => within(inside).getByRole("button", { name });
const reasonOf = (item: HTMLElement) => document.getElementById(item.getAttribute("aria-describedby")!)!;
const dialog = () => screen.getByRole("dialog");
// A reason that only a tooltip or a screen reader gives is not in words on a phone.
const says = (text: string | RegExp) => screen.getAllByText(text).some(item => !item.closest(".sr-only"));

test("approving says before the tap that it needs a proof, and rejecting does not", async () => {
  const { sent } = await at("Approvals pending", "Approvals");
  await user.click(button("Reject"));
  expect(dialog()).not.toHaveTextContent(needsProof);
  await user.keyboard("{Escape}");
  await user.click(button(/^(Approve|Confirm result)$/));
  expect(within(dialog()).getByText(needsProof)).toBeVisible();
  await user.type(within(dialog()).getByRole("textbox"), "Read it");
  const confirm = within(dialog()).getByRole("button", { name: /^(Approve|Confirm result)$/ });
  await waitFor(() => expect(isOff(confirm)).toBe(false));
  await user.click(confirm);
  expect(sent).toEqual([expect.objectContaining({ kind: "decide", approved: true })]);
});

test("an approval without a note asks for its proof, and nothing goes before the touch", async () => {
  const { sent, asked, workspace } = await at("Approvals pending", "Approvals");
  await user.click(button(/Start merge work/));
  await user.click(button("Approve"));
  expect(within(dialog()).getByText(needsProof)).toBeVisible();
  expect(within(dialog()).getByRole("textbox")).not.toBeRequired();
  const confirm = within(dialog()).getByRole("button", { name: "Approve" });
  await waitFor(() => expect(isOff(confirm)).toBe(false));
  expect([asked.length, sent]).toEqual([1, []]);
  await user.click(confirm);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(sent).toEqual(asked);
  expect(sent[0]).toMatchObject({ kind: "decide", approved: true, taskId: "seam-merge" });
  expect(sent[0]).not.toHaveProperty("note");
  expect(workspace().outcomeOf(sent[0]!.operationId)?.status).toBe("confirmed");
});

test("the confirmation of a result asks for a note before a proof", async () => {
  const { sent, asked } = await at("Approvals pending", "Approvals");
  await user.click(button(/Confirm the deploy result/));
  await user.click(button("Confirm result"));
  const field = within(dialog()).getByRole("textbox"), confirm = within(dialog()).getByRole("button", { name: "Confirm result" });
  expect(field).toBeRequired();
  expect(field).toHaveValue("");
  await user.type(field, "  ");
  await act(async () => { await new Promise(done => setTimeout(done, 400)); });
  expect(isOff(confirm)).toBe(true);
  await user.click(confirm);
  expect([sent, asked]).toEqual([[], []]);
  await user.type(field, "Opened the page.");
  await waitFor(() => expect(isOff(confirm)).toBe(false));
});

test("a rejection starts with its reason here too, goes without a proof, and not without a reason", async () => {
  const { sent, asked } = await at("Approvals pending", "Approvals");
  await user.click(button(/Start merge work/));
  await user.click(button("Reject"));
  const field = within(dialog()).getByRole("textbox"), confirm = within(dialog()).getByRole("button", { name: "Reject" });
  expect(field).toHaveValue(rejectedForNow);
  await user.clear(field);
  expect(isOff(confirm)).toBe(true);
  await user.click(confirm);
  expect(sent).toEqual([]);
  await user.keyboard("{Escape}");
  await user.click(button("Reject"));
  await user.click(within(dialog()).getByRole("button", { name: "Reject" }));
  expect(sent).toEqual([expect.objectContaining({ kind: "decide", approved: false, taskId: "seam-merge", note: rejectedForNow })]);
  expect(asked).toEqual([]);
});

test("the page at the machine says nothing of all this", async () => {
  await at("Approvals pending", "Approvals", null);
  await user.click(button(/^(Approve|Confirm result)$/));
  expect(dialog()).not.toHaveTextContent(needsProof);
  await user.keyboard("{Escape}");
  expect(document.body).not.toHaveTextContent("Only at the machine");
  expect(isOff(within(screen.getByRole("group", { name: "Tier of Flint" })).getByRole("button", { name: "Tier C" }))).toBe(false);
});

test("a request with a hidden part can be rejected here and not approved, with the reason in words", async () => {
  const view = fixture("Normal day");
  view.tasks.find(task => task.id === "seam-merge")!.instruction = `Use ${madeUp}`;
  await at(stricterSent.view(view), "Approvals");
  const approve = button("Approve");
  expect(isOff(approve)).toBe(true);
  expect(reasonOf(approve)).toHaveTextContent(/^Only at the machine\. Part of this request is hidden/);
  expect(reasonOf(approve)).not.toHaveClass("sr-only");
  await user.click(approve);
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(button("Reject"));
  expect(dialog()).toBeVisible();
});

test("a stricter tier or limit can be set, and a looser one is off", async () => {
  const { sent, workspace } = await at("Joined chats", "Approvals");
  const tiers = screen.getByRole("group", { name: "Tier of Flint" });
  expect(isOff(within(tiers).getByRole("button", { name: "Tier C" }))).toBe(true);
  expect(tiers).toHaveTextContent("Tier C only at the machine");
  expect(says(/It decides how much agents may do without asking you\./)).toBe(true);
  // Nothing is looser than what holds, so nothing is said there.
  await user.click(within(tiers).getByRole("button", { name: "Tier A" }));
  expect(dialog()).not.toHaveTextContent(needsProof);
  await user.click(within(dialog()).getByRole("button", { name: "Set tier A" }));
  expect(workspace().view.agents.find(agent => agent.id === "flint")!.tier).toBe("A");
  const limit = screen.getByRole("group", { name: "Limit from orchestrator to builder" });
  expect(isOff(within(limit).getByRole("button", { name: "Tier C" }))).toBe(true);
  expect(isOff(within(limit).getByRole("button", { name: "Tier A" }))).toBe(false);
  expect(isOff(button("Remove the limit from orchestrator to builder"))).toBe(true);
  // A direction without a limit takes no message, so only tier A is not looser.
  await user.selectOptions(screen.getByLabelText("From role"), "reviewer");
  expect(isOff(button("Add limit"))).toBe(false);
  await user.selectOptions(screen.getByLabelText("Limit"), "B");
  expect(isOff(button("Add limit"))).toBe(true);
  expect(sent).toHaveLength(1);
});

test("an agent of tier A is raised to B with a proof, and tier C stays off", async () => {
  const { sent, workspace } = await at("Joined chats", "Approvals");
  const tiers = screen.getByRole("group", { name: "Tier of Flint" });
  const tier = () => workspace().view.agents.find(agent => agent.id === "flint")!.tier;
  expect(says(/To raise an agent from tier A to tier B, you need your passkey or password each time\./)).toBe(true);
  await user.click(within(tiers).getByRole("button", { name: "Tier A" }));
  await user.click(within(dialog()).getByRole("button", { name: "Set tier A" }));
  expect(tier()).toBe("A");
  expect(isOff(within(tiers).getByRole("button", { name: "Tier C" }))).toBe(true);
  expect(tiers).toHaveTextContent("Tier C only at the machine");
  await user.click(within(tiers).getByRole("button", { name: "Tier B" }));
  expect(dialog()).toHaveTextContent("This needs your passkey. The agent would ask you less often.");
  await vi.waitFor(() => expect(isOff(within(dialog()).getByRole("button", { name: "Set tier B" }))).toBe(false));
  await user.click(within(dialog()).getByRole("button", { name: "Set tier B" }));
  await vi.waitFor(() => expect(tier()).toBe("B"));
  expect(sent).toHaveLength(2);
});

test("roles, grants and role prompts are off with their reason, and nothing can be dragged", async () => {
  await at("Joined chats", "Agents");
  for (const name of [/^Start a working session for client/, "Edit the role prompt of the builder", "Change the reminder of the builder"]) {
    const item = button(name);
    expect(isOff(item), String(name)).toBe(true);
    expect(says(reasonOf(item).textContent!), String(name)).toBe(true);
  }
  expect(says(/It decides which chat directs or takes the work\./)).toBe(true);
  expect(document.querySelector("[draggable=true]")).toBeNull();
  await user.click(button("Actions for Flint"));
  expect(screen.getByRole("menuitem", { name: /^Replace Flint/ })).toHaveTextContent("Only at the machine.");
  await user.keyboard("{Escape}");
  cleanup();
  await at("Joined chats", "Agents", null);
  expect(document.querySelector("[draggable=true]")).not.toBeNull();
});

test("a number can be turned down and not up, and its hint ends at the one that holds", async () => {
  const { sent, workspace } = await at("Joined chats", "Agents");
  for (const [opens, saves, now, body] of [
    ["Change the limit", "Save the limit", 50, { kind: "chain", limit: 49 }],
    ["Change the number", "Save the number", 200, { kind: "write_limit", limit: 199 }],
    ["Change the total", "Save the total", 100, { kind: "wake_total", perHour: 99 }]
  ] as const) {
    sent.length = 0;
    await user.click(button(opens));
    expect(dialog()).toHaveTextContent("From a remote browser this can only be turned down.");
    expect(dialog()).toHaveTextContent(`Up to ${now}, the number that holds now.`);
    const field = within(dialog()).getByRole("textbox"), save = button(saves, dialog());
    await user.type(field, String(now + 1));
    expect(isOff(save), opens).toBe(true);
    expect(within(dialog()).getByText(/^Only at the machine\. These limits hold agents back/, { selector: "[role=status]" })).toBeVisible();
    await user.click(save);
    expect(sent).toEqual([]);
    await user.clear(field);
    await user.type(field, String(now - 1));
    await user.click(save);
    expect(sent).toEqual([expect.objectContaining(body)]);
  }
  expect(workspace().view.chains!.limit).toBe(49);
});

test("the settings for remote browsers cannot be loosened from one", async () => {
  const { sent, workspace } = await at("Normal day", "Settings");
  expect(isOff(button("Change what they see"))).toBe(true);
  for (const [opens, now, body] of [["Change how long a proof counts", 5, { kind: "remote_minutes", minutes: 4 }],
    ["Change how many messages may wait", 10, { kind: "remote_places", limit: 9 }]] as const) {
    sent.length = 0;
    await user.click(button(opens));
    expect(dialog()).toHaveTextContent(`Up to ${now}, the number that holds now.`);
    const field = within(dialog()).getByRole("textbox"), save = button("Save", dialog());
    for (const higher of [String(now + 1), "50"]) {
      await user.clear(field);
      await user.type(field, higher);
      expect(isOff(save), `${opens} ${higher}`).toBe(true);
      expect(within(dialog()).getByText(/^Only at the machine\./, { selector: "[role=status]" })).toBeVisible();
      await user.click(save);
    }
    expect(sent).toEqual([]);
    await user.clear(field);
    await user.type(field, String(now - 1));
    await user.click(save);
    expect(sent).toEqual([expect.objectContaining(body)]);
  }
  expect(workspace().view.remoteMinutes!.minutes).toBe(4);
});

test("the wake limit of one agent and the messages from his other computers go only down too", async () => {
  const { sent, workspace } = await at("Joined chats", "Agents");
  const perHour = fixture("Joined chats").agents.find(agent => agent.id === "iris")!.wake!.perHour;
  act(() => workspace().select({ agent: "iris" }));
  await user.click(button("Change waking"));
  expect(dialog()).toHaveTextContent(`Up to ${perHour}, the number that holds now.`);
  const field = within(dialog()).getByRole("textbox");
  await user.clear(field);
  await user.type(field, String(perHour + 1));
  expect(isOff(button("Save waking", dialog()))).toBe(true);
  await user.keyboard("{Escape}");
  await user.click(button("Change how often"));
  expect(dialog()).toHaveTextContent("Up to 15, the number that holds now.");
  await user.click(within(dialog()).getByRole("checkbox", { name: "No limit" }));
  expect(isOff(button("Save", dialog()))).toBe(true);
  expect(sent).toEqual([]);
});

test("without a limit for his other computers the hint says so, and every number can be set", async () => {
  const view = fixture("Joined chats");
  view.own!.restarts = null;
  const { sent } = await at(plainSent.view(view), "Agents");
  await user.click(button("Change how often"));
  await user.click(within(dialog()).getByRole("checkbox", { name: "No limit" }));
  expect(dialog()).toHaveTextContent("There is no limit now. From 1 to 120.");
  expect(dialog()).not.toHaveTextContent("the number that holds now");
  const field = within(dialog()).getByRole("textbox");
  await user.clear(field);
  await user.type(field, "120");
  await user.click(button("Save", dialog()));
  expect(sent).toEqual([expect.objectContaining({ kind: "own_restarts", perHour: 120 })]);
});

test("what only gives agents more is off before anything opens", async () => {
  const { sent } = await at("Joined chats", "Agents");
  const work = button("Let them work until …");
  expect(isOff(work)).toBe(true);
  expect(reasonOf(work)).not.toHaveClass("sr-only");
  expect(isOff(button("Change the time"))).toBe(true);
  await user.click(button("Turn waking off for all"));
  await user.click(button("Turn waking off", dialog()));
  expect(sent).toEqual([expect.objectContaining({ kind: "wake_all", enabled: false })]);
  const on = button("Turn waking on for all");
  expect(isOff(on)).toBe(true);
  expect(reasonOf(on)).toHaveTextContent(/^Only at the machine\./);
});

test("agents that a limit stopped: the texts are those of a remote browser, and the button waits for the number", async () => {
  const { source, workspace } = await at("Paired computers", "Agents");
  expect(workspace().view.chains!.ended).toHaveLength(1);
  const go = button("Let them go on");
  expect(isOff(go)).toBe(true);
  expect(reasonOf(go)).toHaveTextContent("This page does not know how many of your messages wait, so it cannot let them go on. Load the page again. If that does not help, go on at the machine.");
  expect(reasonOf(go)).not.toHaveClass("sr-only");
  expect(document.body).toHaveTextContent("They go on when you write to an agent or resume one at the machine. A message or a resume");
  // Neither a message nor a resume from here starts them again.
  const policyVersion = () => workspace().view.policyVersion;
  let turn = 0;
  const submit = (body: IntentBody) => act(async () => { await source.submit({ ...body, operationId: `op-${turn++}`, expectedVersion: 1 }); });
  await submit({ kind: "message", to: { kind: "agent", id: "iris" }, text: "Go on", taskId: null, replyTo: null, ackRequested: false });
  await submit({ kind: "freeze", enabled: true, policyVersion: policyVersion() });
  await submit({ kind: "freeze", enabled: false, policyVersion: policyVersion() });
  await submit({ kind: "pause", agentId: "iris", paused: true, policyVersion: policyVersion() });
  await submit({ kind: "pause", agentId: "iris", paused: false, policyVersion: policyVersion() });
  expect(workspace().view.messages.at(-1)!.text).toBe("Go on");
  expect(workspace().view.chains!.ended).toHaveLength(1);
});

test("a computer can lose its trust here and get none", async () => {
  await at("Normal day", "Machines");
  await act(async () => { screen.getAllByRole("button", { name: /Mobile|Laptop|mobile/i })[0]?.click(); });
  const remove = screen.getAllByRole("button", { name: /^Remove trust in / })[0]!, forget = screen.getAllByRole("button", { name: /^Forget / })[0]!;
  expect(isOff(remove)).toBe(false);
  expect(isOff(forget)).toBe(true);
  expect(says(/Trust in a computer is given and changed only there\./)).toBe(true);
  await user.click(remove);
  expect(dialog()).toHaveTextContent(needsProof);
});

test("a computer without trust cannot be forgotten from here either", async () => {
  const view = fixture("Normal day");
  for (const machine of view.machines) if (!machine.host) machine.trust = "revoked";
  await at(plainSent.view(view), "Machines");
  await act(async () => { screen.getAllByRole("button", { name: /Laptop|mobile/i })[0]!.click(); });
  const forget = screen.getAllByRole("button", { name: /^Forget / })[0]!;
  expect(isOff(forget)).toBe(true);
  expect(reasonOf(forget)).toHaveTextContent(/^Only at the machine\./);
});

test("a session says when it would end, and only a later end needs a proof", async () => {
  await at("Normal day", "Machines");
  await act(async () => { screen.getAllByRole("button", { name: /^Extend the working session of/ })[0]!.click(); });
  expect(dialog()).toHaveTextContent(/It ends .*\d\d:\d\d/);
  expect(dialog()).toHaveTextContent("Approvals you gave for work that has not started end.");
  const [shortest] = within(dialog()).getAllByRole("radio"), longest = within(dialog()).getAllByRole("radio").at(-1)!;
  await user.click(longest);
  expect(dialog()).toHaveTextContent(needsProof);
  await user.click(shortest!);
  expect(dialog()).not.toHaveTextContent(needsProof);
});

test("a dialog goes by the view that it shows, also when a newer one arrives", async () => {
  const start = plainSent.view(fixture("Normal day"));
  location.hash = "#/A/tasks";
  const { source } = await open(start, <SectionView />);
  await user.click(button("Actions for Write the canyon launch page"));
  await user.click(screen.getByRole("menuitem", { name: "Change instruction" }));
  await screen.findByRole("dialog");
  await user.type(within(dialog()).getByRole("textbox"), " now");
  expect(dialog()).not.toHaveTextContent(needsProof);
  const next = structuredClone(start);
  next.agents.find(agent => agent.id === "sable")!.tier = "C";
  next.version++;
  await act(async () => { source.show(next); });
  expect(dialog()).not.toHaveTextContent(needsProof);
  await user.keyboard("{Escape}");
  await user.click(button("Actions for Write the canyon launch page"));
  await user.click(screen.getByRole("menuitem", { name: "Change instruction" }));
  await screen.findByRole("dialog");
  await user.type(within(dialog()).getByRole("textbox"), " now");
  // This page does not know which of the two the browser has.
  expect(dialog()).toHaveTextContent("This needs your passkey or password.");
  expect(dialog()).toHaveTextContent("does nearly all without asking you");
});

test("a hidden part is never copied into the new instruction, and its mark cannot be sent", async () => {
  const view = fixture("Conflicting instructions"), task = view.tasks.find(item => item.id === "demo-1")!;
  task.instruction = `Use ${madeUp} to pack`;
  task.alternative = `Use ${madeUp} instead`;
  const { sent } = await at(stricterSent.view(view), "Tasks");
  const menu = button(`Actions for ${task.title}`);
  await user.click(menu);
  // Settling it would choose a side that he cannot read.
  expect(screen.getByRole("menuitem", { name: /^Resolve hold/ })).toHaveTextContent(/Only at the machine\. Part of this task is hidden/);
  await user.click(screen.getByRole("menuitem", { name: "Change instruction" }));
  await screen.findByRole("dialog");
  const field = within(dialog()).getByRole("textbox");
  expect(field).toHaveValue("");
  expect(dialog()).toHaveTextContent("The current instruction is partly hidden here");
  const use = button("Use the competing text", dialog());
  expect(isOff(use)).toBe(true);
  await user.click(use);
  expect(field).toHaveValue("");
  await user.type(field, "Use [[redacted] to pack both");
  expect(isOff(button("Change instruction", dialog()))).toBe(true);
  expect(dialog()).toHaveTextContent("This text has the mark of a hidden part.");
  await user.clear(field);
  await user.type(field, "Pack both parts");
  await user.click(button("Change instruction", dialog()));
  expect(sent).toEqual([expect.objectContaining({ kind: "correct", instruction: "Pack both parts" })]);
});

test("a message says what it does not do from here, and one to another computer cannot be opened", async () => {
  await at("Paired computers", "Messages");
  expect(document.body).toHaveTextContent("From a remote browser a message does not start a stopped chain again");
  const choose = async (name: string) => {
    await user.selectOptions(screen.getByLabelText("Agent"), within(screen.getByLabelText("Agent")).getByRole("option", { name: new RegExp(`^${name}`) }));
  };
  await user.type(screen.getByLabelText("Message"), "Hello");
  await choose("Iris");
  expect(isOff(button("Review and send"))).toBe(false);
  await choose("Moss");
  expect(isOff(button("Review and send"))).toBe(true);
  expect(says(/^Only at the machine\. It would go to an agent on another computer/)).toBe(true);
  await choose("Iris");
  await user.clear(screen.getByLabelText("Message"));
  await user.type(screen.getByLabelText("Message"), madeUp);
  await user.click(button("Review and send"));
  expect(dialog()).not.toHaveTextContent(needsProof);
  await user.click(within(dialog()).getByRole("checkbox"));
  expect(dialog()).toHaveTextContent(needsProof);
});

test("the history can be searched from afar only without the stricter view", async () => {
  await at("Normal day", "History");
  expect(screen.getByRole("searchbox")).toBeVisible();
  await user.type(screen.getByRole("searchbox"), "canyon{Enter}");
  cleanup();
  await at("Normal day", "History", "stricter");
  expect(screen.queryByRole("searchbox")).toBeNull();
  expect(document.body).toHaveTextContent("the history can be searched only at the machine");
  expect(screen.getByRole("list", { name: /Activity/ })).toBeVisible();
});

test("every step that the page offers for a task is one that the engine takes from a remote browser", async () => {
  for (const scenario of ["Normal day", "Conflicting instructions", "Build failure", "Joined chats"] as const) {
    const source = previewSource(scenario, "full");
    let turn = 0;
    const submit = async (body: IntentBody) => {
      const intent = { ...body, operationId: `op-${turn++}`, expectedVersion: 1 };
      const request = await source.proof.prepare(intent);
      const answer = "refused" in request ? await source.submit(intent) : await request.touch();
      if (answer.status === "untouched") throw Error(answer.message);
      return answer;
    };
    for (const { id } of (await source.snapshot()).tasks) {
      const now = async () => (await source.snapshot()).tasks.find(task => task.id === id)!;
      if (!offered(await now()).includes("correct")) continue;
      const before = await now();
      const outcome = await submit({ kind: "correct", taskId: id, taskVersion: before.version, instruction: "Do it the other way" });
      expect(outcome.status, `${scenario} ${id}`).toBe("confirmed");
      // Where the correction leads: the next step has to be among those of the page, and to work.
      const after = await now(), steps = offered(after);
      expect(steps[0], id).toBe(after.hold ? "resolve" : before.activeRevision !== null ? "reconcile" : before.owner === null ? "deliver" : "correct");
      const next = likely(after, steps[0]!)!;
      if (next.kind === "resolve" || next.kind === "deliver" || next.kind === "reconcile") {
        const result = await submit("evidence" in next ? { ...next, evidence: "Looked at it" } : next);
        expect(result.status === "denied" ? result.message : "", id).not.toMatch(/Only at the machine/);
        if (next.kind !== "deliver") expect(result.status, `${scenario} ${id} ${next.kind}`).toBe("confirmed");
      }
    }
    source.close();
  }
});

test("the preview refuses from afar what is only at the machine, whatever the page offers", async () => {
  const source = previewSource("Normal day", "stricter");
  const { policyVersion } = await source.snapshot();
  const raise = { kind: "tier", agentId: "flint", tier: "C", confirmed: true, policyVersion, operationId: "op-1", expectedVersion: 1 } as const;
  expect(await source.submit(raise)).toMatchObject({ status: "denied", message: expect.stringMatching(/^Only at the machine\. .* This attempt did nothing\.$/) });
  await expect(source.history({ limit: 5, search: "canyon" })).rejects.toThrow("cannot search");
  expect((await source.history({ limit: 5 })).entries.length).toBeGreaterThan(0);
  source.setRemote(null);
  expect((await source.snapshot()).remote).toBeUndefined();
  expect(await source.submit(raise)).toMatchObject({ status: "confirmed" });
  source.close();
});

test("a message from afar waits at a limit on wake-ups, and one at the machine does not", async () => {
  for (const remote of [null, "full"] as const) {
    const source = previewSource("Joined chats", remote);
    source.spendTotal();
    await source.submit({ kind: "message", to: { kind: "agent", id: "iris" }, text: "Look now", taskId: null, replyTo: null, ackRequested: false, operationId: "op-1", expectedVersion: 1 });
    await new Promise(done => setTimeout(done, 700));
    const message = (await source.snapshot()).messages.find(item => item.text === "Look now")!;
    expect(message.deliveries[0]!.state === "queued", String(remote)).toBe(remote !== null);
    source.close();
  }
});

test("the address and the menu of the preview choose the page, and the bar says so", async () => {
  for (const [query, remote] of [["", null], ["?remote", "full"], ["?remote=stricter", "stricter"], ["?other", null]] as const) {
    const source = createPreview("#/A/tasks/overnight", query);
    expect([source.remote, source.scenario]).toEqual([remote, "Overnight"]);
    source.close();
  }
  const { source, workspace } = await open("Normal day", <ShellBar />);
  expect(screen.queryByText(/as in a remote browser/)).toBeNull();
  await user.click(button("Simulate"));
  await user.click(screen.getByRole("menuitem", { name: /^Show the page of a remote browser/ }));
  expect(source.remote).toBe("full");
  expect(workspace().view.remote).toBeDefined();
  expect(screen.getByText(/as in a remote browser/)).toBeVisible();
  // It stays after a reset.
  act(() => workspace().reset());
  expect(workspace().view.remote).toBeDefined();
  await user.click(button("Simulate"));
  await user.click(screen.getByRole("menuitem", { name: /^Show it with the stricter view/ }));
  expect(workspace().view.remoteView?.stricter).toBe(true);
});
