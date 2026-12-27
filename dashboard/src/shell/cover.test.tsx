// The minutes after a proof on the page of a remote browser: what the dialog says before the tap, what goes
// without a touch, and how the time ends. The double of the preview stands in for the service.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { IntentBody, Scenario, Section } from "../contracts";
import { closeSources, open } from "../features/machines/harness.test-support";
import { mayFromAfar } from "../shared/from-afar";
import { remoteProofNeeded } from "../shared/remote-role";
import { CoverStrip } from "./cover-time";
import { SectionView } from "./section";

afterEach(() => { cleanup(); closeSources(); });
beforeEach(() => { location.hash = ""; localStorage.clear(); });
const user = userEvent.setup();
const at = (start: Scenario, section: Section, remote: "full" | null = "full") => {
  location.hash = `#/A/${section.toLowerCase()}`;
  return open(start, <><CoverStrip /><SectionView /></>, remote);
};
type Page = Awaited<ReturnType<typeof at>>;
const button = (name: string | RegExp, inside: HTMLElement = document.body) => within(inside).getByRole("button", { name });
const isOff = (item: HTMLElement) => item.getAttribute("aria-disabled") === "true";
const dialog = () => screen.getByRole("dialog");
const yes = /^(Approve|Confirm result)$/;
const strip = () => screen.queryByRole("group", { name: "Time of your last proof" });
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 400)); });
// The approvals of this scenario: a push, a merge, a build and research are covered, the result of a deploy is not.
const merge = /Start merge work/, build = /Start build work/, deploy = /Confirm the deploy result/;
// Without a note, as an approval may go. The confirmation of a result needs one.
async function ask(which: RegExp, note = which === deploy ? "Seen" : "") {
  await user.click(button(which));
  await user.click(button(yes));
  await screen.findByRole("dialog");
  if (note) fireEvent.change(within(dialog()).getByRole("textbox"), { target: { value: note } });
}
const send = () => user.click(button(yes, dialog()));
const gone = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
// The first proof of the page, which opens the time.
async function proving(_: Page) {
  await ask(merge);
  await waitFor(() => expect(isOff(button(yes, dialog()))).toBe(false));
  await send();
  await gone();
}
const inTime = "No touch is needed.";

test("the dialog says before the tap what a proof opens, and then what goes without a touch", async () => {
  const page = await at("Approvals pending", "Approvals");
  expect(strip()).toBeNull();
  await ask(merge);
  await waitFor(() => expect(dialog()).toHaveTextContent("After it, most actions need no touch here for up to 5 minutes."));
  expect(dialog()).toHaveTextContent("This needs your passkey.");
  await send();
  await gone();
  expect(strip()).toHaveTextContent(/No touch for most actions until \d\d:\d\d\. [45] min left\./);
  await ask(build, "Seen too");
  expect(dialog()).toHaveTextContent(`${inTime} Your last proof counts for this until`);
  expect(dialog()).not.toHaveTextContent("This needs your passkey.");
  await settle();
  expect(page.asked).toHaveLength(1);
  await send();
  await gone();
  expect(page.covered).toEqual([expect.objectContaining({ kind: "decide", note: "Seen too" })]);
  expect(page.workspace().outcomeOf(page.covered[0]!.operationId)?.status).toBe("confirmed");
  expect(page.asked).toHaveLength(1);
  expect(strip()).toHaveTextContent("1 action so far.");
});

test("the time left is rounded down, and the last minute says that it is less than one", async () => {
  const page = await at("Approvals pending", "Approvals"), { now } = page.workspace().view;
  const shows = async (ms: number) => {
    const state = { time: { until: now + ms, count: 0 }, held: true, end: "no" } as const;
    page.source.cover.state = () => state;
    // Any change draws it again.
    await act(async () => { page.workspace().setFilters({ search: `${ms}` }); });
    return strip()!.textContent!.replace(/^.*?\d\d:\d\d\. | ?End now.*$/g, "");
  };
  for (const [ms, says] of [[300_000, "5 min left."], [299_999, "4 min left."], [271_000, "4 min left."], [60_000, "1 min left."], [59_999, "Under a minute left."], [1, "Under a minute left."],
    [0, "It ends now."], [7_199_999, "1 h 59 min left."]] as const) expect(await shows(ms), `${ms}`).toBe(says);
});

test("a covered action names the versions of the view that he read, and not those of the newest one", async () => {
  const page = await at("Approvals pending", "Approvals");
  await proving(page);
  const calls: [number, number][] = [], { send: sending } = page.source.cover;
  page.source.cover.send = (intent, policyVersion) => { calls.push([intent.expectedVersion, policyVersion]); return sending(intent, policyVersion); };
  await ask(build);
  const { version, policyVersion } = page.workspace().view;
  // Something that changes neither the rules nor this task, while the dialog is open.
  await act(async () => { await page.workspace().submit({ kind: "message", to: { kind: "role", role: "builder" }, text: "Hello", taskId: null, replyTo: null, ackRequested: false }); });
  expect(page.workspace().view.version).toBeGreaterThan(version);
  await send();
  await gone();
  expect(calls).toEqual([[version, policyVersion]]);
  // A dialog about old rules sends nothing, so this asks below it.
  calls.length = 0;
  const { view } = page.workspace();
  await act(async () => { await page.workspace().sendCovered({ kind: "freeze", enabled: false, policyVersion: 1 }, { version: view.version - 1, policyVersion: view.policyVersion - 1 }); });
  expect(calls).toEqual([[view.version - 1, view.policyVersion - 1]]);
});

