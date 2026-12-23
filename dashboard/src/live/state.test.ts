import { expect, test, vi } from "vitest";
import type { WorkspaceView } from "../contracts";
import { diff, type ServerFrame } from "./contracts/wire";
import { createViewStore } from "./state";

const base = {
  id: "w", name: "Studio", version: 1, policyVersion: 1, mode: "live", now: 100, frozen: false,
  machines: [], clients: [], agents: [], tasks: [{ id: "a", version: 1 }], approvals: [], messages: [],
  omitted: { tasks: 0, messages: 0 }, routes: [], capabilities: {}
} as unknown as WorkspaceView;
const change = (from: WorkspaceView, fields: object) =>
  ({ ...from, version: from.version + 1, ...fields }) as unknown as WorkspaceView;
const second = change(base, { frozen: true });
const third = change(second, { tasks: [{ id: "a", version: 2 }, { id: "b", version: 1 }] });
const fourth = change(third, { frozen: false });

const snapshot = (view: WorkspaceView, now = view.now): ServerFrame => ({ type: "snapshot", protocol: 1, now, view });
const delta = (before: WorkspaceView, after: WorkspaceView, now = 100): ServerFrame =>
  ({ type: "delta", now, delta: diff(before, after) });

test("a snapshot and the deltas after it, in order, give the service's view", () => {
  const store = createViewStore();
  const seen = vi.fn();
  const stop = store.subscribe(seen);
  expect(store.current()).toBeNull();
  expect(store.receive(snapshot(base, 150))).toBe("ok");
  // The frame carries the service clock at sending. The cached view does not.
  expect(store.current()).toEqual({ ...base, now: 150 });
  expect(store.receive(delta(base, second, 200))).toBe("ok");
  expect(store.receive(delta(second, third, 300))).toBe("ok");
  expect(store.current()).toEqual({ ...third, now: 300 });
  expect(seen.mock.calls.map(([view]) => [view.version, view.now])).toEqual([[1, 150], [2, 200], [3, 300]]);
  stop();
  expect(store.receive(delta(third, fourth))).toBe("ok");
  expect(seen).toHaveBeenCalledTimes(3);
  // The frames are never changed.
  expect(base.version).toBe(1);
  expect(base.tasks).toHaveLength(1);
});

test("a missed delta asks for a fresh snapshot once and waits for it", () => {
  const store = createViewStore();
  const seen = vi.fn();
  store.subscribe(seen);
  store.receive(snapshot(base));
  expect(store.receive(delta(second, third))).toBe("resync");
  // Later deltas are ignored without asking again, even one that would fit.
  expect(store.receive(delta(third, fourth))).toBe("ok");
  expect(store.receive(delta(base, second))).toBe("ok");
  expect(store.current()).toEqual(base);
  expect(seen).toHaveBeenCalledTimes(1);
  expect(store.receive(snapshot(fourth))).toBe("ok");
  expect(store.current()).toEqual(fourth);
  // After the snapshot deltas apply again.
  const fifth = change(fourth, { frozen: true });
  expect(store.receive(delta(fourth, fifth))).toBe("ok");
  expect(store.current()).toEqual(fifth);
});

test("out of order, repeated and early deltas all ask for a resync", () => {
  for (const frames of [
    // The second delta overtakes the first.
    [snapshot(base), delta(second, third), delta(base, second)],
    // The same delta arrives twice.
    [snapshot(base), delta(base, second), delta(base, second)],
    // A delta from before the snapshot arrives after it.
    [snapshot(third), delta(second, third)],
    // A delta arrives before any snapshot.
    [delta(base, second)]
  ]) {
    const store = createViewStore();
    const answers = frames.map(frame => store.receive(frame));
    expect(answers.filter(answer => answer === "resync")).toHaveLength(1);
    expect(store.receive(snapshot(fourth))).toBe("ok");
    expect(store.current()).toEqual(fourth);
  }
});

test("a snapshot replaces the view whatever its version, as after a service restart", () => {
  const store = createViewStore();
  store.receive(snapshot(fourth));
  const restarted = { ...base, name: "Studio again" };
  expect(store.receive(snapshot(restarted))).toBe("ok");
  expect(store.current()).toEqual(restarted);
  expect(store.receive(delta(restarted, change(restarted, { frozen: true })))).toBe("ok");
  expect(store.current()?.version).toBe(2);
});

test("a bye closes, keeps the last view visible and ignores what follows until a snapshot", () => {
  const store = createViewStore();
  const seen = vi.fn();
  store.subscribe(seen);
  store.receive(snapshot(base));
  expect(store.receive({ type: "bye", reason: "shutdown" })).toBe("closed");
  expect(store.current()).toEqual(base);
  expect(store.receive(delta(base, second))).toBe("ok");
  expect(store.current()).toEqual(base);
  expect(seen).toHaveBeenCalledTimes(1);
  expect(store.receive(snapshot(second))).toBe("ok");
  expect(store.current()).toEqual(second);
});

test("a service that speaks another protocol is not followed", () => {
  const store = createViewStore();
  store.receive(snapshot(base));
  const other = { ...snapshot(fourth), protocol: 2 } as unknown as ServerFrame;
  expect(store.receive(other)).toBe("closed");
  expect(store.current()).toEqual(base);
  expect(store.receive(delta(base, second))).toBe("ok");
  expect(store.current()).toEqual(base);
});

test("clear forgets the view, as on sign out, and listeners stay", () => {
  const store = createViewStore();
  const seen = vi.fn();
  store.subscribe(seen);
  store.receive(snapshot(base));
  store.receive(delta(second, third));
  store.clear();
  expect(store.current()).toBeNull();
  expect(store.receive(delta(base, second))).toBe("resync");
  expect(store.receive(snapshot(second))).toBe("ok");
  expect(seen).toHaveBeenCalledTimes(2);
});

test("a listener that leaves or joins during a change does not disturb the others", () => {
  const store = createViewStore();
  const late = vi.fn();
  const stop = store.subscribe(() => {
    stop();
    store.subscribe(late);
  });
  const steady = vi.fn();
  store.subscribe(steady);
  store.receive(snapshot(base));
  store.receive(delta(base, second));
  expect(steady).toHaveBeenCalledTimes(2);
  expect(late).toHaveBeenCalledTimes(1);
});
