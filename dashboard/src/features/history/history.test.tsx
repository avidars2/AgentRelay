import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type {
  Connection, HistoryEntry, HistoryPage, HistoryQuery, IntentBody, Scenario, WorkspaceSource, WorkspaceView
} from "../../contracts";
import { seed } from "../../fixtures";
import { previewSource } from "../../preview/source";
import type { PreviewSource } from "../../shared/preview";
import { useWorkspace, WorkspaceProvider } from "../../shared/workspace";
import { kindText } from "./entry";
import { ActivityFeed, HistoryView, sections } from "./index";

function Where() {
  const { section, selection, reset } = useWorkspace();
  return <p data-testid="where">{section} task={selection.task ?? "none"}
    <button type="button" onClick={reset}>reset workspace</button></p>;
}
// Like the shell: follows the source and gives the workspace to its children.
function Host({ source, children }: { source: WorkspaceSource; children: ReactNode }) {
  const [view, setView] = useState<WorkspaceView>();
  const [connection, setConnection] = useState<Connection>({ state: "connecting" });
  useEffect(() => {
    const offView = source.subscribe(setView);
    const offConnection = source.watchConnection(setConnection);
    void source.snapshot().then(first => setView(old => old ?? first));
    return () => { offView(); offConnection(); };
  }, [source]);
  return view ? <WorkspaceProvider source={source} view={view} connection={connection}>{children}<Where />
  </WorkspaceProvider> : null;
}
function open(scenario: Scenario, ui: ReactNode = <HistoryView />, prepare: (source: PreviewSource) => void = () => {}) {
  const source = previewSource(scenario);
  prepare(source);
  const asked = vi.spyOn(source, "history");
  const page = render(<Host source={source}>{ui}</Host>);
  return { source, asked, page };
}
// A source whose history answers only when the test says so.
function slow(scenario: Scenario = "Normal day") {
  const calls: { query: HistoryQuery; answer: (page: HistoryPage) => void; fail: (error: unknown) => void }[] = [];
  const source = previewSource(scenario);
  source.history = query => new Promise((answer, fail) => calls.push({ query, answer, fail }));
  return { source, calls };
}
const entry = (id: string, summary: string, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id, at: seed("Normal day").view.now - 60_000, actor: "iris", category: "task", action: "start", summary,
  taskId: null, revision: null, taskVersion: null, evidence: null, deliveries: null, important: false, ...extra
});
const recorded = (scenario: Scenario) => seed(scenario).history.toReversed();
const list = () => screen.findByRole("list", { name: "Activity, newest first" });
const rows = (within: HTMLElement) => [...within.children] as HTMLElement[];
const texts = (within: HTMLElement) => rows(within).map(row => row.querySelector(".history-text")!.textContent);
const where = () => screen.getByTestId("where");
async function send(source: PreviewSource, operationId: string, body: (view: WorkspaceView) => IntentBody) {
  const view = await source.snapshot();
  await act(async () => { await source.submit({ operationId, expectedVersion: view.version, ...body(view) }); });
}
const freeze = (enabled: boolean) => (view: WorkspaceView): IntentBody =>
  ({ kind: "freeze", enabled, policyVersion: view.policyVersion });

beforeEach(() => { location.hash = ""; });
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("the shell gets History as its section", () => {
  expect(sections).toEqual({ History: HistoryView });
});

test("activity comes in bounded pages, newest first, down to the first entry", async () => {
  const user = userEvent.setup();
  const all = recorded("Build failure");
  const { asked } = open("Build failure");
  const shown = await list();
  expect(asked).toHaveBeenCalledExactlyOnceWith({ limit: 20 });
  expect(texts(shown)).toEqual(all.slice(0, 20).map(item => item.summary));
  expect(screen.getByText("Showing the newest 20 entries. Older ones are not loaded.")).toBeVisible();

  screen.getByRole("button", { name: "Load older activity" }).focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(rows(shown)).toHaveLength(40));
  expect(asked).toHaveBeenLastCalledWith({ limit: 20, cursor: all[19]!.id });
  // Focus stays on the control, so the next page is one more key away.
  expect(screen.getByRole("button", { name: "Load older activity" })).toHaveFocus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(rows(shown)).toHaveLength(all.length));
  expect(asked).toHaveBeenLastCalledWith({ limit: 20, cursor: all[39]!.id });
  expect(texts(shown)).toEqual(all.map(item => item.summary));
  expect(screen.queryByRole("button", { name: /older activity/ })).toBeNull();
  expect(screen.getByText(`Showing all ${all.length} entries.`)).toBeVisible();
  expect(screen.getByText("This is the start of the recorded activity.")).toBeVisible();
  expect(asked).toHaveBeenCalledTimes(3);
  // The control is gone, and the keyboard stays where it was.
  expect(screen.getByRole("group", { name: "Older activity" })).toHaveFocus();
});

