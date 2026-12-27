import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { type ApprovedFolder, type Connection, type Intent, type IntentBody, type Outcome, type Role, type WorkspaceSource, type WorkspaceView } from "../../contracts";
import { fixture, seed } from "../../fixtures";
import { addFolder, lookAtFolder, setFolderUsers } from "../../preview/files";
import { previewSource } from "../../preview/source";
import { App } from "../../shell/app";
import { lends } from "../../../../src/dashboard/transfer/folders";
import { holds, touches } from "../../../../src/dashboard/transfer/places";
import { canBeNamed, lookFor, lookHolds, losesCheck, sameUsers, someoneOnly, usersText } from "./model";

const sources: { close: () => void }[] = [];
afterEach(() => { cleanup(); for (const source of sources.splice(0)) source.close(); });

const own = () => fixture("Your own computers");
const get = (view: WorkspaceView, id: string) => view.approvedFolders!.find(item => item.id === id)!;
const game = "/work/example-game", source = "/work/art/source", unchecked = "without the check for passwords and keys";

// A source that the test drives, so each answer and each change comes when the test says so.
async function open(view = own(), design = "A") {
  location.hash = `#/${design}/files`;
  const views = new Set<(view: WorkspaceView) => void>();
  const sent: Intent[] = [];
  let now = view, reply: (intent: Intent) => Promise<Outcome> = async () => ({ status: "confirmed", version: now.version, summary: "Done." } as Outcome);
  const engine: WorkspaceSource = {
    snapshot: async () => now,
    subscribe: call => { views.add(call); return () => { views.delete(call); }; },
    watchConnection: (call: (line: Connection) => void) => { call({ state: "online" }); return () => {}; },
    submit: intent => { sent.push(intent); return reply(intent); },
    history: async () => ({ entries: [], next: null }), close: () => {}
  };
  sources.push(engine);
  render(<App source={engine} />);
  await screen.findByRole("heading", { name: "Files", level: 1 });
  return { sent, user: userEvent.setup(), answer: (next: typeof reply) => { reply = next; },
    push: (change: (view: WorkspaceView) => void) => act(async () => {
      now = structuredClone(now); now.version++; change(now);
      for (const call of views) call(now);
    }) };
}
type User = ReturnType<typeof userEvent.setup>;
const entry = (path: string) => within(screen.getByRole("list", { name: "Approved folders" })).getByRole("heading", { name: path }).closest("li")!;
const dialog = () => screen.getByRole("dialog");
const press = (user: User, name: string | RegExp, root: HTMLElement = dialog()) => user.click(within(root).getByRole("button", { name }));
const adding = () => screen.getByRole("region", { name: "Add an approved folder" });
const field = () => within(adding()).getByRole("textbox", { name: /Full path of the folder/ });
const body = ({ operationId: _, expectedVersion: __, ...rest }: Intent): IntentBody => rest as IntentBody;
const policyVersion = own().policyVersion;

test("an entry says who may send, whether the check is on and what is wrong with it", async () => {
  await open();
  expect(entry(game)).toHaveTextContent("The role builder");
  expect(within(entry(game)).getByText("On")).toBeVisible();
  expect(within(entry("/work/art")).getByText("Off")).toBeVisible();
  expect(entry("/work/art")).toHaveTextContent("Every chat of this computer with a working session");
  expect(entry("/work/art/source")).toHaveTextContent("The roles builder and reviewer");
  expect(entry("/work/old-maps")).toHaveTextContent("When AgentRelay last looked, 9 min ago, this path led to another folder. It looks again before each use. If you want that folder, remove this entry and add the right one.");
  expect(entry("/work/usb-notes")).toHaveTextContent("When AgentRelay last looked, 9 min ago, this folder was missing or could not be read. It looks again before each use.");
  expect(entry("/work/usb-notes")).toHaveTextContent("Iris");
  expect(entry(game)).not.toHaveTextContent("When AgentRelay last looked");
});

test("an entry that nobody looked at yet says so, and an empty list says what follows", async () => {
  const view = own();
  get(view, "folder-game").state = null;
  const { push } = await open(view);
  expect(entry(game)).toHaveTextContent("Not looked at since AgentRelay started.");
  await push(next => { next.approvedFolders = []; });
  expect(screen.getByText("No folder is approved. A chat asks you for each file that it wants to send.")).toBeVisible();
  expect(field()).toBeVisible();
});

