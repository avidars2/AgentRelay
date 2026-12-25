import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { scenarios, sections, variations, type HistoryEntry, type Scenario, type WorkspaceView } from "../contracts";
import { fixture } from "../fixtures";
import { previewSource } from "../preview/source";
import { App } from "../shell/app";
import { asWritten, readable, readableEntries, readableOutcome } from "./plain-text";
import type { PreviewSource } from "./preview";

// Turns the direction around, shows nothing, and sets a part apart from the rest.
const bad = "\u202e\u200b\u2067", drawn = "\\u202e\\u200b\\u2067";
const raw = /[\u202e\u200b\u2067]/;
const add = <T extends string | null>(text: T) => (text === null ? null : `${text}${bad}`) as T;

// Every text in the view that an agent or another computer can have written.
const poisoned = (view: WorkspaceView): WorkspaceView => ({ ...view,
  tasks: view.tasks.map(task => ({ ...task, title: add(task.title), instruction: add(task.instruction), alternative: add(task.alternative),
    repository: add(task.repository), milestone: add(task.milestone), report: add(task.report), evidence: add(task.evidence) })),
  approvals: view.approvals.map(row => ({ ...row, action: add(row.action), target: add(row.target) })),
  agents: view.agents.map(agent => ({ ...agent, name: add(agent.name), provider: add(agent.provider), model: add(agent.model),
    usage: agent.usage && { ...agent.usage, unit: add(agent.usage.unit) },
    messaging: agent.messaging.available ? agent.messaging : { available: false, reason: add(agent.messaging.reason) },
    ...agent.reach && { reach: { ...agent.reach, reason: add(agent.reach.reason),
      ...agent.reach.yours && { yours: { ...agent.reach.yours, reason: add(agent.reach.yours.reason) } } } },
    ...agent.claims && { claims: { ...agent.claims, folder: add(agent.claims.folder), version: add(agent.claims.version) } } })),
  clients: view.clients.map(client => ({ ...client,
    ...client.claims && { claims: { ...client.claims, folder: add(client.claims.folder), version: add(client.claims.version) } } })),
  ...view.waking && { waking: { ...view.waking, ...view.waking.codex && { codex: { ...view.waking.codex,
    folders: [{ folder: add("/work"), here: false, chats: [{ id: "x", name: add("Rook") }] }] } } } },
  machines: view.machines.map(machine => ({ ...machine, name: add(machine.name), route: add(machine.route) })),
  messages: view.messages.map(message => ({ ...message, text: message.sender === "operator" && message.writtenOn === undefined ? message.text : add(message.text),
    deliveries: message.deliveries.map(row => ({ ...row, reason: add(row.reason) })) })) });
const poisonedEntry = (entry: HistoryEntry): HistoryEntry => ({ ...entry, summary: add(entry.summary), evidence: add(entry.evidence),
  deliveries: entry.deliveries && entry.deliveries.map(row => ({ ...row, reason: add(row.reason) })) });

const opened: PreviewSource[] = [];
beforeEach(() => { location.hash = ""; });
afterEach(() => {
  cleanup();
  for (const source of opened.splice(0)) source.close();
});
async function open(scenario: Scenario, at: string) {
  location.hash = `#/${at}`;
  const source = previewSource(scenario);
  opened.push(source);
  const { snapshot, subscribe, history } = source;
  const seen = new WeakMap<WorkspaceView, WorkspaceView>();
  const change = (view: WorkspaceView) => seen.get(view) ?? (seen.set(view, poisoned(view)), seen.get(view)!);
  source.snapshot = async () => change(await snapshot());
  source.subscribe = call => subscribe(view => call(change(view)));
  source.history = async query => { const page = await history(query); return { ...page, entries: page.entries.map(poisonedEntry) }; };
  const submit = vi.spyOn(source, "submit");
  render(<App source={source} />);
  await screen.findByRole("main");
  await act(async () => { await new Promise(done => setTimeout(done, 20)); });
  return { source, submit, user: userEvent.setup() };
}
// Each text and attribute that still holds such a character. A field holds the text
// as it was written, because it is sent.
const leaks = () => [...document.querySelectorAll("*")].flatMap(element => [
  ...[...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE && element.localName !== "textarea").map(node => node.textContent!),
  ...[...element.attributes].map(({ name, value }) => `${name}=${value}`)
].filter(text => raw.test(text)).map(text => `${element.localName}: ${text.slice(0, 120)}`));

