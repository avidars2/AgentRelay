// "Let them go on" on the page of a remote browser: it names how many of his messages wait, sends that
// number and never a higher one, and says so when the number is not known. And what the page at the
// machine says about a tier that was set from there.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test } from "vitest";
import { variations, type IntentBody, type Scenario, type Section, type Variation, type WorkspaceView } from "../contracts";
import { fixture } from "../fixtures";
import { closeSources, open } from "../features/machines/harness.test-support";
import { describeIntent } from "../shared/describe";
import { plainSent, stricterSent } from "../shared/remote-view";
import { SectionView } from "./section";

afterEach(() => { cleanup(); closeSources(); });
beforeEach(() => { location.hash = ""; });
const user = userEvent.setup();

async function at<Start extends Scenario | WorkspaceView>(start: Start, section: Section, remote: "full" | "stricter" | null = "full", design: Variation = "A") {
  location.hash = `#/${design}/${section.toLowerCase()}`;
  return open(start, <SectionView />, remote);
}
const isOff = (button: HTMLElement) => button.getAttribute("aria-disabled") === "true";
const button = (name: string | RegExp, inside: HTMLElement = document.body) => within(inside).getByRole("button", { name });
const dialog = () => screen.getByRole("dialog"), composer = () => screen.getByRole("region", { name: "Write a message" });
const opener = () => button("Let them go on", composer()), confirm = () => button("Let them go on", dialog());
const isReady = () => waitFor(() => expect(isOff(confirm())).toBe(false));
const noNumber = "This page does not know how many of your messages wait, so it cannot let them go on. Load the page again. If that does not help, go on at the machine.";
const message = (id: string, text = "Go on"): IntentBody => ({ kind: "message", to: { kind: "agent", id }, text, taskId: null, replyTo: null, ackRequested: false });

// Iris is paused, so what he writes to her waits. n such messages.
async function waiting(n: number, remote: "full" | "stricter" = "full") {
  const page = await at("Joined chats", "Messages", remote);
  let turn = 0;
  const does = (body: IntentBody) => act(async () => { await page.source.submit({ ...body, operationId: `op-${turn++}`, expectedVersion: 1 }); });
  const writes = () => does(message("iris", `Text ${turn}`));
  await does({ kind: "pause", agentId: "iris", paused: true, policyVersion: page.workspace().view.policyVersion });
  for (let i = 0; i < n; i++) await writes();
  page.sent.length = page.asked.length = 0;
  return { ...page, does, writes };
}
const shows = (n: number) => expect(dialog()).toHaveTextContent(`${n} ${n === 1 ? "message" : "messages"} that you wrote in a remote browser ${n === 1 ? "waits" : "wait"} now.`);

test("the button stands beside the message box in every design, and is off with its reason while nothing waits", async () => {
  for (const design of variations) {
    const { sent } = await at("Joined chats", "Messages", "full", design);
    expect(isOff(opener()), design).toBe(true);
    expect(composer()).toHaveTextContent("No limit has stopped an agent, and none of your messages from a remote browser waits.");
    await user.click(opener());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent).toEqual([]);
    cleanup();
  }
});

test("it says the number and the proof before the tap, and sends that number", async () => {
  for (const remote of ["full", "stricter"] as const) {
    const { sent, asked, workspace } = await waiting(2, remote);
    expect(composer()).toHaveTextContent("2 messages that you wrote in a remote browser wait.");
    await user.click(opener());
    shows(2);
    expect(dialog()).toHaveTextContent("Some can still wait after this, for example because the agent is paused, its chat is not connected or the chat takes messages only on request. What still waits stays in this number, and so does what you let go on before.");
    expect(dialog()).not.toHaveTextContent("frozen");
    expect(dialog()).toHaveTextContent("This needs your passkey.");
    expect(dialog()).toHaveTextContent("Letting stopped agents go on needs a touch of its own each time.");
    await isReady();
    expect(asked).toHaveLength(1);
    await user.click(confirm());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([expect.objectContaining({ kind: "chain_resume", waiting: 2, policyVersion: workspace().view.policyVersion })]);
    expect(workspace().outcomeOf(sent[0]!.operationId)).toMatchObject({ status: "confirmed" });
    // Iris is paused still, so both wait and both count.
    expect(composer()).toHaveTextContent("2 messages that you wrote in a remote browser wait.");
    cleanup();
  }
});

