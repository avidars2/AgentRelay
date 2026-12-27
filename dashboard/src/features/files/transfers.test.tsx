import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { Connection, Intent, Outcome, WorkspaceSource, WorkspaceView } from "../../contracts";
import { fixture, seed } from "../../fixtures";
import { previewSource } from "../../preview/source";
import { filesOf, recordPage } from "../../preview/transfers";
import type { State } from "../../preview/types";
import { leftReasons, transferStates } from "../../shared/transfer";
import type { AllowedBy } from "../../shared/transfer-record";
import { isOver } from "../../shared/transfers";
import { App } from "../../shell/app";
import { deriveAlerts, deriveCompletions } from "../notifications/alerts";
import { byWords, gitText, leftWords, timeWords } from "./transfer-detail";

const sources: { close: () => void }[] = [];
afterEach(() => { cleanup(); for (const source of sources.splice(0)) source.close(); });
const scenario = "Files on the way", allowedBy: AllowedBy[] = ["folder", "once", "added"];

// A source that the test drives. asked: each question about the record. hold: answers wait for free().
async function open(state: State = seed(scenario), record = true, listed = record) {
  location.hash = "#/A/files";
  const views = new Set<(view: WorkspaceView) => void>(), lines = new Set<(line: Connection) => void>(), sent: Intent[] = [], asked: string[] = [], waiting: (() => void)[] = [];
  const control = { fail: null as string | null, hold: false, reply: async (): Promise<Outcome> => ({ status: "confirmed", duplicate: false, version: 1, summary: "Done." }) };
  const answer = async <T,>(what: string, make: () => T) => {
    asked.push(what);
    const made = structuredClone(make()), fail = control.fail;
    if (control.hold) await new Promise<void>(go => { waiting.push(go); });
    if (fail) throw Error(fail);
    return made;
  };
  const source: WorkspaceSource = {
    snapshot: async () => structuredClone(state.view), subscribe: call => { views.add(call); return () => { views.delete(call); }; },
    watchConnection: call => { lines.add(call); call({ state: "online" }); return () => { lines.delete(call); }; },
    submit: intent => { sent.push(intent); return control.reply(); }, history: async () => ({ entries: [], next: null }), close: () => {},
    ...record && { transferRecord: query => answer(`before ${query.before ?? null}`, () => recordPage(state, query)), transferFiles: query => answer(`${query.machine} ${query.id} from ${query.from ?? 0}`, () => filesOf(state, query)) }
  };
  sources.push(source);
  render(<App source={source} />);
  await screen.findByRole("heading", { name: "Files", level: 1 });
  if (listed && !control.hold) await screen.findByRole("list", { name: "Record of transfers, newest first" });
  return { sent, asked, control, user: userEvent.setup(), state, free: () => act(async () => { for (const go of waiting.splice(0)) go(); }),
    line: (next: Connection) => act(async () => { for (const call of lines) call(next); }),
    push: (change: (state: State) => void) => act(async () => { state.view.version++; change(state); for (const call of views) call(structuredClone(state.view)); }) };
}
const now = () => screen.getByRole("list", { name: "Transfers on their way" });
const past = () => screen.getByRole("list", { name: "Record of transfers, newest first" });
const row = (list: HTMLElement, name: string) => within(list).getByText(name, { selector: ".given > bdi" }).closest("li")!;
const button = (root: HTMLElement, name: RegExp) => within(root).getByRole("button", { name });
const dialog = () => screen.getByRole("dialog");
const live = (state: State, id: string) => state.view.transfers!.find(item => item.id === id)!;
const lineOf = (state: State, id: string) => state.record.lines.find(item => item.id === id)!;

test("what waits or runs stands above, everything else in the record, and nothing twice", async () => {
  const { state } = await open();
  expect(within(now()).getAllByRole("heading").map(item => item.textContent)).toHaveLength(7);
  expect(row(now(), "maps")).toHaveTextContent("From Sable to Heron on Build laptopmapsFolder, 26 files, 48.3 MB50%13 of 26 files, 24.2 MB of 48.3 MB");
  expect(row(now(), "sizes.csv")).toHaveTextContent("The first of 2 files, 61 kB in all");
  expect(row(now(), "backup.zip")).toHaveTextContent("AgentRelay tries again at");
  // Nothing has moved yet, so no bar stands there.
  expect(within(row(now(), "canyon.md")).queryByRole("progressbar")).toBeNull();
  const open_ = state.view.transfers!.filter(item => !isOver(item)).map(item => item.name);
  for (const name of open_.filter(name => name !== "maps")) expect(within(past()).queryByText(name)).toBeNull();
  expect(row(past(), "map-plugin")).toHaveTextContent(/On \d+ \w+,? \d\d:\d\d AgentRelay put it at \/work\/received\/map-plugin/);
  expect(row(past(), "river.map")).toHaveTextContent("Allowed, not started");
  expect(screen.getByText("Showing the newest 43 lines. Older ones are not loaded.")).toBeVisible();
});

test("what keeps a transfer back stands in its line, with no try that is not planned", async () => {
  const state = seed(scenario);
  Object.assign(live(state, "way-plans"), { reason: "limit_here", endsAt: state.view.now + 5 * 60_000 });
  Object.assign(live(state, "way-textures"), { reason: "held", space: null, nextTry: null, needsLink: true });
  await open(state);
  expect(row(now(), "canyon.md")).toHaveTextContent(/This computer reached its limit of transfers in a row\. The transfer starts when the operator lets the agents go on\.If it has not started by \d\d:\d\d.*, it ends\./);
  expect(row(now(), "textures")).toHaveTextContent("The other computer is stopped for now. The transfer can go on after that.It goes on with the next link between the two computers.");
  expect(row(now(), "textures")).not.toHaveTextContent("tries again");
});

