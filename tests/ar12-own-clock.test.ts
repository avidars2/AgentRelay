// How often a message from another computer of the operator may lift a limit, when the
// clock goes back (#64). The clock of the service never does, so this asks the part
// itself, with a store of its own.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createOwnComputers } from "../src/dashboard/text/own.js";

const minute = 60_000;
type Options = Parameters<typeof createOwnComputers>[0];

function lifts(perHour: number) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE task_grants (session TEXT, fingerprint TEXT, role TEXT, tier TEXT, expires INTEGER);
    CREATE TABLE dash_sessions (session TEXT, name TEXT, paused INTEGER);
    CREATE TABLE task_routes (sender TEXT, recipient TEXT, tier TEXT);
    CREATE TABLE dash_device_machines (machine TEXT, trust TEXT, fingerprint TEXT);`);
  const time = { now: 1_700_000_000_000 };
  // Nothing here asks the others.
  const own = createOwnComputers({ db, clock: () => time.now, timers: { set: () => 1, clear: () => {} }, changed: () => {} } as unknown as Options);
  own.setRestarts(perHour);
  return { own, time };
}

test("a clock that goes back brings back the uses that had left the hour", () => {
  const { own, time } = lifts(2);
  assert.equal(own.lift("m-1", "wake"), true);
  const first = time.now;
  time.now += 65 * minute;
  assert.equal(own.lift("m-2", "wake"), true);
  assert.equal(own.roomAt(), null);
  time.now -= 10 * minute;
  assert.equal(own.roomAt(), first + 60 * minute);
  assert.deepEqual([own.mayWake(["m-3"]), own.lift("m-3", "wake")], [null, false]);
  time.now = first + 60 * minute;
  assert.equal(own.mayWake(["m-3"]), "m-3");
});

test("of the messages that were counted only the newest go on after the number was lowered", async () => {
  const { own, time } = lifts(15);
  for (const message of ["m-9", "m-10", "m-11"]) assert.equal(own.lift(message, "restart"), true);
  own.setRestarts(2);
  // Counted at one moment, so the later message is the newer one.
  assert.deepEqual(["m-9", "m-10", "m-11"].map(message => own.mayWake([message])), [null, "m-10", "m-11"]);
  time.now += minute;
  assert.equal(own.lift("m-10", "wake"), true);
  own.setRestarts(1);
  assert.deepEqual([own.mayWake(["m-10"]), own.mayWake(["m-11"]), own.lift("m-11", "wake")], [null, null, false]);
});