test("an entry shows who did what, the evidence, the revision and each delivery", async () => {
  const user = userEvent.setup();
  open("Build failure");
  const shown = await list();
  const row = (text: string) => rows(shown).find(item => item.textContent.includes(text))!;

  const changed = row("Changed the instruction for");
  expect(changed).toHaveTextContent(/Iris Task · Instruction changed Important/);
  expect(changed).toHaveTextContent("Evidence Remove the gap without larger tiles. The package ran out of memory.");
  expect(within(changed).getByRole("button")).toHaveTextContent("Fix tile seams in the map exporter · revision 2");
  // An older entry says which revision it was about, and what the task is at now.
  expect(within(row("The gap is gone, but tiles are 30% larger.")).getByRole("button"))
    .toHaveTextContent("Fix tile seams in the map exporter · revision 1 (now revision 2)");
  expect(row("Flint reports 71%")).not.toHaveTextContent("Important");

  const message = row("The canyon package failed. Memory ran out at the river tiles.");
  expect(message).toHaveTextContent(/Flint Message/);
  const deliveries = within(within(message).getByRole("list", { name: "Delivery to each recipient" })).getAllByRole("listitem");
  expect(deliveries.map(item => item.textContent.trim())).toEqual(["Iris Acknowledged", "Rowan Delivered"]);
  expect(within(row("The log shows the same memory limit")).getByRole("listitem"))
    .toHaveTextContent("Iris Not known The connection ended before Iris answered.");

  const reference = within(changed).getByRole("button");
  reference.focus();
  await user.keyboard("{Enter}");
  expect(where()).toHaveTextContent("Tasks task=seam-fix");
});

test("search, task and important decisions narrow the pages by keyboard", async () => {
  const user = userEvent.setup();
  const { asked } = open("Build failure");
  const shown = await list();
  const search = screen.getByRole("searchbox", { name: "Search activity" });
  expect(search).toHaveAttribute("maxlength", "200");
  await user.type(search, "  memory {Enter}");
  await waitFor(() => expect(asked).toHaveBeenLastCalledWith({ limit: 20, search: "memory" }));
  const found = recorded("Build failure").filter(item => /memory/i.test(`${item.summary} ${item.evidence}`));
  await waitFor(async () => expect(texts(await list())).toEqual(found.map(item => item.summary)));
  expect(found.length).toBeGreaterThan(3);
  expect(screen.getByText(`Showing all ${found.length} entries.`)).toBeVisible();
  expect(shown).not.toBeInTheDocument();

  // The important decisions view, chosen with the arrow keys.
  screen.getByRole("radio", { name: "All activity" }).focus();
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("radio", { name: "Important decisions" })).toBeChecked();
  await waitFor(() => expect(asked).toHaveBeenLastCalledWith({ limit: 20, search: "memory", importantOnly: true }));
  await waitFor(async () => expect(rows(await list())).toHaveLength(found.filter(item => item.important).length));
  for (const row of rows(await list())) expect(row).toHaveTextContent("Important");

  await user.selectOptions(screen.getByRole("combobox", { name: "Task" }), "Package the canyon map");
  await waitFor(() => expect(asked).toHaveBeenLastCalledWith(
    { limit: 20, search: "memory", taskId: "demo-1", importantOnly: true }));
  await waitFor(async () => expect(texts(await list())).toEqual([
    "Closed “Package the canyon map” as failed.", "Interrupted “Package the canyon map”. Its outcome is unknown."]));

  await user.clear(search);
  await user.type(search, "no such words{Enter}");
  expect(await screen.findByText("Nothing matches. Change the search or clear it.")).toBeVisible();
  expect(screen.queryByRole("list", { name: "Activity, newest first" })).toBeNull();
  const clear = screen.getByRole("button", { name: "Clear" });
  clear.focus();
  await user.keyboard("{Enter}");
  expect(clear).toHaveFocus();
  expect(clear).toHaveAttribute("aria-disabled", "true");
  expect(clear).toHaveAccessibleDescription("No search or task is set.");
  await waitFor(() => expect(asked).toHaveBeenLastCalledWith({ limit: 20, importantOnly: true }));
  expect(search).toHaveValue("");
  expect(await list()).toBeVisible();
});

