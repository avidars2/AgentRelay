// Where the view "Needs you" stands: in the address, at the start on a phone, and behind a button in the bar.
// All of it only on the page of a remote browser.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Connection, WorkspaceView } from "../contracts";
import { fixture } from "../fixtures";
import { createPreview } from "../preview";
import type { LiveSource } from "../shared/live";
import type { PreviewSource } from "../shared/preview";
import { plainSent } from "../shared/remote-view";
import { App } from "../shell/app";

const user = userEvent.setup();
const sources: PreviewSource[] = [];
const usual = innerWidth;
beforeEach(() => { location.hash = ""; });
afterEach(() => {
  window.innerWidth = usual;
  cleanup();
  for (const source of sources.splice(0)) source.close();
});
const button = (name: string | RegExp, inside: HTMLElement = document.body) => within(inside).getByRole("button", { name });
const main = () => screen.getByRole("main");
async function start(hash: string, query = "?remote") {
  location.hash = hash;
  const source = createPreview(location.hash, query);
  sources.push(source);
  render(<App source={source} />);
  await act(async () => {});
  return source;
}
// jsdom tells of a new address a moment later.
const type = (hash: string) => act(async () => {
  location.hash = hash;
  await new Promise(done => setTimeout(done, 20));
});
// Turning a phone, or pulling at a window.
const turn = (width: number) => act(async () => {
  window.innerWidth = width;
  dispatchEvent(new Event("resize"));
});
const back = () => screen.queryByRole("button", { name: /^Needs you/ });
async function simulate(name: RegExp) {
  await user.click(button("Simulate"));
  await user.click(screen.getByRole("menuitem", { name }));
}

test("a remote browser opens the view by its address, in the design that stands there", async () => {
  await start("#/B/needs-you/overnight");
  expect(main()).toHaveAccessibleName("Needs you");
  expect(main()).toHaveAttribute("id", "content");
  expect(location.hash).toBe("#/B/needs-you/overnight");
  expect(document.title).toMatch(/^Needs you · /);
  const frame = main().closest(".frame")!;
  expect(frame).toHaveAttribute("data-compact", "");
  expect(frame).toHaveAttribute("data-design", "B");
  expect(frame).toHaveClass("theme-b");
  expect(screen.getByRole("link", { name: "Skip to Needs you" })).toHaveAttribute("href", "#content");
});

test("at the machine the address of the view opens the normal page and is written anew", async () => {
  await start("#/C/needs-you/overnight", "");
  expect(main()).toHaveAccessibleName("Overview");
  expect(location.hash).toBe("#/C/overview/overnight");
  expect(main().closest(".frame")).not.toHaveAttribute("data-compact");
  await type("#/C/tasks/overnight");
  expect(main()).toHaveAccessibleName("Tasks");
  await type("#/C/needs-you/overnight");
  expect(main()).toHaveAccessibleName("Overview");
  expect(location.hash).toBe("#/C/overview/overnight");
  // And it is not remembered for later.
  await simulate(/^Show the page of a remote browser/);
  expect(main()).toHaveAccessibleName("Overview");
});

test("typed into a remote browser that is open, the address opens the view and leaves it", async () => {
  await start("#/A/tasks");
  expect(main()).toHaveAccessibleName("Tasks");
  await type("#/A/needs-you");
  expect(main()).toHaveAccessibleName("Needs you");
  await type("#/D/approvals");
  expect(main()).toHaveAccessibleName("Approvals");
});