test("a name that reads like a sentence stays a name, and hidden characters are shown", async () => {
  const state = seed(scenario);
  live(state, "way-maps").name = "gpj.\\u{202e}Allowed";
  await open(state);
  const text = "Arrived. Nothing to do here.zip";
  for (const item of screen.getAllByText(text, { exact: false })) expect(item.closest(".given")).not.toBeNull();
  for (const item of screen.getAllByRole("button")) expect(item.getAttribute("aria-label") ?? "").not.toContain(text);
  expect(row(now(), "gpj.\\u{202e}Allowed")).toBeVisible();
});

test("cancel names the computer that sends and the transfer, and nothing else", async () => {
  const { user, sent, push } = await open();
  await user.click(button(row(now(), "canyon-build.zip"), /^Cancel/));
  expect(dialog()).toHaveTextContent("The transfer ends on both computers, and the unfinished part is deleted. The original stays.");
  // Progress goes on under the dialog and refuses nothing.
  await push(({ view }) => { const moved = view.transfers!.find(item => item.id === "way-build")!; moved.bytes.done = moved.bytes.all - 1; });
  expect(dialog()).toHaveTextContent("1.8 GB of 1.8 GB");
  await user.click(button(dialog(), /^Cancel this/));
  const { operationId: _, expectedVersion: __, ...body } = sent[0]!;
  expect(body).toEqual({ kind: "transfer_cancel", machine: "mobile", transferId: "way-build" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // One that this computer sends has its own number in front.
  await user.click(button(row(now(), "maps"), /^Cancel/));
  await user.click(button(dialog(), /^Cancel this/));
  expect(sent[1]).toMatchObject({ kind: "transfer_cancel", machine: "studio", transferId: "way-maps" });
});

test("a transfer that ends under the open dialog leaves nothing to cancel", async () => {
  const { user, sent, push } = await open();
  await user.click(button(row(now(), "maps"), /^Cancel/));
  await push(({ view }) => { view.transfers = view.transfers!.filter(item => item.id !== "way-maps"); });
  expect(dialog()).toHaveTextContent("This transfer is over already. Nothing is left to cancel.");
  expect(dialog()).not.toHaveTextContent("unfinished part");
  expect(button(dialog(), /^Cancel this/)).toHaveAttribute("aria-disabled", "true");
  await user.click(button(dialog(), /^Cancel this/));
  expect(sent).toEqual([]);
});

test("the dialog says when a cancel can come too late or is heard later", async () => {
  const { user, push } = await open();
  await user.click(button(row(now(), "sizes.csv"), /^Cancel/));
  expect(dialog()).toHaveTextContent("It can arrive before you cancel it.");
  expect(dialog()).not.toHaveTextContent("is not connected now");
  await push(({ view }) => { view.machines.find(item => item.id === "mobile")!.connected = false; });
  expect(dialog()).toHaveTextContent("Build laptop is not connected now, so it hears of this when it is back.");
});

test("of one that was sent in full the dialog says that its outcome stays unknown", async () => {
  const { user, push } = await open();
  await user.click(button(row(now(), "sizes.csv"), /^Cancel/));
  // One that comes in is deleted here, so nothing stays unknown.
  expect(dialog()).toHaveTextContent("The transfer ends on both computers, and the unfinished part is deleted.");
  expect(dialog()).not.toHaveTextContent("stays unknown");
  await user.click(button(dialog(), /^Let it go on/));
  await user.click(button(row(now(), "maps"), /^Cancel/));
  expect(dialog()).not.toHaveTextContent("stays unknown");
  await push(state => { live(state, "way-maps").state = "checking"; });
  expect(dialog()).toHaveTextContent("Everything was sent already. This computer stops waiting for the answer of Build laptop, and the outcome stays unknown. The files may or may not have arrived there under their name.");
  expect(dialog()).not.toHaveTextContent("unfinished part");
  expect(dialog()).not.toHaveTextContent("It can arrive before you cancel it.");
});

test("a lost answer to a cancel is kept in the notice", async () => {
  const { user, sent, control } = await open();
  control.reply = async () => ({ status: "unknown", message: "The answer was lost." });
  await user.click(button(row(now(), "maps"), /^Cancel/));
  await user.click(button(dialog(), /^Cancel this/));
  expect(await within(dialog()).findByText("No answer. It may have happened.")).toBeVisible();
  // Only the notice can send it again, as the same action.
  expect(within(dialog()).queryByRole("button", { name: /^Cancel this/ })).toBeNull();
  expect(sent).toHaveLength(1);
});

test("a held key cancels nothing", async () => {
  const { sent } = await open(), opener = button(row(now(), "maps"), /^Cancel/);
  opener.focus();
  fireEvent.click(opener);
  for (let press = 0; press < 5; press++) fireEvent.keyDown(document.activeElement!, { key: "Enter", repeat: true });
  expect(sent).toEqual([]);
  expect(button(dialog(), /^Let it go on/)).toHaveFocus();
});

test("one that needs a new yes leads to its question", async () => {
  const { user } = await open();
  expect(row(now(), "props")).toHaveTextContent("It stopped, because your rules became stricter. It goes on after your yes under Approvals.");
  // Without a question there is nothing to open.
  expect(within(row(now(), "props")).queryByRole("button", { name: /^Open under/ })).toBeNull();
  await user.click(button(row(past(), "maps"), /^Open under Approvals/));
  expect(await screen.findByRole("main", { name: "Approvals" })).toBeVisible();
});

test("the record follows the workspace, keeps the older lines and asks for nothing because of progress", async () => {
  const { user, asked, push, state } = await open();
  expect(asked).toEqual(["before null"]);
  await push(({ view }) => { view.transfers!.find(item => item.id === "way-maps")!.bytes.done++; });
  expect(asked).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "Load older lines" }));
  expect(await screen.findByText("Showing all 60 lines.")).toBeVisible();
  expect(asked).toEqual(["before null", "before 18"]);
  await push(({ view, record }) => { record.lines.push({ ...lineOf(state, "old-1"), seq: 90, id: "new", name: "fresh.png" }); view.recordVersion!++; });
  expect(await within(past()).findByText("fresh.png")).toBeVisible();
  expect(within(past()).getByText("sheet-1.png")).toBeVisible();
  expect(asked).toHaveLength(3);
  expect(screen.getByText("Showing all 61 lines.")).toBeVisible();
});

