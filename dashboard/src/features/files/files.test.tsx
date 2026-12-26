import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { type ApprovedFolder, type Connection, type Intent, type IntentBody, type Outcome, type WorkspaceSource, type WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { previewSource } from "../../preview/source";
import { App } from "../../shell/app";
import { canBeNamed, lookFor, lookHolds, losesCheck, sameUsers, takenOff, usersText } from "./model";

const sources: { close: () => void }[] = [];
afterEach(() => { cleanup(); for (const source of sources.splice(0)) source.close(); });

const own = () => fixture("Your own computers");
const get = (view: WorkspaceView, id: string) => view.approvedFolders!.find(item => item.id === id)!;
const game = "/work/example-game";

// A source that the test drives, so each answer and each change comes when the test says so.
async function open(view = own()) {
  location.hash = "#/A/files";
  const views = new Set<(view: WorkspaceView) => void>();
  const sent: Intent[] = [];
  let now = view, reply: (intent: Intent) => Promise<Outcome> = async () => ({ status: "confirmed", version: now.version, summary: "Done." } as Outcome);
  const source: WorkspaceSource = {
    snapshot: async () => now,
    subscribe: call => { views.add(call); return () => { views.delete(call); }; },
    watchConnection: (call: (line: Connection) => void) => { call({ state: "online" }); return () => {}; },
    submit: intent => { sent.push(intent); return reply(intent); },
    history: async () => ({ entries: [], next: null }), close: () => {}
  };
  sources.push(source);
  render(<App source={source} />);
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
  expect(entry("/work/old-maps")).toHaveTextContent("This path leads to another folder now, so nothing is sent from it. Remove it and add the right one.");
  expect(entry("/work/usb-notes")).toHaveTextContent("This folder is missing or cannot be read. Nothing is sent from it.");
  expect(entry("/work/usb-notes")).toHaveTextContent("Iris");
  expect(entry(game)).not.toHaveTextContent(/nothing is sent/i);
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
  for (const text of ["/work/website", "The role reviewer", "without asking you. Tier A still asks.", "stops its whole transfer"]) expect(dialog()).toHaveTextContent(text);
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
  expect(dialog()).toHaveTextContent("Removing it stops its transfers. The folder and its files stay on the disk.");
  expect(dialog()).not.toHaveTextContent("without the check");
  await press(user, "Keep as is");
  await press(user, "Remove: /work/art/source", entry("/work/art/source"));
  expect(dialog()).toHaveTextContent("Its files can then go without the check, because the folder around it has the check off.");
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

test("which other folders would leave files without the check", () => {
  const base = get(own(), "folder-game"), role = (...roles: ("builder" | "reviewer")[]) => ({ kind: "named" as const, roles, agents: [] as string[] });
  const make = (path: string, secrets: boolean, users: ApprovedFolder["users"] = role("builder")): ApprovedFolder => ({ ...base, id: `${path} ${secrets}`, path, secrets, users });
  const lost = (one: ApprovedFolder, ...others: ApprovedFolder[]) => losesCheck([one, ...others], one);
  const none = { around: false, inside: [] };
  const inner = make("/w/art/source", true);
  expect(lost(inner, make("/w/art", false))).toEqual({ around: true, inside: [] });
  // The same path for others, another spelling, and Windows.
  expect(lost(inner, make("/w/art/source", false))).toMatchObject({ around: true });
  expect(lost(inner, make("/W/Art", false))).toMatchObject({ around: true });
  expect(lost(make("C:\\w\\art\\source", true), make("C:\\w\\art", false))).toMatchObject({ around: true });
  expect(lost(make("/w/art", true), inner, make("/w/art/raw", false))).toEqual({ around: false, inside: ["/w/art/raw"] });
  expect(lost(inner, make("/w/ar", false), make("/w/art", true), make("/w/art", false, role("reviewer")))).toEqual(none);
  expect(lost(make("/w/art/source", false), make("/w/art", false))).toEqual(none);
  // Whether a named chat has the role is not looked at, so it warns.
  expect(lost(inner, make("/w/art", false, { kind: "named", roles: [], agents: ["iris"] }))).toMatchObject({ around: true });
});

test("a change of who may send warns only for those whom it takes off", async () => {
  const { user } = await open();
  const warning = "Whoever you take off can then send its files without the check, because the folder around it has the check off.";
  await press(user, "Change who may send: /work/art/source", entry("/work/art/source"));
  await user.click(within(dialog()).getByRole("checkbox", { name: "orchestrator" }));
  expect(dialog()).not.toHaveTextContent("without the check");
  await user.click(within(dialog()).getByRole("checkbox", { name: "reviewer" }));
  expect(dialog()).toHaveTextContent(warning);
  await user.click(within(dialog()).getByRole("radio", { name: /^Every chat/ }));
  expect(dialog()).not.toHaveTextContent("without the check");
  const named = (roles: ("builder" | "reviewer")[], agents: string[] = []) => ({ kind: "named" as const, roles, agents }), every = { kind: "every" as const };
  expect(takenOff(named(["builder"]), every)).toBeNull();
  expect(takenOff(every, named(["builder"]))).toEqual(every);
  expect(takenOff(named(["builder"], ["iris"]), named(["builder", "reviewer"]))).toEqual(named([], ["iris"]));
  expect(takenOff(named(["builder"]), named(["builder", "reviewer"]))).toBeNull();
});

test("the words for who may send", () => {
  const text = (roles: ("builder" | "reviewer" | "orchestrator")[], agents: string[]) => usersText({ kind: "named", roles, agents }, id => id.toUpperCase());
  expect([text(["builder"], []), text(["builder", "reviewer", "orchestrator"], []), text([], ["a", "b"]), text(["builder"], ["a"])]).toEqual(
    ["The role builder", "The roles builder, reviewer and orchestrator", "A and B", "The role builder and A"]);
  expect(sameUsers({ kind: "every" }, { kind: "named", roles: [], agents: [] })).toBe(false);
  expect(sameUsers({ kind: "named", roles: ["builder", "reviewer"], agents: [] }, { kind: "named", roles: ["reviewer", "builder"], agents: [] })).toBe(true);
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
