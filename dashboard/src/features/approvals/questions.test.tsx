import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import type { Connection, Intent, IntentBody, Outcome, TransferQuestion, WorkspaceSource, WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { givenName, lastName, openQuestions, questionTitle, sizeText, waitingCount, whyAsked } from "../../shared/questions";
import { addBars, askLimits, outsideReasons } from "../../shared/transfer";
import { readable } from "../../shared/plain-text";
import { App } from "../../shell/app";
import { deriveAlerts } from "../notifications/alerts";
import { waitingItems } from "./model";

const sources: { close: () => void }[] = [];
afterEach(() => { cleanup(); for (const source of sources.splice(0)) source.close(); });

const own = () => fixture("Your own computers");
const river = "question-river", notes = "question-notes", maps = "question-maps", plan = "question-plan";
const get = (view: WorkspaceView, id: string) => view.transferQuestions!.find(item => item.id === id)!;
const names = (view: WorkspaceView) => (id: string) => [...view.agents, ...view.machines].find(item => item.id === id)?.name ?? id;

// A source that the test drives, so each answer and each change comes when the test says so.
async function open(view = own(), { design = "A", section = "approvals" } = {}) {
  location.hash = `#/${design}/${section}`;
  const views = new Set<(view: WorkspaceView) => void>(), lines = new Set<(line: Connection) => void>();
  const sent: Intent[] = [];
  let now = view, reply: (intent: Intent) => Promise<Outcome> = async () => ({ status: "confirmed", version: now.version, summary: "Done." } as Outcome);
  const source: WorkspaceSource = {
    snapshot: async () => now,
    subscribe: call => { views.add(call); return () => { views.delete(call); }; },
    watchConnection: call => { lines.add(call); call({ state: "online" }); return () => { lines.delete(call); }; },
    submit: intent => { sent.push(intent); return reply(intent); },
    history: async () => ({ entries: [], next: null }), close: () => {}
  };
  sources.push(source);
  render(<App source={source} />);
  // While the workspace opens there is a main too, and on the overview a heading.
  if (section === "approvals") await screen.findByRole("heading", { level: 1, name: "Approvals" });
  await waitFor(() => expect(screen.queryByText("Opening the workspace")).toBeNull());
  return { sent, user: userEvent.setup(), answer: (next: typeof reply) => { reply = next; },
    push: (change: (view: WorkspaceView) => void) => act(async () => {
      now = structuredClone(now); now.version++; change(now);
      for (const call of views) call(now);
    }) };
}
const queue = () => within(screen.getByRole("list", { name: "Requests that wait for your decision" })).getAllByRole("button");
const row = (text: RegExp) => queue().find(item => text.test(item.textContent))!;
// A notice is an article too.
const detail = () => screen.getByRole("article", { name: /wants to send|“/ });
const dialog = () => screen.getByRole("dialog");
const press = (user: ReturnType<typeof userEvent.setup>, name: string, root = detail()) => user.click(within(root).getByRole("button", { name }));
const body = ({ operationId: _, expectedVersion: __, ...rest }: Intent): IntentBody => rest as IntentBody;

test("the words: sizes, the last part of a path, the title and why it asks", () => {
  expect([0, 1, 999, 1_000, 18_400, 999_949, 999_950, 2_400_000, 1e9, 5e15].map(sizeText)).toEqual(
    ["0 bytes", "1 byte", "999 bytes", "1 kB", "18.4 kB", "999.9 kB", "1 MB", "2.4 MB", "1 GB", "5000 TB"]);
  expect(["/work/a\\b.png", "C:\\art\\river.png", "C:/art/river.png", "/work/maps/", "/"].map(lastName)).toEqual(["a\\b.png", "river.png", "river.png", "maps", "/"]);
  const view = own(), title = (id: string) => questionTitle(get(view, id), names(view));
  expect([river, notes, maps].map(title)).toEqual(["Sable wants to send a file to Heron on Build laptop",
    "Sable wants to send 3 files to Flint on Build laptop", "Sable wants to send a folder to Heron on Build laptop"]);
  expect([river, notes, maps].map(id => givenName(get(view, id)))).toEqual(["river.png", null, "maps"]);
  expect([river, notes, maps].map(id => whyAsked(get(view, id)))).toEqual([[outsideReasons.place],
    ["1 of these 3 files is not covered by an approved folder."], ["Tier A asks for every transfer."]]);
  expect(whyAsked({ ...get(view, notes), outside: 3, tierA: true })).toEqual(["None of these files is covered by an approved folder.", "Tier A asks for every transfer."]);
});

test("a view without this part has no question, and an allowed one does not wait", () => {
  const view = own();
  expect(openQuestions(view).map(item => item.id)).toEqual([river, notes, maps]);
  expect(waitingCount(view)).toBe(view.approvals.length + 3);
  delete view.transferQuestions;
  expect(openQuestions(view)).toEqual([]);
  expect(waitingCount(view)).toBe(view.approvals.length);
  expect(deriveAlerts(view).filter(item => item.key.startsWith("question:"))).toEqual([]);
});

test("tasks and transfers are one list, longest waiting first, and the count holds both", async () => {
  const view = own();
  const times = waitingItems(view).map(item => item.at);
  expect(times).toEqual(times.toSorted((a, b) => a - b));
  await open(view);
  expect(queue()).toHaveLength(waitingCount(view));
  expect(screen.getByText(new RegExp(`^${waitingCount(view)} requests wait for your decision`))).toBeVisible();
  expect(screen.getByRole("heading", { name: "Transfers that you allowed and that have not started (1)" })).toBeVisible();
});

test("a question that waits longest is shown first and stays shown when it is answered elsewhere", async () => {
  const view = own();
  get(view, river).askedAt = 1;
  const { push, user } = await open(view);
  expect(queue()[0]).toHaveAttribute("aria-current", "true");
  expect(detail()).toHaveAccessibleName(/river\.png/);
  await push(next => { next.transferQuestions = next.transferQuestions!.filter(item => item.id !== river); });
  expect(screen.queryByRole("article")).toBeNull();
  expect(screen.getByText("This question is not waiting any more.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: `Show the next of ${view.approvals.length + 2} requests` }));
  expect(detail()).toBeVisible();
});

test("the question shows every file with its real path, and who, where, how much and why", async () => {
  const view = own(), { user } = await open(view);
  await user.click(row(/3 files/));
  for (const { path } of get(view, notes).places) expect(within(detail()).getByText(path)).toBeVisible();
  const text = detail().textContent;
  for (const part of ["The chat named it as /work/example-game/sizes.csv", "18.4 kB", "6.2 MB", "1.1 MB", "3 files, 7.3 MB", "Sable, builder", "Flint on Build laptop",
    "It gave no reason", "2 min ago", "1 of these 3 files is not covered by an approved folder."]) expect(text).toContain(part);
  // The reason stands at the one file that is outside.
  expect(text.split(outsideReasons.place)).toHaveLength(2);
  await user.click(row(/river/));
  expect(detail()).toHaveTextContent("Heron needs the river picture for the map.");
});

test("a file with another name on the disk says so on the page and in the dialog, and no other one does", async () => {
  const view = own(), words = /^This file has another name elsewhere on the disk, .+ It is sent as an ordinary file\.$/;
  delete get(view, river).places[0]!.otherName;
  get(view, notes).places[1]!.otherName = true;
  const { user, push } = await open(view);
  await user.click(row(/river/));
  expect(within(detail()).queryByText(words)).toBeNull();
  await push(next => { get(next, river).places[0]!.otherName = true; });
  expect(within(detail()).getByText(words)).toBeVisible();
  await press(user, "Allow once");
  expect(within(dialog()).getByText(words)).toBeVisible();
  await user.keyboard("{Escape}");
  // Of several files only that one says it.
  await user.click(row(/3 files/));
  expect(within(detail()).getByText(words).closest("li")).toHaveTextContent("canyon.map");
});

test("all 50 files of the largest question are on the page and in the dialog", async () => {
  const view = own(), question = get(view, notes);
  question.places = Array.from({ length: askLimits.shown }, (_, index) => ({ path: `/work/notes/${index}.txt`, given: null, outside: "place", bytes: 1, modifiedAt: view.now }));
  Object.assign(question, { files: 50, outside: 50 });
  const { user } = await open(view);
  await user.click(row(/50 files/));
  expect(within(detail()).getAllByText(/^\/work\/notes\/\d+\.txt$/)).toHaveLength(50);
  await press(user, "Allow once");
  expect(within(dialog()).getAllByText(/^\/work\/notes\/\d+\.txt$/)).toHaveLength(50);
});

test("allow once sends the versions that were seen and no folder", async () => {
  const { user, sent } = await open();
  await user.click(row(/river/));
  await press(user, "Allow once");
  expect(dialog()).toHaveTextContent("Exactly this, as it is now, to this chat. A change before it starts needs a new answer.");
  expect(dialog()).not.toHaveTextContent("Folder to add");
  await press(user, "Allow once", dialog());
  expect(sent.map(body)).toEqual([{ kind: "transfer_allow", questionId: river, questionVersion: 1, add: null, policyVersion: own().policyVersion }]);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("Confirmed by the service.")).toBeVisible();
});

test("the folder is added only by its own button, which names it, its files and the role", async () => {
  const { user, sent } = await open();
  await user.click(row(/river/));
  await press(user, "Allow and add the folder");
  for (const text of ["/work/game-art", "38 files", "The role builder", "Its secret check is on.", "but tier A still asks",
    "Files in this folder that you refused to one of these chats before can then be sent by it."]) expect(dialog()).toHaveTextContent(text);
  // Before the files, which can be a long list.
  expect(dialog().textContent.indexOf("Folder to add")).toBeLessThan(dialog().textContent.indexOf("/work/game-art/river.png"));
  await press(user, "Allow and add the folder", dialog());
  expect(sent.map(body)).toEqual([{ kind: "transfer_allow", questionId: river, questionVersion: 1, add: "/work/game-art", policyVersion: own().policyVersion }]);
});

test.each(Object.keys(addBars) as (keyof typeof addBars)[])("without a folder to add (%s) there is no such button, and the reason is given", async bar => {
  const view = own();
  Object.assign(get(view, river), { add: null, noAdd: bar });
  const { user } = await open(view);
  await user.click(row(/river/));
  expect(within(detail()).queryByRole("button", { name: "Allow and add the folder" })).toBeNull();
  expect(detail()).toHaveTextContent(addBars[bar]);
});

test("refusing leaves the box off, and the box says what else it refuses", async () => {
  const { user, sent } = await open();
  await user.click(row(/river/));
  await press(user, "Refuse");
  expect(dialog()).toHaveTextContent("The chat is told. In this working session it cannot ask again for this place, or for one in it or around it. If you later approve a folder that holds this place, and the chat does not have that folder yet, it can send from there.");
  expect(dialog()).toHaveTextContent("Sable has 2 more questions that wait. The box below refuses them too.");
  expect(within(dialog()).getByRole("checkbox")).not.toBeChecked();
  await press(user, "Refuse", dialog());
  // Another opening does not keep a tick from before.
  await press(user, "Refuse");
  await user.click(within(dialog()).getByRole("checkbox"));
  await press(user, "Keep as is", dialog());
  await press(user, "Refuse");
  expect(within(dialog()).getByRole("checkbox")).not.toBeChecked();
  await user.click(within(dialog()).getByRole("checkbox"));
  await press(user, "Refuse", dialog());
  expect(sent.map(body)).toEqual([false, true].map(silence => ({ kind: "transfer_refuse", questionId: river, silence })));
});

test("a yes can be taken back, and that never silences the chat", async () => {
  const { user, sent } = await open();
  await user.click(screen.getByRole("button", { name: /Iris wants to send a file .*canyon\.md/ }));
  expect(detail()).toHaveTextContent(/You allowed this\. If it has not started by \d\d:\d\d, the yes ends\./);
  expect(within(detail()).getAllByRole("button").map(item => item.textContent)).toEqual(["Take it back"]);
  await press(user, "Take it back");
  expect(dialog()).toHaveTextContent("The transfer does not start.");
  expect(dialog()).toHaveTextContent("it cannot ask again for this place");
  expect(dialog()).not.toHaveTextContent("may have started");
  expect(within(dialog()).queryByRole("checkbox")).toBeNull();
  await press(user, "Take it back", dialog());
  expect(sent.map(body)).toEqual([{ kind: "transfer_refuse", questionId: plan, silence: false }]);
});

const sentence = "a” to Heron on Build laptop. Confirmed by the service. “b.png";
test("a name that reads like a sentence of ours stands apart from every sentence", async () => {
  const view = own();
  get(view, river).places[0]!.path = `/work/game-art/${sentence}`;
  get(view, plan).places[0]!.path = `/work/plans/${sentence}`;
  const { user } = await open(view);
  // Nowhere does an element hold the name together with other words.
  const apart = (root: Element) => {
    const holders = [...root.querySelectorAll("*")].filter(item => [...item.childNodes].some(node => node.nodeType === 3 && node.textContent!.includes("Confirmed by the service")));
    expect(holders.length).toBeGreaterThan(0);
    for (const item of holders) expect(item.tagName).toBe("BDI");
  };
  apart(document.body);
  await user.click(row(/Confirmed by the service/));
  expect(within(detail()).getByRole("heading")).toHaveTextContent(/^Sable wants to send a file to Heron on Build laptop$/);
  await press(user, "Refuse");
  apart(dialog());
  await press(user, "Keep as is", dialog());
  await user.click(screen.getByRole("button", { name: /^Alerts/ }));
  apart(screen.getByRole("dialog", { name: "Alerts" }));
  expect(deriveAlerts(view).filter(item => `${item.title} ${item.detail}`.includes("Confirmed by"))).toEqual([]);
});

test("each space of a path is in the page", async () => {
  const view = own();
  Object.assign(get(view, river).places[0]!, { path: "/work/b  c .png", given: "/work/x  y.png" });
  const { user } = await open(view);
  await user.click(row(/b {1,2}c \.png/));
  for (const text of ["/work/b  c .png", "/work/x  y.png"]) {
    const [path] = within(detail()).getAllByText((_, item) => item?.tagName === "BDI" && item.textContent === text);
    expect(path).toHaveClass("path");
  }
});

test("a key that is still held, or is pressed twice, sends nothing", async () => {
  const { user, sent } = await open();
  await user.click(row(/river/));
  for (const name of ["Refuse", "Allow and add the folder", "Allow once"]) {
    within(detail()).getByRole("button", { name }).focus();
    await user.keyboard("{Enter}");
    expect(within(dialog()).getByRole("button", { name: "Keep as is" })).toHaveFocus();
    // The browser repeats a held key.
    expect(fireEvent.keyDown(document.activeElement!, { key: "Enter", repeat: true })).toBe(false);
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).toBeNull();
  }
  await press(user, "Refuse");
  within(dialog()).getByRole("checkbox").focus();
  await user.keyboard("{Enter}");
  expect(dialog()).toBeVisible();
  // On the confirming button itself a held key does nothing either, and one press sends.
  within(dialog()).getByRole("button", { name: "Refuse" }).focus();
  expect(fireEvent.keyDown(document.activeElement!, { key: "Enter", repeat: true })).toBe(false);
  expect(sent).toEqual([]);
  await user.keyboard("{Enter}");
  expect(sent).toHaveLength(1);
});

test("a yes that started while its dialog was open is not called undecided", async () => {
  const { user, answer, push } = await open();
  answer(async () => ({ status: "denied", code: "unknown_target", message: "This question is not waiting any more." }));
  await user.click(screen.getByRole("button", { name: /canyon\.md/ }));
  await press(user, "Take it back");
  await push(view => { view.transferQuestions = view.transferQuestions!.filter(item => item.id !== plan); });
  const words = "This is not waiting any more. The transfer may have started, or the yes ended.";
  expect(dialog()).toHaveTextContent(words);
  expect(dialog()).not.toHaveTextContent("The transfer does not start.");
  await press(user, "Take it back", dialog());
  await press(user, "Keep as is", dialog());
  expect(screen.getByText("Your yes was not taken back.")).toBeVisible();
  expect(screen.getByRole("main")).not.toHaveTextContent("Nothing was decided");
  expect(screen.getAllByText(words, { exact: false }).length).toBeGreaterThan(0);
});

test("a yes that is only looked at tells the same when it leaves", async () => {
  const { user, push } = await open();
  await user.click(screen.getByRole("button", { name: /canyon\.md/ }));
  await push(view => { view.transferQuestions = view.transferQuestions!.filter(item => item.id !== plan); });
  expect(screen.getByText("This is not waiting any more. The transfer may have started, or the yes ended.")).toBeVisible();
});

test("the result of one question does not stand at another", async () => {
  const { user } = await open();
  await user.click(row(/river/));
  await press(user, "Allow once");
  await press(user, "Allow once", dialog());
  expect(screen.getByText("Confirmed by the service.")).toBeVisible();
  await user.click(row(/3 files/));
  expect(screen.queryByText("Confirmed by the service.")).toBeNull();
});

test("a question with files that are not shown says so and cannot be allowed", async () => {
  const view = own();
  get(view, river).more = 2;
  const { user } = await open(view);
  await user.click(row(/river/));
  expect(detail()).toHaveTextContent("2 files more are not shown.");
  for (const name of ["Allow once", "Allow and add the folder"]) expect(within(detail()).getByRole("button", { name })).toHaveAttribute("aria-disabled", "true");
  expect(within(detail()).getByRole("button", { name: "Refuse" })).not.toHaveAttribute("aria-disabled");
});

test("frozen, a yes can still be taken back", async () => {
  const view = own();
  view.frozen = true;
  const { user, sent } = await open(view);
  await user.click(screen.getByRole("button", { name: /canyon\.md/ }));
  await press(user, "Take it back");
  await press(user, "Take it back", dialog());
  expect(sent.map(item => item.kind)).toEqual(["transfer_refuse"]);
});

test("frozen, nothing can be allowed and everything can be refused, also in an open dialog", async () => {
  const { user, sent, push } = await open();
  await user.click(row(/river/));
  await press(user, "Allow once");
  await push(view => { view.frozen = true; });
  await press(user, "Allow once", dialog());
  expect(sent).toEqual([]);
  expect(dialog()).toHaveTextContent("Everything is frozen. Resume before you allow a transfer.");
  await press(user, "Keep as is", dialog());
  for (const name of ["Allow once", "Allow and add the folder"]) expect(within(detail()).getByRole("button", { name })).toHaveAttribute("aria-disabled", "true");
  await press(user, "Refuse");
  await press(user, "Refuse", dialog());
  expect(sent.map(item => item.kind)).toEqual(["transfer_refuse"]);
});

test("at the limit of transfers nothing can be allowed and everything can be refused, and the way out is named", async () => {
  const { user, sent, push } = await open();
  await user.click(row(/river/));
  await press(user, "Allow once");
  await push(view => { view.transferLimit!.count = view.transferLimit!.limit; });
  await press(user, "Allow once", dialog());
  expect(sent).toEqual([]);
  expect(dialog()).toHaveTextContent("The limit of transfers in a row is reached. Let them go on first. The button for it is under Agents.");
  await press(user, "Keep as is", dialog());
  // In the open, not only at the button.
  const line = within(detail()).getByText(/Until then you can only refuse/);
  expect(line).toHaveTextContent("The limit of transfers in a row is reached. Let them go on first.");
  await press(user, "Refuse");
  await press(user, "Refuse", dialog());
  expect(sent.map(item => item.kind)).toEqual(["transfer_refuse"]);
  await user.click(within(line).getByRole("button", { name: "Open Agents" }));
  expect(await screen.findByRole("heading", { level: 1, name: "Agents" })).toBeVisible();
});

test("a question that changed under an open dialog says so and keeps the version that was read", async () => {
  const { user, sent, push, answer } = await open();
  answer(async () => ({ status: "denied", code: "stale", message: "This question changed after you opened it. Look at it and decide again." }));
  await user.click(row(/river/));
  await press(user, "Allow once");
  expect(dialog()).not.toHaveTextContent("This changed after you opened it.");
  await push(view => { Object.assign(get(view, river), { version: 2, bytes: 9_000_000 }); });
  expect(dialog()).toHaveTextContent("This changed after you opened it.");
  expect(dialog()).toHaveTextContent("2.4 MB");
  await press(user, "Allow once", dialog());
  expect(sent[0]).toMatchObject({ questionVersion: 1 });
  expect(dialog()).toHaveTextContent("Look at it and decide again.");
  await press(user, "Review the latest state", dialog());
  expect(dialog()).toHaveTextContent("9 MB");
  await press(user, "Allow once", dialog());
  expect(sent[1]).toMatchObject({ questionVersion: 2 });
});

test("a question that ends under an open dialog leaves nothing to send", async () => {
  const { user, sent, push, answer } = await open();
  answer(async () => ({ status: "denied", code: "stale", message: "Too old." }));
  await user.click(row(/river/));
  await press(user, "Allow once");
  await push(view => { view.transferQuestions = []; });
  await press(user, "Allow once", dialog());
  await press(user, "Review the latest state", dialog());
  expect(dialog()).toHaveTextContent("This question is not waiting any more.");
  await press(user, "Allow once", dialog());
  expect(sent).toHaveLength(1);
});

test("a lost answer is not shown as a decision", async () => {
  const { user, answer } = await open();
  answer(async () => ({ status: "unknown", message: "The connection ended." }) as Outcome);
  await user.click(row(/river/));
  await press(user, "Allow once");
  await press(user, "Allow once", dialog());
  await press(user, "Close", dialog());
  expect(screen.getByText("No answer yet.")).toBeVisible();
  expect(screen.queryByText("Confirmed by the service.")).toBeNull();
  // Another question does not claim it.
  await user.click(row(/3 files/));
  expect(screen.queryByText("No answer yet.")).toBeNull();
});

test("the keyboard reaches the answer, and the focus returns to the button", async () => {
  const { user, sent } = await open();
  row(/river/).focus();
  await user.keyboard("{Enter}");
  const button = within(detail()).getByRole("button", { name: "Allow once" });
  button.focus();
  await user.keyboard("{Enter}");
  expect(dialog()).toContainElement(document.activeElement as HTMLElement);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(button).toHaveFocus());
  expect(sent).toEqual([]);
});