test("important decisions include handoff summaries with the reason and the state now", async () => {
  const user = userEvent.setup();
  const { asked } = open("Normal day");
  await list();
  await user.click(screen.getByRole("radio", { name: "Important decisions" }));
  await waitFor(() => expect(asked).toHaveBeenLastCalledWith({ limit: 20, importantOnly: true }));
  const important = recorded("Normal day").filter(item => item.important);
  await waitFor(async () => expect(texts(await list())).toEqual(important.map(item => item.summary)));
  const handoff = rows(await list()).find(row => row.textContent.includes("Handed “Find the cause of the loading stall”"))!;
  expect(handoff).toHaveTextContent(/You Task · Handoff Important/);
  const facts = [...handoff.querySelectorAll(".history-handoff dl > div")].map(item =>
    [item.querySelector("dt")!.textContent, item.querySelector("dd")!.textContent]);
  expect(within(handoff).getByText("Handoff summary")).toBeVisible();
  expect(facts).toEqual([["Reason given", "Flint is busy with the package."], ["Revision passed on", "1"],
    ["Owner now", "Moss"], ["State now", "Working"]]);
});

test("loading, empty and failed states are explicit, and nothing old is shown as current", async () => {
  const user = userEvent.setup();
  const { source, calls } = slow();
  render(<Host source={source}><HistoryView /></Host>);
  expect(await screen.findByRole("status")).toHaveTextContent("Loading activity");
  // The question leaves just after the first drawing.
  await waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => calls[0]!.answer({ entries: [], next: null }));
  expect(screen.getByText("No activity is recorded yet.")).toBeVisible();
  expect(screen.queryByRole("status")).toBeNull();
  await user.click(screen.getByRole("radio", { name: "Important decisions" }));
  await act(async () => calls[1]!.answer({ entries: [], next: null }));
  expect(screen.getByText("No important decision is recorded yet.")).toBeVisible();

  await user.click(screen.getByRole("radio", { name: "All activity" }));
  await act(async () => calls[2]!.fail(Error("The store is busy.")));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "History could not be loaded. The store is busy. Nothing is shown, because it could be old.");
  expect(screen.queryByText(/No activity/)).toBeNull();
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByRole("status")).toHaveTextContent("Loading activity");
  expect(screen.queryByRole("alert")).toBeNull();
  // An answer that is no error object still gets a plain reason.
  await act(async () => calls[3]!.fail("nope"));
  expect(screen.getByRole("alert")).toHaveTextContent("The workspace service did not answer.");
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await act(async () => calls[4]!.answer({ entries: [entry("h-1", "Sable started the bake.")], next: null }));
  expect(texts(await list())).toEqual(["Sable started the bake."]);
  expect(screen.getByText("Showing all 1 entry.")).toBeVisible();
  expect(calls.map(call => call.query)).toEqual([{ limit: 20 }, { limit: 20, importantOnly: true },
    { limit: 20 }, { limit: 20 }, { limit: 20 }]);
});

