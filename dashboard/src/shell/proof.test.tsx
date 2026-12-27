// From the button to the proof, on the page of a remote browser: what the dialog shows is what gets
// proved, and the prompt opens in the tap itself. The double of the preview stands in for the sign-in.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { IntentBody, Outcome, Scenario, Section, WorkspaceView } from "../contracts";
import { fixture } from "../fixtures";
import { closeSources, open } from "../features/machines/harness.test-support";
import { previewSource } from "../preview/source";
import type { Prepared, Touched, Unready } from "../shared/proof";
import { changedMeanwhile, remoteProofNeeded } from "../shared/remote-role";
import { plainSent } from "../shared/remote-view";
import { SectionView } from "./section";

afterEach(() => { cleanup(); closeSources(); });
beforeEach(() => { location.hash = ""; });
const user = userEvent.setup();
const madeUp = `ghp_${"a1".repeat(12)}`;
const lost: Outcome = { status: "unknown", message: "The answer was lost." };

async function at<Start extends Scenario | WorkspaceView>(start: Start, section: Section, remote: "full" | null = "full") {
  location.hash = `#/A/${section.toLowerCase()}`;
  return open(start, <SectionView />, remote);
}
const isOff = (button: HTMLElement) => button.getAttribute("aria-disabled") === "true";
const button = (name: string | RegExp, inside: HTMLElement = document.body) => within(inside).getByRole("button", { name });
const dialog = () => screen.getByRole("dialog");
const yes = /^(Approve|Confirm result)$/;
const confirm = () => button(yes, dialog());
const isReady = (item = confirm) => waitFor(() => expect(isOff(item())).toBe(false));
// Longer than the pause in which a text is typed on.
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 400)); });
// Requests that the test answers by hand.
type Held = { answer(next: Partial<Prepared> | Unready): Promise<void>; touched: number; dropped: number; stands: boolean };
function byHand(proof: { prepare: unknown }) {
  const held: Held[] = [];
  proof.prepare = () => new Promise<Prepared | Unready>(done => {
    const own: Held = { touched: 0, dropped: 0, stands: true, answer: next => act(async () => { done("refused" in next ? next : {
      method: "passkey", minutes: 0, forMs: 120_000, stands: () => own.stands, drop() { own.dropped++; },
      touch: async (): Promise<Touched> => { own.touched++; return { status: "untouched", message: "You closed the prompt." }; }, ...next
    }); }) };
    held.push(own);
  });
  return held;
}
const write = (value: string) => fireEvent.change(within(dialog()).getByRole("textbox"), { target: { value } });
async function press() {
  // A result, because its confirmation needs a note. Without one there is nothing to prove yet.
  await user.click(button(/Confirm the deploy result/));
  await user.click(button(yes));
  await screen.findByRole("dialog");
  write("Seen");
}
async function approving() {
  const all = await at("Approvals pending", "Approvals");
  await press();
  return all;
}