test("a number that moves while the dialog is open stops it, and he is asked again with the new one", async () => {
  const { sent, asked, writes } = await waiting(1);
  await user.click(opener());
  await isReady();
  await writes();
  shows(1);
  expect(isOff(confirm())).toBe(true);
  expect(dialog()).toHaveTextContent("Something changed while this was open.");
  await user.click(confirm());
  expect(sent.filter(item => item.kind === "chain_resume")).toEqual([]);
  await user.click(button("Review the latest state", dialog()));
  shows(2);
  await isReady();
  const last = asked.at(-1)!;
  expect(last).toMatchObject({ waiting: 2 });
  await user.click(confirm());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(sent.at(-1)).toEqual(last);
});

test("fewer that wait are another number too", async () => {
  const view = plainSent.view({ ...fixture("Joined chats"), waitingFromAfar: 3 }), { source } = await at(view, "Messages");
  await user.click(opener());
  expect(dialog()).not.toHaveTextContent("Something changed");
  await act(async () => { source.show({ ...view, version: 2, waitingFromAfar: 1 }); });
  shows(3);
  expect(dialog()).toHaveTextContent("Something changed while this was open.");
  expect(isOff(confirm())).toBe(true);
  await user.click(button("Review the latest state", dialog()));
  shows(1);
});

test("a message that comes in during the touch is let through by nobody, and the dialog asks again with the new number", async () => {
  const { sent, source, workspace } = await waiting(1);
  const prover = source.proof, prepare = prover.prepare.bind(prover);
  let once = true;
  prover.prepare = async intent => {
    const request = await prepare(intent);
    return "refused" in request ? request : { ...request, touch: async password => {
      if (once) {
        once = false;
        await source.submit({ ...message("iris", "Meanwhile"), operationId: "meanwhile", expectedVersion: 1 });
      }
      return request.touch(password);
    } };
  };
  await user.click(opener());
  await isReady();
  await user.click(confirm());
  await waitFor(() => expect(dialog()).toHaveTextContent("Not done. 2 messages that you wrote in a remote browser wait now, more than this page said."));
  expect(isOff(confirm())).toBe(true);
  await user.click(button("Review the latest state", dialog()));
  shows(2);
  await isReady();
  await user.click(confirm());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(sent.filter(item => item.kind === "chain_resume")).toEqual([expect.objectContaining({ waiting: 1 }), expect.objectContaining({ waiting: 2 })]);
  expect(workspace().outcomeOf(sent.at(-1)!.operationId)!.status).toBe("confirmed");
});

test("a message that waits at a limit on wake-ups goes on after it", async () => {
  const { source, workspace } = await at("Joined chats", "Messages");
  await act(async () => {
    source.spendWakes!("iris");
    await source.submit({ ...message("iris"), operationId: "one", expectedVersion: 1 });
    await new Promise(done => setTimeout(done, 900));
  });
  expect(workspace().view.waitingFromAfar).toBe(1);
  await user.click(opener());
  await isReady();
  await user.click(confirm());
  await waitFor(() => expect(workspace().view.waitingFromAfar).toBe(0), { timeout: 3_000 });
});