test("history opened while the service is offline says so and loads by itself on return", async () => {
  const user = userEvent.setup();
  const { source, asked } = open("Normal day", <HistoryView />, source => source.setService(false));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "History could not be loaded. The workspace service is stopped. History is not available.");
  expect(screen.queryByRole("list", { name: "Activity, newest first" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("History could not be loaded.");
  expect(asked).toHaveBeenCalledTimes(2);
  act(() => source.setService(true));
  expect(rows(await list())).toHaveLength(20);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(asked).toHaveBeenCalledTimes(3);
});

test("a list that was loaded before the service went offline is marked as possibly old", async () => {
  const user = userEvent.setup();
  const { source, asked } = open("Normal day");
  const shown = await list();
  act(() => source.setService(false));
  const note = screen.getByRole("status");
  expect(note).toHaveTextContent(/The workspace service is not connected\. This list was loaded at \d\d:\d\d and may be old\./);
  expect(rows(shown)).toHaveLength(20);
  // Older pages cannot come now, and the control says why.
  const more = screen.getByRole("button", { name: "Load older activity" });
  expect(more).toHaveAttribute("aria-disabled", "true");
  expect(more).toHaveAccessibleDescription("Not connected to the workspace service.");
  await user.click(more);
  expect(asked).toHaveBeenCalledOnce();

  await user.click(within(note).getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(
    "may be old. The workspace service is stopped. History is not available."));
  expect(rows(shown)).toHaveLength(20);
  expect(screen.queryByRole("alert")).toBeNull();
  act(() => source.setService(true));
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  expect(rows(await list())).toHaveLength(20);
  expect(asked).toHaveBeenCalledTimes(3);
});

test("the first page follows the workspace, and deeper pages say when they fall behind", async () => {
  const user = userEvent.setup();
  const { source, asked } = open("Normal day");
  const shown = await list();
  await send(source, "one", freeze(true));
  await waitFor(() => expect(texts(shown)[0]).toMatch(/^Froze all new work\./));
  expect(rows(shown)).toHaveLength(20);
  expect(rows(shown)[0]).toHaveTextContent(/You Access · Frozen Important/);
  expect(asked).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("status")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Load older activity" }));
  await waitFor(() => expect(rows(shown)).toHaveLength(40));
  await send(source, "two", freeze(false));
  // Nothing moves under the reader. The list says that it is behind.
  const note = await screen.findByRole("status");
  expect(note).toHaveTextContent(/The workspace changed after this list was loaded at \d\d:\d\d\./);
  expect(texts(shown)[0]).toMatch(/^Froze all new work\./);
  expect(rows(shown)).toHaveLength(40);
  expect(asked).toHaveBeenCalledTimes(3);
  within(note).getByRole("button", { name: "Show the latest" }).focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(texts(shown)[0]).toBe("Resumed work. Earlier approvals must be given again."));
  expect(screen.getByRole("group", { name: "Recorded activity" })).toHaveFocus();
  expect(rows(shown)).toHaveLength(20);
  expect(screen.queryByRole("status")).toBeNull();
});

test("changes that arrive together cost one more request, not one each", async () => {
  const { source, calls } = slow();
  render(<Host source={source}><HistoryView /></Host>);
  await waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => calls[0]!.answer({ entries: [entry("h-1", "First.")], next: null }));
  await send(source, "one", freeze(true));
  expect(calls).toHaveLength(2);
  await send(source, "two", freeze(false));
  await send(source, "three", freeze(true));
  expect(calls).toHaveLength(2);
  // The answer is already behind, so one more request catches up.
  await act(async () => calls[1]!.answer({ entries: [entry("h-2", "Second."), entry("h-1", "First.")], next: null }));
  expect(calls).toHaveLength(3);
  await act(async () => calls[2]!.answer({ entries: [entry("h-3", "Third.")], next: null }));
  expect(calls).toHaveLength(3);
  expect(texts(await list())).toEqual(["Third."]);
});

test("a chat that the view does not name any more keeps its name in every part of an entry", async () => {
  const user = userEvent.setup();
  const { source, calls } = slow();
  render(<Host source={source}><HistoryView /><ActivityFeed /></Host>);
  await waitFor(() => expect(calls).toHaveLength(2));
  const sent: Partial<HistoryEntry> = { actor: "gone-1", category: "message", action: "message", deliveries: [{ agent: "gone-2", state: "delivered", reason: null }] };
  const names = [{ id: "gone-1", name: "Reed" }, { id: "gone-2", name: "Operator" }];
  await act(async () => calls[0]!.answer({ entries: [entry("h-3", "Hello.", sent)], next: "h-3", names }));
  await act(async () => calls[1]!.answer({ entries: [entry("h-3", "Hello.", sent)], next: null, names }));
  const [first] = rows(await list());
  expect(within(first!).getByText("Reed (no longer listed)")).toBeVisible();
  expect(within(first!).getByRole("list", { name: "Delivery to each recipient" })).toHaveTextContent("Agent “Operator” (no longer listed)");
  expect(screen.getByRole("list", { name: "Recent activity, newest first" })).toHaveTextContent("Reed (no longer listed) Hello.");
  // An older page brings its own names, and the ones before stay.
  await user.click(screen.getByRole("button", { name: "Load older activity" }));
  await act(async () => calls[2]!.answer({ entries: [entry("h-2", "Earlier.", { actor: "gone-3" }), entry("h-1", "First.", { actor: "iris" })], next: null, names: [{ id: "gone-3", name: "Wren" }, { id: "iris", name: "Old name" }] }));
  expect(rows(await list()).map(row => row.querySelector("strong")!.textContent)).toEqual(["Reed (no longer listed)", "Wren (no longer listed)", "Iris"]);
});