test("the action and its id are there before the tap, and the touch is asked for in the tap itself", async () => {
  const { sent, asked, workspace } = await approving();
  await isReady();
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject({ kind: "decide", approved: true, note: "Seen", policyVersion: workspace().view.policyVersion, expectedVersion: workspace().view.version });
  expect(sent).toEqual([]);
  // Nothing may be awaited in between, or the browser opens no prompt.
  act(() => {
    confirm().click();
    expect(sent).toEqual(asked);
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(workspace().outcomeOf(asked[0]!.operationId)?.status).toBe("confirmed");
  expect(asked).toHaveLength(1);
});

test("another text needs another request, and the button waits for the one of the text on the screen", async () => {
  const all = await at("Approvals pending", "Approvals"), held = byHand(all.source.proof);
  await press();
  await waitFor(() => expect(held).toHaveLength(1));
  write("Read it");
  await settle();
  // One question at a time.
  expect(held).toHaveLength(1);
  await held[0]!.answer({});
  expect(held[0]!.dropped).toBe(1);
  expect(isOff(confirm())).toBe(true);
  fireEvent.submit(confirm().closest("form")!);
  expect(held[0]!.touched).toBe(0);
  await waitFor(() => expect(held).toHaveLength(2));
  expect(isOff(confirm())).toBe(true);
  await held[1]!.answer({});
  expect(isOff(confirm())).toBe(false);
  // With the next letter it does not count any more, in the same moment.
  write("Read it all");
  expect(isOff(confirm())).toBe(true);
  expect(held[1]!.dropped).toBe(1);
  await waitFor(() => expect(held).toHaveLength(3));
  await held[2]!.answer({});
  await user.click(confirm());
  // The next request can be there already, because this prompt was closed.
  expect(held.slice(0, 3).map(item => item.touched)).toEqual([0, 0, 1]);
});

test("what is proved is the last text, once for all letters", async () => {
  const { sent, asked } = await approving();
  await isReady();
  await user.type(within(dialog()).getByRole("textbox"), " it all");
  await isReady();
  await user.click(confirm());
  expect(asked.map(intent => intent.kind === "decide" && intent.note)).toEqual(["Seen", "Seen it all"]);
  expect(asked[0]!.operationId).not.toBe(asked[1]!.operationId);
  expect(sent).toEqual([asked[1]]);
});

test("a request is renewed before its time is over", async () => {
  const all = await at("Approvals pending", "Approvals"), held = byHand(all.source.proof);
  await press();
  await waitFor(() => expect(held).toHaveLength(1));
  await held[0]!.answer({ forMs: 16_000 });
  await isReady();
  await waitFor(() => expect(held).toHaveLength(2), { timeout: 3_000 });
  expect(held[0]!.dropped).toBe(1);
  expect(isOff(confirm())).toBe(true);
  await held[1]!.answer({});
  expect(isOff(confirm())).toBe(false);
});

test("one that is over when he presses asks for no touch, and a new one comes", async () => {
  const all = await at("Approvals pending", "Approvals"), held = byHand(all.source.proof);
  await press();
  await waitFor(() => expect(held).toHaveLength(1));
  await held[0]!.answer({});
  held[0]!.stands = false;
  await user.click(confirm());
  expect(held[0]!.touched).toBe(0);
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Nothing was done. The time for this proof was over");
  await waitFor(() => expect(held).toHaveLength(2));
  await held[1]!.answer({});
  await user.click(confirm());
  expect(held[1]!.touched).toBe(1);
});

test("a prompt that he closed sends nothing, leaves no notice, and gets a new request", async () => {
  const all = await at("Approvals pending", "Approvals"), held = byHand(all.source.proof);
  let end!: (next: Touched) => void;
  await press();
  await waitFor(() => expect(held).toHaveLength(1));
  await held[0]!.answer({ touch: () => new Promise(done => { end = done; }) });
  await user.click(confirm());
  // Another request would end this one.
  await settle();
  expect(held).toHaveLength(1);
  expect(held[0]!.dropped).toBe(0);
  expect(button("Waiting for your passkey", dialog())).toBeVisible();
  await act(async () => end({ status: "untouched", message: "The connection was lost. Please touch once more." }));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Nothing was done. The connection was lost. Please touch once more.");
  expect(all.workspace().notices).toEqual([]);
  expect(all.workspace().busy).toBe(0);
  await waitFor(() => expect(held).toHaveLength(2));
});

test("a dialog that is closed gives its request back", async () => {
  const all = await at("Approvals pending", "Approvals"), held = byHand(all.source.proof);
  await press();
  await waitFor(() => expect(held).toHaveLength(1));
  await held[0]!.answer({});
  await user.keyboard("{Escape}");
  expect(held[0]!.dropped).toBe(1);
  await press();
  await waitFor(() => expect(held).toHaveLength(2));
  await user.keyboard("{Escape}");
  await press();
  await settle();
  // The question of the closed dialog is still open, and there is only one at a time.
  expect(held).toHaveLength(2);
  // Its answer comes to nobody.
  await held[1]!.answer({});
  expect(held[1]!.dropped).toBe(1);
  expect(isOff(confirm())).toBe(true);
  await waitFor(() => expect(held).toHaveLength(3));
});

test("a change before the tap is told before a touch, and he reads the new state first", async () => {
  const { source, sent, asked, workspace } = await approving();
  await isReady();
  const { policyVersion } = workspace().view;
  // Somebody at the machine makes a tier stricter.
  await act(async () => { source.setRemote!(null); });
  await act(async () => { await source.submit({ kind: "tier", agentId: workspace().view.agents.find(agent => agent.role === "builder")!.id, tier: "A", confirmed: true,
    policyVersion, operationId: "op-other", expectedVersion: 1 }); source.setRemote!("full"); });
  sent.length = 0;
  expect(workspace().view.policyVersion).toBeGreaterThan(policyVersion);
  expect(dialog()).toHaveTextContent("Something changed while this was open.");
  expect(isOff(confirm())).toBe(true);
  fireEvent.submit(confirm().closest("form")!);
  expect(sent).toEqual([]);
  await user.click(button("Review the latest state", dialog()));
  await isReady();
  expect(asked.at(-1)).toMatchObject({ policyVersion: workspace().view.policyVersion });
  expect(sent).toEqual([]);
  await user.click(confirm());
  expect(sent).toHaveLength(1);
});

test("a change that only the service knows of never repeats the touch by itself", async () => {
  const { answers, sent, asked } = await approving();
  await isReady();
  answers.push({ status: "denied", code: "forbidden", message: changedMeanwhile });
  await user.click(confirm());
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Something changed in the meantime.");
  await settle();
  expect(isOff(confirm())).toBe(true);
  expect([sent.length, asked.length]).toEqual([1, 1]);
  await user.click(button("Review the latest state", dialog()));
  await isReady();
  expect([sent.length, asked.length]).toEqual([1, 2]);
  expect(asked[1]!.operationId).not.toBe(asked[0]!.operationId);
});

test("a refusal that the page did not expect is shown and no touch is asked for", async () => {
  const all = await at("Approvals pending", "Approvals"), held = byHand(all.source.proof);
  await press();
  await waitFor(() => expect(held).toHaveLength(1));
  await held[0]!.answer({ refused: "Only at the machine. Part of this request is hidden." });
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("This cannot be proved now. Only at the machine. Part of this request is hidden.");
  expect(isOff(confirm())).toBe(true);
  // The other way round: the page thought that it is free.
  await user.keyboard("{Escape}");
  await user.click(button("Reject"));
  await screen.findByRole("dialog");
  write("No");
  all.answers.push({ status: "denied", code: "forbidden", message: remoteProofNeeded });
  await user.click(button("Reject", dialog()));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Not done. This needs your passkey. This attempt did nothing.");
  expect(button("Review the latest state", dialog())).toBeVisible();
});

test("without a connection there is no request, and a new one comes with the connection", async () => {
  const { source, asked } = await approving();
  await isReady();
  await act(async () => { source.setService(false); });
  expect(isOff(confirm())).toBe(true);
  await settle();
  expect(asked).toHaveLength(1);
  await act(async () => { source.setService(true); });
  await isReady();
  expect(asked).toHaveLength(2);
});

test("nothing is asked for at the machine, or for what is free", async () => {
  const here = await at("Approvals pending", "Approvals", null);
  await press();
  await settle();
  await user.click(confirm());
  expect(here.asked).toEqual([]);
  expect(here.sent).toHaveLength(1);
  cleanup();
  const afar = await at("Approvals pending", "Approvals");
  await user.click(button("Reject"));
  await screen.findByRole("dialog");
  write("No");
  await user.click(button("Reject", dialog()));
  expect(afar.asked).toEqual([]);
  expect(afar.sent).toHaveLength(1);
});

test("without a way to prove it nothing is sent, and a password has a field and goes only into the touch", async () => {
  const none = await at(plainSent.view(fixture("Approvals pending")), "Approvals");
  await press();
  expect(await within(dialog()).findByRole("alert")).toHaveTextContent("This page cannot ask for a proof.");
  fireEvent.submit(confirm().closest("form")!);
  expect(none.sent).toEqual([]);
  cleanup();
  const all = await at("Approvals pending", "Approvals"), held = byHand(all.source.proof);
  all.source.proof.method = () => "password";
  await press();
  expect(dialog()).toHaveTextContent("This needs your password.");
  await waitFor(() => expect(held).toHaveLength(1));
  const given: unknown[] = [];
  await held[0]!.answer({ method: "password", touch: async password => { given.push(password); return { status: "untouched", message: "Not now." }; } });
  const field = within(dialog()).getByLabelText("Your password");
  // The request is there, and the button waits until something is typed.
  expect(isOff(confirm())).toBe(true);
  fireEvent.submit(confirm().closest("form")!);
  expect(given).toEqual([]);
  await user.type(field, "seven quiet herons");
  await user.click(confirm());
  expect(given).toEqual(["seven quiet herons"]);
  expect(field).toHaveValue("");
  expect([all.sent, all.asked]).toEqual([[], []]);
});

test("only a lost answer keeps its id: the retry shows the whole request and needs a new proof", async () => {
  const { source, answers, sent, asked, workspace } = await approving();
  await isReady();
  // It did not arrive, so nothing of it is done.
  const prepare = source.proof.prepare;
  source.proof.prepare = async intent => {
    source.proof.prepare = prepare;
    const request = await prepare(intent);
    return "refused" in request ? request : { ...request, touch: async () => { sent.push(intent); return lost; } };
  };
  write("Read it!");
  await isReady();
  await user.click(confirm());
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("No answer. It may have happened.");
  await user.keyboard("{Escape}");
  const first = sent[0]!;
  const before = asked.length;
  await user.click(button("Retry same request"));
  expect(dialog()).toHaveTextContent("Read it!");
  expect(dialog()).toHaveTextContent(/Action(Approve|Confirm) /i);
  expect(dialog()).toHaveTextContent("This needs your passkey.");
  const again = () => button("Retry same request", dialog());
  await isReady(again);
  expect(asked.slice(before)).toEqual([first]);
  expect(sent).toHaveLength(1);
  // Closing the prompt settles nothing. The notice stays as it is.
  answers.push({ status: "untouched", message: "You closed the prompt." } as unknown as Outcome);
  await user.click(again());
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("This attempt did nothing. You closed the prompt.");
  expect(workspace().notices.find(item => item.intent)?.id).toBe(first.operationId);
  await isReady(again);
  await user.click(again());
  expect(sent).toEqual([first, first, first]);
  await waitFor(() => expect(workspace().outcomeOf(first.operationId)?.status).toBe("confirmed"));
  expect(workspace().notices.some(item => item.intent)).toBe(false);
});

test("a retry of something that was done in the meantime asks for no touch", async () => {
  const { source, sent, workspace } = await approving();
  await isReady();
  source.failNext("lost_reply");
  await user.click(confirm());
  await user.keyboard("{Escape}");
  await user.click(button("Retry same request"));
  expect(await within(dialog()).findByText(/It may be that it was done\./)).toBeVisible();
  expect(isOff(button("Retry same request", dialog()))).toBe(true);
  expect(within(dialog()).queryByRole("button", { name: "Review the latest state" })).toBeNull();
  expect(sent).toHaveLength(1);
  expect(workspace().notices.some(item => item.intent)).toBe(true);
});

test("a message with a secret shows its whole text and the name of each reader before the touch", async () => {
  const { sent, asked, workspace } = await at("Joined chats", "Messages");
  await user.click(screen.getByRole("radio", { name: "A group" }));
  const group = screen.getByRole("group", { name: "Agents in the group" });
  for (const box of within(group).getAllByRole<HTMLInputElement>("checkbox")) {
    if (box.checked !== /^(Iris|Flint),/.test(box.parentElement!.textContent!)) await user.click(box);
  }
  const text = `${"Read this first. ".repeat(20)}The key is ${madeUp} for today`;
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: text } });
  await user.click(button("Review and send"));
  expect(dialog()).toHaveTextContent(text);
  const readers = within(dialog()).getByRole("list", { name: "Who gets it" });
  for (const name of ["Iris", "Flint"]) expect(readers).toHaveTextContent(name);
  await settle();
  expect(asked).toEqual([]);
  await user.click(within(dialog()).getByRole("checkbox"));
  const send = () => button(/^Send to /, dialog());
  await isReady(send);
  const ids = ["Iris", "Flint"].map(name => workspace().view.agents.find(agent => agent.name === name)!.id);
  await user.click(send());
  expect(sent).toEqual([expect.objectContaining({ kind: "message", text, secretConfirmedFor: ids })]);
  expect(sent).toEqual(asked);
});