test("a browser with a password has no field while the time runs, and sends without one", async () => {
  const page = await at("Approvals pending", "Approvals");
  await proving(page);
  // The double knows only passkeys, so from here on it says that this browser has a password.
  const { proof } = page.source, prepare = proof.prepare.bind(proof), field = () => within(dialog()).queryByLabelText("Your password");
  proof.method = () => "password";
  proof.prepare = async intent => {
    const request = await prepare(intent);
    return "refused" in request ? request : { ...request, method: "password" };
  };
  await ask(build);
  expect(dialog()).toHaveTextContent(inTime);
  expect(field()).toBeNull();
  await send();
  await gone();
  expect([page.covered.length, page.asked.length]).toEqual([1, 1]);
  // What is never covered has the field, and so has a dialog in which the time ends.
  await ask(deploy);
  expect(field()).not.toBeNull();
  await user.keyboard("{Escape}");
  await ask(/Start research work/);
  expect(field()).toBeNull();
  await act(async () => { await page.source.cover.end(); });
  expect(field()).not.toBeNull();
  expect(isOff(button(yes, dialog()))).toBe(true);
});

test("End now ends it for the next action", async () => {
  await proving(await at("Approvals pending", "Approvals"));
  await user.click(button("End now", strip()!));
  expect(strip()).toBeNull();
  await ask(build);
  expect(dialog()).toHaveTextContent("This needs your passkey.");
});

test("a time that ends while the dialog is open is said there, and the button waits for a request", async () => {
  const page = await at("Approvals pending", "Approvals");
  await proving(page);
  await ask(build);
  expect(dialog()).toHaveTextContent(inTime);
  act(() => page.source.endProofTime!());
  expect(dialog()).not.toHaveTextContent(inTime);
  expect(dialog()).toHaveTextContent("This needs your passkey.");
  expect(isOff(button(yes, dialog()))).toBe(true);
  await waitFor(() => expect(isOff(button(yes, dialog()))).toBe(false));
  expect(page.covered).toEqual([]);
});

test("the value alone shows nothing as covered, and neither does a time that is over by the clock of the view", async () => {
  const page = await at("Approvals pending", "Approvals"), { now } = page.workspace().view;
  for (const [time, says] of [[null, "This needs your passkey."], [{ until: now, count: 0 }, "This needs your passkey."], [{ until: now + 60_000, count: 0 }, inTime]] as const) {
    const state = { time, held: true, end: "no" } as const;
    page.source.cover.state = () => state;
    await ask(build);
    expect(dialog()).toHaveTextContent(says);
    await user.keyboard("{Escape}");
  }
});

test("when only the service knows that it is over, nothing is done and the dialog asks for a touch", async () => {
  const page = await at("Approvals pending", "Approvals");
  await proving(page);
  await ask(build);
  // The double refuses the value of a time that is over by its own clock.
  const { send: sending } = page.source.cover;
  page.source.cover.send = async (intent, version) => {
    page.source.endProofTime!();
    return sending(intent, version);
  };
  await send();
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Nothing was done. This action needs a touch of its own now.");
  expect(page.workspace().notices.filter(item => item.tone !== "ok")).toEqual([]);
  await waitFor(() => expect(isOff(button(yes, dialog()))).toBe(false));
  await send();
  await gone();
  expect(page.asked).toHaveLength(2);
});

test("the fields are locked while a covered action waits, and after a lost answer they show what was sent", async () => {
  const page = await at("Approvals pending", "Approvals");
  await proving(page);
  await ask(build, "Read it");
  page.answers.push({ status: "unknown", message: "The answer was lost." });
  await send();
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("No answer. It may have happened.");
  expect(within(dialog()).getByRole("textbox")).toBeDisabled();
  await user.keyboard("{Escape}");
  // The retry is the same action, and the time still counts for it.
  await user.click(button("Retry same request"));
  expect(await screen.findByRole("dialog")).toHaveTextContent(inTime);
  await user.click(button("Retry same request", dialog()));
  await gone();
  expect(page.covered.map(intent => intent.operationId)).toEqual(Array(2).fill(page.covered[0]!.operationId));
});

test("a reload ends it, and the page never gets the value back", async () => {
  const page = await at("Approvals pending", "Approvals");
  await proving(page);
  await act(async () => { page.source.loadAgain!(); });
  expect(strip()).toBeNull();
  await ask(build);
  expect(dialog()).toHaveTextContent("This needs your passkey.");
});

