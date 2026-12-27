// Files together with a working session without an end and with chats that left the list (AR7): who can be named, what holds a
// chat, and that no place shows an empty name or a bare number for one that was removed.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import type { Intent, WorkspaceSource, WorkspaceView } from "../../contracts";
import { fixture, seed } from "../../fixtures";
import { apply } from "../../preview/engine";
import { recordPage } from "../../preview/transfers";
import type { State } from "../../preview/types";
import { describeIntent } from "../../shared/describe";
import { removal, removalBar } from "../../shared/removal";
import type { TransferFilePage, TransferLinePage } from "../../shared/transfer-record";
import { isOver, transferTitle } from "../../shared/transfers";
import { stoppedText } from "../../shared/transfer-limit";
import { App } from "../../shell/app";
import { whyListed } from "../machines/status";
import { deriveAlerts, deriveCompletions } from "../notifications/alerts";
import { canBeNamed } from "./model";

const sources: { close: () => void }[] = [];
afterEach(() => { cleanup(); for (const source of sources.splice(0)) source.close(); });
const scenario = "Files on the way";
const agent = (view: WorkspaceView, id: string) => view.agents.find(item => item.id === id)!;
// What a removal leaves in the view of the service: the chat is gone from the list, and its name is among those of the past.
function gone(view: WorkspaceView, id: string, named = true) {
  const { name } = agent(view, id);
  view.agents = view.agents.filter(item => item.id !== id);
  if (named) view.past = [...view.past ?? [], { id, name }];
}
async function open(view: WorkspaceView, hash = "#/A/files", lines: () => TransferLinePage = () => ({ lines: [], next: null, cleared: [] })) {
  location.hash = hash;
  const views = new Set<(view: WorkspaceView) => void>();
  const source: WorkspaceSource = {
    snapshot: async () => structuredClone(view), subscribe: call => { views.add(call); return () => { views.delete(call); }; },
    watchConnection: call => { call({ state: "online" }); return () => {}; }, submit: async () => ({ status: "confirmed", duplicate: false, version: 1, summary: "Done." }),
    history: async () => ({ entries: [], next: null }), close: () => {},
    transferRecord: async () => structuredClone(lines()), transferFiles: async (): Promise<TransferFilePage> => ({ line: null, rows: [], next: null })
  };
  sources.push(source);
  render(<App source={source} />);
  await screen.findByRole("main");
  return { user: userEvent.setup(), push: (change: (view: WorkspaceView) => void) => act(async () => { view.version++; change(view); for (const call of views) call(structuredClone(view)); }) };
}
const clean = (text: string | null, id: string) => { expect(text).not.toMatch(/undefined|null/); expect(text).not.toMatch(new RegExp(`\\b${id}\\b`)); };
let operation = 0;
function sends(state: State, body: object) {
  const { outcome, state: next } = apply(state, { operationId: `j-${++operation}`, expectedVersion: state.view.version, policyVersion: state.view.policyVersion, confirmed: false, ...body } as Intent);
  return { next, outcome };
}

test("a chat without an end can be named for a folder, on the page and in the preview", async () => {
  const state = seed("Your own computers"), iris = agent(state.view, "iris"), folder = state.view.approvedFolders![0]!;
  iris.session = { expires: null, paused: false };
  expect(canBeNamed(state.view, iris)).toBe(true);
  iris.session = { expires: state.view.now, paused: false };
  expect(canBeNamed(state.view, iris)).toBe(false);
  const users = { kind: "folder_users", folderId: folder.id, folderVersion: folder.version, users: { kind: "named", roles: [], agents: ["iris"] } };
  expect(sends(state, users).outcome.status).toBe("denied");
  iris.session = { expires: null, paused: false };
  expect(sends(state, users).outcome).toMatchObject({ status: "confirmed" });
  const { user } = await open(state.view);
  await user.click(screen.getByRole("button", { name: "Change who may send: /work/usb-notes" }));
  expect(within(screen.getByRole("dialog")).getByRole("checkbox", { name: "Iris" })).toBeChecked();
  expect(screen.getByRole("dialog")).not.toHaveTextContent("has no working session");
});

test("a transfer that is not over is a reason on the list, and it bars a removal with its own words", () => {
  const view = structuredClone(fixture("Normal day")), moss = agent(view, "moss");
  Object.assign(moss, { primary: false, state: "offline", session: null, transfersOpen: 1 });
  view.tasks = [];
  expect(whyListed(view, moss)).toBe("It is on the list because it takes part in 1 transfer of files that is not over.");
  expect(removalBar(view, moss)).toEqual(["conflict", removal.transfers(1)]);
  expect(removal.transfers(1)).toBe("It takes part in 1 transfer of files that is not over, and stays on the list as long. Answer it in Approvals or cancel it in Files. If everything was sent already, you can only wait. A transfer without progress ends by itself after 7 days.");
  moss.transfersOpen = 2;
  expect(whyListed(view, moss)).toBe("It is on the list because it takes part in 2 transfers of files that are not over.");
  expect(removal.transfers(2)).toMatch(/2 transfers of files that are not over.+Answer them in Approvals or cancel them in Files/);
  delete moss.transfersOpen;
  expect(removalBar(view, moss)).toEqual(["unknown_target", removal.none]);
});