// A prompt that is open until the test answers it. drop() closes it, as the contract says.
async function prompting() {
  const all = await at("Approvals pending", "Approvals"), held = byHand(all.source.proof);
  let end!: (next: Touched) => void;
  let dropped = 0;
  await press();
  await waitFor(() => expect(held).toHaveLength(1));
  await held[0]!.answer({ touch: () => new Promise(done => { end = done; }), drop() { dropped++; end({ status: "untouched", message: "The prompt was closed." }); } });
  return { ...all, held, dropped: () => dropped, answer: (next: Touched) => act(async () => end(next)) };
}
const note = () => within(dialog()).getByRole("textbox");

test("what stands in the dialog cannot be changed while the prompt is open, and after a lost answer it is what was proved", async () => {
  const { answer, held } = await prompting();
  await user.click(note());
  // Enter in a field would do the same, with the focus still in it.
  act(() => { fireEvent.submit(confirm().closest("form")!); });
  expect(note()).toBeDisabled();
  expect(button("Waiting for your passkey", dialog())).toHaveFocus();
  await user.type(note(), " and changed after the tap");
  expect(note()).toHaveValue("Seen");
  // A closed prompt gives the fields back.
  await answer({ status: "untouched", message: "You closed the prompt." });
  expect(note()).toBeEnabled();
  await waitFor(() => expect(held).toHaveLength(2));
  write("Seen all");
  await held[1]!.answer({});
  await waitFor(() => expect(held).toHaveLength(3));
  await held[2]!.answer({ touch: async () => lost });
  await user.click(confirm());
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("No answer. It may have happened.");
  expect(note()).toBeDisabled();
  await user.type(note(), " and more");
  expect(note()).toHaveValue("Seen all");
});