test("without this part of the service the page gives the reason and no form", async () => {
  await open(fixture("Normal day"));
  expect(screen.getByText("Sending files is not connected to this workspace service.")).toBeVisible();
  expect(screen.queryByRole("textbox", { name: /Full path/ })).toBeNull();
});

test("a look counts only for the path in the field, and only for ten minutes", () => {
  const view = own();
  expect(lookFor(view, "/work/website")?.id).toBe("look-website");
  for (const other of ["", "/work", "/work/website/", "/work/Website"]) expect(lookFor(view, other)).toBeNull();
  view.now = view.folderLook!.at + lookHolds;
  expect(lookFor(view, "/work/website")).not.toBeNull();
  view.now++;
  expect(lookFor(view, "/work/website")).toBeNull();
  view.folderLook = null;
  expect(lookFor(view, "/work/website")).toBeNull();
});

test("adding takes a look and then a choice, and sends the real path that was shown", async () => {
  const view = own();
  view.folderLook = null;
  const { user, sent, push } = await open(view);
  expect(within(adding()).queryByRole("button", { name: "Approve this folder" })).toBeNull();
  await user.type(field(), "/work/link");
  await press(user, "Look at the folder", adding());
  expect(sent.map(body)).toEqual([{ kind: "folder_look", path: "/work/link" }]);
  await push(next => { next.folderLook = { id: "look-1", given: "/work/link", path: "/work/website", files: 212, bytes: 48_300_000, whole: false, closed: ["deploy/.ssh"], moreClosed: 3, at: next.now }; });
  for (const text of ["/work/website", "The path that you typed leads here.", "At least 212 files, 48.3 MB", "deploy/.ssh", "3 more", "Nothing is approved yet."]) expect(adding()).toHaveTextContent(text);
  // Nobody is chosen at first, and that is no choice.
  const approve = within(adding()).getByRole("button", { name: "Approve this folder" });
  expect(approve).toHaveAttribute("aria-disabled", "true");
  await user.click(within(adding()).getByRole("checkbox", { name: "reviewer" }));
  await user.click(approve);
  for (const text of ["/work/website", "The role reviewer", "without asking you. Tier A still asks.", "stops its whole transfer", "The check does not see into the stored history of a repository, so a key that was committed once can go along in a .git folder.",
    "A repository can also lie in a folder with another name. It goes along in the same way, but AgentRelay does not name it when it looks at a folder here.",
    "Files in this folder that you refused to one of these chats before can then be sent by it."]) expect(dialog()).toHaveTextContent(text);
  await press(user, "Approve this folder");
  expect(body(sent[1]!)).toEqual({ kind: "folder_add", lookId: "look-1", path: "/work/website", users: { kind: "named", roles: ["reviewer"], agents: [] }, policyVersion });
  await waitFor(() => expect(field()).toHaveValue(""));
});

test("another path in the field takes the found folder away", async () => {
  const { user } = await open();
  await user.type(field(), "/work/website");
  expect(within(adding()).getByRole("button", { name: "Approve this folder" })).toBeVisible();
  await user.type(field(), "2");
  expect(within(adding()).queryByRole("button", { name: "Approve this folder" })).toBeNull();
  expect(adding()).not.toHaveTextContent("48.3 MB");
});

test("a refused look stands at its path only", async () => {
  const { user, answer } = await open();
  answer(async () => ({ status: "denied", code: "unavailable", message: "There is no file or folder with this path." }));
  await user.type(field(), "/work/none");
  await press(user, "Look at the folder", adding());
  expect(within(adding()).getByText("There is no file or folder with this path.")).toBeVisible();
  await user.type(field(), "2");
  expect(within(adding()).queryByText("There is no file or folder with this path.")).toBeNull();
});

test("only chats that joined here and have a running session can be named", async () => {
  const view = own(), named = view.agents.filter(agent => canBeNamed(view, agent));
  expect(named.length).toBeGreaterThan(0);
  for (const agent of named) expect(agent).toMatchObject({ kind: "client", machine: "studio" });
  expect(canBeNamed(view, { ...named[0]!, kind: "guest" })).toBe(false);
  expect(canBeNamed(view, { ...named[0]!, session: { expires: view.now, paused: false } })).toBe(false);
  const { user } = await open(view);
  await user.type(field(), "/work/website");
  expect(within(within(adding()).getByRole("group", { name: "Chats" })).getAllByRole("checkbox")).toHaveLength(named.length);
  await user.click(within(adding()).getByRole("radio", { name: /^Every chat/ }));
  expect(within(adding()).queryByRole("group", { name: "Chats" })).toBeNull();
});

