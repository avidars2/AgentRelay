import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Connection, Intent, Outcome, WorkspaceView } from "../contracts";
import { fixture } from "../fixtures";
import { fromBefore } from "../shared/actions";
import type { LiveSource } from "../shared/live";
import { openRemote } from "../live/remote/source";
import { App } from "./app";

// An action without an answer has to outlive the view, because only the same operation can be
// retried safely. Everything else of the view goes when a remote browser is signed out.

const seeded = (): WorkspaceView => ({ ...fixture("Normal day"), mode: "live", name: "River Studio" });
type Cause = Extract<Connection, { state: "signed_out" }>["cause"];

function remote({ here = true }: { here?: boolean } = {}) {
  let view: WorkspaceView | null = seeded();
  let connection: Connection = { state: "online" };
  const views = new Set<(view: WorkspaceView) => void>();
  const watchers = new Set<(connection: Connection) => void>();
  const sent: Intent[] = [];
  const open: ((outcome: Outcome) => void)[] = [];
  const connect = (next: Connection) => { connection = next; watchers.forEach(call => call(next)); };
  const source: LiveSource = {
    ...(here ? { remote: true as const } : {}),
    snapshot: () => view ? Promise.resolve(view) : new Promise(() => {}),
    subscribe(call) { views.add(call); return () => { views.delete(call); }; },
    watchConnection(call) { watchers.add(call); call(connection); return () => { watchers.delete(call); }; },
    submit(intent) { sent.push(intent); return new Promise(done => open.push(done)); },
    history: async () => ({ entries: [], next: null }),
    signOut: async () => false, reconnect: vi.fn(), close() {}
  };
  return {
    source, sent,
    answer: (outcome: Outcome) => act(async () => { open.shift()!(outcome); }),
    end: (cause: Cause) => act(() => { view = null; connect({ state: "signed_out", cause, reason: "Prove that it is you to go on." }); }),
    push: () => act(() => { views.forEach(call => call(seeded())); }),
    signIn: (next = seeded()) => act(() => { view = next; connect({ state: "online" }); views.forEach(call => call(next)); })
  };
}
type World = ReturnType<typeof remote>;

beforeEach(() => { location.hash = ""; });
afterEach(cleanup);

const lost: Outcome = { status: "unknown", message: "River Studio did not answer about Willow." };
const results = () => screen.getByRole("region", { name: "Results of your actions" });
async function show(world = remote(), hash = "#/A/overview") {
  location.hash = hash;
  render(<App source={world.source} />);
  await screen.findByText(/^River Studio · live/);
  return { world, user: userEvent.setup() };
}
// Presses the button in the bar, and the one in its dialog.
async function freeze(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(document.querySelector<HTMLElement>(".shell-bar")!).getByRole("button", { name: /^Freeze all/ }));
  await user.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: /^Freeze/ }).at(-1)!);
}
// Everything that the page holds, also what only a screen reader or a tooltip would tell.
const whole = () => document.title + document.documentElement.outerHTML;
const names = () => {
  const view = seeded();
  return [view.name, ...view.agents.map(item => item.name), ...view.tasks.map(item => item.title), ...view.machines.map(item => item.name)];
};

test.each<Cause>(["locked", "expired", "operator"])(
  "signed out as %s, a remote page names nothing, and the same action is retried after the sign-in", async cause => {
    const { world, user } = await show();
    expect(names().filter(name => whole().includes(name)).length).toBeGreaterThan(3);
    await freeze(user);
    await world.answer(lost);
    await user.keyboard("{Escape}");
    world.end(cause);

    expect(names().filter(name => whole().includes(name))).toEqual([]);
    expect(whole()).not.toMatch(/Willow|Freeze all/);
    expect(results()).toHaveTextContent(/^No answer\. It may have happened\. ?This is about one action\. Sign in to see more and to retry\.$/);
    // No retry, and nobody else can take the way to retry away.
    expect(within(results()).queryAllByRole("button")).toEqual([]);
    expect(world.sent).toHaveLength(1);

    world.signIn();
    expect(await screen.findByText(/^River Studio · live/)).toBeVisible();
    await user.click(within(results()).getByRole("button", { name: "Retry same request" }));
    expect(world.sent).toHaveLength(2);
    expect(world.sent[1]).toEqual(world.sent[0]);
    await world.answer({ status: "confirmed", duplicate: true, version: 2, summary: "All work is frozen." });
    expect(results()).toHaveTextContent("All work is frozen.");
    expect(results()).not.toHaveTextContent("It may have happened.");
  });