test("a refusal gives the fields back", async () => {
  const { answer } = await prompting();
  await user.click(confirm());
  await answer({ status: "denied", code: "forbidden", message: changedMeanwhile });
  expect(note()).toBeEnabled();
});

test.each<[string, () => Promise<unknown> | void]>([
  ["its button", () => user.click(button("Keep as is", dialog()))],
  ["Escape", () => user.keyboard("{Escape}")],
  ["a press beside it", () => user.click(document.querySelector(".overlay")!)],
  ["another section", () => act(async () => { location.hash = "#/A/messages"; dispatchEvent(new HashChangeEvent("hashchange")); })],
  ["the end of the page", () => cleanup()]
])("a dialog that is closed by %s closes its prompt, and nothing is sent", async (_, close) => {
  const { dropped, held, workspace } = await prompting();
  await user.click(confirm());
  expect(dropped()).toBe(0);
  await close();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(dropped()).toBe(1);
  await act(async () => {});
  expect(workspace().notices).toEqual([]);
  expect(held).toHaveLength(1);
});

test("the prompt of the double closes with the dialog too, and an answer that is there is kept", async () => {
  const { source, asked, workspace } = await approving();
  await isReady();
  await act(async () => {
    confirm().click();
    button("Keep as is", dialog()).click();
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  await settle();
  expect(workspace().outcomeOf(asked[0]!.operationId)).toBeUndefined();
  expect(workspace().notices).toEqual([]);
  expect((await source.snapshot()).approvals.length).toBe(workspace().view.approvals.length);
  await press();
  await isReady();
  await user.click(confirm());
  await waitFor(() => expect(workspace().outcomeOf(asked[1]!.operationId)?.status).toBe("confirmed"));
});

// Lost before it arrived, so nothing of it is done and it can be tried again.
async function losing(all: Pick<Awaited<ReturnType<typeof at>>, "answers" | "workspace">, body: IntentBody) {
  all.answers.push(lost);
  await act(async () => { await all.workspace().submit(body); });
  await user.click(button("Retry same request"));
  return screen.findByRole("dialog");
}

test("the retry of a message shows its task, what it answers, who gets it and whether he asked for an acknowledgment", async () => {
  const all = await at("Joined chats", "Agents"), { view } = all.workspace();
  const iris = view.agents.find(agent => agent.name === "Iris")!, answered = view.messages.find(message => message.sender !== "operator")!, task = view.tasks[0]!;
  const body = { kind: "message", to: { kind: "agent", id: iris.id }, text: `The key is ${madeUp}`, taskId: task.id, replyTo: answered.id,
    ackRequested: true, secretConfirmedFor: [iris.id] } satisfies IntentBody;
  const shown = await losing(all, body);
  expect(shown).toHaveTextContent(`Who gets it${iris.name}`);
  expect(shown).toHaveTextContent(`About${task.title}`);
  expect(shown).toHaveTextContent(`Answers${view.agents.find(agent => agent.id === answered.sender)!.name}: “${answered.text.slice(0, 30)}`);
  expect(shown).toHaveTextContent("AcknowledgmentRequested from every recipient");
  expect(shown).toHaveTextContent(body.text);
  await user.keyboard("{Escape}");
  await user.click(button(/^Dismiss/));
  const bare = await losing(all, { ...body, taskId: null, replyTo: null, ackRequested: false });
  expect(bare).toHaveTextContent("AboutNo task");
  expect(bare).toHaveTextContent("AcknowledgmentNot requested");
  expect(bare).not.toHaveTextContent("Answers");
});

test("the retry of an approval shows all that the first dialog showed", async () => {
  const all = await approving();
  const facts = () => [...dialog().querySelectorAll(".facts dt")].map(item => `${item.textContent}: ${item.nextElementSibling!.textContent}`);
  const [action, ...rest] = facts();
  await isReady();
  all.answers.push(lost);
  await user.click(confirm());
  await user.keyboard("{Escape}");
  await user.click(button("Retry same request"));
  await screen.findByRole("dialog");
  expect(rest.length).toBeGreaterThan(5);
  expect(facts()).toEqual(expect.arrayContaining([action!.replace("Action", "Request"), ...rest]));
});

test("the retry of a task action shows the task and what was found", async () => {
  const all = await at("Conflicting instructions", "Tasks"), task = all.workspace().view.tasks.find(item => item.hold === "conflict")!;
  const shown = await losing(all, { kind: "resolve", taskId: task.id, taskVersion: task.version, evidence: "The first one stands." });
  expect(shown).toHaveTextContent(`Instruction${task.instruction}`);
  expect(shown).toHaveTextContent(`Competing instruction${task.alternative}`);
  expect(shown).toHaveTextContent("The first one stands.");
});

test("a retry that only the machine can send by now says so and sends nothing", async () => {
  const all = await at("Joined chats", "Tasks"), { view } = all.workspace(), limit = view.chains!.limit - 1;
  all.answers.push(lost);
  await act(async () => { await all.workspace().submit({ kind: "chain", limit, policyVersion: view.policyVersion }); });
  // Somebody at the machine goes further down, so the same number is more now.
  await act(async () => { all.source.setRemote!(null); });
  await act(async () => { await all.source.submit({ kind: "chain", limit: limit - 1, policyVersion: view.policyVersion, operationId: "op-other", expectedVersion: 1 });
    all.source.setRemote!("full"); });
  all.sent.length = 0;
  await user.click(button("Retry same request"));
  expect(await screen.findByRole("dialog")).toHaveTextContent("Only at the machine.");
  expect(isOff(button("Retry same request", dialog()))).toBe(true);
  expect(all.sent).toEqual([]);
});

test("the double of the preview keeps the rules of the service", async () => {
  const source = previewSource("Normal day", "full");
  const resume = async (operationId: string) => ({ kind: "freeze", enabled: false, operationId, expectedVersion: 1,
    policyVersion: (await source.snapshot()).policyVersion }) as const;
  const ready = async (operationId: string) => {
    const request = await source.proof.prepare(await resume(operationId));
    if ("refused" in request) throw Error(request.refused);
    return request;
  };
  // Without a touch nothing that needs one is done.
  expect(await source.submit(await resume("op-1"))).toEqual({ status: "denied", code: "forbidden", message: remoteProofNeeded });
  // A new request takes the place of the one before, and one is good for one touch.
  const first = await ready("op-2"), second = await ready("op-3");
  expect([first.stands(), second.stands()]).toEqual([false, true]);
  expect((await first.touch()).status).toBe("untouched");
  await second.touch();
  expect((await second.touch()).status).toBe("untouched");
  // One that is dropped while its prompt is open sends nothing. Afterwards it changes nothing.
  const closed = await ready("op-5"), touched = closed.touch();
  closed.drop();
  expect((await touched).status).toBe("untouched");
  const done = await ready("op-6"), answer = await done.touch();
  done.drop();
  expect(answer.status).not.toBe("untouched");
  // It belongs to one connection.
  const third = await ready("op-4");
  source.setService(false);
  source.setService(true);
  expect(third.stands()).toBe(false);
  source.close();
});