test("who may send is changed with the version that was read", async () => {
  const { user, sent, push } = await open();
  await press(user, `Change who may send: ${game}`, entry(game));
  expect(within(dialog()).getByRole("checkbox", { name: "builder" })).toBeChecked();
  // The same users are no change.
  expect(within(dialog()).getByRole("button", { name: "Save who may send" })).toHaveAttribute("aria-disabled", "true");
  await user.click(within(dialog()).getByRole("checkbox", { name: "reviewer" }));
  await push(view => { get(view, "folder-game").version = 2; });
  expect(dialog()).toHaveTextContent("This changed after you opened it.");
  await press(user, "Save who may send");
  expect(sent.map(body)).toEqual([{ kind: "folder_users", folderId: "folder-game", folderVersion: 1, users: { kind: "named", roles: ["builder", "reviewer"], agents: [] }, policyVersion }]);
});

test("a named chat whose session is over is told of and left out", async () => {
  const view = own();
  get(view, "folder-game").users = { kind: "named", roles: ["builder"], agents: ["iris"] };
  view.agents.find(agent => agent.id === "iris")!.session!.expires = view.now;
  const { user, sent } = await open(view);
  await press(user, `Change who may send: ${game}`, entry(game));
  expect(dialog()).toHaveTextContent("Iris has no working session on this computer now. Saving takes it off this folder.");
  await press(user, "Save who may send");
  expect(sent[0]).toMatchObject({ users: { kind: "named", roles: ["builder"], agents: [] } });
});

test("the secret check goes off with a warning and on without a stale one", async () => {
  const { user, sent, push } = await open();
  await press(user, `Turn the secret check off: ${game}`, entry(game));
  expect(dialog()).toHaveTextContent("Files from this folder are sent without a look for passwords and keys. Folders for keys stay closed. The check still runs where another approved folder of the same chat covers the file and has it on.");
  await press(user, "Turn it off");
  await press(user, "Turn the secret check on: /work/art", entry("/work/art"));
  await push(view => { get(view, "folder-art").version = 9; });
  expect(dialog()).not.toHaveTextContent("This changed after you opened it.");
  await press(user, "Turn it on");
  expect(sent.map(body)).toEqual([{ kind: "folder_secrets", folderId: "folder-game", folderVersion: 1, enabled: false, policyVersion },
    { kind: "folder_secrets", folderId: "folder-art", folderVersion: 3, enabled: true, policyVersion }]);
});

test("the dialog keeps its direction when the check changes elsewhere", async () => {
  const { user, sent, push } = await open();
  await press(user, `Turn the secret check off: ${game}`, entry(game));
  await push(view => { Object.assign(get(view, "folder-game"), { secrets: false, version: 2 }); });
  await press(user, "Turn it off");
  expect(sent[0]).toMatchObject({ enabled: false, folderVersion: 1 });
});

test("removing says that transfers stop, and warns when that takes the check from its files", async () => {
  const { user, sent } = await open();
  await press(user, `Remove: ${game}`, entry(game));
  expect(dialog()).toHaveTextContent("A transfer from it ends, also one that runs, unless another approved folder of that chat holds its files. One that runs stops at its next piece. What the other computer already has stays there as an unfinished part, which is deleted after seven days.The folder and its files stay on the disk.");
  expect(dialog()).not.toHaveTextContent(unchecked);
  await press(user, "Keep as is");
  await press(user, "Remove: /work/art/source", entry("/work/art/source"));
  expect(dialog()).toHaveTextContent("Files in this folder can then go without the check for passwords and keys. Another approved folder around it or in it has that check off:/work/art");
  await press(user, "Remove this folder");
  expect(sent.map(body)).toEqual([{ kind: "folder_remove", folderId: "folder-art-source" }]);
});

test("an entry that left the list under an open dialog leaves nothing to send", async () => {
  const { user, push, answer, sent } = await open();
  answer(async () => ({ status: "denied", code: "stale", message: "Too old." }));
  await press(user, `Turn the secret check off: ${game}`, entry(game));
  await push(view => { view.approvedFolders = view.approvedFolders!.filter(item => item.id !== "folder-game"); });
  await press(user, "Turn it off");
  await press(user, "Review the latest state");
  expect(dialog()).toHaveTextContent("This folder is not in the list of approved folders any more.");
  await press(user, "Turn it off");
  expect(sent).toHaveLength(1);
});