test("an older page is never dropped because the workspace changed", async () => {
  const user = userEvent.setup();
  const { source, calls } = slow();
  render(<Host source={source}><HistoryView /></Host>);
  await waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => calls[0]!.answer({ entries: [entry("h-9", "Nine.")], next: "h-9" }));
  // Chosen while a newer first page is on its way: it follows that page.
  await send(source, "one", freeze(true));
  await user.click(screen.getByRole("button", { name: "Load older activity" }));
  expect(screen.getByRole("button", { name: "Loading older activity" })).toBeVisible();
  expect(calls).toHaveLength(2);
  await act(async () => calls[1]!.answer({ entries: [entry("h-10", "Ten.")], next: "h-10" }));
  expect(calls[2]!.query).toEqual({ limit: 20, cursor: "h-10" });
  // A change while the older page is on its way does not replace it.
  await send(source, "two", freeze(false));
  expect(calls).toHaveLength(3);
  await act(async () => calls[2]!.answer({ entries: [entry("h-9", "Nine.")], next: "h-9" }));
  expect(texts(await list())).toEqual(["Ten.", "Nine."]);
  expect(screen.getByRole("status")).toHaveTextContent("The workspace changed after this list was loaded");
});

test("a control that goes away moves only the focus it had", async () => {
  const user = userEvent.setup();
  const { source, calls } = slow();
  render(<Host source={source}><HistoryView /></Host>);
  await waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => calls[0]!.fail(Error("Busy.")));
  screen.getByRole("button", { name: "Try again" }).focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("group", { name: "Recorded activity" })).toHaveFocus();
  await act(async () => calls[1]!.answer({ entries: [entry("h-9", "Nine.")], next: "h-9" }));
  expect(screen.getByRole("group", { name: "Recorded activity" })).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Load older activity" }));
  await user.click(screen.getByRole("searchbox"));
  await act(async () => calls[2]!.answer({ entries: [entry("h-8", "Eight.")], next: null }));
  expect(screen.queryByRole("button", { name: /older activity/ })).toBeNull();
  expect(screen.getByRole("searchbox")).toHaveFocus();
});

test("an entry with a time that is no date is shown without one", async () => {
  for (const ui of [<HistoryView />, <ActivityFeed />]) {
    const { source, calls } = slow();
    const page = render(<Host source={source}>{ui}</Host>);
    await waitFor(() => expect(calls).toHaveLength(1));
    await act(async () => calls[0]!.answer({ next: null, entries: [
      entry("h-3", "No number.", { at: "soon" as never }), entry("h-2", "Too large.", { at: 1e20 }), entry("h-1", "Good.")] }));
    const lines = rows(screen.getByRole("list", { name: /activity, newest first/i }));
    expect(lines.map(line => line.textContent.includes("Time not known"))).toEqual([true, true, false]);
    expect(lines[0]).toHaveTextContent("No number.");
    page.unmount();
  }
});

test("a late answer to an older question never replaces a newer one", async () => {
  const user = userEvent.setup();
  const { source, calls } = slow();
  const { unmount } = render(<Host source={source}><HistoryView /></Host>);
  await user.type(await screen.findByRole("searchbox"), "bake{Enter}");
  expect(calls.map(call => call.query)).toEqual([{ limit: 20 }, { limit: 20, search: "bake" }]);
  await act(async () => calls[1]!.answer({ entries: [entry("h-2", "The bake is done.")], next: null }));
  await act(async () => calls[0]!.answer({ entries: [entry("h-1", "Everything, unfiltered.")], next: "h-1" }));
  expect(texts(await list())).toEqual(["The bake is done."]);
  expect(screen.queryByRole("button", { name: /older activity/ })).toBeNull();

  // The same holds for an older page that arrives after a new search.
  await user.clear(screen.getByRole("searchbox"));
  await user.keyboard("{Enter}");
  await act(async () => calls[2]!.answer({ entries: [entry("h-9", "Newest.")], next: "h-9" }));
  await user.click(screen.getByRole("button", { name: "Load older activity" }));
  expect(screen.getByRole("button", { name: "Loading older activity" })).toBeVisible();
  expect(calls[3]!.query).toEqual({ limit: 20, cursor: "h-9" });
  await user.type(screen.getByRole("searchbox"), "light{Enter}");
  await act(async () => calls[4]!.answer({ entries: [entry("h-5", "Light baked.")], next: null }));
  await act(async () => calls[3]!.answer({ entries: [entry("h-8", "An older page.")], next: null }));
  expect(texts(await list())).toEqual(["Light baked."]);

  // And nothing is written after the section is gone.
  await user.clear(screen.getByRole("searchbox"));
  await user.keyboard("{Enter}");
  const errors = vi.spyOn(console, "error");
  unmount();
  await act(async () => calls[5]!.answer({ entries: [entry("h-1", "Too late.")], next: null }));
  expect(errors).not.toHaveBeenCalled();
});