test("in the preview a revoke ends what waits or runs, and only one that went out whole keeps the chat", () => {
  let state = seed(scenario);
  const own = (id: string) => (state.view.transfers ?? []).filter(item => !isOver(item) && [item.from.chat, item.to.chat].includes(id));
  // Without tasks, so only the transfers can hold it. way-sheet goes from Flint to Iris and is being checked. The other two go out.
  const { transfers } = state.view, plans = transfers!.find(item => item.id === "way-plans")!;
  transfers!.push({ ...plans, id: "way-whole", state: "checking" });
  state.record.lines.push({ ...state.record.lines.find(item => item.id === "way-plans")!, seq: 90, id: "way-whole", state: "checking" });
  state.view.tasks = [];
  state.view.approvals = [];
  expect(own("iris").map(item => item.id)).toEqual(["way-sheet", "way-plans", "way-whole"]);
  ({ next: state } = sends(state, { kind: "revoke", agentId: "iris" }));
  expect(own("iris").map(item => item.id)).toEqual(["way-whole"]);
  expect(state.record.lines.find(item => item.id === "way-plans")).toMatchObject({ state: "cancelled", reason: "over" });
  // What came in ends at once, as when he takes the limit or the mark away.
  expect(state.record.lines.find(item => item.id === "way-sheet")).toMatchObject({ state: "cancelled", reason: "rules" });
  expect(agent(state.view, "iris")).toMatchObject({ session: null, transfersOpen: 1 });
  expect(sends(state, { kind: "remove", agentId: "iris", tasks: [], failing: 0 }).outcome).toMatchObject({ status: "denied", code: "conflict", message: removal.transfers(1) });
  // It is over, and the next step of the preview lets the chat go.
  Object.assign(state.view.transfers!.find(item => item.id === "way-whole")!, { state: "arrived" });
  ({ next: state } = sends(state, { kind: "freeze", enabled: true }));
  expect(state.view.agents.some(item => item.id === "iris")).toBe(false);
  expect(state.view.past).toContainEqual({ id: "iris", name: "Iris" });
  // Its name comes with the record.
  expect(recordPage(state, {}).names).toContainEqual({ id: "iris", name: "Iris" });
});

test("in the preview a question ends with the session of either chat", () => {
  for (const agentId of ["sable", "heron"]) {
    const state = seed("Your own computers");
    const all = state.view.transferQuestions!, its = all.filter(item => [item.from, item.to].includes(agentId));
    expect(its.length).toBeGreaterThan(0);
    expect(agent(state.view, agentId).transfersOpen).toBe(its.length);
    const { next } = sends(state, { kind: "revoke", agentId });
    expect(next.view.transferQuestions!.map(item => item.id)).toEqual(all.filter(item => !its.includes(item)).map(item => item.id));
  }
});

test("a transfer and the alerts about it name a chat that was removed", async () => {
  const { view } = seed(scenario);
  gone(view, "sable");
  await open(view);
  const list = screen.getByRole("list", { name: "Transfers on their way" });
  expect(list).toHaveTextContent("From Sable (no longer listed) to Heron on Build laptop");
  clean(list.textContent, "sable");
  // The bell has the words of the page.
  const failed = deriveAlerts(view).find(item => item.key.endsWith("way-failed"))!;
  expect(failed.title).toBe("From Heron on Build laptop to Sable (no longer listed)");
  Object.assign(view.transfers!.find(item => item.id === "way-build")!, { state: "arrived" });
  expect(deriveCompletions(view).find(item => item.key.includes("way-build"))!.title).toMatch(/to Sable \(no longer listed\)$/);
  // Nobody knows the name of this one, so the words say that, and no number stands there.
  const item = { ...view.transfers![0]!, from: { chat: "0f3c-77", machine: "studio" } };
  expect(transferTitle(view, item, id => id)).toContain("From a chat that is not listed any more to");
});

test("the record brings the names of its chats, also when the view knows them no more", async () => {
  const state = seed(scenario), page = recordPage(state, {});
  expect(page.names!.map(item => item.name).sort()).toEqual(["Flint", "Heron", "Iris", "Sable"]);
  gone(state.view, "sable", false);
  state.view.transfers = [];
  await open(state.view, "#/A/files", () => page);
  const list = await screen.findByRole("list", { name: "Record of transfers, newest first" });
  expect(list).toHaveTextContent("From Sable (no longer listed) to Heron on Build laptop");
  expect(list).not.toHaveTextContent("a chat that is not listed any more");
  clean(list.textContent, "sable");
});

test("the question to the operator names both chats after they left the list", async () => {
  const { view } = seed("Your own computers"), question = view.transferQuestions![0]!;
  question.askedBy = { message: "m-1", sender: "wren" };
  for (const id of ["sable", "wren"]) gone(view, id);
  await open(view, "#/A/approvals");
  const main = screen.getByRole("main");
  expect(main).toHaveTextContent("Sable (no longer listed) wants to send a file to Heron");
  clean(main.textContent, "sable");
  clean(main.textContent, "wren");
  expect(deriveAlerts(view).find(item => item.title.includes("wants to send"))!.title).toMatch(/^Sable \(no longer listed\) wants to send/);
});