test("the keyboard opens and leaves a dialog and comes back to its button", async () => {
  const { user } = await open();
  const button = within(entry(game)).getByRole("button", { name: `Remove: ${game}` });
  button.focus();
  await user.keyboard("{Enter}");
  expect(dialog()).toContainElement(document.activeElement as HTMLElement);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(button).toHaveFocus());
});

type Users = ApprovedFolder["users"];
const named = (roles: Role[], agents: string[] = []): Users => ({ kind: "named", roles, agents }), every: Users = { kind: "every" };
const pattern = get(own(), "folder-game");
const make = (path: string, secrets: boolean, users: Users = named(["builder"])): ApprovedFolder => ({ ...pattern, id: `${path} ${secrets} ${JSON.stringify(users)}`, path, secrets, users });
const unknown = () => null;

test("which other folders would leave files without the check", () => {
  const inner = make("/w/art/source", true), all = make("/w/art/source", true, every);
  const table: [string, ApprovedFolder, Users | null, ApprovedFolder[], string[]][] = [
    ["around it", inner, null, [make("/w/art", false)], ["/w/art"]],
    ["the same path for others", inner, null, [make("/w/art/source", false, every)], ["/w/art/source"]],
    ["another spelling", inner, null, [make("/W/Art", false)], ["/W/Art"]],
    ["Windows", make("C:\\w\\art\\source", true), null, [make("c:\\w\\art", false)], ["c:\\w\\art"]],
    ["in it", make("/w/art", true), null, [inner, make("/w/art/raw", false)], ["/w/art/raw"]],
    ["a name that only starts alike", inner, null, [make("/w/ar", false)], []],
    ["for another role", inner, null, [make("/w/art", false, named(["reviewer"]))], []],
    ["its own check is off", make("/w/art/source", false), null, [make("/w/art", false)], []],
    // The two cases of the review: another one with the check on, and those who are in no other entry.
    ["one between keeps the check", make("/w/a/b", true), null, [make("/w", false), make("/w/a", true, every)], []],
    ["who is taken off has no other folder", all, named(["builder"]), [make("/w/art", false)], []],
    ["one between for other roles keeps nothing", make("/w/a/b", true), null, [make("/w", false), make("/w/a", true, named(["reviewer"]))], ["/w"]],
    ["one with the check on in it is not enough", make("/w/a", true), null, [make("/w", false), make("/w/a/b", true)], ["/w"]],
    ["who is taken off has it", all, named(["builder"]), [make("/w/art", false, named(["reviewer"]))], ["/w/art"]],
    ["who is only added", inner, named(["builder", "reviewer"]), [make("/w/art", false, every)], []],
    ["who stays by the role", make("/w/art/source", true, named(["builder"], ["iris"])), named(["builder"]), [make("/w/art", false, named([], ["iris"]))], ["/w/art"]]
  ];
  for (const [name, one, after, others, want] of table) expect(losesCheck([one, ...others], one, after, unknown), name).toEqual(want);
  // The role of Iris is known now, and as a builder she stays.
  const [, one, after, others] = table.at(-1)!;
  expect(losesCheck([one, ...others], one, after, () => "builder")).toEqual([]);
  expect(losesCheck([one, ...others], one, after, () => "reviewer")).toEqual(["/w/art"]);
});