test("the older lines go when the record was cleared, and when the new page does not meet them", async () => {
  // Only lines that are over, because one that is not would take the older ones away by itself.
  const state = seed(scenario);
  state.record.lines = state.record.lines.filter(isOver);
  const { user, push } = await open(state);
  const older = async () => { await user.click(screen.getByRole("button", { name: "Load older lines" })); await screen.findByText(/^Showing all/); };
  await older();
  await push(({ view, record }) => {
    for (let at = 0; at < 60; at++) record.lines.push({ ...lineOf(state, "old-1"), seq: 100 + at, id: `new-${at}`, name: `many-${at}.png` });
    view.recordVersion!++;
  });
  expect(await within(past()).findByText("many-59.png")).toBeVisible();
  expect(within(past()).queryByText("sheet-1.png")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Load older lines" }));
  expect(await within(past()).findByText("many-0.png")).toBeVisible();
  // As if lines came right after the record was cleared.
  await push(({ view, record }) => { record.lines = record.lines.filter(line => line.seq > 60 && line.seq !== 100); record.cleared = [{ at: view.now, lines: 60 }]; view.recordVersion!++; });
  await waitFor(() => expect(within(past()).queryByText("many-0.png")).toBeNull());
});

test("an older line that was not over is read again", async () => {
  const state = seed(scenario);
  for (let at = 0; at < 60; at++) state.record.lines.push({ ...lineOf(state, "old-1"), seq: 100 + at, id: `new-${at}`, name: `many-${at}.png` });
  const { user, push } = await open(state);
  await user.click(screen.getByRole("button", { name: "Load older lines" }));
  expect(await within(past()).findByText("Allowed, not started")).toBeVisible();
  await push(({ view, record }) => { record.lines.find(line => line.id === "way-ready")!.state = "refused"; view.recordVersion!++; });
  await waitFor(() => expect(within(past()).queryByText("Allowed, not started")).toBeNull());
});

test("an answer for an older question never lands in a newer list", async () => {
  const { user, control, free, push, asked } = await open();
  control.hold = true;
  await push(({ view, record }) => { record.lines = record.lines.filter(line => line.id !== "sent-video"); view.recordVersion!++; });
  // The refresh is on its way. Loading older lines drops it, and it is asked for again.
  await user.click(screen.getByRole("button", { name: "Load older lines" }));
  control.hold = false;
  await free();
  await waitFor(() => expect(within(past()).queryByText("flight.mp4")).toBeNull());
  expect(within(past()).getByText("sheet-1.png")).toBeVisible();
  expect(asked).toEqual(["before null", "before null", "before 18", "before null"]);
});

test("a record that cannot be loaded says why, and comes back with the connection", async () => {
  const { user, control, push, line } = await open();
  control.fail = "The disk is full.";
  await user.click(screen.getByRole("button", { name: "Load older lines" }));
  expect(await screen.findByText("Older lines could not be loaded. The disk is full.")).toBeVisible();
  await push(({ view }) => { view.recordVersion!++; });
  expect(await screen.findByText("The newest lines could not be loaded. The disk is full.")).toBeVisible();
  expect(within(past()).getAllByRole("listitem").length).toBeGreaterThan(40);
  await line({ state: "offline", reason: "Gone." });
  expect(screen.getByText("The workspace service is not connected. This record may be old.")).toBeVisible();
  control.fail = null;
  await line({ state: "online" });
  await waitFor(() => expect(screen.queryByText(/could not be loaded|may be old/)).toBeNull());
});

test("a first page that fails shows no list, and one try brings it", async () => {
  const state = seed(scenario), { user, control, push } = await open(state);
  control.fail = "No.";
  await push(({ view }) => { view.id = "another"; view.recordVersion = 9; });
  expect(await screen.findByText("The record of transfers could not be loaded. No.")).toBeVisible();
  expect(screen.queryByRole("list", { name: "Record of transfers, newest first" })).toBeNull();
  control.fail = null;
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("list", { name: "Record of transfers, newest first" })).toBeVisible();
});

test("clearing says what goes and what stays, and sends the rules that were seen", async () => {
  const { user, sent, state } = await open();
  await user.click(screen.getByRole("button", { name: "Clear the record" }));
  expect(dialog()).toHaveTextContent("This removes the lines of all transfers that are over. What waits or runs stays, and no limit starts again. Files stay where they are.");
  await user.click(button(dialog(), /^Clear the record$/));
  expect(sent[0]).toMatchObject({ kind: "record_clear", policyVersion: state.view.policyVersion });
});