for (const design of variations) test(`no section of ${design} shows such a character raw`, async () => {
  for (const section of sections) {
    await open("Normal day", `${design}/${section.toLowerCase()}`);
    expect(leaks(), section).toEqual([]);
    expect(document.title).not.toMatch(raw);
    // The parts that a scenario is known to fill, so an empty page proves nothing.
    if (["Tasks", "Agents", "History", "Messages"].includes(section)) expect(document.body.textContent, section).toContain(drawn);
    cleanup();
  }
});

test("no scenario shows such a character raw", async () => {
  for (const scenario of scenarios) {
    for (const section of ["overview", "tasks", "agents", "approvals", "machines"]) {
      await open(scenario, `A/${section}`);
      expect(leaks(), `${scenario}, ${section}`).toEqual([]);
      cleanup();
    }
  }
}, 60_000);

test("a task shows them drawn in its card, its detail, its menu and its dialog", async () => {
  const { user } = await open("Normal day", "A/tasks");
  const title = `Review who can read save files${drawn}`;
  await user.click(screen.getByRole("button", { name: title }));
  const detail = within(screen.getByRole("region", { name: `Task: ${title}` }));
  expect(detail.getByRole("heading", { name: title })).toBeVisible();
  expect(detail.getByRole("group", { name: `Actions for ${title}` })).toBeVisible();
  await user.click(detail.getByRole("button", { name: "Send to builder" }));
  expect(screen.getByRole("dialog")).toHaveAccessibleName(`Send to builder · ${title}`);
  expect(screen.getByRole("dialog")).toHaveTextContent(`Offers “${title}”, revision 1, to Flint${drawn}`);
  expect(leaks()).toEqual([]);
});

test("a correction starts from the text as it was written, and sends what stands in the field", async () => {
  const { user, submit, source } = await open("Normal day", "A/tasks");
  const task = (await source.snapshot()).tasks.find(item => item.title.startsWith("Review who can read save files"))!;
  await user.click(screen.getByRole("button", { name: /^Review who can read save files/ }));
  await user.click(within(screen.getByRole("region", { name: /^Task: Review/ })).getByRole("button", { name: /^(Correct|Change)/ }));
  const dialog = within(screen.getByRole("dialog"));
  const field = dialog.getByRole<HTMLTextAreaElement>("textbox", { name: /^New instruction/ });
  expect(field.value).toBe(task.instruction);
  expect(field.value).toMatch(raw);
  // What stands now is shown drawn above it. The same text is no change.
  expect(dialog.getByText(`${task.instruction.slice(0, -bad.length)}${drawn}`)).toBeVisible();
  const send = dialog.getAllByRole("button").find(button => /^(Correct|Change)/.test(button.textContent!))!;
  expect(send).toHaveAttribute("aria-disabled", "true");
  fireEvent.change(field, { target: { value: `${task.instruction} And say so.` } });
  await user.click(send);
  expect(submit.mock.calls[0]![0]).toMatchObject({ kind: "correct", instruction: `${task.instruction} And say so.` });
});

test("an approval, an alert and an agent show them drawn", async () => {
  await open("Approvals pending", "A/approvals");
  expect(screen.getAllByRole("button", { name: /\\u202e/ })[0]).toBeVisible();
  cleanup();
  const { user } = await open("Approvals pending", "A/overview");
  await user.click(screen.getByRole("button", { name: /^Alerts/ }));
  expect(screen.getByRole("dialog", { name: /alert|attention/i })).toHaveTextContent("\\u202e");
  expect(leaks()).toEqual([]);
  cleanup();
  const agents = await open("Normal day", "A/agents");
  await agents.user.click(screen.getAllByRole("button", { name: /^Flint/ })[0]!);
  const detail = within(screen.getByRole("region", { name: `Details of Flint${drawn}` }));
  await agents.user.click(detail.getByRole("button", { name: "Change role or position" }));
  expect(screen.getByRole("dialog")).toHaveAccessibleName(`Change the role of Flint${drawn}`);
  expect(leaks()).toEqual([]);
});

