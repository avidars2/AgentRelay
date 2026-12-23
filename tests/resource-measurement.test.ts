import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import {
  compare, idle, measure, SyntheticWaiter, type Activity, type Probe
} from "./resource-measurement.js";

// Scripted readings keep assertions exact. No test depends on machine speed.
function scripted(times: number[]): Probe {
  const cpu = [{ user: 100, system: 10 }, { user: 175, system: 30 }];
  const rss = [5000, 4000];
  const next = <Value>(values: Value[]) => {
    assert.ok(values.length, "unexpected extra reading");
    return values.shift()!;
  };
  return { now: () => next(times), cpu: () => next(cpu), rss: () => next(rss) };
}

test("a sample reports observed differences and marks the rest unknown", { timeout: 5000 }, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = measure("idle", 50, idle, { probe: scripted([1000, 1050.5]) });
  t.mock.timers.tick(50);
  assert.deepEqual(await pending, {
    mode: "idle", outcome: "deadline", requestedMs: 50, elapsedMs: 50.5,
    cpuUserUs: 75, cpuSystemUs: 20, rssStartBytes: 5000, rssEndBytes: 4000,
    peakMemoryBytes: "unknown", trafficBytes: "unknown",
    modelUsage: "unknown", spend: "unknown"
  });
});

test("idle and waiting use equal intervals and release the waiter", { timeout: 5000 }, async () => {
  const waiter = new SyntheticWaiter(5);
  const { comparable, samples } = await compare(20, waiter);
  assert.equal(comparable, true);
  assert.deepEqual(samples.map(s => [s.mode, s.outcome, s.requestedMs]),
    [["idle", "deadline", 20], ["waiting", "deadline", 20]]);
  for (const sample of samples) {
    for (const value of [sample.elapsedMs, sample.cpuUserUs, sample.cpuSystemUs]) {
      assert.ok(Number.isFinite(value) && value >= 0);
    }
    assert.ok(sample.rssStartBytes > 0 && sample.rssEndBytes > 0);
  }
  assert.ok(waiter.waits >= 1);
  assert.equal(waiter.pending, 0);
});

test("the real clock is unaffected by wall-clock changes", { timeout: 5000 }, async t => {
  let wall = 1_000_000;
  t.mock.method(Date, "now", () => wall -= 60_000);
  assert.ok((await measure("idle", 5, idle)).elapsedMs >= 0);
});

test("the deadline removes timers, listeners and waiters", { timeout: 5000 }, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const controller = new AbortController();
  const waiter = new SyntheticWaiter(1000);
  let inner: AbortSignal | undefined;
  const pending = measure("waiting", 50, signal => {
    inner = signal;
    return waiter.activity(signal);
  }, { signal: controller.signal });
  assert.equal(waiter.pending, 1);
  t.mock.timers.tick(50);
  assert.equal((await pending).outcome, "deadline");
  assert.equal(waiter.pending, 0);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  assert.equal(getEventListeners(inner!, "abort").length, 0);
  // Nothing is left to renew the wait after the measurement.
  t.mock.timers.tick(5000);
  assert.equal(waiter.waits, 1);
  assert.equal(waiter.pending, 0);
});

test("cancellation releases the waiter and stops the comparison", { timeout: 5000 }, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const controller = new AbortController();
  const waiter = new SyntheticWaiter(1000);
  const pending = measure("waiting", 60_000, waiter.activity, { signal: controller.signal });
  assert.equal(waiter.pending, 1);
  controller.abort();
  assert.equal((await pending).outcome, "cancelled");
  assert.equal(waiter.pending, 0);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);

  // Already cancelled: no activity starts and no second interval runs.
  const { comparable, samples } = await compare(60_000, waiter, { signal: controller.signal });
  assert.equal(comparable, false);
  assert.deepEqual(samples.map(s => [s.mode, s.outcome]), [["idle", "cancelled"]]);
  assert.equal(waiter.waits, 1);
});

test("cancelling the second interval leaves the comparison incomplete", { timeout: 5000 }, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const controller = new AbortController();
  const waiter = new SyntheticWaiter(1000);
  const pending = compare(50, waiter, { signal: controller.signal });
  t.mock.timers.tick(50);
  // Let the idle interval settle and the waiting one start.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(waiter.pending, 1);
  controller.abort();
  const { comparable, samples } = await pending;
  assert.equal(comparable, false);
  assert.deepEqual(samples.map(s => s.outcome), ["deadline", "cancelled"]);
  assert.equal(waiter.pending, 0);
});

test("cancellation leaves no real timers running", { timeout: 5000 }, async () => {
  const timers = () => process.getActiveResourcesInfo().filter(name => name === "Timeout").length;
  const before = timers();
  const controller = new AbortController();
  const pending = measure("waiting", 60_000, new SyntheticWaiter(60_000).activity,
    { signal: controller.signal, cleanupMs: 60_000 });
  assert.ok(timers() > before);
  controller.abort();
  assert.equal((await pending).outcome, "cancelled");
  assert.equal(timers(), before);
});

test("an activity that ends early is not reported as a full interval", { timeout: 5000 }, async () => {
  const sample = await measure("waiting", 60_000, async () => {});
  assert.equal(sample.outcome, "ended");
});

test("failed and stuck activities reject without leaking the interval", { timeout: 5000 }, async t => {
  const failing: Activity = async () => { throw new Error("synthetic failure"); };
  await assert.rejects(measure("waiting", 60_000, failing), /synthetic failure/);

  t.mock.timers.enable({ apis: ["setTimeout"] });
  const controller = new AbortController();
  const stuck = measure("waiting", 60_000, () => new Promise(() => {}),
    { signal: controller.signal, cleanupMs: 10 });
  const rejected = assert.rejects(stuck, /did not stop/);
  controller.abort();
  // Let the cancelled race settle and arm the cleanup bound.
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(10);
  await rejected;
});

test("invalid intervals are refused before anything starts", { timeout: 5000 }, async () => {
  let started = false;
  const activity: Activity = async () => { started = true; };
  for (const ms of [0, -1, 1.5, NaN, Infinity, 3_600_001]) {
    await assert.rejects(measure("idle", ms, activity), RangeError);
  }
  assert.equal(started, false);
});