test("with nothing over there is nothing to clear, and an empty record says so", async () => {
  const state = seed(scenario);
  state.record.lines = state.record.lines.filter(line => !isOver(line));
  const { push } = await open(state);
  expect(screen.getByRole("button", { name: "Clear the record" })).toHaveAttribute("aria-disabled", "true");
  await push(({ view, record }) => { record.lines = []; record.cleared = [{ at: view.now, lines: 1 }]; view.transfers = []; view.recordVersion!++; });
  expect(await screen.findByText("The record is empty. Each transfer that a chat asks for gets one.")).toBeVisible();
  expect(screen.getByText("No transfer is on its way now. One that waits for your answer or has not started yet stands in the record below.")).toBeVisible();
  expect(screen.getByText(/^You cleared the record on .+ 1 line was removed\.$/)).toBeVisible();
});

test("the details give the path here, what allowed it, the times and what both computers say", async () => {
  const { user } = await open(), tools = row(past(), "canyon-tools");
  await user.click(button(tools, /^Details/));
  for (const text of ["/work/example-game/canyon-tools", "An approved folder held all of it", "Heron needs the tools for the check.", "Asked: ",
    "Arrived, 1,204 files, 312 MB, on", "Its digest of the contents is the same as the one here", "2 things left out", "bin/latest", "A link. What it leads to was not sent.",
    "engine/.git", "A file that only says where a repository lies on the computer that sent.", "A Git repository went with it, in a .git folder or in a folder with another name. Its whole history went too",
    "The first 500 of 1,260 entries are shown."]) expect(await within(tools).findByText(text, { exact: false })).toBeVisible();
  expect(within(tools).getByText("1,204 files, 312 MB")).toBeVisible();
  const files = () => within(within(tools).getByRole("list", { name: "Files of this transfer" })).getAllByRole("listitem");
  const more = () => button(tools, /^Show more files$/);
  expect(files()).toHaveLength(500);
  more().focus();
  await user.click(more());
  await within(tools).findByText("The first 1,000 of 1,260 entries are shown.");
  await user.click(more());
  await within(tools).findByText("All 1,260 entries of the list are shown.");
  expect(files()).toHaveLength(1_260);
  expect(new Set(files().map(item => item.textContent)).size).toBe(1_260);
  // The button is gone, and the keyboard goes on in the details.
  expect(within(tools).getByRole("group", { name: "Details of this transfer" })).toHaveFocus();
});