test("the warning agrees with the rules of the service for many lists", () => {
  // A fixed row of numbers, so that a failure comes again.
  let seed = 7;
  const pick = (count: number) => { seed = Math.imul(seed ^ seed >>> 15, 2_246_822_519) + 0x9e3779b9 >>> 0; return (seed >>> 8) % count; };
  const paths = ["/w", "/w/a", "/w/A", "/w/a/b", "/w/a/c", "/w/a/b/d", "/w/x"], roles = ["orchestrator", "builder", "reviewer"] as const;
  const role = { iris: "builder", sable: "reviewer" } as const;
  const someone = (): Users => pick(4) === 0 ? every : named(roles.filter(() => pick(3) === 0), (["iris", "sable"] as const).filter(() => pick(4) === 0));
  const chats = [...roles.map(role => ({ session: "other", role })), { session: "iris", role: role.iris }, { session: "sable", role: role.sable }];
  const files = [...paths, "/w/A/b", "/w/A/c", "/w/A/b/d"].map(path => `${path}/file`);
  // What the service would send without the check.
  const free = (all: ApprovedFolder[]) => new Set(chats.flatMap(chat => files.filter(file => all.some(item => lends(item, chat) && holds(item.path, file, "darwin")) &&
    !all.some(item => item.secrets && lends(item, chat) && touches(item.path, file, "darwin"))).map(file => `${chat.session} ${chat.role} ${file}`)));
  let warned = 0, wrong = 0;
  for (let round = 0; round < 4_000; round++) {
    const all = Array.from({ length: 2 + pick(4) }, (_, at) => ({ ...make(paths[pick(paths.length)]!, pick(2) === 0, someone()), id: String(at) }));
    const [one, ...others] = all as [ApprovedFolder, ...ApprovedFolder[]], after = pick(2) ? someone() : null;
    const before = free(all), then = free(after ? [{ ...one, users: after }, ...others] : others);
    // Only files that the entry with the check on covered: what somebody gets anew is no loss.
    const lost = one.secrets && [...then].some(item => !before.has(item) && chats.some(chat => {
      const start = `${chat.session} ${chat.role} `;
      return item.startsWith(start) && lends(one, chat) && touches(one.path, item.slice(start.length), "darwin");
    }));
    const says = losesCheck(all, one, after, id => role[id as keyof typeof role]).length > 0;
    if (says) warned++;
    if (says !== lost) wrong++;
  }
  expect(wrong).toBe(0);
  expect(warned).toBeGreaterThan(200);
});

test("a change of who may send tells what it means for those who lose and get the folder", async () => {
  const { user } = await open();
  const start = `Change who may send: ${source}`, box = (name: string) => within(dialog()).getByRole("checkbox", { name });
  await press(user, start, entry(source));
  await user.click(box("orchestrator"));
  expect(dialog()).not.toHaveTextContent(unchecked);
  expect(dialog()).not.toHaveTextContent("has not started ends");
  expect(dialog()).toHaveTextContent("Whoever you add can then also send files in this folder that you refused to it before.");
  await user.click(box("orchestrator"));
  expect(dialog()).not.toHaveTextContent("Whoever you add");
  await user.click(box("reviewer"));
  expect(dialog()).toHaveTextContent("For someone whom you take off, a transfer from this folder ends, also one that runs, unless another approved folder of that chat holds its files. One that runs stops at its next piece. What the other computer already has stays there as an unfinished part, which is deleted after seven days.");
  expect(dialog()).toHaveTextContent("Someone whom you take off can then send files in this folder without the check for passwords and keys. Another approved folder around it or in it has that check off:/work/art");
  await user.click(within(dialog()).getByRole("radio", { name: /^Every chat/ }));
  expect(dialog()).not.toHaveTextContent(unchecked);
  expect(someoneOnly(named(["builder"]), every, unknown)).toBe(false);
  expect(someoneOnly(every, named(["builder"]), unknown)).toBe(true);
  expect(someoneOnly(named([], ["iris"]), named(["builder"]), unknown)).toBe(true);
  expect(someoneOnly(named([], ["iris"]), named(["builder"]), () => "builder")).toBe(false);
});

test("the warning follows a change of another folder while the dialog is open", async () => {
  const { user, push } = await open();
  await push(view => { get(view, "folder-art").secrets = true; });
  await press(user, `Remove: ${source}`, entry(source));
  expect(dialog()).not.toHaveTextContent(unchecked);
  await push(view => { get(view, "folder-art").secrets = false; });
  expect(dialog()).toHaveTextContent(unchecked);
  await push(view => { get(view, "folder-art").secrets = true; });
  expect(dialog()).not.toHaveTextContent(unchecked);
  await press(user, "Keep as is");
  await press(user, `Change who may send: ${source}`, entry(source));
  await user.click(within(dialog()).getByRole("checkbox", { name: "reviewer" }));
  expect(dialog()).not.toHaveTextContent(unchecked);
  await push(view => { view.approvedFolders!.push({ ...make("/work", false, every), id: "folder-new" }); });
  // The one between has its check on for every chat.
  expect(dialog()).not.toHaveTextContent(unchecked);
  await push(view => { view.approvedFolders = view.approvedFolders!.filter(item => item.id !== "folder-art"); });
  expect(dialog()).toHaveTextContent(unchecked);
  expect(within(dialog()).getByText("/work")).toBeVisible();
});

test("the dialog of a folder with its check off says so for those who are added", async () => {
  const { user } = await open(), off = "The secret check of this folder is off, also for those whom you add.";
  await press(user, "Change who may send: /work/art", entry("/work/art"));
  expect(dialog()).toHaveTextContent(off);
  await press(user, "Keep as is");
  await press(user, `Change who may send: ${source}`, entry(source));
  expect(dialog()).not.toHaveTextContent(off);
});