test("a number that is missing or none is not known, and never taken for zero", async () => {
  for (const [name, wrong] of Object.entries({ missing: undefined, null: null, negative: -1, half: 1.5, text: "3", list: [3], huge: 10_001, NaN: Number.NaN })) {
    const view = fixture("Joined chats");
    if (wrong === undefined) delete view.waitingFromAfar; else view.waitingFromAfar = wrong as number;
    const { sent } = await at(plainSent.view(view), "Messages");
    expect(isOff(opener()), name).toBe(true);
    const reason = document.getElementById(opener().getAttribute("aria-describedby")!);
    expect(reason, name).toHaveTextContent(noNumber);
    // In words, because a touch screen shows no title, and once.
    expect(reason, name).not.toHaveClass("sr-only");
    expect(composer().textContent!.split(noNumber), name).toHaveLength(2);
    expect(composer(), name).not.toHaveTextContent(/none of|wrote in a remote browser wait/i);
    await user.click(opener());
    expect(screen.queryByRole("dialog"), name).toBeNull();
    expect(sent).toEqual([]);
    cleanup();
  }
});

test("a number that is lost while the dialog is open turns it off", async () => {
  const view = plainSent.view({ ...fixture("Joined chats"), waitingFromAfar: 3 }), { source, sent } = await at(view, "Messages");
  await user.click(opener());
  shows(3);
  await act(async () => { source.show({ ...view, version: 2, waitingFromAfar: null }); });
  shows(3);
  expect(isOff(confirm())).toBe(true);
  expect(dialog()).toHaveTextContent("Something changed while this was open.");
  expect(dialog()).not.toHaveTextContent(noNumber);
  await user.click(button("Review the latest state", dialog()));
  expect(dialog()).toHaveTextContent(noNumber);
  expect(dialog()).not.toHaveTextContent(/wrote in a remote browser waits? now|Something changed/);
  expect(isOff(confirm())).toBe(true);
  expect(sent).toEqual([]);
});

test("when nothing waits any more the open dialog says that something changed, and stays off after the review", async () => {
  const view = plainSent.view({ ...fixture("Joined chats"), waitingFromAfar: 3 }), { source, sent } = await at(view, "Messages");
  const none = "No limit has stopped an agent, and none of your messages from a remote browser waits.";
  await user.click(opener());
  await act(async () => { source.show({ ...view, version: 2, waitingFromAfar: 0 }); });
  shows(3);
  expect(dialog()).toHaveTextContent("Something changed while this was open.");
  expect(dialog()).not.toHaveTextContent(none);
  expect(isOff(confirm())).toBe(true);
  await user.click(button("Review the latest state", dialog()));
  expect(dialog()).toHaveTextContent("None of the messages that you wrote in a remote browser waits now.");
  expect(dialog()).toHaveTextContent(none);
  expect(dialog()).not.toHaveTextContent("Something changed");
  expect(isOff(confirm())).toBe(true);
  await user.click(confirm());
  expect(sent).toEqual([]);
});

test("a retry names a number of then, and does not go out while another one holds", async () => {
  // more: two came after the request was lost. fewer: all of them were read, and two others came.
  for (const [how, then, now] of [["more", 1, 3], ["fewer", 3, 2]] as const) {
    const { source, sent, answers, asked, workspace } = await at("Joined chats", "Messages");
    let turn = 0;
    const writes = async (n: number) => { for (let i = 0; i < n; i++) await source.submit({ ...message("iris", `Text ${turn}`), operationId: `w-${turn++}`, expectedVersion: 1 }); };
    await act(async () => { source.spendWakes!("iris"); await writes(then); await new Promise(done => setTimeout(done, 900)); });
    await user.click(opener());
    shows(then);
    await isReady();
    answers.push({ status: "unknown", message: "The answer was lost." });
    await user.click(confirm());
    await waitFor(() => expect(dialog()).toHaveTextContent("No answer. It may have happened."));
    await user.keyboard("{Escape}");
    await user.click(button("Retry same request"));
    // The same number: it may go.
    expect(dialog(), how).toHaveTextContent(`Waiting now${then} ${then === 1 ? "message" : "messages"} of yours`);
    expect(dialog()).not.toHaveTextContent("Something changed");
    await waitFor(() => expect(isOff(button("Retry same request", dialog()))).toBe(false));
    await user.keyboard("{Escape}");
    await act(async () => { if (how === "fewer") source.readWaiting!("iris"); await writes(2); await new Promise(done => setTimeout(done, 900)); });
    expect(workspace().view.waitingFromAfar, how).toBe(now);
    const before = [sent.length, asked.length];
    await user.click(button("Retry same request"));
    expect(dialog(), how).toHaveTextContent(`Waiting now${now} messages of yours`);
    expect(dialog()).toHaveTextContent("Something changed since you sent this. It may be that it was done.");
    expect(dialog()).toHaveTextContent("This request no longer fits what waits now. Close it and press “Let them go on” beside the message box.");
    expect(isOff(button("Retry same request", dialog()))).toBe(true);
    await user.click(button("Retry same request", dialog()));
    expect([sent.length, asked.length], how).toEqual(before);
    await user.keyboard("{Escape}");
    // A new one is asked for with the number of now.
    await user.click(opener());
    shows(now);
    await isReady();
    await user.click(confirm());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent.at(-1), how).toMatchObject({ kind: "chain_resume", waiting: now });
    cleanup();
  }
}, 20_000);