test("the list of the limit names a chat that was removed", () => {
  const { view } = seed(scenario);
  gone(view, "sable");
  const nameOf = (id: string) => view.past!.find(item => item.id === id) ? "Sable (no longer listed)" : [...view.agents, ...view.machines].find(item => item.id === id)?.name ?? id;
  const row = { at: 1, where: "here", machine: "mobile", from: "sable", to: "heron", kind: "file" } as const;
  expect(stoppedText(view, row, nameOf)).toBe("A file from Sable (no longer listed) to Heron, stopped by the limit of this computer");
  expect(stoppedText(view, { ...row, from: "0f3c-77" }, nameOf)).toContain("from a chat that is not listed any more to Heron");
});

test("an approved folder names a chat that was removed, also when it leaves while the dialog is open", async () => {
  const { view } = seed("Your own computers"), folder = view.approvedFolders!.find(item => item.id === "folder-notes")!;
  view.transferQuestions = [];
  const { user, push } = await open(view);
  await user.click(screen.getByRole("button", { name: `Change who may send: ${folder.path}` }));
  // The view names it no more, as for a chat that no folder and no transfer holds.
  await push(now => { gone(now, "iris", false); });
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("Iris has no working session on this computer now. Saving takes it off this folder.");
  cleanup();
  view.past = [{ id: "iris", name: "Iris" }];
  await open(view);
  const entry = within(screen.getByRole("list", { name: "Approved folders" })).getByRole("heading", { name: folder.path }).closest("li")!;
  expect(entry).toHaveTextContent("Who may sendIris (no longer listed)");
  clean(entry.textContent, "iris");
});

test("the words for an action name a chat that was removed", () => {
  const { view } = seed(scenario);
  gone(view, "sable");
  expect(describeIntent(view, { kind: "remove", agentId: "sable", tasks: [], failing: 0, policyVersion: 1, operationId: "o", expectedVersion: 1 })).toBe("Remove Sable (no longer listed) from the list");
});

test("the bell and the words for an action quote a name that borrows our words, as the page does", () => {
  const { view } = seed(scenario), failed = () => deriveAlerts(view).find(item => item.key.endsWith("way-failed"))!.title;
  const revoke = (agentId: string) => describeIntent(view, { kind: "revoke", agentId, policyVersion: 1, operationId: "o", expectedVersion: 1 });
  agent(view, "sable").name = "Reed (no longer listed)";
  Object.assign(agent(view, "sable"), { session: null });
  expect(failed()).toBe("From Heron on Build laptop to Agent “Reed (no longer listed)”");
  expect(revoke("sable")).toBe("Revoke the working session of Agent “Reed (no longer listed)”");
  // Also where it is the whole title.
  expect(deriveAlerts(view).find(item => item.key === "session:sable")!.title).toBe("Agent “Reed (no longer listed)”");
  gone(view, "sable");
  view.past = [{ id: "sable", name: "You" }];
  expect(failed()).toBe("From Heron on Build laptop to Agent “You” (no longer listed)");
  expect(revoke("sable")).toBe("Revoke the working session of Agent “You” (no longer listed)");
});

test("an older page of the record brings the names of its chats too", async () => {
  const state = seed(scenario);
  gone(state.view, "sable", false);
  state.view.transfers = [];
  // Only the older page knows it.
  const first = { ...recordPage(state, { limit: 1 }), names: [] }, before = first.next!;
  const older = { ...recordPage(state, { before, limit: 5 }), names: [{ id: "sable", name: "Sable" }], next: null };
  let asked = 0;
  await open(state.view, "#/A/files", () => asked++ ? older : first);
  const list = await screen.findByRole("list", { name: "Record of transfers, newest first" });
  expect(list).toHaveTextContent("a chat that is not listed any more");
  await userEvent.click(screen.getByRole("button", { name: "Load older lines" }));
  await screen.findAllByText(/From Sable \(no longer listed\)/);
  expect(list).not.toHaveTextContent("a chat that is not listed any more");
});

test("the box says how long the refusal lasts for a chat without an end", async () => {
  for (const [expires, words] of [[null, "Refuse all further questions about files from this chat. Its working session has no end, so this lasts until you revoke it"],
    [undefined, "Refuse all further questions about files from this chat in this working session"]] as const) {
    const { view } = seed("Your own computers"), sable = agent(view, "sable");
    view.transferQuestions = view.transferQuestions!.filter(item => item.from === "sable" && item.state === "asked");
    if (expires === null) sable.session = { ...sable.session!, expires };
    const { user } = await open(view, "#/A/approvals");
    await user.click(screen.getAllByRole("button", { name: /Sable wants to send/ })[0]!);
    await user.click(screen.getByRole("button", { name: "Refuse" }));
    expect(within(screen.getByRole("dialog")).getByRole("checkbox")).toHaveAccessibleName(words);
    cleanup();
  }
});
