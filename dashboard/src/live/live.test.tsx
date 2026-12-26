import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Connection, Intent, WorkspaceView } from "../contracts";
import { fixture } from "../fixtures";
import { clock } from "../shared/format";
import type { LiveSource } from "../shared/live";
import { App } from "../shell/app";
import { ticking } from "./clock";
import { paths } from "./contracts/wire";
import { fakeHost, type Goodbyes } from "./host.test-support";
import { createViewStore } from "./state";
import { connectWorkspace, openTransport, proofKey } from "./transport";

// The rows come from a fixture, but they arrive over the wire as live ones.
const seeded = (): WorkspaceView => ({ ...fixture("Normal day"), mode: "live", name: "River Studio" });
let host: ReturnType<typeof fakeHost>;
let sources: LiveSource[];
const slowly = { timeout: 4_000 };

beforeEach(() => {
  sessionStorage.clear();
  sources = [];
  host = fakeHost(seeded());
});
afterEach(() => {
  cleanup();
  for (const source of sources) source.close();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

function show(hash = "") {
  history.replaceState(null, "", `/${hash}`);
  const source = connectWorkspace() as LiveSource;
  sources.push(source);
  render(<App source={source} />);
  return { source, user: userEvent.setup() };
}
async function signedIn(section = "overview") {
  sessionStorage.setItem(proofKey, host.session());
  const page = show(`#/A/${section}`);
  await screen.findByText("River Studio · live on this computer");
  return page;
}
// Another tab of the same browser. Session storage is per tab.
function tab() {
  const kept = new Map<string, string>();
  const source = openTransport(ticking(createViewStore()), () => ({
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => { kept.set(key, value); },
    removeItem: (key: string) => { kept.delete(key); }
  }) as unknown as Storage);
  sources.push(source);
  const seen: Connection[] = [];
  source.watchConnection(next => seen.push(next));
  return { source, seen, kept };
}
const banner = () => document.querySelector<HTMLElement>(".shell-bar")!;
const state = () => banner().querySelector(".connection")!;
const freezeAll = () => within(banner()).getByRole("button", { name: /^Freeze all/ });

test("the link signs in, and the workspace opens without anything of the preview", async () => {
  show(host.link());
  expect(location.hash).toBe("");
  expect(screen.getByRole("heading", { name: "Signing in" })).toBeVisible();
  expect(await screen.findByText("River Studio · live on this computer")).toBeVisible();
  expect(state()).toHaveTextContent("Connected");
  expect(screen.queryByText(/synthetic data/i)).toBeNull();
  expect(screen.queryByLabelText("Scenario")).toBeNull();
  for (const name of ["Simulate", "Reset"]) expect(screen.queryByRole("button", { name })).toBeNull();
  expect(document.title).toBe("Overview · River Studio");
  expect(host.requests[0]).toMatchObject({ method: "POST", path: paths.session });
});

test("without a session it asks for a new link from the terminal and shows no workspace", async () => {
  const { user } = show();
  expect(screen.getByRole("heading", { name: "Opening the workspace" })).toBeVisible();
  expect(await screen.findByRole("heading", { name: "Sign in from the terminal" })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent(/Run the dashboard command there again, with --link if the service is still running/);
  expect(banner()).toBeNull();
  expect(host.sockets.size).toBe(0);
  await user.click(screen.getByRole("button", { name: "Check again" }));
  expect(await screen.findByRole("heading", { name: "Opening the workspace" })).toBeVisible();
  expect(await screen.findByRole("heading", { name: "Sign in from the terminal" }, slowly)).toBeVisible();
  // A new link in this same tab signs it in.
  const before = location.href;
  history.replaceState(null, "", `/${host.link()}`);
  act(() => { dispatchEvent(new HashChangeEvent("hashchange", { oldURL: before, newURL: location.href })); });
  expect(await screen.findByText("River Studio · live on this computer")).toBeVisible();
});

test("a used link says so", async () => {
  show("#launch=used");
  expect(await screen.findByRole("heading", { name: "Sign in from the terminal" })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("already used or is too old");
});

test("a change arrives as a delta, and a gap is closed with a fresh view", async () => {
  await signedIn("tasks");
  const [first, second] = host.view().tasks;
  const rename = (id: string, title: string) => ({ tasks: host.view().tasks.map(task => task.id === id ? { ...task, title } : task) });
  act(() => host.change(rename(first!.id, "Paint the lighthouse")));
  expect((await screen.findAllByText("Paint the lighthouse"))[0]).toBeVisible();
  const [socket] = host.sockets;
  expect(socket!.received).toEqual([]);

  host.miss(rename(second!.id, "Mend the harbour wall"));
  act(() => host.change({ name: "River Studio Two" }));
  expect(socket!.received).toEqual([{ type: "resync" }]);
  expect((await screen.findAllByText("Mend the harbour wall"))[0]).toBeVisible();
  expect(screen.getByText("River Studio Two · live on this computer")).toBeVisible();
});

test("a lost connection keeps the old view, marks it as old and holds the actions until it is back", async () => {
  await signedIn("tasks");
  const title = host.view().tasks[0]!.title;
  act(() => host.cut());
  expect(state()).toHaveTextContent("Reconnecting");
  expect(within(banner()).getByText(/The workspace below is as it was at \d\d:\d\d/)).toBeVisible();
  expect(screen.getAllByText(title)[0]).toBeVisible();
  expect(freezeAll()).toHaveAttribute("aria-disabled", "true");
  await waitFor(() => expect(state()).toHaveTextContent("Connected"), slowly);
  expect(screen.queryByText("Old data.")).toBeNull();
  expect(freezeAll()).not.toHaveAttribute("aria-disabled", "true");
});

test("the time of the last view stays while the clock of the page goes on, in every section that says it", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  try {
    await signedIn("tasks");
    const { now } = host.view();
    act(() => host.stop());
    const said = `as it was at ${clock(now)}.`;
    expect(banner()).toHaveTextContent(said);
    act(() => vi.advanceTimersByTime(600_000));
    // The clock did go on, so this is not a frozen view.
    expect(clock(now + 600_000)).not.toBe(clock(now));
    expect(banner()).toHaveTextContent(said);
    // Opened only now, design B still knows it.
    const design = within(screen.getByRole("group", { name: "Design" })).getByRole("radio", { name: /^B/ });
    act(() => design.click());
    act(() => within(screen.getByRole("navigation", { name: "Sections" })).getByRole("button", { name: "Overview" }).click());
    const page = await screen.findByRole("main", { name: "Overview" });
    expect(page).toHaveTextContent(`It shows the workspace ${said}`);
    act(() => vi.advanceTimersByTime(600_000));
    expect(page).toHaveTextContent(`It shows the workspace ${said}`);
    expect(banner()).toHaveTextContent(said);
  } finally {
    vi.useRealTimers();
  }
});

test("after a sleep the page still says when the last view arrived, not when it woke up", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  try {
    await signedIn("tasks");
    const { now } = host.view();
    // The page counts as online the whole time, and no frame comes.
    act(() => vi.advanceTimersByTime(3 * 3_600_000));
    expect(state()).toHaveTextContent("Connected");
    act(() => host.cut());
    expect(banner()).toHaveTextContent(`as it was at ${clock(now)}.`);
    await waitFor(() => expect(state()).toHaveTextContent("Connected"), slowly);
    // A new frame has a new time, also when it changes nothing in the rows.
    act(() => host.change({ now: now + 600_000 }));
    act(() => host.cut());
    expect(banner()).toHaveTextContent(`as it was at ${clock(now + 600_000)}.`);
  } finally {
    vi.useRealTimers();
  }
});

test("how long a task did not change is measured to the last view, not through the outage", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  try {
    const { now, tasks } = host.view();
    host.change({ tasks: tasks.map(task => task.id === "demo-1" ? { ...task, overdue: true, changedAt: now - 3 * 3_600_000 } : task) });
    const { user } = await signedIn("overview");
    const row = () => document.querySelector('[data-task="demo-1"]')!;
    expect(row()).toHaveAccessibleName(/in this state for 3 h,/);
    act(() => vi.advanceTimersByTime(3_600_000));
    expect(row()).toHaveAccessibleName(/in this state for 4 h,/);
    act(() => host.stop());
    act(() => vi.advanceTimersByTime(5 * 3_600_000));
    expect(row()).toHaveAccessibleName(/in this state for 3 h,/);
    await user.click(within(screen.getByRole("navigation", { name: "Sections" })).getByRole("button", { name: "Tasks" }));
    await user.click(screen.getAllByRole("button", { name: new RegExp(`^${tasks.find(task => task.id === "demo-1")!.title}`) })[0]!);
    expect(await screen.findByText("Nothing changed for 3 h.")).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

test("design D chosen during an outage lists what waited when the last view arrived, no less and no more", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  try {
    const { now, agents, machines } = host.view();
    // One session ended just before the view, after everything else in it. Another ends during the outage.
    const ends: Record<string, number> = { flint: now - 30_000, moss: now + 60_000 };
    host.change({
      agents: agents.map(agent => agent.id in ends ? { ...agent, session: { expires: ends[agent.id]!, paused: false } } : agent),
      machines: machines.map(machine => ({ ...machine, lastContact: null }))
    });
    await signedIn();
    act(() => host.stop());
    act(() => vi.advanceTimersByTime(3 * 3_600_000));
    act(() => within(screen.getByRole("group", { name: "Design" })).getByRole<HTMLInputElement>("radio", { name: /^D/ }).click());
    const waits = await screen.findByRole("region", { name: /^Waits for you/ });
    expect(waits).toHaveTextContent("Flint");
    expect(waits).toHaveTextContent(/session/i);
    expect(waits).not.toHaveTextContent("Moss");
    expect(screen.getByRole("main")).toHaveTextContent(`This is the last view that arrived, from`);
  } finally {
    vi.useRealTimers();
  }
});

test("a frame that is too large for one tab leads to a new connection and says why", async () => {
  await signedIn();
  act(() => host.cut(1011));
  expect(state()).toHaveTextContent("could not send its last update, which may be too large");
  expect(screen.getByText("Old data.")).toBeVisible();
  await waitFor(() => expect(state()).toHaveTextContent("Connected"), slowly);
});

test("a stopped service reads as offline and comes back on request without a reload", async () => {
  const { user } = await signedIn();
  act(() => host.stop());
  expect(state()).toHaveTextContent("Service offline");
  expect(screen.getByText("Old data.")).toBeVisible();
  host.start();
  await user.click(within(banner()).getByRole("button", { name: "Try now" }));
  await waitFor(() => expect(state()).toHaveTextContent("Connected"), slowly);
});

test("a service that never answered shows no workspace, only that it is being tried", async () => {
  host.stop();
  sessionStorage.setItem(proofKey, host.session());
  const { user } = show();
  expect(await screen.findByRole("heading", { name: "Reconnecting" })).toBeVisible();
  expect(banner()).toBeNull();
  host.start();
  await user.click(screen.getByRole("button", { name: "Try now" }));
  expect(await screen.findByText("River Studio · live on this computer")).toBeVisible();
});

test("an ended session covers the workspace in every tab", async () => {
  await signedIn("tasks");
  const title = host.view().tasks[0]!.title;
  const other = tab();
  await waitFor(() => expect(other.seen.at(-1)).toEqual({ state: "online" }), slowly);
  act(() => host.expire());
  expect(await screen.findByRole("heading", { name: "Your session has ended" })).toBeVisible();
  expect(screen.queryByText(title)).toBeNull();
  expect(document.title).toBe("Your session has ended · AgentRelay");
  expect(sessionStorage.getItem(proofKey)).toBeNull();
  await waitFor(() => expect(other.seen.at(-1)).toMatchObject({ state: "signed_out", cause: "expired" }));
  expect(other.kept.size).toBe(0);
});

test.each<Goodbyes>(["in order", "others first", "answer first"])(
  "a second tab joins without a link, and signing out ends every tab as signed out, goodbyes %s", async order => {
    const { user } = await signedIn();
    const others = [tab(), tab()];
    for (const other of others) await waitFor(() => expect(other.seen.at(-1)).toEqual({ state: "online" }), slowly);
    expect(host.requests.some(sent => sent.method === "POST" && sent.path === paths.session)).toBe(false);
    host.goodbyes(order);
    // Not even for a moment does the tab that signs out call it an expiry.
    let expiry = false;
    const watch = new MutationObserver(() => { expiry ||= document.body.textContent.includes("Your session has ended"); });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    await user.click(within(banner()).getByRole("button", { name: "Session" }));
    await user.click(screen.getByRole("menuitem", { name: /^Sign out/ }));
    await screen.findByRole("heading", { name: "You are signed out" });
    // Whatever arrives later changes nothing about it.
    await act(() => new Promise(done => setTimeout(done, 120)));
    expect(screen.getByRole("heading", { name: "You are signed out" })).toBeVisible();
    watch.disconnect();
    expect(expiry).toBe(false);
    for (const other of others) {
      expect(other.seen.at(-1)).toMatchObject({ state: "signed_out", cause: "operator" });
      expect(other.kept.size).toBe(0);
    }
    expect(host.sockets.size).toBe(0);
    expect(sessionStorage.getItem(proofKey)).toBeNull();
  });

test("a ninth tab says that too many are open, and gets in once one is closed", async () => {
  sessionStorage.setItem(proofKey, host.session());
  // They get the session from this one, which has no connection of its own yet.
  const keeper = new BroadcastChannel("agentrelay-session");
  keeper.onmessage = ({ data }) => { if (data.type === "ask") keeper.postMessage({ type: "proof", proof: sessionStorage.getItem(proofKey) }); };
  const others = Array.from({ length: 8 }, () => tab());
  for (const other of others) await waitFor(() => expect(other.seen.at(-1)).toEqual({ state: "online" }), slowly);
  keeper.close();
  const { user } = show();
  expect(await screen.findByRole("heading", { name: "Too many open tabs" })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("Close one that you do not need, then choose Try now.");
  expect(document.body).not.toHaveTextContent(/offline|not answering/i);
  others[0]!.source.close();
  await user.click(screen.getByRole("button", { name: "Try now" }));
  expect(await screen.findByText("River Studio · live on this computer")).toBeVisible();
});

test("a sign-out that the service did not confirm says so and keeps the workspace", async () => {
  const { user } = await signedIn();
  const other = tab();
  await waitFor(() => expect(other.seen.at(-1)).toEqual({ state: "online" }), slowly);
  host.loseSignOut();
  await user.click(within(banner()).getByRole("button", { name: "Session" }));
  await user.click(screen.getByRole("menuitem", { name: /^Sign out/ }));
  expect(await within(banner()).findByText("Not signed out. The service did not confirm it.")).toBeVisible();
  expect(state()).toHaveTextContent("Connected");
  expect(sessionStorage.getItem(proofKey)).not.toBeNull();
  expect(other.seen.at(-1)).toEqual({ state: "online" });
  // A later end of the session is an expiry again, not that sign-out.
  act(() => host.expire());
  expect(await screen.findByRole("heading", { name: "Your session has ended" })).toBeVisible();
});

test("signed out, only an action without a known outcome stays readable", async () => {
  const { user } = await signedIn();
  host.onIntent(() => ({ status: "denied", code: "stale", message: "River plans changed." }));
  await user.click(freezeAll());
  const dialog = screen.queryByRole("dialog");
  if (dialog) await user.click(within(dialog).getAllByRole("button", { name: /^Freeze/ }).at(-1)!);
  await screen.findAllByText(/River plans changed/);
  if (screen.queryByRole("dialog")) await user.keyboard("{Escape}");
  act(() => host.expire());
  await screen.findByRole("heading", { name: "Your session has ended" });
  expect(screen.queryByText(/River plans changed/)).toBeNull();
});

test("a lost answer stays unknown through a new sign-in, and the retry is the same operation", async () => {
  const { user } = await signedIn();
  let frozen = 0;
  host.onIntent(() => {
    frozen++;
    host.change({ frozen: true });
    return { status: "confirmed", duplicate: false, version: host.view().version, summary: "Dispatch is frozen." };
  });
  host.loseReply();
  await user.click(freezeAll());
  const dialog = screen.queryByRole("dialog");
  if (dialog) await user.click(within(dialog).getAllByRole("button", { name: /^Freeze/ }).at(-1)!);
  const results = () => screen.getByRole("region", { name: "Results of your actions" });
  await waitFor(() => expect(results()).toHaveTextContent("No answer. It may have happened."));
  if (screen.queryByRole("dialog")) await user.keyboard("{Escape}");

  act(() => host.expire());
  await screen.findByRole("heading", { name: "Your session has ended" });
  // Still there, still unknown, and it cannot be sent while signed out.
  expect(results()).toHaveTextContent("No answer. It may have happened.");
  expect(within(results()).getByRole("button", { name: "Retry same request" })).toHaveAttribute("aria-disabled", "true");

  const before = location.href;
  history.replaceState(null, "", `/${host.link()}`);
  act(() => { dispatchEvent(new HashChangeEvent("hashchange", { oldURL: before, newURL: location.href })); });
  await screen.findByText("River Studio · live on this computer");
  await user.click(within(results()).getByRole("button", { name: "Retry same request" }));
  await waitFor(() => expect(results()).toHaveTextContent("Dispatch is frozen."));
  const sent = host.requests.filter(request => request.path === paths.intents).map(request => request.body as Intent);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(frozen).toBe(1);
});

test("history is searched and paged by the service", async () => {
  host.record(Array.from({ length: 25 }, (_, index) => ({
    id: `h${index}`, at: host.view().now - index * 1_000, actor: "service", category: "task" as const, action: "start",
    summary: index % 2 ? `Lantern ${index}` : `Bridge ${index}`, taskId: null, revision: null, taskVersion: null,
    evidence: null, deliveries: null, important: false
  })));
  const { user } = await signedIn("history");
  const list = await screen.findByRole("list", { name: "Activity, newest first" });
  expect(list.children).toHaveLength(20);
  await user.click(screen.getByRole("button", { name: "Load older activity" }));
  await waitFor(() => expect(screen.getByRole("list", { name: "Activity, newest first" }).children).toHaveLength(25));
  await user.type(screen.getByRole("searchbox", { name: "Search activity" }), "lantern{Enter}");
  await waitFor(() => expect(screen.getByRole("list", { name: "Activity, newest first" }).children).toHaveLength(12));
  expect(screen.queryByText("Bridge 0")).toBeNull();
});

test("the view keeps its own time between frames, and each frame corrects it", () => {
  vi.useFakeTimers();
  try {
    const store = ticking(createViewStore());
    const seen: number[] = [];
    store.subscribe(view => seen.push(view.now));
    store.receive({ type: "snapshot", protocol: 1, now: 1_000, view: { ...seeded(), now: 1_000 } });
    vi.advanceTimersByTime(30_000);
    expect(seen).toEqual([1_000, 16_000, 31_000]);
    vi.advanceTimersByTime(5_000);
    expect(store.current()!.now).toBe(36_000);
    store.receive({ type: "snapshot", protocol: 1, now: 20_000, view: { ...seeded(), now: 20_000 } });
    expect(store.current()!.now).toBe(20_000);
    store.stop();
    vi.advanceTimersByTime(60_000);
    expect(seen).toEqual([1_000, 16_000, 31_000, 20_000]);
  } finally {
    vi.useRealTimers();
  }
});

test("a service that does not report remote access is asked nothing about it", async () => {
  // As the shipped program does it. The source has the way to ask.
  const { remoteView: _, remoteMinutes: __, ...shipped } = seeded();
  host = fakeHost(shipped);
  const { source, user } = await signedIn("settings");
  expect(source.remoteAccess).toBeTypeOf("function");
  expect(screen.getByRole("region", { name: "Remote access" })).toHaveTextContent("Not part of this version yet.");
  await user.click(screen.getAllByRole("button", { name: /^Overview/ })[0]!);
  expect(host.requests.filter(sent => sent.path === paths.remote)).toEqual([]);
  // With the report it asks, so the line above does hold something.
  await act(async () => host.change({ remoteView: { stricter: false } }));
  await waitFor(() => expect(host.requests.some(sent => sent.path === paths.remote)).toBe(true), slowly);
});