test("while everything is frozen the dialog promises nobody that he may write", async () => {
  for (const remote of [true, false]) {
    const view = { ...fixture("Paired computers"), frozen: true, waitingFromAfar: 1 };
    await at(remote ? plainSent.view(view) : view, "Messages", null);
    await user.click(button("Let them go on"));
    expect(dialog()).toHaveTextContent("Everything is frozen, and messages are held until you resume. After that every agent may write again");
    expect(dialog()).not.toHaveTextContent("Every agent may write");
    if (remote) expect(dialog()).toHaveTextContent("It can still wait after this,");
    cleanup();
  }
});

test("without a connection the button is off, and the reason stands beside it", async () => {
  const { source } = await waiting(1);
  expect(isOff(opener())).toBe(false);
  await act(async () => { source.setService(false); });
  expect(isOff(opener())).toBe(true);
  const reason = document.getElementById(opener().getAttribute("aria-describedby")!)!.textContent!;
  expect(reason).toMatch(/connect/i);
  expect(composer().querySelector(".msg-go-on .msg-from")).toHaveTextContent(reason);
  await user.click(opener());
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("agents that a limit stopped can go on although no message waits, and there is one button on the page", async () => {
  const view = fixture("Paired computers");
  expect(view.chains!.ended).toHaveLength(1);
  await at(plainSent.view({ ...view, waitingFromAfar: 0 }), "Messages");
  expect(screen.getAllByRole("button", { name: "Let them go on" })).toEqual([opener()]);
  expect(composer()).toHaveTextContent("A limit stopped messages of agents. None of the messages that you wrote in a remote browser waits.");
  expect(isOff(opener())).toBe(false);
  await user.click(opener());
  expect(dialog()).toHaveTextContent("None of the messages that you wrote in a remote browser waits now.");
  expect(dialog()).not.toHaveTextContent("still wait");
});

test("the page at the machine shows no number beside the box, and names none", async () => {
  const { sent } = await at("Paired computers", "Messages", null);
  expect(within(composer()).queryByRole("button", { name: "Let them go on" })).toBeNull();
  await user.click(button("Let them go on"));
  expect(dialog()).not.toHaveTextContent("remote browser");
  await user.click(confirm());
  expect(sent).toEqual([expect.objectContaining({ kind: "chain_resume" })]);
  expect("waiting" in sent[0]!).toBe(false);
});

test("a notice of this action names the number that it sent", () => {
  const say = (waiting?: number) => describeIntent(fixture("Normal day"), { kind: "chain_resume", ...waiting !== undefined && { waiting }, policyVersion: 1, operationId: "o", expectedVersion: 1 });
  expect([say(), say(0), say(1), say(3)]).toEqual(["Let agents go on writing to each other", "Let agents go on writing to each other",
    "Let agents go on writing to each other, and let 1 waiting message of yours through", "Let agents go on writing to each other, and let 3 waiting messages of yours through"]);
});

const lastSet = "Last set from a remote browser. If that was not you, look at the tasks of this agent before you raise it.";
const notKnown = "It is not known whether this tier was last set from a remote browser.";
test("the machine says beside a tier that it was last set from a remote browser, or that this is not known", async () => {
  for (const [value, text] of [[true, lastSet], [false, null], [null, notKnown], [undefined, notKnown], ["yes", notKnown], [0, notKnown]] as const) {
    const view = fixture("Joined chats"), flint = view.agents.find(agent => agent.id === "flint")!;
    if (value === undefined) delete flint.tierFromAfar; else flint.tierFromAfar = value as boolean;
    await at(view, "Approvals", null);
    const row = screen.getByRole("group", { name: "Tier of Flint" }).closest("tr")!;
    if (text) expect(row).toHaveTextContent(text); else expect(row).not.toHaveTextContent("remote browser");
    // Nobody else's row says it.
    expect(document.body.textContent!.split(/last set from a remote browser/i)).toHaveLength(text ? 2 : 1);
    for (const [tier, raises] of [["C", true], ["A", false]] as const) {
      await user.click(within(row).getByRole("button", { name: `Tier ${tier}` }));
      if (text && raises) expect(dialog()).toHaveTextContent(text); else expect(dialog()).not.toHaveTextContent("remote browser");
      await user.keyboard("{Escape}");
    }
    cleanup();
  }
});

test("the detail of an agent says it too, and at tier C nothing of a raise", async () => {
  for (const [value, tier, text] of [[true, "B", lastSet], [true, "C", lastSet.replace(" before you raise it", "")], [null, "B", notKnown], [false, "B", null]] as const) {
    const view = fixture("Joined chats"), flint = view.agents.find(agent => agent.id === "flint")!;
    flint.tierFromAfar = value;
    flint.tier = tier;
    await at(view, "Agents", null);
    await user.click(screen.getAllByRole("button", { name: /Flint/ })[0]!);
    const row = within(screen.getByRole("region", { name: "Details of Flint" })).getByText("Permission tier").closest("div")!;
    if (text) expect(row).toHaveTextContent(text); else expect(row).not.toHaveTextContent("remote browser");
    if (tier === "C") expect(row).not.toHaveTextContent("raise");
    cleanup();
  }
});

test("a tier that was lowered from afar is said at the machine and not in a remote browser", async () => {
  const { source, workspace } = await at("Joined chats", "Approvals"), { policyVersion } = workspace().view;
  await act(async () => { await source.submit({ kind: "tier", agentId: "flint", tier: "A", confirmed: false, policyVersion, operationId: "low", expectedVersion: 1 }); });
  expect(workspace().view.agents.find(agent => agent.id === "flint")!.tier).toBe("A");
  expect(JSON.stringify(workspace().view)).not.toContain("tierFromAfar");
  expect(document.body).not.toHaveTextContent("remote browser.");
  await act(async () => { source.setRemote!(null); });
  expect(screen.getByRole("group", { name: "Tier of Flint" }).closest("tr")).toHaveTextContent(lastSet);
  await act(async () => { await source.submit({ kind: "tier", agentId: "flint", tier: "B", confirmed: false, policyVersion: workspace().view.policyVersion, operationId: "up", expectedVersion: 1 }); });
  expect(document.body).not.toHaveTextContent(/last set from/i);
});

test("the stricter view names no more than the full one: both carry the number and neither the tier", () => {
  const view = { ...fixture("Joined chats"), waitingFromAfar: 4 };
  view.agents[0]!.tierFromAfar = true;
  for (const set of [plainSent, stricterSent]) {
    const seen = set.view(view);
    expect(seen.waitingFromAfar).toBe(4);
    expect(seen.agents.every(agent => agent.named === true && !("tierFromAfar" in agent))).toBe(true);
  }
});