test("the reason of a chat shows characters that hide or turn text", () => {
  const view = own();
  get(view, river).reason = "safe\u202Egnp.exe\u200B";
  const drawn = get(readable(view), river);
  expect(drawn.reason).not.toMatch(/[\u202E\u200B]/);
  expect(drawn.places).toEqual(get(view, river).places);
});

test("each open question is one alert that leads to it, without the reason or a full path", () => {
  const view = own(), found = deriveAlerts(view).filter(item => item.key.startsWith("question:"));
  expect(found.map(item => item.target)).toEqual(expect.arrayContaining([river, notes, maps].map(question => ({ section: "Approvals", selection: { question } }))));
  expect(found).toHaveLength(3);
  expect(found.find(item => item.key === `question:${river}`)).toMatchObject({ kind: "approval", urgent: false, label: "Transfer asks you",
    title: "Sable wants to send a file to Heron on Build laptop", given: "river.png", detail: "1 file. 2.4 MB in all. It is in no approved folder.", at: get(view, river).askedAt });
  expect(JSON.stringify(found)).not.toMatch(/\/work\/|Heron needs/);
});

test.each(["A", "B", "C", "D"])("design %s leads from its overview to the question", async design => {
  const view = own();
  view.approvals = [];
  view.transferQuestions = view.transferQuestions!.filter(item => item.id === river) as TransferQuestion[];
  const { user } = await open(view, { design, section: "overview" });
  const main = within(screen.getByRole("main"));
  expect(main.getAllByText(/Sable wants to send a file to Heron/)[0]).toBeVisible();
  expect(main.getAllByText("river.png")[0]).toBeVisible();
  const way = main.getAllByRole("button").concat(main.queryAllByRole("link"))
    .find(item => /river\.png/.test(`${item.getAttribute("aria-label")} ${item.textContent}`) || /river\.png/.test(item.closest("li, article")?.textContent ?? ""));
  await user.click(way!);
  expect(await screen.findByRole("article", { name: /river\.png/ })).toBeVisible();
  expect(screen.getByRole("button", { name: "Allow once" })).toBeVisible();
});