test("details of one that came in, of one with another digest, and of one whose list is gone", async () => {
  const state = seed(scenario);
  lineOf(state, "sent-tools").claimOfOther!.digest = "0".repeat(64);
  const { user } = await open(state);
  const plugin = row(past(), "map-plugin"), tools = row(past(), "canyon-tools");
  await user.click(button(plugin, /^Details/));
  // A yes of his on the other computer is only what that one says.
  expect(await within(plugin).findByText("Build laptop offered it. It says that you said yes there. Nothing on this computer can check that.")).toBeVisible();
  expect(plugin).not.toHaveTextContent(/You allowed it/);
  expect(plugin).toHaveTextContent("Its settings can name programs that Git starts. Look at them before you use Git in this folder.");
  expect(plugin).not.toHaveTextContent("The chat says");
  await user.click(button(tools, /^Details/));
  expect(await within(tools).findByText(/another one than the one here/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Load older lines" }));
  const old = await waitFor(() => row(past(), "sheet-3.png"));
  await user.click(button(old, /^Details/));
  expect(await within(old).findByText("The list of files was removed. Only the last 200 are kept.")).toBeVisible();
  expect(within(old).queryByText(/entries/)).toBeNull();
});

test("details that fail or are gone say so", async () => {
  const { user, control, state } = await open(), notesRow = row(past(), "notes.md");
  control.fail = "No answer.";
  await user.click(button(notesRow, /^Details/));
  expect(await within(notesRow).findByText("The details could not be loaded. No answer.")).toBeVisible();
  control.fail = null;
  state.record.lines = state.record.lines.filter(line => line.id !== "sent-notes");
  await user.click(button(notesRow, /^Try again/));
  expect(await within(notesRow).findByText("This transfer is not in the record any more.")).toBeVisible();
});

test("only a failed transfer rings, an arrived one stands under Finished, and both lead to its line", async () => {
  const { user, push, state } = await open();
  const rings = (view: WorkspaceView) => deriveAlerts(view).filter(alert => alert.target.section === "Files");
  expect(rings(state.view)).toEqual([expect.objectContaining({ key: "transfer:mobile way-failed", kind: "failure", urgent: true, label: "Transfer failed", title: "From Heron on Build laptop to Sable",
    given: "Arrived. Nothing to do here.zip", detail: "What arrived is not what was sent, so it was removed." })]);
  for (const next of transferStates.filter(item => item !== "failed")) {
    const view = structuredClone(state.view);
    for (const item of view.transfers!) item.state = next as typeof item.state;
    expect(rings(view), next).toEqual([]);
    expect(deriveCompletions(view).filter(item => item.target.section === "Files"), next).toHaveLength(next === "arrived" ? view.transfers!.length : 0);
  }
  await push(({ view }) => { for (const task of view.tasks) if (task.phase === "completed") task.changedAt = 0; Object.assign(view.transfers!.find(item => item.id === "way-maps")!, { state: "arrived", movedAt: view.now }); });
  await user.click(screen.getByRole("button", { name: /^Alerts/ }));
  expect(within(screen.getByRole("list", { name: "Finished work" })).getAllByRole("listitem")[0]).toHaveTextContent("From Sable to Heron on Build laptop maps");
  await user.click(screen.getByRole("button", { name: /Transfer failed/ }));
  await waitFor(() => expect(row(past(), "Arrived. Nothing to do here.zip")).toHaveAttribute("aria-current", "true"));
  expect(await within(row(past(), "Arrived. Nothing to do here.zip")).findByText("Digest of the list")).toBeVisible();
});

test("design C leads from an arrived transfer to Files and not to a task", async () => {
  const state = seed("Completed"), item = structuredClone(live(seed(scenario), "way-maps"));
  state.view.transfers = [{ ...item, state: "arrived", movedAt: state.view.now }];
  await open(state, false);
  await act(async () => { location.hash = "#/C/overview"; dispatchEvent(new HashChangeEvent("hashchange")); });
  await userEvent.setup().click(within(await screen.findByRole("region", { name: "Finished" })).getByRole("button", { name: /maps.*Arrived/ }));
  expect(await screen.findByRole("main", { name: "Files" })).toBeVisible();
});

test("a transfer from the bell that is not loaded or not kept is named as such", async () => {
  const state = seed(scenario);
  for (let at = 0; at < 60; at++) state.record.lines.push({ ...lineOf(state, "old-1"), seq: 100 + at, id: `new-${at}` });
  const { user, push } = await open(state);
  await user.click(screen.getByRole("button", { name: /^Alerts/ }));
  await user.click(screen.getByRole("button", { name: /Transfer failed/ }));
  expect(await screen.findByText("The transfer that you opened is not among the lines that are loaded. Load older ones to find it.")).toBeVisible();
  await push(({ view, record }) => { record.lines = record.lines.slice(-3); record.cleared = [{ at: view.now, lines: 60 }]; view.recordVersion!++; });
  expect(await screen.findByText("The transfer that you opened is not in the record any more.")).toBeVisible();
});

test("a service without these parts shows neither, and without a record what ended stays above", async () => {
  await open(seed("Your own computers"), false);
  expect(screen.getByText("No transfer is on its way now.")).toBeVisible();
  expect(screen.queryByRole("region", { name: "Record of transfers" })).toBeNull();
  cleanup();
  await open(seed(scenario), false);
  const failed = row(now(), "Arrived. Nothing to do here.zip");
  expect(failed).toHaveTextContent("Failed");
  expect(within(failed).queryByRole("button", { name: /^Cancel/ })).toBeNull();
  expect(button(failed, /^Details/)).toHaveAttribute("aria-disabled", "true");
  cleanup();
  const bare = seed("Your own computers");
  delete bare.view.transfers; delete bare.view.recordVersion;
  await open(bare, false);
  expect(screen.queryByRole("region", { name: "Transfers now" })).toBeNull();
});

test("the lists of words are complete, and no path stands in what every page gets of a transfer", () => {
  expect(Object.keys(timeWords)).toEqual([...transferStates]);
  expect(Object.keys(byWords)).toEqual([...allowedBy]);
  expect(Object.keys(leftWords)).toEqual([...leftReasons]);
  expect(JSON.stringify(fixture(scenario).transfers)).not.toContain("/work/");
});

test("the seed has a line for each state in both directions where both can be, and running ones agree with their line", () => {
  const { view, record } = seed(scenario);
  expect(new Set(record.lines.map(line => line.state))).toEqual(new Set(transferStates));
  expect(new Set(view.transfers!.map(item => item.direction))).toEqual(new Set(["in", "out"]));
  for (const { id, state, machine, direction } of view.transfers!) expect(record.lines.find(line => line.id === id)).toMatchObject({ state, machine, factsFrom: direction === "out" ? "this_computer" : "other_computer" });
});

test("in the preview a transfer is cancelled, arrives, breaks off, and the record is cleared", async () => {
  const source = previewSource(scenario);
  sources.push(source);
  const act_ = async (body: { kind: "transfer_cancel"; machine: string; transferId: string } | { kind: "record_clear"; policyVersion: number }) =>
    source.submit({ ...body, operationId: crypto.randomUUID(), expectedVersion: 1 } as Intent);
  const stateOf = async (id: string) => (await source.transferFiles!({ machine: id === "way-build" || id === "way-sheet" ? "mobile" : "studio", id })).line!.state;
  expect(await act_({ kind: "transfer_cancel", machine: "studio", transferId: "way-maps" })).toMatchObject({ status: "confirmed" });
  expect(await act_({ kind: "transfer_cancel", machine: "studio", transferId: "way-maps" })).toMatchObject({ status: "denied", code: "unknown_target" });
  source.endTransfer("mobile", "way-build", true);
  source.endTransfer("mobile", "way-sheet", false);
  expect(await Promise.all(["way-maps", "way-build", "way-sheet"].map(stateOf))).toEqual(["cancelled", "arrived", "failed"]);
  const before = (await source.transferRecord!({})).lines.length, { policyVersion } = await source.snapshot();
  expect(before).toBe(50);
  expect(await act_({ kind: "record_clear", policyVersion })).toMatchObject({ status: "confirmed", summary: expect.stringContaining("61 lines") });
  const page = await source.transferRecord!({});
  expect(page.lines.every(line => !isOver(line))).toBe(true);
  expect(page).toMatchObject({ next: null, cleared: [{ lines: 61 }] });
});

// The service says that a transfer is over. The line in the record says the same, or the record is still to be read.
const end = (id: string, state: "arrived" | "failed", more = {}) => ({ view, record }: State) => {
  Object.assign(view.transfers!.find(item => item.id === id)!, { state, movedAt: view.now, ...more });
  Object.assign(record.lines.find(item => item.id === id)!, { state, since: view.now, ...more });
  view.recordVersion!++;
};

test("a transfer that ended never reads as running, while the record is read and when that fails", async () => {
  const { control, push, free } = await open();
  control.hold = true;
  await push(end("way-maps", "failed", { reason: "digest" }));
  const maps = () => within(past()).getAllByText("maps", { selector: ".given > bdi" }).map(item => item.closest("li")!).find(item => !item.textContent!.includes("Waits for you"))!;
  expect(screen.getByText("Loading the newest lines.")).toBeVisible();
  for (const fail of [null, "No answer."]) {
    expect(maps(), String(fail)).toHaveTextContent(/^Failed/);
    expect(maps()).toHaveTextContent("What arrived is not what was sent, so it was removed.");
    expect(within(past()).queryByText("Running")).toBeNull();
    if (fail) break;
    control.fail = "No answer.";
    await push(({ view }) => { view.recordVersion!++; });
    // The first answer comes, and the read after it fails.
    await free(); await free();
    expect(await screen.findByText("The newest lines could not be loaded. No answer.")).toBeVisible();
    expect(screen.queryByText("Loading the newest lines.")).toBeNull();
  }
});

test("when the only read since the end fails, the line still says how it ended", async () => {
  const { control, push } = await open();
  control.fail = "No answer.";
  await push(end("way-build", "failed", { reason: "digest", saidBy: "this_computer" }));
  expect(await screen.findByText("The newest lines could not be loaded. No answer.")).toBeVisible();
  expect(row(past(), "canyon-build.zip")).toHaveTextContent(/^Failed .*What arrived is not what was sent, so it was removed\./);
});

test("after a read that failed, the next change of the record asks again, once for each change", async () => {
  const { control, push, asked, line } = await open();
  control.fail = "No answer.";
  await push(({ view }) => { view.recordVersion!++; });
  expect(await screen.findByText("The newest lines could not be loaded. No answer.")).toBeVisible();
  await push(({ view }) => { view.now++; });
  expect(asked).toHaveLength(2);
  await push(({ view }) => { view.recordVersion!++; });
  expect(asked).toHaveLength(3);
  // Back online with another version asks once and not twice.
  await line({ state: "offline", reason: "Gone." });
  await push(({ view }) => { view.recordVersion!++; });
  expect(asked).toHaveLength(3);
  control.fail = null;
  await line({ state: "online" });
  await waitFor(() => expect(screen.queryByText(/could not be loaded/)).toBeNull());
  expect(asked).toHaveLength(4);
});

test("open details follow the state and the record, and keep the files that were loaded", async () => {
  const { user, push, asked, state } = await open(), tools = row(past(), "canyon-tools"), build = row(now(), "canyon-build.zip");
  const details = () => asked.filter(item => item.includes(" from "));
  lineOf(state, "sent-tools").claimOfOther = null;
  await user.click(button(tools, /^Details/));
  expect(await within(tools).findByText("It said nothing about how it ended")).toBeVisible();
  await user.click(button(tools, /^Show more files$/));
  await within(tools).findByText("The first 1,000 of 1,260 entries are shown.");
  await push(({ view, record }) => {
    const line = record.lines.find(item => item.id === "sent-tools")!;
    line.claimOfOther = { state: "arrived", files: line.files, bytes: line.bytes, digest: line.done!.digest, at: view.now };
    view.recordVersion!++;
  });
  expect(await within(tools).findByText("Its digest of the contents is the same as the one here", { exact: false })).toBeVisible();
  expect(within(tools).getByText("The first 1,000 of 1,260 entries are shown.")).toBeVisible();
  expect(within(within(tools).getByRole("list", { name: "Files of this transfer" })).getAllByRole("listitem")).toHaveLength(1_000);
  await user.click(button(tools, /^Details/));
  // Its state alone is enough, as long as the record has not told of it yet.
  await user.click(button(build, /^Details/));
  await within(build).findByText("Digest of the list");
  expect(within(build).queryByText(/^Check started: /)).toBeNull();
  const before = details().length;
  await push(({ view, record }) => {
    Object.assign(view.transfers!.find(item => item.id === "way-build")!, { state: "checking" });
    const line = record.lines.find(item => item.id === "way-build")!;
    Object.assign(line, { state: "checking", times: { ...line.times, checking: view.now } });
  });
  expect(await within(build).findByText(/^Check started: /)).toBeVisible();
  // Progress asks for nothing.
  await push(({ view }) => { view.transfers!.find(item => item.id === "way-build")!.bytes.done++; });
  expect(details()).toHaveLength(before + 1);
});

test("when newer details fail, the page says so, and one try brings the facts and not the next files", async () => {
  const { user, push, asked, control, state } = await open(), tools = row(past(), "canyon-tools");
  lineOf(state, "sent-tools").claimOfOther = null;
  await user.click(button(tools, /^Details/));
  await user.click(await within(tools).findByRole("button", { name: "Show more files" }));
  await within(tools).findByText("The first 1,000 of 1,260 entries are shown.");
  control.fail = "No answer.";
  await push(({ view, record }) => {
    record.lines.find(item => item.id === "sent-tools")!.claimOfOther = { state: "failed", files: 3, bytes: 4, digest: null, at: view.now };
    view.recordVersion!++;
  });
  expect(await within(tools).findByText("The newest details could not be loaded, so these may be old. No answer.")).toBeVisible();
  control.fail = null;
  await user.click(button(tools, /^Try again$/));
  expect(await within(tools).findByText(/^Failed, 3 files, 4 bytes/)).toBeVisible();
  expect(asked.at(-1)).toBe("studio sent-tools from 0");
  // Further files that fail are asked for again from where they began.
  control.fail = "No answer.";
  await user.click(button(tools, /^Show more files$/));
  expect(await within(tools).findByText("More files could not be loaded. No answer.")).toBeVisible();
  control.fail = null;
  await user.click(button(tools, /^Try again$/));
  expect(await within(tools).findByText("All 1,260 entries of the list are shown.")).toBeVisible();
  expect(asked.at(-1)).toBe("studio sent-tools from 1000");
});

test("no sentence tells of a .git folder that went or came unless the transfer arrived", () => {
  for (const state of transferStates) for (const direction of ["in", "out"] as const) {
    const text = gitText({ direction, state }), over = isOver({ state });
    expect(/ (went|came) with it/.test(text), `${direction} ${state}`).toBe(state === "arrived");
    expect(/ (goes|comes) with it/.test(text), `${direction} ${state}`).toBe(!over);
    expect(/before you use Git in this folder/.test(text), `${direction} ${state}`).toBe(direction === "in" && (!over || state === "arrived"));
  }
});

test("paths of single files are promised only where the list shows them, and a place is told as it was then", async () => {
  const state = seed(scenario), { user } = await open(state), text = "Each file has its own path, see below";
  const look = async (list: () => HTMLElement, name: string) => { const found = row(list(), name); await user.click(button(found, /^Details/)); await within(found).findByText("Digest of the list"); return found; };
  expect(await look(past, "notes.md")).toHaveTextContent(text);
  // It comes in and has no place here yet.
  const sizes = await look(now, "sizes.csv");
  expect(sizes).not.toHaveTextContent(text);
  expect(sizes).toHaveTextContent("No path is recorded");
  const plugin = await look(past, "map-plugin");
  expect(plugin).toHaveTextContent("AgentRelay put it at/work/received/map-plugin");
  expect(plugin).not.toHaveTextContent("On this computer");
  cleanup();
  const gone = seed(scenario);
  lineOf(gone, "sent-notes").listKept = false;
  await open(gone);
  expect(await look(past, "notes.md")).not.toHaveTextContent(text);
});

test("files that were loaded before a transfer arrived are read again, because only then they have a path", async () => {
  const state = seed(scenario);
  Object.assign(lineOf(state, "way-sheet"), { files: 700, rows: 700 });
  const { user, push } = await open(state), sheet = row(now(), "sizes.csv");
  await user.click(button(sheet, /^Details/));
  await user.click(await within(sheet).findByRole("button", { name: "Show more files" }));
  await within(sheet).findByText("All 700 entries of the list are shown.");
  // It ends in the record alone, so the same details stay open.
  await push(({ view, record }) => { Object.assign(record.lines.find(item => item.id === "way-sheet")!, { state: "arrived", path: "/work/received/sizes" }); view.recordVersion!++; });
  await within(sheet).findByText("The first 500 of 700 entries are shown.");
  expect(sheet).not.toHaveTextContent("No path is recorded");
});

test("a line whose name is gone says so, and an end that nobody chose is not called a cancel", async () => {
  const state = seed(scenario);
  Object.assign(lineOf(state, "sent-sound"), { name: null, path: null, listKept: false });
  Object.assign(lineOf(state, "way-ready"), { state: "cancelled", reason: "own_limit", since: state.view.now });
  Object.assign(lineOf(state, "sent-video"), { state: "cancelled", reason: null, saidBy: "other_computer" });
  await open(state);
  const gone = within(past()).getByText("Its name is not kept any more").closest("li")!;
  expect(gone).toHaveTextContent("From Sable to Flint on Build laptop");
  const limited = row(past(), "river.map");
  expect(limited).toHaveTextContent("Cancelled");
  expect(limited).toHaveTextContent("because the limit of transfers in a row was reached. The operator has to let the agents go on.");
  expect(limited).not.toHaveTextContent("It was cancelled on");
  expect(row(past(), "flight.mp4")).toHaveTextContent("It was cancelled on Build laptop.");
});

test("each time that the record was cleared is there, and names that were cut are counted", async () => {
  const state = seed(scenario), { now: at } = state.view;
  state.record.cleared = [{ at, lines: 3 }, { at: at - 86_400_000, lines: 1 }];
  lineOf(state, "sent-tools").notSent = 900;
  const { user } = await open(state), tools = row(past(), "canyon-tools");
  expect(screen.getByText(/3 lines were removed\.$/)).toBeVisible();
  await user.click(screen.getByText("Cleared before that"));
  expect(within(screen.getByRole("list", { name: "Earlier times that you cleared the record" })).getAllByRole("listitem").map(item => item.textContent)).toEqual([expect.stringMatching(/1 line was removed\.$/)]);
  await user.click(button(tools, /^Details/));
  expect(await within(tools).findByText("Only the first 2 are named here.")).toBeVisible();
});

test("a service that has a record and sends nothing yet shows the record alone", async () => {
  const state = seed(scenario);
  delete state.view.transfers;
  await open(state);
  expect(screen.queryByRole("region", { name: "Transfers now" })).toBeNull();
  expect(past()).toBeVisible();
});

test("the parts stand in their order, and the top leads to the received folder only when it needs somebody", async () => {
  const { user, push } = await open();
  const parts = [...screen.getByRole("main", { name: "Files" }).querySelectorAll("h2")].map(item => item.textContent);
  expect(parts.slice(0, 4)).toEqual(["Transfers now", "Received folder", "Approved folders", "Record of transfers"]);
  expect(screen.queryByRole("button", { name: "See the received folder" })).toBeNull();
  const part = seed("Your own computers").view.received!.unnamed[0]!;
  await push(({ view }) => { view.received!.state = "blocked"; for (const item of view.receives!) item.on = false; });
  expect(screen.queryByRole("button", { name: "See the received folder" })).toBeNull();
  await push(({ view }) => { view.receives![0]!.on = true; });
  expect(screen.getByText("No files can arrive on this computer.")).toBeVisible();
  await push(({ view }) => { view.received!.state = "ready"; view.received!.unnamed = [part]; });
  expect(screen.getByText("A transfer is here without a final name.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "See the received folder" }));
  expect(screen.getByRole("region", { name: "Received folder" })).toHaveFocus();
});

test("a folder that was only asked about never had a list, and nothing says that one was removed", async () => {
  const { user, push } = await open(), maps = row(past(), "maps"), never = "The list of files is written only when a transfer starts.";
  await user.click(button(maps, /^Details/));
  expect(await within(maps).findByText(never)).toBeVisible();
  expect(within(maps).getByText("Their names are written together with the list of files.")).toBeVisible();
  expect(maps).not.toHaveTextContent(/was removed|went with/);
  // A removed list leaves its number of rows.
  await push(({ view, record }) => { Object.assign(record.lines.find(item => item.id === "question-maps")!, { state: "cancelled", rows: 29, since: view.now }); view.recordVersion!++; });
  expect(await within(maps).findByText("The list of files was removed. Only the last 200 are kept.")).toBeVisible();
  expect(within(maps).getByText("Their names went with the list of files.")).toBeVisible();
  expect(within(maps).queryByText(never)).toBeNull();
});

test("a folder that comes in has the name that the other computer gave it, and without one the page says so", async () => {
  const state = seed(scenario), words = "The name of this folder is not recorded.";
  Object.assign(lineOf(state, "sent-plugin"), { state: "failed", reason: "digest", path: null, name: null });
  // One that goes out has its own name without a path, and so has a file that comes in.
  Object.assign(lineOf(state, "question-maps"), { path: null });
  Object.assign(lineOf(state, "sent-video"), { path: null });
  await open(state);
  expect(within(past()).getAllByText(words)).toHaveLength(1);
  expect(within(past()).getByText(words).closest("li")).toHaveTextContent("Folder, 88 files");
  expect(row(past(), "maps")).toBeVisible();
  expect(row(past(), "flight.mp4")).toBeVisible();
  // Also before it has a place here, and when it never gets one.
  const named = seed(scenario);
  Object.assign(lineOf(named, "sent-plugin"), { state: "failed", reason: "digest", path: null, name: "plugin" });
  cleanup();
  await open(named);
  expect(row(past(), "plugin")).toHaveTextContent("Folder, 88 files");
  expect(within(past()).queryByText(words)).toBeNull();
});

test("a record with nothing in it is empty only while no transfer stands above it", async () => {
  const state = seed(scenario);
  state.record.lines = state.record.lines.filter(line => line.id === "way-maps");
  const { push } = await open(state, true, false);
  expect(await screen.findByText("The record has no other line. Each transfer that a chat asks for gets one.")).toBeVisible();
  await push(({ view, record }) => { record.lines = []; delete view.transfers; view.recordVersion!++; });
  expect(await screen.findByText("The record is empty. Each transfer that a chat asks for gets one.")).toBeVisible();
});

test("a list of one is told as one, and a refused line speaks to the operator", async () => {
  const state = seed(scenario);
  lineOf(state, "sent-sound").reason = "refused";
  const { user } = await open(state), sound = row(past(), "wind.wav");
  expect(sound).toHaveTextContent("You refused this transfer.");
  expect(sound).not.toHaveTextContent("Do not ask");
  await user.click(button(sound, /^Details/));
  expect(await within(sound).findByText("The only entry of the list is shown.")).toBeVisible();
});

test("the top line counts several transfers without a final name", async () => {
  const { push } = await open(), part = seed("Your own computers").view.received!.unnamed[0]!;
  await push(({ view }) => { view.received!.unnamed = [part, { ...part, id: "part-two" }]; });
  expect(screen.getByText("2 transfers are here without a final name.")).toBeVisible();
});

test.each(["A", "B", "C", "D"])("design %s: after a transfer from the bell, the alert about the received folder leads to that folder, once", async design => {
  const state = seed(scenario), scrolled = vi.fn();
  Object.assign(state.view.received!, { state: "blocked" });
  state.view.receives![0]!.on = true;
  const { user } = await open(state), folder = () => screen.getByRole("region", { name: "Received folder" }), to = (part: string) => act(async () => { location.hash = `#/${design}/${part}`; dispatchEvent(new HashChangeEvent("hashchange")); });
  Element.prototype.scrollIntoView = function () { scrolled(this); };
  try {
    await to("files");
    await user.click(screen.getByRole("button", { name: /^Alerts/ }));
    await user.click(screen.getByRole("button", { name: /Transfer failed/ }));
    await waitFor(() => expect(row(past(), "Arrived. Nothing to do here.zip")).toHaveAttribute("aria-current", "true"));
    await user.click(screen.getByRole("button", { name: /^Alerts/ }));
    await user.click(screen.getByRole("button", { name: /No files can arrive on this computer/ }));
    await waitFor(() => expect(folder()).toHaveFocus());
    expect(scrolled).toHaveBeenLastCalledWith(folder());
    expect(row(past(), "Arrived. Nothing to do here.zip")).not.toHaveAttribute("aria-current");
    await to("settings");
    scrolled.mockClear();
    await to("files");
    await screen.findByRole("list", { name: "Record of transfers, newest first" });
    expect(folder()).not.toHaveFocus();
    expect(scrolled).not.toHaveBeenCalled();
    // The button at the top does the same as the alert.
    await user.click(screen.getByRole("button", { name: "See the received folder" }));
    expect(folder()).toHaveFocus();
  } finally {
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  }
});