test("the folder that the dialog showed is the one that is sent, also when a newer look came", async () => {
  const { user, sent, push } = await open(), first = own().folderLook!;
  await user.type(field(), "/work/website");
  await user.click(within(adding()).getByRole("checkbox", { name: "builder" }));
  await press(user, "Approve this folder", adding());
  await push(view => { view.folderLook = { ...first, id: "look-2", path: "/work/elsewhere" }; });
  expect(dialog()).toHaveTextContent("/work/website");
  expect(dialog()).not.toHaveTextContent("/work/elsewhere");
  await press(user, "Approve this folder");
  expect(sent.map(body)).toEqual([{ kind: "folder_add", lookId: first.id, path: "/work/website", users: named(["builder"]), policyVersion }]);
});

test("while one look runs no second one is sent", async () => {
  const { user, sent, answer } = await open();
  let done = (_: Outcome) => {};
  answer(() => new Promise(resolve => { done = resolve; }));
  await user.type(field(), "/work/slow{Enter}{Enter}");
  await press(user, "Looking", adding());
  expect(sent).toHaveLength(1);
  await act(async () => done({ status: "denied", code: "unavailable", message: "Too slow." }));
  await press(user, "Look at the folder", adding());
  expect(sent).toHaveLength(2);
});

test("a refused second look takes the older result and its button away, until a newer one", async () => {
  const { user, answer, push } = await open(), first = own().folderLook!;
  await user.type(field(), "/work/website");
  const button = () => within(adding()).queryByRole("button", { name: "Approve this folder" });
  expect(button()).toBeVisible();
  answer(async () => ({ status: "denied", code: "unavailable", message: "There is no file or folder with this path." }));
  await press(user, "Look at the folder", adding());
  expect(within(adding()).getByText("There is no file or folder with this path.")).toBeVisible();
  expect(button()).toBeNull();
  expect(adding()).not.toHaveTextContent("Nothing is approved yet.");
  await push(view => { view.folderLook = { ...first, id: "look-2", at: view.now }; });
  expect(button()).toBeVisible();
  expect(within(adding()).queryByText("There is no file or folder with this path.")).toBeNull();
});

const end = (id: string) => (view: WorkspaceView) => { view.agents.find(agent => agent.id === id)!.session!.expires = view.now; };
test("a chosen chat whose session ends is taken out, stays out, and both places say so", async () => {
  const { user, sent, push } = await open(), told = "The working session of Iris ended, so it is not chosen any more.";
  await user.type(field(), "/work/website");
  await user.click(within(adding()).getByRole("checkbox", { name: "builder" }));
  await user.click(within(adding()).getByRole("checkbox", { name: "Iris" }));
  await press(user, "Approve this folder", adding());
  expect(dialog()).toHaveTextContent("The role builder and Iris");
  await push(end("iris"));
  expect(dialog()).toHaveTextContent(told);
  expect(dialog()).not.toHaveTextContent("builder and Iris");
  await push(view => { view.agents.find(agent => agent.id === "iris")!.session!.expires = view.now + 9_000_000; });
  expect(dialog()).not.toHaveTextContent("builder and Iris");
  await press(user, "Keep as is");
  expect(adding()).toHaveTextContent(told);
  expect(within(adding()).getByRole("checkbox", { name: "Iris" })).not.toBeChecked();
  await press(user, "Approve this folder", adding());
  await press(user, "Approve this folder");
  expect(sent[0]).toMatchObject({ kind: "folder_add", users: named(["builder"]) });
});

test("without the only chosen chat the open dialog has nothing to send", async () => {
  const { user, sent, push } = await open();
  await user.type(field(), "/work/website");
  await user.click(within(adding()).getByRole("checkbox", { name: "Iris" }));
  await press(user, "Approve this folder", adding());
  await push(end("iris"));
  expect(dialog()).toHaveTextContent("Nobody is chosen");
  await press(user, "Approve this folder");
  expect(sent).toEqual([]);
});

test("a chat that is chosen in a change and ends is taken out too", async () => {
  const { user, sent, push } = await open();
  await press(user, `Change who may send: ${game}`, entry(game));
  await user.click(within(dialog()).getByRole("checkbox", { name: "Iris" }));
  await user.click(within(dialog()).getByRole("checkbox", { name: "reviewer" }));
  await push(end("iris"));
  expect(dialog()).toHaveTextContent("The working session of Iris ended, so it is not chosen any more.");
  await press(user, "Save who may send");
  expect(sent[0]).toMatchObject({ users: named(["builder", "reviewer"]) });
});