test("without a connection the time stays readable, and an end that was not confirmed is said", async () => {
  const page = await at("Approvals pending", "Approvals");
  await proving(page);
  // Cut in the moment of the press.
  await act(async () => {
    button("End now", strip()!).click();
    page.source.setService(false);
  });
  expect(strip()).toHaveTextContent("The end is not confirmed.");
  expect(isOff(button("End now", strip()!))).toBe(true);
  await act(async () => { page.source.setService(true); });
  await waitFor(() => expect(strip()).toBeNull());
});

test("a freeze and another number of minutes end it, and with 0 minutes nothing of it is drawn", async () => {
  const page = await at("Approvals pending", "Approvals");
  await proving(page);
  await act(async () => { await page.workspace().submit({ kind: "freeze", enabled: true, policyVersion: page.workspace().view.policyVersion }); });
  expect(strip()).toBeNull();
  cleanup();
  const none = await at("Approvals pending", "Approvals");
  await act(async () => { await none.workspace().submit({ kind: "remote_minutes", minutes: 0, policyVersion: none.workspace().view.policyVersion }); });
  await ask(build);
  await waitFor(() => expect(isOff(button(yes, dialog()))).toBe(false));
  expect(dialog()).not.toHaveTextContent(/minute|each time|of its own/);
  await send();
  await gone();
  expect(strip()).toBeNull();
});

test("what is never covered asks for its touch in that time too, and says why", async () => {
  const page = await at("Joined chats", "Overview"), { view } = page.workspace();
  const flint = view.agents.find(agent => agent.id === "flint")!, task = view.tasks[0]!;
  const rule = (body: IntentBody, work?: string) => mayFromAfar({ available: true }, body,
    work ? { ...view, tasks: view.tasks.map(item => item.id === task.id ? { ...item, work: work as typeof item.work } : item) } : view, view.now);
  const { policyVersion } = view;
  const never: [IntentBody, string?][] = [
    [{ kind: "session", agentId: flint.id, durationMs: 28_800_000, confirmed: false, policyVersion }],
    [{ kind: "chain_resume", policyVersion }],
    [{ kind: "message", to: { kind: "agent", id: flint.id }, text: "x", taskId: null, replyTo: null, ackRequested: false, secretConfirmedFor: [flint.id] }],
    ...(["deploy", "destructive", "spend", "upload"] as const).map(work => [{ kind: "verify", taskId: task.id, taskVersion: task.version, evidence: "x" }, work] as [IntentBody, string])
  ];
  for (const [body, work] of never) {
    const may = rule(body, work);
    expect(may, `${body.kind} ${work}`).toMatchObject({ available: true, proof: expect.any(String), alone: expect.stringMatching(/touch/) });
    expect(may.available && may.covered, `${body.kind} ${work}`).toBeFalsy();
  }
  for (const work of ["push", "merge", "build"]) {
    const may = rule({ kind: "verify", taskId: task.id, taskVersion: task.version, evidence: "x" }, work);
    expect(may, work).toMatchObject({ covered: true });
    expect(may.available && may.alone, work).toBeUndefined();
  }
});

test("the dialog of a deploy asks for its touch while the time runs", async () => {
  const page = await at("Approvals pending", "Approvals");
  await proving(page);
  expect(strip()).not.toBeNull();
  await ask(deploy);
  expect(dialog()).toHaveTextContent("This needs your passkey.");
  expect(dialog()).toHaveTextContent("Work of the kind “deploy” needs a touch of its own each time.");
  expect(dialog()).not.toHaveTextContent(inTime);
  await waitFor(() => expect(isOff(button(yes, dialog()))).toBe(false));
  // Its proof opens nothing, so nothing is said about a time.
  expect(dialog()).not.toHaveTextContent("After it,");
  await send();
  await gone();
  expect(page.covered).toEqual([]);
});

test("a refusal of a covered action is shown as not done", async () => {
  const page = await at("Approvals pending", "Approvals");
  await proving(page);
  await ask(build);
  page.answers.push({ status: "denied", code: "forbidden", message: remoteProofNeeded });
  await send();
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Not done.");
});

test("nothing of this is there at the machine", async () => {
  await at("Approvals pending", "Approvals", null);
  await ask(build);
  expect(dialog()).not.toHaveTextContent(/touch|passkey/);
  await send();
  await gone();
  expect(strip()).toBeNull();
});

test("the switch in the settings is off at first, and it is kept in this browser", async () => {
  await at("Normal day", "Settings");
  const box = () => screen.getByRole("checkbox", { name: /End the time when I leave this page/ });
  expect(box()).not.toBeChecked();
  await user.click(box());
  expect(box()).toBeChecked();
  expect(localStorage.getItem("agentrelay.window.leave")).toBe("on");
  cleanup();
  await at("Normal day", "Settings", null);
  expect(screen.queryByRole("checkbox", { name: /End the time/ })).toBeNull();
});

test("with the switch on, a page that goes to the background ends the time", async () => {
  localStorage.setItem("agentrelay.window.leave", "on");
  await proving(await at("Approvals pending", "Approvals"));
  expect(strip()).not.toBeNull();
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
  try { await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); }
  finally { delete (document as { visibilityState?: unknown }).visibilityState; }
  expect(strip()).toBeNull();
});