test("a kept question has a name of its own in the history", async () => {
  const { source, calls } = slow();
  render(<Host source={source}><HistoryView /></Host>);
  await waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => calls[0]!.answer({ entries: [entry("h-1", "The question stays open.", { action: "keep" })], next: null }));
  expect(rows(await list())[0]).toHaveTextContent("Task · Question kept");
});

test("an older page that fails keeps what is shown and offers both ways on", async () => {
  const user = userEvent.setup();
  const { source, calls } = slow();
  render(<Host source={source}><HistoryView /></Host>);
  await waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => calls[0]!.answer({ entries: [entry("h-9", "Newest.")], next: "h-9" }));
  await user.click(screen.getByRole("button", { name: "Load older activity" }));
  await act(async () => calls[1]!.fail(Error("That page is not available any more. Search again.")));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Older activity could not be loaded. That page is not available any more. Search again.");
  expect(texts(await list())).toEqual(["Newest."]);
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(calls[2]!.query).toEqual({ limit: 20, cursor: "h-9" });
  // An entry that both pages hold is shown once.
  await act(async () => calls[2]!.answer({ entries: [entry("h-9", "Newest."), entry("h-8", "Older.")], next: "h-8" }));
  expect(texts(await list())).toEqual(["Newest.", "Older."]);
  expect(screen.queryByRole("alert")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Load older activity" }));
  await act(async () => calls[3]!.fail(Error("Gone.")));
  await user.click(screen.getByRole("button", { name: "Start again from the newest" }));
  expect(calls[4]!.query).toEqual({ limit: 20 });
  await act(async () => calls[4]!.answer({ entries: [entry("h-10", "Fresh.")], next: null }));
  expect(texts(await list())).toEqual(["Fresh."]);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("another scenario or a reset shows that workspace's history, and a reset clears the filters", async () => {
  const user = userEvent.setup();
  const { source, asked } = open("Build failure");
  expect(texts(await list())[0]).toBe(recorded("Build failure")[0]!.summary);
  act(() => source.load("Completed"));
  await waitFor(async () => expect(texts(await list())[0]).toBe(recorded("Completed")[0]!.summary));

  // Deeper pages of a workspace that started again are not its history.
  await user.click(screen.getByRole("button", { name: "Load older activity" }));
  await waitFor(async () => expect(rows(await list())).toHaveLength(40));
  await send(source, "one", freeze(true));
  expect(await screen.findByRole("status")).toHaveTextContent("The workspace changed");
  await user.type(screen.getByRole("searchbox"), "canyon{Enter}");
  await waitFor(() => expect(asked).toHaveBeenLastCalledWith({ limit: 20, search: "canyon" }));
  await user.click(screen.getByRole("button", { name: "reset workspace" }));
  await waitFor(() => expect(asked).toHaveBeenLastCalledWith({ limit: 20 }));
  expect(screen.getByRole("searchbox")).toHaveValue("");
  await waitFor(async () => expect(texts(await list())).toEqual(
    recorded("Completed").slice(0, 20).map(item => item.summary)));
  expect(screen.queryByRole("status")).toBeNull();
});

test("what the service recorded is shown as text, also when it is unexpected", async () => {
  const { source, calls } = slow();
  render(<Host source={source}><HistoryView /></Host>);
  await waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => calls[0]!.answer({ next: null, entries: [
    entry("m-1", "<img src=x onerror=alert(1)> run `rm -rf`", { category: "message", action: "instruction", actor: "operator",
      evidence: "<script>alert(2)</script>", deliveries: [{ agent: "ghost", state: "valueOf" as never, reason: null }] }),
    entry("h-2", "Archived a task.", { category: "archive" as never, action: "constructor", actor: "service",
      taskId: "gone", revision: 3 }),
    entry("h-3", "Moved everything.", { category: "authority", action: "replace", actor: "operator", important: true })
  ] }));
  const [message, archived, replaced] = rows(await list());
  expect(message!.querySelector("blockquote")).toHaveTextContent("<img src=x onerror=alert(1)> run `rm -rf`");
  expect(message).toHaveTextContent("Evidence <script>alert(2)</script>");
  expect(document.querySelector("img, script")).toBeNull();
  // Unknown names are shown as written, never dropped.
  expect(message).toHaveTextContent(/You Instruction/);
  expect(within(message!).getByRole("listitem")).toHaveTextContent("ghost valueOf");
  expect(archived).toHaveTextContent(/Service archive · constructor/);
  expect(archived).toHaveTextContent("Task gone · revision 3, not in the current view");
  expect(within(archived!).queryByRole("button")).toBeNull();
  // A handoff without a recorded reason says so.
  expect(replaced).toHaveTextContent("Handoff summary");
  expect(replaced).toHaveTextContent(/Reason given\s*No reason recorded/);
});

test("a message that moved to a new primary reads as a note of the service, not as message text", async () => {
  const { source, calls } = slow();
  render(<Host source={source}><HistoryView /></Host>);
  await waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => calls[0]!.answer({ next: null, entries: [
    entry("h-2", "Moved a waiting message for the builder role from Flint to Sable.", { category: "message",
      action: "transfer", actor: "service", important: true, deliveries: [{ agent: "sable", state: "queued", reason: null }] })] }));
  const [moved] = rows(await list());
  expect(moved).toHaveTextContent(/Service Message moved Important/);
  expect(moved!.querySelector("blockquote")).toBeNull();
  expect(within(moved!).getByRole("listitem")).toHaveTextContent("Sable Waiting to be sent");
});

