// The assembled service with a received folder. The home and its Downloads are folders of the
// test, see ar7-received-kit.ts. Iris is on Laptop, which takes the files, and Sable on Studio.
import assert from "node:assert/strict";
import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { listDigest } from "../src/dashboard/transfer/contract.js";
import { createReceived } from "../src/dashboard/transfer/received.js";
import { openRecord } from "../src/dashboard/transfer/record.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { meanwhile } from "./ar12-machines-kit.js";
import { own } from "./ar12-own-kit.js";
import type { Service } from "./ar12-text-kit.js";
import { file, honest, need, nobody, offer, receiver } from "./ar7-received-kit.js";

const program = new URL("./ar7-received-child.js", import.meta.url);

// Counts the processes that look at the disk for the received folder. The service itself never does.
export function lookers(t: TestContext) {
  const real = child.spawn, programs = child as { spawn: unknown }, seen = { count: 0 };
  const set = (spawn: unknown) => { programs.spawn = spawn; syncBuiltinESMExports(); };
  set((...args: Parameters<typeof real>) => { if (JSON.stringify(args[1]).includes("ar7-received-child")) seen.count++; return real(...args); });
  t.after(() => set(real));
  return seen;
}

// Counts the cleanings of the received folder that are over. The view does not say when one is.
function cleanings(t: TestContext) {
  const real = child.spawn, programs = child as { spawn: unknown }, seen = { over: 0 };
  const set = (spawn: unknown) => { programs.spawn = spawn; syncBuiltinESMExports(); };
  set((...args: Parameters<typeof real>) => {
    const started = real(...args), { send } = started;
    if (JSON.stringify(args[1]).includes("ar7-received-child")) started.send = ((...given: Parameters<typeof send>) => {
      if ((given[0] as { do?: string }).do === "tidy") started.once("exit", () => { seen.over++; });
      return send.apply(started, given);
    }) as typeof send;
    return started;
  });
  t.after(() => set(real));
  return seen;
}

export async function receiving(t: TestContext) {
  const cleaned = cleanings(t), made = receiver(t), pair = await own(t, undefined, { places: made.places, received: { program } }), { host, away, hostId } = pair;
  const received = () => away.view().received!, from = () => away.view().receives!.find(item => item.machine === hostId)!;
  const flip = (enabled: boolean, path: string | null = received().path ?? received().proposed) => away.submit({ kind: "receive_from", machineId: hostId, enabled, path });
  // Until the test and the look behind an action are over.
  const quiet = () => until(() => !received().testing && received().testedAt !== null, "the test of the folder");
  async function on() {
    // The page shows both marks before the other computer has confirmed them, and the action needs both.
    await meanwhile([host, away], () => away.app.receives.bar(hostId) === null, "marks that both computers confirmed");
    confirmed(await flip(true));
    await quiet();
    // It follows the first test. It would take a part that a second connection makes meanwhile.
    await until(() => cleaned.over, "the first cleaning");
  }
  return { ...made, ...pair, received, from, flip, quiet, on };
}
export type Receiving = Awaited<ReturnType<typeof receiving>>;

// A transfer from Studio that came whole and got no final name, as when the service ended just
// before it. A second connection does what part 5c will do. The service reads it at its next start.
export async function unnamedPart({ away, hostId, places }: Pick<Receiving, "away" | "hostId" | "places">, name = "Rock.txt") {
  const db = new DatabaseSync(join(away.stateDirectory, "tasks.sqlite"));
  const received = createReceived({ db, places, nearby: () => nobody, clock: () => away.time.clock(), program });
  try {
    const rows = [file(9, name)], given = offer(rows, { machine: hostId, first: name }), record = openRecord(db, () => "laptop"), key = { machine: hostId, id: given.transfer };
    db.exec("BEGIN IMMEDIATE");
    record.add({ ...key, from: "sable", to: { chat: "iris", machine: "laptop" }, kind: "file", state: "offered", by: null, path: null, files: 1, bytes: 9, digest: listDigest(rows), words: null }, away.time.clock());
    record.list(key, rows);
    db.exec("COMMIT");
    const { id } = need(await received.accept(given));
    need(await received.write(id, rows, honest));
    return id;
  } finally { db.close(); }
}

// Each action on receiving once, and the limit, as the page sends it.
export async function receivingActions(t: TestContext) {
  const f = await receiving(t), { away } = f, act = async (body: { kind: string; [field: string]: unknown }) => { confirmed(await away.submit(body)); };
  await act({ kind: "transfer_limit", limit: 30 });
  await f.on();
  const [one, two] = [await unnamedPart(f), await unnamedPart(f, "Hill.txt")];
  await away.restart();
  await until(() => f.received().unnamed.length === 2 && !f.received().testing, "both transfers without a name");
  await act({ kind: "received_name", partId: one });
  await act({ kind: "received_delete", partId: two });
  await act({ kind: "received_reserve", bytes: 5_000_000_000 });
  await act({ kind: "received_check" });
  await f.quiet();
  await act({ kind: "received_look", path: join(f.home, "Downloads", "Other") });
  const look = f.received().look!;
  await act({ kind: "received_choose", lookId: look.id, path: look.path, filled: false, endRunning: false });
  await f.quiet();
  assert.equal(f.received().path, look.path);
  await f.quiet();
  return away as Service;
}