test("a path with characters that hide or turn text is found by what was typed, and shown with their numbers", async () => {
  const view = own(), typed = "/work/a\u202egnp";
  view.folderLook = { ...view.folderLook!, given: "/work/a\\u{202e}gnp", path: "/work/plain  name", closed: ["x\\u{200b}/.ssh"] };
  expect(lookFor(view, typed)?.path).toBe("/work/plain  name");
  const { user } = await open(view);
  await user.click(field());
  await user.paste(typed);
  expect(adding()).toHaveTextContent("The path that you typed leads here.");
  expect(adding().querySelector(".fi-found")!.textContent).not.toMatch(/[\u202e\u200b]/);
  expect(within(adding()).getByText("x\\u{200b}/.ssh").tagName).toBe("BDI");
  // Two spaces stay two.
  expect(within(adding()).getByText((_, item) => item?.textContent === "/work/plain  name" && item.tagName === "BDI")).toHaveClass("path");
});

test("a held key, or two presses, neither removes a folder nor changes who may send", async () => {
  const { user, sent } = await open();
  for (const name of [`Remove: ${game}`, `Change who may send: ${game}`, `Turn the secret check off: ${game}`]) {
    const button = within(entry(game)).getByRole("button", { name });
    button.focus();
    await user.keyboard("{Enter}");
    expect(within(dialog()).getByRole("button", { name: "Keep as is" })).toHaveFocus();
    expect(fireEvent.keyDown(document.activeElement!, { key: "Enter", repeat: true })).toBe(false);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(button).toHaveFocus());
  }
  await press(user, `Change who may send: ${game}`, entry(game));
  const box = within(dialog()).getByRole("checkbox", { name: "reviewer" });
  await user.click(box);
  await user.keyboard("{Enter}");
  expect(dialog()).toBeVisible();
  expect(sent).toEqual([]);
});

