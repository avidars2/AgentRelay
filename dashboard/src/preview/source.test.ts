import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { scenarios, type Connection, type Intent, type IntentBody, type WorkspaceView } from "../contracts";
import { fixture } from "../fixtures";
import { createPreview, type PreviewSource } from "./index";
import { delays } from "./source";

const forbidden = vi.fn(() => { throw Error("The preview must stay isolated"); });
beforeEach(() => {
  vi.useFakeTimers();
  forbidden.mockClear();
  for (const name of ["fetch", "WebSocket", "XMLHttpRequest", "EventSource", "Worker", "BroadcastChannel", "indexedDB"]) {
    vi.stubGlobal(name, forbidden);
  }
  const storage = new Proxy({}, { get: forbidden, set: forbidden });
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("sessionStorage", storage);
  vi.stubGlobal("navigator", { sendBeacon: forbidden, get credentials() { return forbidden(); } });
  vi.spyOn(Date, "now").mockImplementation(forbidden);
  vi.spyOn(Math, "random").mockImplementation(forbidden);
});
afterEach(() => {
  expect(forbidden).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const intent = (view: WorkspaceView, operationId: string, body: IntentBody): Intent =>
  ({ operationId, expectedVersion: view.version, ...body });
const interrupt = (view: WorkspaceView, id = "demo-1"): IntentBody =>
  ({ kind: "interrupt", taskId: id, taskVersion: view.tasks.find(task => task.id === id)!.version });
const message = (to: string): IntentBody =>
  ({ kind: "message", to: { kind: "agent", id: to }, text: "Hello.", taskId: null, replyTo: null, ackRequested: true });
const demo = (view: WorkspaceView) => view.tasks.find(task => task.id === "demo-1")!;

async function everything(source: PreviewSource) {
  const view = await source.snapshot();
  await source.submit(intent(view, "one", { kind: "freeze", enabled: true, policyVersion: view.policyVersion }));
  await source.submit(intent(view, "two", message("moss")));
  source.setMachineConnected("mobile", false);
  source.setMachineConnected("mobile", true);
  const later = await source.snapshot();
  await source.submit(intent(later, "three", { kind: "freeze", enabled: false, policyVersion: later.policyVersion }));
  await vi.runAllTimersAsync();
  return { view: await source.snapshot(), history: await source.history({ limit: 50 }) };
}

test("the address chooses the scenario", () => {
  expect(createPreview("#/B/tasks/build-failure").scenario).toBe("Build failure");
  expect(createPreview("").scenario).toBe("Normal day");
  expect(createPreview("#/B/tasks/nonsense").scenario).toBe("Normal day");
});

test.each(scenarios)("%s resets to the same view and repeats the same results", async scenario => {
  const source = createPreview("");
  source.load(scenario);
  const start = await source.snapshot();
  const history = await source.history({ limit: 50 });
  expect(start).toEqual(fixture(scenario));
  const first = await everything(source);
  expect(first.view).not.toEqual(start);
  source.reset();
  expect(await source.snapshot()).toEqual(start);
  expect(await source.history({ limit: 50 })).toEqual(history);
  expect(await everything(source)).toEqual(first);
});

test("reset drops waiting effects, planned failures and a stopped service", async () => {
  const source = createPreview("");
  const start = await source.snapshot();
  await source.submit(intent(start, "one", message("moss")));
  expect(vi.getTimerCount()).toBe(1);
  source.failNext("lost_reply");
  source.setService(false);
  source.reset();
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await source.snapshot()).toEqual(start);
  // The receipt is gone too, so the same identity works again.
  expect(await source.submit(intent(start, "one", message("moss")))).toMatchObject({ status: "confirmed", duplicate: false });
});

test("messages move by steps and only accepted changes are published", async () => {
  const source = createPreview("");
  const views: WorkspaceView[] = [];
  const stop = source.subscribe(view => views.push(view));
  const start = await source.snapshot();
  await source.submit(intent(start, "one", message("moss")));
  const state = () => views.at(-1)!.messages.at(-1)!.deliveries[0]!.state;
  expect(state()).toBe("queued");
  await vi.advanceTimersByTimeAsync(delays.message);
  expect(state()).toBe("delivered");
  await vi.advanceTimersByTimeAsync(delays.message);
  expect(state()).toBe("acknowledged");
  expect(views.map(view => view.version)).toEqual([1, 2, 3].map(step => start.version + step));
  await source.submit(intent(start, "two", message("nobody")));
  expect(views).toHaveLength(3);
  views[0]!.tasks.splice(0);
  expect((await source.snapshot()).tasks).not.toHaveLength(0);
  stop();
  await source.submit(intent(start, "three", message("moss")));
  expect(views).toHaveLength(3);
  source.close();
  expect(vi.getTimerCount()).toBe(0);
});

test("a machine that returns brings messages back but no work and no session", async () => {
  const source = createPreview("");
  const before = await source.snapshot();
  source.setMachineConnected("mobile", false);
  const away = await source.snapshot();
  expect(away.agents.find(agent => agent.id === "flint")!.state).toBe("offline");
  expect(demo(away)).toMatchObject({ phase: "uncertain", owner: "flint", activeRevision: 1 });
  await source.submit(intent(away, "one", message("flint")));
  await vi.runAllTimersAsync();
  expect((await source.snapshot()).messages.at(-1)!.deliveries[0]!.state).toBe("queued");
  source.setMachineConnected("mobile", true);
  await vi.runAllTimersAsync();
  const back = await source.snapshot();
  expect(back.messages.at(-1)!.deliveries[0]!.state).toBe("acknowledged");
  expect(demo(back)).toEqual(demo(away));
  expect(back.tasks).toHaveLength(before.tasks.length);
  const sessions = (view: WorkspaceView) => view.agents.map(agent => agent.session);
  expect(sessions(back)).toEqual(sessions(before));
  source.setMachineConnected("studio", false);
  source.setMachineConnected("bench", true);
  expect(await source.snapshot()).toEqual(back);
});

test("a lost answer leaves the effect and a retry finds it", async () => {
  const source = createPreview("");
  const view = await source.snapshot();
  const action = intent(view, "one", interrupt(view));
  source.failNext("lost_reply");
  expect((await source.submit(action)).status).toBe("unknown");
  const after = await source.snapshot();
  expect(demo(after).phase).toBe("uncertain");
  expect(await source.submit(action)).toMatchObject({ status: "confirmed", duplicate: true });
  expect((await source.snapshot()).version).toBe(after.version);
});

test("a change from elsewhere makes the action stale, but never a freeze", async () => {
  const source = createPreview("");
  const view = await source.snapshot();
  source.failNext("version_conflict");
  expect(await source.submit(intent(view, "one", interrupt(view)))).toMatchObject({ status: "denied", code: "stale" });
  const changed = await source.snapshot();
  expect(demo(changed)).toMatchObject({ phase: "running", version: demo(view).version + 1 });
  expect((await source.submit(intent(changed, "two", interrupt(changed)))).status).toBe("confirmed");
  source.failNext("version_conflict");
  expect(await source.submit(intent(changed, "three",
    { kind: "tier", agentId: "moss", tier: "B", confirmed: false, policyVersion: changed.policyVersion }))).toMatchObject({ code: "stale" });
  // Actions that only take authority away go through.
  const protective: IntentBody[] = [
    { kind: "pause", agentId: "moss", paused: true, policyVersion: changed.policyVersion },
    { kind: "revoke", agentId: "moss", policyVersion: changed.policyVersion },
    { kind: "freeze", enabled: true, policyVersion: changed.policyVersion }
  ];
  for (const body of protective) {
    source.failNext("version_conflict");
    expect(await source.submit(intent(changed, body.kind, body))).toMatchObject({ status: "confirmed" });
  }
});

test("the source says which planned failure still waits", async () => {
  const source = createPreview("");
  const view = await source.snapshot();
  expect(source.failure).toBeNull();
  source.failNext("lost_reply");
  expect(source.failure).toBe("lost_reply");
  await source.submit(intent(view, "one", message("moss")));
  expect(source.failure).toBeNull();
  source.failNext("version_conflict");
  await source.submit(intent(view, "two", message("moss")));
  expect(source.failure).toBe("version_conflict");
  await source.submit(intent(view, "three", interrupt(view)));
  expect(source.failure).toBeNull();
  source.failNext("lost_reply");
  source.reset();
  expect(source.failure).toBeNull();
});

test("a long session omits old closed tasks, and reset brings the seed back", async () => {
  const source = createPreview("");
  const start = await source.snapshot();
  const task = { title: "Add bird sounds", instruction: "Add three quiet bird sounds.", work: "edit" as const,
    repository: "example-game", milestone: null, priority: 3 as const, requires: [], resources: [] };
  for (let count = 0; count < 60; count++) {
    await source.submit(intent(await source.snapshot(), `create-${count}`, { kind: "create", task }));
    const added = (await source.snapshot()).tasks.at(-1)!;
    await source.submit(intent(await source.snapshot(), `cancel-${count}`,
      { kind: "cancel", taskId: added.id, taskVersion: added.version }));
  }
  const long = await source.snapshot();
  expect(long.omitted.tasks).toBe(14);
  expect(long.tasks).toHaveLength(start.tasks.length + 60 - 14);
  // Tasks that left the view are no longer followed, so this cannot stumble over them.
  source.setMachineConnected("mobile", false);
  expect((await source.snapshot()).agents.find(agent => agent.id === "flint")!.state).toBe("offline");
  source.reset();
  expect(await source.snapshot()).toEqual(start);
});

test("a planned conflict waits for an action that names a version", async () => {
  const source = createPreview("");
  const view = await source.snapshot();
  source.failNext("version_conflict");
  const sent = intent(view, "one", message("moss"));
  expect((await source.submit(sent)).status).toBe("confirmed");
  expect((await source.submit(sent)).status).toBe("confirmed");
  expect((await source.submit(intent(view, "two",
    { kind: "device", machineId: "bench", action: "trust", fingerprint: "e410-6a7b-03fd" }))).status).toBe("confirmed");
  expect(await source.submit(intent(view, "three", interrupt(view)))).toMatchObject({ code: "stale" });
  const changed = await source.snapshot();
  expect((await source.submit(intent(changed, "four", interrupt(changed)))).status).toBe("confirmed");
});

test("a stopped service confirms nothing and shows the current view on return", async () => {
  const source = createPreview("");
  const connections: Connection[] = [];
  const views: WorkspaceView[] = [];
  source.watchConnection(item => connections.push(item));
  source.subscribe(view => views.push(view));
  expect(connections).toEqual([{ state: "online" }]);
  const view = await source.snapshot();
  await source.submit(intent(view, "zero", message("moss")));
  source.setService(false);
  const count = views.length;
  expect(connections.at(-1)).toMatchObject({ state: "offline" });
  const action = intent(view, "one", interrupt(view));
  expect((await source.submit(action)).status).toBe("unknown");
  source.setMachineConnected("remote", false);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(views).toHaveLength(count);
  await expect(source.history({})).rejects.toThrow("stopped");
  source.setService(true);
  expect(connections.at(-1)).toEqual({ state: "online" });
  expect(views.at(-1)!.machines.find(machine => machine.id === "remote")!.connected).toBe(false);
  expect(demo(views.at(-1)!).phase).toBe("running");
  expect(await source.submit(action)).toMatchObject({ status: "confirmed", duplicate: false });
});

test("history pages are bounded, searchable and stable while new entries arrive", async () => {
  const source = createPreview("");
  const all = (await source.history({ limit: 500 })).entries;
  expect(all).toHaveLength(50);
  const first = await source.history({ limit: 8 });
  expect(first.entries).toEqual(all.slice(0, 8));
  await source.submit(intent(await source.snapshot(), "one", message("moss")));
  const second = await source.history({ limit: 8, cursor: first.next! });
  expect(second.entries).toEqual(all.slice(8, 16));
  const found = await source.history({ search: "SEAM", importantOnly: false, limit: 50 });
  expect(found.entries.length).toBeGreaterThan(3);
  expect(found.next).toBeNull();
  const task = await source.history({ taskId: "demo-1", importantOnly: true });
  expect(task.entries.every(entry => entry.important && entry.taskId === "demo-1")).toBe(true);
  await expect(source.history({ cursor: "missing" })).rejects.toThrow("Search again");
});