test("a role message in history names the role while it waits, not a former holder", async () => {
  const view = seed("Normal day").view;
  const message = { ...view.messages[0]!, id: "m-role", to: { kind: "role" as const, role: "builder" as const } };
  const source = previewSource("Normal day");
  const first = await source.snapshot();
  source.snapshot = async () => ({ ...first, messages: [message] });
  const about = (id: string, state: "queued" | "failed") => entry(id, id, { category: "message", action: "instruction",
    deliveries: [{ agent: "sable", state, reason: null }] });
  source.history = async () => ({ entries: [about("m-role", "queued"), about("m-gone", "queued")], next: null });
  render(<Host source={source}><HistoryView /></Host>);
  const [waits, older] = rows(await list());
  expect(within(waits!).getByRole("listitem")).toHaveTextContent("Next primary builder Waiting to be sent");
  // The view no longer has this one, so only the recorded recipient is known.
  expect(within(older!).getByRole("listitem")).toHaveTextContent("Sable Waiting to be sent");
});

test("the compact feed shows the newest entries, follows the workspace and leads on", async () => {
  const user = userEvent.setup();
  const all = recorded("Normal day");
  const { source, asked } = open("Normal day", <ActivityFeed limit={5} />);
  const feed = await screen.findByRole("list", { name: "Recent activity, newest first" });
  expect(asked).toHaveBeenCalledExactlyOnceWith({ limit: 5 });
  expect(rows(feed).map(row => row.querySelector(".history-line")!.textContent)).toEqual(
    all.slice(0, 5).map(item => item.summary));
  expect(rows(feed)[0]).toHaveTextContent("4 min ago Iris The package should finish before noon.");
  expect(within(rows(feed)[0]!).queryByRole("button")).toBeNull();
  expect(screen.queryByRole("button", { name: /older activity/ })).toBeNull();

  await send(source, "one", freeze(true));
  await waitFor(() => expect(rows(feed)[0]).toHaveTextContent("Important. You Froze all new work."));
  expect(rows(feed)).toHaveLength(5);

  const line = within(feed).getByRole("button", { name: /Flint reports 62% of “Package the canyon map”/ });
  line.focus();
  await user.keyboard("{Enter}");
  expect(where()).toHaveTextContent("Tasks task=demo-1");
  await user.click(screen.getByRole("button", { name: "Open history" }));
  expect(where()).toHaveTextContent("History");
});

test("a feed for one task opens History with the same filter", async () => {
  const user = userEvent.setup();
  function Place() {
    const { section } = useWorkspace();
    return section === "History" ? <HistoryView /> : <ActivityFeed taskId="demo-1" importantOnly />;
  }
  const { asked } = open("Build failure", <Place />);
  const feed = await screen.findByRole("list", { name: "Recent activity, newest first" });
  expect(asked).toHaveBeenCalledExactlyOnceWith({ limit: 8, taskId: "demo-1", importantOnly: true });
  expect(rows(feed).map(row => row.querySelector(".history-line")!.textContent)).toEqual([
    "Closed “Package the canyon map” as failed.", "Confirmed that “Package the canyon map” had no effect.",
    "Interrupted “Package the canyon map”. Its outcome is unknown."]);
  await user.click(screen.getByRole("button", { name: "Open history" }));
  expect(rows(await list())).toHaveLength(3);
  expect(asked).toHaveBeenLastCalledWith({ limit: 20, taskId: "demo-1", importantOnly: true });
  expect(screen.getByRole("combobox", { name: "Task" })).toHaveValue("demo-1");
  expect(screen.getByRole("radio", { name: "Important decisions" })).toBeChecked();
});