test("an answer that is lost only after the lock is kept too, and counted with the others", async () => {
  const { world, user } = await show();
  await freeze(user);
  await world.answer(lost);
  await user.keyboard("{Escape}");
  await freeze(user);
  // The dialog is still open and waits.
  world.end("locked");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.body).not.toHaveAttribute("data-scroll-locked");
  expect(results()).toHaveTextContent("This is about one action.");
  expect(results()).toHaveTextContent("One action still waits for an answer.");
  await world.answer(lost);
  expect(results()).toHaveTextContent("This is about 2 actions.");
  expect(whole()).not.toContain("Willow");
  world.signIn();
  await waitFor(() => expect(within(results()).getAllByRole("button", { name: "Retry same request" })).toHaveLength(2));
});

test("an action that is confirmed only after the lock is told after the sign-in, not before", async () => {
  const { world, user } = await show();
  await freeze(user);
  world.end("locked");
  await world.answer({ status: "confirmed", duplicate: false, version: 2, summary: "River Studio is frozen." });
  expect(whole()).not.toContain("River Studio");
  expect(results()).toBeEmptyDOMElement();
  world.signIn();
  await waitFor(() => expect(results()).toHaveTextContent("River Studio is frozen."));
});

test("a refusal from before the lock does not come back", async () => {
  const { world, user } = await show();
  await freeze(user);
  await world.answer({ status: "denied", code: "stale", message: "Willow changed." });
  await user.keyboard("{Escape}");
  expect(results()).toHaveTextContent("Willow changed.");
  world.end("locked");
  expect(whole()).not.toContain("Willow");
  world.signIn();
  await screen.findByText(/^River Studio · live/);
  expect(results()).toBeEmptyDOMElement();
});

test.each<[Cause, string]>([["removed", "This browser was removed"], ["revoked", "Remote access is revoked"]])(
  "after %s nothing is kept for a retry, and the page says what it dropped", async (cause, title) => {
    for (const answered of [true, false]) {
      const { world, user } = await show();
      await freeze(user);
      if (answered) await world.answer(lost);
      world.end(cause);
      expect(screen.getByRole("heading", { name: title })).toBeVisible();
      expect(names().filter(name => whole().includes(name))).toEqual([]);
      expect(results()).toBeEmptyDOMElement();
      expect(screen.getByRole("alert")).toHaveTextContent("Texts that you had not sent are gone.");
      expect(screen.getByRole("alert")).toHaveTextContent("An action that you sent had no answer. It may have happened.");
      // A late answer belongs to what is gone.
      if (!answered) await world.answer(lost);
      expect(results()).toBeEmptyDOMElement();
      world.signIn();
      await screen.findByText(/^River Studio · live/);
      expect(results()).toBeEmptyDOMElement();
      cleanup();
    }
  });

test("a removal after a lock still says that an action had no answer", async () => {
  const { world, user } = await show();
  await freeze(user);
  await world.answer(lost);
  world.end("locked");
  expect(screen.getByRole("alert")).not.toHaveTextContent("An action that you sent had no answer.");
  world.end("removed");
  expect(screen.getByRole("alert")).toHaveTextContent("An action that you sent had no answer.");
  expect(results()).toBeEmptyDOMElement();
});