test("a folder with a .git folder or with links says so, in the details and in the dialog", async () => {
  const view = own(), { user, push } = await open(view);
  const git = "A Git repository with its history, in a .git folder or in a folder with another name. The check for passwords and keys does not see into all of its files.";
  await user.click(row(/a folder/));
  for (const text of [git, "2 links or .git files. The other computer is told their names."]) expect(detail()).toHaveTextContent(text);
  await press(user, "Allow once");
  for (const text of [git, "2 links or .git files."]) expect(dialog()).toHaveTextContent(text);
  await user.keyboard("{Escape}");
  await push(next => { const question = get(next, maps); question.notSent = 1; delete question.git; });
  expect(detail()).toHaveTextContent("1 link or .git file. The other computer is told its name.");
  expect(detail()).not.toHaveTextContent("Goes along");
  await push(next => { delete get(next, maps).notSent; });
  expect(detail()).not.toHaveTextContent(".git file");
});

test("a folder with a .git folder is never added with the answer", async () => {
  const view = own(), text = "You cannot add its folder with this answer. It holds a Git repository. Add it in the list of approved folders if you still want it.";
  Object.assign(get(view, maps), { tierA: false, outside: 1, add: null, noAdd: "closed" });
  const { user, push } = await open(view);
  await user.click(row(/a folder/));
  expect(detail()).toHaveTextContent(text);
  // Also when a service offered it.
  await push(next => { Object.assign(get(next, maps), { add: { path: "/work/example-game/maps", files: 26 }, noAdd: null }); });
  expect(within(detail()).queryByRole("button", { name: "Allow and add the folder" })).toBeNull();
  expect(detail()).toHaveTextContent(text);
  await push(next => { delete get(next, maps).git; });
  expect(within(detail()).getByRole("button", { name: "Allow and add the folder" })).toBeVisible();
});

test("a single file beside a .git folder is not told that its folder holds only a closed place", async () => {
  const view = own();
  Object.assign(get(view, river), { add: null, noAdd: "closed" });
  const { user } = await open(view);
  await user.click(row(/a file/));
  expect(detail()).toHaveTextContent("This folder holds a .git folder or a place that is closed to AgentRelay. Add it in the list of approved folders if you still want it.");
});