test("the feed keeps its request inside the limits and shows its own states", async () => {
  const user = userEvent.setup();
  const { source, asked, page } = open("Completed", <ActivityFeed limit={500} />, source => source.setService(false));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Activity could not be loaded. The workspace service is stopped. History is not available.");
  expect(asked).toHaveBeenLastCalledWith({ limit: 50 });
  expect(screen.queryByRole("list")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(asked).toHaveBeenCalledTimes(2);
  act(() => source.setService(true));
  expect(rows(await screen.findByRole("list", { name: "Recent activity, newest first" }))).toHaveLength(50);
  act(() => source.setService(false));
  expect(screen.getByRole("status")).toHaveTextContent("The workspace service is not connected.");
  page.unmount();

  const quiet = slow();
  render(<Host source={quiet.source}><ActivityFeed limit={-3} /></Host>);
  expect(await screen.findByRole("status")).toHaveTextContent("Loading activity");
  await waitFor(() => expect(quiet.calls).toHaveLength(1));
  expect(quiet.calls[0]!.query).toEqual({ limit: 1 });
  await act(async () => quiet.calls[0]!.answer({ entries: [], next: null }));
  expect(screen.getByText("No activity is recorded yet.")).toBeVisible();
});

test("a page without a match says that older activity was not searched yet, and goes on from there", async () => {
  const user = userEvent.setup();
  const source = previewSource("Normal day");
  const pages: Record<string, HistoryPage> = {
    first: { entries: [], next: "c1" }, c1: { entries: [], next: "c2" }, c2: { entries: [entry("old", "Found at last.")], next: null }
  };
  source.history = async query => pages[query.cursor ?? "first"]!;
  render(<Host source={source}><HistoryView /><ActivityFeed taskId="demo-1" /></Host>);
  expect(await screen.findByText(/Older activity was not searched yet/)).toBeVisible();
  // The compact feed does not claim an empty history either.
  expect(await screen.findByText(/Open history to look further back/)).toBeVisible();
  expect(screen.queryByText(/Nothing matches|No activity is recorded/)).toBeNull();
  await user.click(screen.getByRole("button", { name: "Load older activity" }));
  expect(await screen.findByText(/Older activity was not searched yet/)).toBeVisible();
  await user.click(await screen.findByRole("button", { name: "Load older activity" }));
  expect(texts(await list())).toEqual(["Found at last."]);
  expect(screen.getByText("This is the start of the recorded activity.")).toBeVisible();
});

test("a warning about another key reads apart from its end", async () => {
  const { source, calls } = slow();
  render(<Host source={source}><HistoryView /></Host>);
  await waitFor(() => expect(calls).toHaveLength(1));
  const about = { category: "device", action: "identity_warning", important: true } as const;
  const summaries = ["The identity warning of Laptop ended after 2 attempts. The recorded key aaaa-1111-2222 was kept, not bbbb-1111-2222.",
    "Another key (bbbb-1111-2222) claims to be Laptop. The recorded key is aaaa-1111-2222. It was not let in."];
  await act(async () => calls[0]!.answer({ next: null, entries: [
    entry("identity-2", summaries[0]!, { ...about, actor: "operator" }), entry("identity-1", summaries[1]!, { ...about, actor: "service" })] }));
  const shown = rows(await list());
  expect(texts(await list())).toEqual(summaries);
  expect(shown[0]).toHaveTextContent("Machine · Identity warning ended");
  expect(shown[1]).toHaveTextContent("Machine · Another key shown");
  expect(document.body).not.toHaveTextContent("identity_warning");
});

test("wakes have their own names, in the words of the service", async () => {
  render(<Host source={previewSource("Joined chats")}><HistoryView /></Host>);
  for (const name of ["Wake-up read", "Wake-up refused"]) expect((await screen.findAllByText(`Access · ${name}`))[0]).toBeVisible();
  const [entry] = seed("Joined chats").history;
  expect(["wake asked", "wake unread"].map(action => kindText({ ...entry!, category: "authority", action })))
    .toEqual(["Access · Wake-up asked for", "Access · Wake-up not read"]);
  expect(screen.getByText(/^Flint: No wake-up through its open listen call\. It had 2 wake-ups in the last hour/)).toBeVisible();
  expect(screen.queryByText(/· wake /)).toBeNull();
});
