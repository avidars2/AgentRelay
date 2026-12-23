import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { createHost } from "../src/dashboard/host/index.js";
import { createPlaceholderProviders } from "../src/dashboard/host/placeholders.js";
import { call, fakeTime, json, place, signIn, tab } from "./ar4-host-support.js";

const launch = (...args: string[]) =>
  spawnSync(process.execPath, ["dist/src/dashboard.js", ...args], { encoding: "utf8", timeout: 10_000 });

test("the launch refuses to start without --demo or away from a terminal", () => {
  const plain = launch();
  assert.equal(plain.status, 1);
  assert.match(plain.stderr, /not assembled yet\. Its real state and action providers arrive in a later step/);
  // A pipe is not a terminal, so no sign-in link may be written to it.
  const piped = launch("--demo");
  assert.equal(piped.status, 1);
  assert.match(piped.stderr, /Run this in a terminal/);
  const unknown = launch("--demo", "--open");
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /^Usage: /);
  for (const run of [plain, piped, unknown]) assert.equal(run.stdout, "");
});

test("the placeholder providers carry one Freeze through the host", async t => {
  const time = fakeTime();
  const { state, actions } = createPlaceholderProviders(time.clock);
  const host = await createHost({ state, actions, clock: time.clock, timers: time.timers, ...place(t) });
  t.after(async () => {
    const stopped = host.stop();
    time.advance(60_000);
    await stopped;
  });
  const session = await signIn(host);
  const open = await tab(host, session);
  const first = await open.next();
  assert.deepEqual(first.type === "snapshot" && [first.view.name, first.view.mode, first.view.agents, first.view.capabilities],
    ["Placeholder workspace", "live", [], { freeze: { available: true } }]);

  const send = (intent: object) => call(host, paths.intents, json(intent, session.write)).then(reply => reply.json());
  const freeze = { operationId: "op-1", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: 1 };
  assert.deepEqual(await send(freeze), { status: "confirmed", duplicate: false, version: 2, summary: "Dispatch is frozen." });
  const delta = await open.next();
  assert.deepEqual(delta.type === "delta" && delta.delta.set, { version: 2, policyVersion: 2, frozen: true });
  // The same operation again changes nothing and says so.
  assert.deepEqual(await send(freeze), { status: "confirmed", duplicate: true, version: 2, summary: "Dispatch is frozen." });
  assert.equal((await send({ ...freeze, enabled: false })).code, "op_conflict");
  assert.equal((await send({ ...freeze, operationId: "op-2", enabled: false })).code, "stale");
  assert.equal((await send({ ...freeze, operationId: "op-3", actor: "moss" })).code, "unavailable");
  assert.equal((await send({ operationId: "op-4", expectedVersion: 2, kind: "cancel", taskId: "t", taskVersion: 1 })).code, "unavailable");
  assert.equal((await send({ ...freeze, operationId: "op-5", enabled: false, policyVersion: 2 })).status, "confirmed");
  await open.next();
  assert.equal(open.frames.length, 3);
  assert.deepEqual((await call(host, paths.history, { headers: session.read })).json(), { entries: [], next: null });
});

test("the host never reads operator input or starts a process", () => {
  const folder = join("src", "dashboard", "host");
  const sources = [join("src", "dashboard.ts"), ...readdirSync(folder).map(name => join(folder, name))];
  assert.ok(sources.length > 5);
  for (const file of sources) {
    assert.doesNotMatch(readFileSync(file, "utf8"),
      /process\.stdin|node:readline|child_process|node:worker_threads|node:vm|\beval\(|new Function\(/, file);
  }
});