test("the preview keeps its menu, so somebody gets back to the page at the machine", async () => {
  await start("#/A/needs-you");
  await simulate(/^Show the page at the machine/);
  expect(main()).toHaveAccessibleName("Overview");
  expect(location.hash).toMatch(/^#\/A\/overview/);
});

test("the bar has the connection and “Freeze all”, and leaves the rest to the full pages", async () => {
  await start("#/A/needs-you");
  const bar = document.querySelector<HTMLElement>(".shell-bar")!;
  expect(within(bar).getByRole("status")).toHaveTextContent("Connected");
  expect(button("Freeze all", bar)).toBeVisible();
  expect(within(bar).queryByRole("radio")).toBeNull();
  expect(within(bar).queryByRole("button", { name: /Alerts/ })).toBeNull();
  expect(bar.nextElementSibling).toBe(main());
  await user.click(button("Freeze all", bar));
  await user.click(button("Freeze all", screen.getByRole("dialog")));
  expect(await within(bar).findByRole("button", { name: "Resume work" })).toBeVisible();
  // The flag beside it leads to a page, and so out of the view.
  await user.click(button(/^Frozen\./, bar));
  expect(main()).toHaveAccessibleName("Approvals");
});

test("old data is said at the top of what scrolls, and the state of the connection stays in the bar", async () => {
  const source = await start("#/A/needs-you");
  await act(async () => { source.setService(false); });
  expect(within(main()).getByText("Old data.")).toBeVisible();
  const bar = document.querySelector<HTMLElement>(".shell-bar")!;
  expect(within(bar).getByRole("status")).toHaveTextContent("Service offline");
  expect(button("Freeze all", bar)).toHaveAttribute("aria-disabled", "true");
});

test("the frame has two rows of which only the lower one scrolls, on a phone too", () => {
  const sheet = (name: string) => readFileSync(new URL(`../styles/${name}`, import.meta.url), "utf8");
  expect(sheet("shell.css")).toContain(".frame[data-compact] { overflow: hidden; }");
  expect(sheet("narrow.css")).toContain(".frame[data-compact] { grid-template-rows: auto minmax(0, 1fr); overflow: hidden; }");
  expect(sheet("narrow.css")).toContain(".frame[data-compact] .section { contain: none; }");
});

test("a remote browser with a narrow window starts in the view, and in the design of the address", async () => {
  for (const [width, hash, at] of [[390, "", "#/A/needs-you/"], [768, "#/C", "#/C/needs-you/"], [390, "#/C/", "#/C/needs-you/"], [390, "#/C/no-such-page", "#/C/needs-you/"]] as const) {
    await turn(width);
    await start(hash);
    expect(main(), `${width} ${hash}`).toHaveAccessibleName("Needs you");
    expect(location.hash).toContain(at);
    cleanup();
  }
  await turn(769);
  await start("");
  expect(main()).toHaveAccessibleName("Overview");
});

test("a link wins over the start, whatever page it names", async () => {
  await turn(390);
  for (const [name, title] of [["overview", "Overview"], ["tasks", "Tasks"], ["approvals", "Approvals"], ["settings", "Settings"]]) {
    await start(`#/D/${name}`);
    expect(main(), name).toHaveAccessibleName(title);
    cleanup();
  }
});

test("at the machine nothing leads into the view: no start, no address and no button", async () => {
  await turn(390);
  await start("", "");
  expect(main()).toHaveAccessibleName("Overview");
  expect(back()).toBeNull();
  await type("#/A/needs-you");
  expect(main()).toHaveAccessibleName("Overview");
  expect(back()).toBeNull();
});

test("turning the phone switches nothing, in neither direction", async () => {
  await turn(390);
  await start("");
  await turn(844);
  expect(main()).toHaveAccessibleName("Needs you");
  await turn(390);
  expect(main()).toHaveAccessibleName("Needs you");
  cleanup();
  await turn(844);
  await start("");
  expect(main()).toHaveAccessibleName("Overview");
  expect(back()).toBeNull();
  await turn(390);
  expect(main()).toHaveAccessibleName("Overview");
  expect(back()).not.toBeNull();
  await turn(844);
  expect(back()).toBeNull();
});

test("the button of the bar leads back into the view, and the focus lands there", async () => {
  await turn(390);
  await start("#/B/tasks/overnight");
  const bar = document.querySelector<HTMLElement>(".shell-bar")!;
  expect(bar).toContainElement(back());
  await user.click(back()!);
  expect(main()).toHaveAccessibleName("Needs you");
  expect(main()).toHaveFocus();
  expect(location.hash).toBe("#/B/needs-you/overnight");
  // The view is the place, so nothing leads to it from itself.
  expect(back()).toBeNull();
  await user.click(button(/^Overview/));
  expect(main()).toHaveAccessibleName("Overview");
});

test("the button counts what the view counts, and shows no number for none or for what is not known", async () => {
  await turn(390);
  const { source, tell } = live(), badge = () => back()!.querySelector(".count")?.textContent ?? null;
  const named = () => back()!.getAttribute("aria-label") ?? back()!.textContent;
  location.hash = "#/A/tasks";
  render(<App source={source} />);
  const quiet: WorkspaceView = { chains: { limit: 50, mostLimit: 200, ended: [] }, waitingFromAfar: 0, ...fixture("Completed") };
  const shows = async (view: WorkspaceView) => {
    await tell(view);
    return [named(), badge()];
  };
  await tell(quiet, { state: "online" });
  expect(await shows(fixture("Approvals pending"))).toEqual(["Needs you: Five decisions wait for you", "5"]);
  expect(await shows(quiet)).toEqual(["Needs you: Nothing needs you now.", null]);
  // A message to him does not count.
  const written = structuredClone(quiet);
  written.messages.push({ id: "new", sender: "iris", kind: "message", to: { kind: "agent", id: "operator" }, text: "Look", at: quiet.now, taskId: null, replyTo: null, ackRequested: false, deliveries: [] });
  expect(await shows(written)).toEqual(["Needs you: Nothing needs you now.", null]);
  // Rows are missing, a number is missing, or everything is frozen: nothing is said, and no zero.
  expect(await shows({ ...quiet, omitted: { tasks: 1, messages: 0 } })).toEqual(["Needs you: Older rows are left out.", null]);
  expect(await shows({ ...fixture("Approvals pending"), omitted: { tasks: 0, messages: 4 } })).toEqual(["Needs you: Five decisions wait for you. Older rows are left out.", "5"]);
  const { waitingFromAfar: _, ...unknown } = quiet;
  expect(await shows(unknown)).toEqual(["Needs you", null]);
  expect(await shows({ ...quiet, frozen: true })).toEqual(["Needs you", null]);
  // What it counted is from before.
  await tell(fixture("Overnight"));
  await tell(null, { state: "offline", reason: "No answer." });
  expect(named()).toMatch(/^Needs you: Three things needed you at \d\d:\d\d$/);
  expect(badge()).toBe("3");
  await tell(null, { state: "online" });
  await tell(quiet);
  await tell(null, { state: "offline", reason: "No answer." });
  expect([named(), badge()]).toEqual(["Needs you: Nothing needed you when this page last heard.", null]);
});

// The page of a remote browser as the service has it: signed out, the view goes, and it comes with the next sign-in.
function live() {
  const views = new Set<(view: WorkspaceView) => void>(), connections = new Set<(connection: Connection) => void>();
  let version = 1000;
  const source: LiveSource = {
    remote: true, reconnect() {}, close() {}, signOut: async () => true, snapshot: () => new Promise(() => {}),
    subscribe(call) { views.add(call); return () => { views.delete(call); }; }, watchConnection(call) { connections.add(call); return () => { connections.delete(call); }; },
    submit: async () => ({ status: "unknown", message: "This test has no service." }), history: async () => ({ entries: [], next: null })
  };
  const tell = (view: WorkspaceView | null, connection?: Connection) => act(async () => {
    if (connection) for (const call of connections) call(connection);
    if (view) for (const call of views) call(plainSent.view({ ...view, version: version++ }));
  });
  return { source, tell };
}

test("the time of a proof stands in the view with “End now”, and goes with a press on it", async () => {
  await start("#/A/needs-you/approvals-pending");
  expect(screen.queryByRole("group", { name: "Time of your last proof" })).toBeNull();
  await user.click(button("Approve: Start merge work for “Merge the seam fix”"));
  const confirm = button("Approve", screen.getByRole("dialog"));
  await waitFor(() => expect(confirm).not.toHaveAttribute("aria-disabled", "true"));
  await user.click(confirm);
  const time = await within(main()).findByRole("group", { name: "Time of your last proof" });
  expect(time).toHaveTextContent("No touch for most actions until");
  await user.click(button("End now", time));
  await waitFor(() => expect(screen.queryByRole("group", { name: "Time of your last proof" })).toBeNull());
});

test("the view says first which workspace it is and that it came through the relay, in the words of the full pages", async () => {
  await turn(390);
  const { source, tell } = live(), words = /live through your relay$/;
  render(<App source={source} />);
  await tell({ ...fixture("Approvals pending"), name: "Practice workspace" }, { state: "online" });
  const said = screen.getByText(words);
  expect(said).toHaveTextContent("Practice workspace · live through your relay");
  // Before everything else, also before the line about old data.
  await tell(null, { state: "offline", reason: "No answer." });
  expect(main().firstElementChild).toContainElement(screen.getByText(words));
  expect(main()).toHaveTextContent("Old data.");
  await user.click(button(/^Tasks/));
  expect(screen.getByText(words).textContent).toBe(said.textContent);
  expect(document.querySelector(".shell-bar")).toContainElement(screen.getByText(words));
  cleanup();
  // The preview is no workspace, and its bar says so.
  await start("#/A/needs-you");
  expect(screen.queryByText(words)).toBeNull();
});

test("signing out and in again comes back to where he was, and the start is not asked again", async () => {
  await turn(390);
  const { source, tell } = live(), view = fixture("Normal day");
  render(<App source={source} />);
  const signIn = () => tell(view, { state: "online" }), signOut = () => tell(null, { state: "signed_out", reason: "Signed out." });
  await signIn();
  expect(main()).toHaveAccessibleName("Needs you");
  await signOut();
  expect(screen.queryByRole("main", { name: "Needs you" })).toBeNull();
  await signIn();
  expect(main()).toHaveAccessibleName("Needs you");
  await user.click(button(/^Tasks/));
  await signOut();
  await signIn();
  expect(main()).toHaveAccessibleName("Tasks");
  // In a wide window by then the view stays as well, because the address names it.
  await user.click(back()!);
  await signOut();
  await turn(1200);
  await signIn();
  expect(main()).toHaveAccessibleName("Needs you");
});