test("the answer of the service is drawn in its notice", async () => {
  const { user, submit } = await open("Normal day", "A/tasks");
  submit.mockResolvedValueOnce({ status: "denied", code: "conflict", message: `“Map${bad}” changed.` });
  await user.click(screen.getByRole("button", { name: /^Review who can read save files/ }));
  await user.click(screen.getByRole("button", { name: "Send to builder" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Send to builder" }));
  expect(within(await screen.findByRole("region", { name: "Results of your actions" })).getByText(`“Map${drawn}” changed.`)).toBeInTheDocument();
  expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent(`“Map${drawn}” changed.`);
});

test("only a row with such a character is a new one, it is drawn once and leads back to what was written", () => {
  const plain = fixture("Normal day");
  const same = readable(plain);
  for (const key of ["tasks", "approvals", "agents", "machines", "messages"] as const) expect(same[key]).toBe(plain[key]);
  const view = poisoned(plain), shown = readable(view);
  expect(shown.tasks[0]!.title).toBe(`${plain.tasks[0]!.title}${drawn}`);
  expect(asWritten(shown.tasks[0]!)).toBe(view.tasks[0]);
  // The rows keep their identity in the next view, and a second pass changes nothing.
  expect(readable({ ...view, tasks: [...view.tasks] }).tasks[0]).toBe(shown.tasks[0]);
  expect(readable(shown).tasks).toBe(shown.tasks);
  // The thread draws the text of a message itself.
  expect(shown.messages.map(item => item.text)).toEqual(view.messages.map(item => item.text));
});

test("recorded activity and answers are drawn", () => {
  const entry: HistoryEntry = { id: "e", at: 1, actor: "iris", category: "message", action: "message", summary: `Read${bad}`, taskId: null, revision: null,
    taskVersion: null, evidence: `Seen${bad}`, deliveries: [{ agent: "iris", state: "failed", reason: `Lost${bad}` }], important: false };
  expect(readableEntries([entry])[0]).toMatchObject({ summary: `Read${drawn}`, evidence: `Seen${drawn}`, deliveries: [{ reason: `Lost${drawn}` }] });
  expect(readableOutcome({ status: "confirmed", duplicate: false, version: 1, summary: `Done${bad}` })).toMatchObject({ summary: `Done${drawn}` });
  expect(readableOutcome({ status: "unknown", message: `Lost${bad}` })).toEqual({ status: "unknown", message: `Lost${drawn}` });
});

test("older activity is drawn as well", async () => {
  const { user, source } = await open("Normal day", "A/history");
  const last = (await source.history({ limit: 1 })).entries[0]!;
  source.history = async query => query.cursor === undefined ? { entries: [{ ...last, id: "new", summary: "Newest" }], next: "more" }
    : { entries: [{ ...last, id: "old", summary: `Oldest${bad}` }], next: null };
  fireEvent.change(screen.getByRole("searchbox", { name: "Search activity" }), { target: { value: "est" } });
  fireEvent.submit(screen.getByRole("search"));
  await user.click(await screen.findByRole("button", { name: "Load older activity" }));
  expect(await screen.findByText(`Oldest${drawn}`)).toBeInTheDocument();
  expect(leaks()).toEqual([]);
});

test("a name with such a character is not suggested for a new task, and an ordinary one is", async () => {
  const { user, source } = await open("Normal day", "A/tasks");
  await user.click(screen.getByRole("button", { name: "New task" }));
  const options = () => [...document.querySelectorAll<HTMLOptionElement>("datalist option")].map(option => option.value);
  expect(options()).toEqual([]);
  cleanup();
  const view = structuredClone(fixture("Normal day"));
  Object.assign(view.tasks[0]!, { repository: "maps", milestone: "M1" });
  Object.assign(view.tasks[1]!, { repository: `maps${bad}`, milestone: `M1${bad}` });
  source.snapshot = async () => view;
  source.subscribe = () => () => {};
  render(<App source={source} />);
  await screen.findByRole("main");
  await user.click(await screen.findByRole("button", { name: "New task" }));
  expect(options()).toEqual(expect.arrayContaining(["maps", "M1"]));
  expect(options().join()).not.toMatch(raw);
});

test("a new task is drawn before it is sent and while its answer is missing, and goes out as it was typed", async () => {
  const { user, submit } = await open("Normal day", "A/tasks");
  await user.click(screen.getByRole("button", { name: "New task" }));
  const form = within(screen.getByRole("form", { name: "New task" }));
  const type = (label: string, value: string) => fireEvent.change(form.getByLabelText(new RegExp(`^${label}`)), { target: { value: `${value}${bad}` } });
  type("Title", "Map"); type("Instruction", "Look"); type("Repository", "maps"); type("Milestone", "M1");
  await user.click(form.getByRole("button", { name: "Review and create" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(new RegExp("^Creates “Map"))).toHaveTextContent(`Creates “Map${drawn}”`);
  for (const text of ["Look", "maps", "M1"]) expect(dialog.getByText(`${text}${drawn}`)).toBeVisible();
  // The fields keep what was typed as a property, so no attribute or text holds it.
  const typed = (text: string) => !text.startsWith("input: value=");
  expect(leaks().filter(typed)).toEqual([]);
  submit.mockResolvedValueOnce({ status: "unknown", message: "No answer." });
  await user.click(dialog.getByRole("button", { name: "Create task" }));
  expect(submit.mock.calls[0]![0]).toMatchObject({ kind: "create", task: { title: `Map${bad}`, instruction: `Look${bad}`,
    repository: `maps${bad}`, milestone: `M1${bad}` } });
  expect(await screen.findByText(new RegExp("No answer yet about"))).toHaveTextContent(`“Map${drawn}”`);
  expect(document.querySelector(`[aria-label*="Create task “Map"]`)!.getAttribute("aria-label")).toContain(`“Map${drawn}”`);
  expect(leaks().filter(typed)).toEqual([]);
});

test("the name in a new working session and a message are drawn in the dialog, and go out as they were typed", async () => {
  const first = await open("Joined chats", "A/agents");
  await first.user.click(screen.getAllByRole("button", { name: /^Start a working session for client/ })[0]!);
  const start = within(screen.getByRole("dialog"));
  fireEvent.change(start.getByLabelText("Name"), { target: { value: `Wren${bad}` } });
  fireEvent.change(start.getByLabelText("Permission tier"), { target: { value: "C" } });
  const tick = start.getByRole("checkbox", { name: new RegExp("^I confirm tier C for Wren") });
  expect(tick).toHaveAccessibleName(expect.stringContaining(`Wren${drawn}`));
  await first.user.click(tick);
  expect(leaks().filter(text => !text.startsWith("input: value="))).toEqual([]);
  // The same words on the screen, and another name.
  fireEvent.change(start.getByLabelText("Name"), { target: { value: `Wren${drawn}` } });
  expect(start.getByRole("checkbox", { name: new RegExp("^I confirm tier C for Wren") })).not.toBeChecked();
  fireEvent.change(start.getByLabelText("Name"), { target: { value: `Wren${bad}` } });
  await first.user.click(start.getByRole("button", { name: "Start working session" }));
  expect(first.submit.mock.calls[0]![0]).toMatchObject({ kind: "grant", name: `Wren${bad}` });
  cleanup();
  const next = await open("Normal day", "A/messages");
  await next.user.click(within(screen.getByRole("navigation", { name: "Conversations" })).getAllByRole("button")[0]!);
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: `Look${bad}` } });
  await next.user.click(screen.getByRole("button", { name: "Review and send" }));
  const send = within(screen.getByRole("dialog"));
  expect(send.getByText(`Look${drawn}`)).toBeVisible();
  await next.user.click(send.getByRole("button", { name: /^Send to/ }));
  expect(next.submit.mock.calls[0]![0]).toMatchObject({ kind: "message", text: `Look${bad}` });
});

test("a role prompt that holds them shows where, before it can be saved", async () => {
  const { user } = await open("Joined chats", "A/agents");
  await user.click(screen.getByRole("button", { name: "Edit the role prompt of the builder" }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByRole("textbox", { name: "Role prompt" }), { target: { value: `Build${bad}` } });
  expect(within(dialog.getByRole("list", { name: "Changed lines" })).getByText(`Build${drawn}`)).toBeVisible();
  expect(leaks()).toEqual([]);
});

test("what a waiting chat says of itself, and the folders of chats, are drawn where they are shown", async () => {
  await open("Joined chats", "A/agents");
  const waiting = within(screen.getByRole("region", { name: "Clients without a working session" }));
  expect(waiting.getAllByText(new RegExp(drawn.replaceAll("\\", "\\\\"))).length).toBeGreaterThan(0);
  const folders = screen.getByRole("list", { name: "Folders of chats that keep a program from being started", hidden: true });
  expect(folders).toHaveTextContent(`/work${drawn}Rook${drawn} said it worked here.`);
  expect(leaks()).toEqual([]);
});