test("without anything to lose the page does not say that something is gone", async () => {
  const world = remote();
  world.end("locked");
  render(<App source={world.source} />);
  expect(await screen.findByRole("heading", { name: "Your sign-in has ended" })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent(/^Prove that it is you to go on\.$/);
  // Nobody can open a link from a terminal here.
  expect(document.body).not.toHaveTextContent(/terminal/);
});

test("a text that was not sent goes with the view in a remote browser, and stays at the machine", async () => {
  for (const here of [true, false]) {
    const { world, user } = await show(remote({ here }), "#/A/messages");
    const field = () => screen.getAllByRole("textbox").find(item => item.tagName === "TEXTAREA")!;
    await user.type(field(), "Heron plan");
    world.end("expired");
    expect(whole()).not.toContain("Heron plan");
    world.signIn();
    await screen.findByText(/^River Studio · live/);
    expect(field()).toHaveValue(here ? "" : "Heron plan");
    cleanup();
  }
});

test("another workspace gets nothing of what was sent in this one", async () => {
  const { world, user } = await show();
  await freeze(user);
  await world.answer(lost);
  world.end("locked");
  world.signIn({ ...seeded(), id: "other", name: "Lake Studio" });
  await screen.findByText(/^Lake Studio · live/);
  expect(results()).toBeEmptyDOMElement();
});

test("a snapshot that was on its way does not bring the view back after a goodbye", async () => {
  const world = remote();
  let give!: (view: WorkspaceView) => void;
  world.source.snapshot = () => new Promise(done => { give = done; });
  render(<App source={world.source} />);
  world.end("locked");
  await act(async () => give(seeded()));
  expect(screen.getByRole("heading", { name: "Your sign-in has ended" })).toBeVisible();
  expect(whole()).not.toContain("River Studio");
});

test("the source of a relay page says that it is remote", () => {
  const source = openRemote({ current: () => null, subscribe: () => () => {}, clear() {}, receive: () => "ok" }, undefined, { onWake: () => () => {} });
  expect(source.remote).toBe(true);
  source.close();
});

test("while locked an awaited action is told before its answer is lost, and a retry is not counted twice", async () => {
  const { world, user } = await show();
  await freeze(user);
  world.end("locked");
  expect(results()).toHaveTextContent(/^No answer yet\. ?One action still waits for an answer\. It may have happened\.$/);
  await world.answer(lost);
  expect(results()).toHaveTextContent(/^No answer\. It may have happened\. ?This is about one action\. Sign in to see more and to retry\.$/);
  world.signIn();
  await user.click(within(results()).getByRole("button", { name: "Retry same request" }));
  world.end("locked");
  expect(results()).toHaveTextContent("This is about one action.");
  expect(results()).not.toHaveTextContent("still waits");
});

test("after the sign-in nothing of the service's text about an action from before is shown", async () => {
  for (const late of [false, true]) {
    const { world, user } = await show();
    await freeze(user);
    if (!late) await world.answer(lost);
    world.end("locked");
    if (late) await world.answer(lost);
    world.signIn();
    await waitFor(() => expect(results()).toHaveTextContent(fromBefore));
    expect(results()).not.toHaveTextContent("did not answer about Willow");
    // What the retry says is of now.
    await user.click(within(results()).getByRole("button", { name: "Retry same request" }));
    await world.answer({ status: "unknown", message: "Still open." });
    expect(results()).toHaveTextContent("Still open.");
    cleanup();
  }
});

// The review's trial: the source pushes a view and says nothing about the connection.
test.each<Cause>(["locked", "removed", "revoked", "expired", "operator", "changed"])("after %s a pushed view opens nothing until the connection says something else", async cause => {
  const { world } = await show();
  world.end(cause);
  const title = screen.getByRole("heading", { level: 1 }).textContent!;
  world.push();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(title);
  expect(names().filter(name => whole().includes(name))).toEqual([]);
  world.signIn();
  expect(await screen.findByText(/^River Studio · live/)).toBeVisible();
});