test.each(["A", "B", "C", "D"])("design %s: below the approved folders stands where the guide to two outside programs is, and nothing to press", async design => {
  const view = own(), { sent, user } = await open(view, design);
  const pointer = screen.getByRole("region", { name: "Moving files without a chat" });
  expect(pointer.textContent).toBe("Moving files without a chatChats can send files between two computers of yours. Nobody has tried that between two real computers yet. " +
    "If you want no chat in between, two other programs can move files: Syncthing and Magic Wormhole. The guide is in your checkout of AgentRelay: docs/guides/file-transfer-tools.md" +
    "None of AgentRelay's rules apply to these programs: there are no approved folders, nobody asks you before a file leaves, and nothing is recorded.");
  expect(pointer.querySelectorAll("a, button, input, select, textarea, summary, form, iframe, img, [role=button], [role=link], [tabindex], [onclick]")).toHaveLength(0);
  expect(screen.getByRole("region", { name: "Approved folders" }).compareDocumentPosition(pointer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const { hash } = location;
  for (const part of [pointer, ...pointer.querySelectorAll("*")]) await user.click(part);
  expect(sent).toEqual([]);
  expect(location.hash).toBe(hash);
});

test("the pointer is there also when the service sends no files", async () => {
  await open(fixture("Normal day"));
  expect(screen.getByRole("region", { name: "Moving files without a chat" })).toBeVisible();
});

test("the words for who may send", () => {
  const text = (roles: ("builder" | "reviewer" | "orchestrator")[], agents: string[]) => usersText({ kind: "named", roles, agents }, id => id.toUpperCase());
  expect([text(["builder"], []), text(["builder", "reviewer", "orchestrator"], []), text([], ["a", "b"]), text(["builder"], ["a"])]).toEqual(
    ["The role builder", "The roles builder, reviewer and orchestrator", "A and B", "The role builder and A"]);
  expect(sameUsers({ kind: "every" }, { kind: "named", roles: [], agents: [] })).toBe(false);
  expect(sameUsers({ kind: "named", roles: ["builder", "reviewer"], agents: [] }, { kind: "named", roles: ["reviewer", "builder"], agents: [] })).toBe(true);
});

test("the preview refuses what the service refuses: a missing folder, an old look and a full list", () => {
  const start = () => { const state = structuredClone(seed("Your own computers")); return { state, look: state.view.folderLook! }; };
  const users = named(["reviewer"]);
  const { state, look } = start();
  expect(() => lookAtFolder(state, { kind: "folder_look", path: "/elsewhere/art" })).toThrow("There is no file or folder with this path.");
  state.view.now = look.at + lookHolds + 1;
  const add = (to: typeof state) => addFolder(to, { kind: "folder_add", lookId: look.id, path: look.path, users, policyVersion: to.view.policyVersion });
  expect(() => add(state)).toThrow("This look at the folder is too old. Look at the folder again.");
  state.view.now--;
  add(state);
  expect(state.view.approvedFolders).toHaveLength(6);
  const full = start().state;
  full.view.approvedFolders!.push(...Array.from({ length: 40 }, (_, at) => ({ ...make(`/work/${"long-name-".repeat(60)}${at}`, true), id: `filler-${at}` })));
  expect(() => add(full)).toThrow("The list of approved folders is full. Remove one first.");
  expect(() => setFolderUsers(full, { kind: "folder_users", folderId: "folder-game", folderVersion: 1, users, policyVersion: full.view.policyVersion })).toThrow("is full");
});

test("with the preview engine a folder is looked at, approved, changed and removed", async () => {
  location.hash = "#/B/files";
  const source = previewSource("Your own computers");
  sources.push(source);
  render(<App source={source} />);
  const user = userEvent.setup();
  await screen.findByRole("heading", { name: "Files", level: 1 });
  await user.type(field(), "/work/new-pictures");
  await press(user, "Look at the folder", adding());
  await user.click(await within(adding()).findByRole("checkbox", { name: "builder" }));
  await press(user, "Approve this folder", adding());
  await press(user, "Approve this folder");
  await waitFor(() => expect(entry("/work/new-pictures")).toHaveTextContent("The role builder"));
  // The button that opened the dialog went with the form.
  await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
  await press(user, "Remove: /work/new-pictures", entry("/work/new-pictures"));
  await press(user, "Remove this folder");
  await waitFor(() => expect(screen.queryByRole("heading", { name: "/work/new-pictures" })).toBeNull());
  expect(screen.getByRole("main")).toHaveFocus();
});

test("a .git folder is told apart from what stays closed, in the look and in the dialog", async () => {
  const view = own();
  Object.assign(view.folderLook!, { closed: [".git", "lib/.GIT", "deploy/.ssh", "a.git"], moreClosed: 0 });
  const { user, push } = await open(view);
  await user.type(field(), "/work/website");
  const rows = (root: HTMLElement) => Object.fromEntries([...root.querySelectorAll(".facts > div")].map(row => [row.querySelector("dt")!.textContent, row.querySelector("dd")!]));
  const paths = (root?: HTMLElement) => [...root?.querySelectorAll("li") ?? []].map(item => item.textContent);
  await user.click(within(adding()).getByRole("checkbox", { name: "reviewer" }));
  await user.click(within(adding()).getByRole("button", { name: "Approve this folder" }));
  for (const root of [document.querySelector<HTMLElement>(".fi-found")!, dialog()]) {
    expect(paths(rows(root)["Goes along"])).toEqual([".git", "lib/.GIT"]);
    expect(paths(rows(root)["Stays closed"])).toEqual(["deploy/.ssh", "a.git"]);
    expect(rows(root)["Goes along"]).toHaveTextContent("It goes along when the folder around it is sent, and what is in it is not counted above. If it is a file or a link, it is left out.");
  }
  await user.keyboard("{Escape}");
  await push(next => { next.folderLook!.closed = [".git"]; });
  expect(rows(adding())["Stays closed"]).toHaveTextContent("Nothing that AgentRelay found");
  // Those that are only counted can be of both kinds.
  await push(next => { next.folderLook!.moreClosed = 3; });
  expect(rows(adding())["Stays closed"]).toHaveTextContent("3 more, not named here. A .git folder among them goes along all the same.");
  await push(next => { Object.assign(next.folderLook!, { closed: [], moreClosed: 0 }); });
  expect(rows(adding())["Goes along"]).toBeUndefined();
});

test("a folder that is not known to work can be looked at again, once for two presses", async () => {
  const { user, sent, answer } = await open();
  answer(() => new Promise(() => {}));
  expect(within(entry(game)).queryByRole("button", { name: /^Look again/ })).toBeNull();
  await user.dblClick(within(entry("/work/usb-notes")).getByRole("button", { name: "Look again: /work/usb-notes" }));
  expect(sent.map(body)).toEqual([{ kind: "folder_check", folderId: "folder-notes" }]);
});
