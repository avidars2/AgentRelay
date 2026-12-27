// What the security review of the connected transfers asked for: a stop that leaves no child behind, an end for one that only waits for an
// answer, and the rules in the moments in which nothing was asked before. Two whole services. No client, no model, no second computer.
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { receivedRefusal } from "../dashboard/src/shared/received.js";
import { refusal } from "../src/dashboard/transfer/contract.js";
import { createReader } from "../src/dashboard/transfer/reader.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { station, until } from "./ar4-devices-kit.js";
import { cut, freeze, openRoutes } from "./ar12-machines-kit.js";
import { unmark } from "./ar12-own-kit.js";
import type { Service } from "./ar12-text-kit.js";
import { between, type Between } from "./ar7-assembled-kit.js";
import { linkFrom } from "./ar7-talk-kit.js";

const long = { timeout: 240_000 }, quick = { talk: { told: 1_000, silent: 500 } }, both = { host: quick, away: quick };
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
const store = (f: Service) => f.app.transferParts.received;
const later = (f: Between, ms: number) => { for (const one of f.both) one.time.advance(ms); };
const cancel = (f: Between, on: Service, id: string) => on.submit({ kind: "transfer_cancel", machine: f.hostId, transferId: id });
// The process ids of all children of this process that still live.
const held = () => (process as unknown as { _getActiveHandles(): Partial<ChildProcess>[] })._getActiveHandles().flatMap(({ pid, exitCode, signalCode }) => pid && exitCode === null && signalCode === null ? [pid] : []);
// The system holds this one, as it does in a folder that does not answer.
function hold(t: TestContext, pid: number) {
  process.kill(pid, "SIGSTOP");
  t.after(() => { try { process.kill(pid, "SIGKILL"); } catch { /* It is gone. */ } });
}
function quiet(t: TestContext) {
  const problems: unknown[] = [], seen = (problem: unknown) => { problems.push(problem); };
  process.on("unhandledRejection", seen);
  t.after(() => { process.off("unhandledRejection", seen); });
  return problems;
}
// All files went, and the other computer cannot give them their name.
async function sent(f: Between, back = "busy" as const) {
  const { finish } = store(f.away);
  store(f.away).finish = async () => receivedRefusal(back);
  const id = await f.send(await f.folder(2));
  await f.until(() => f.row(f.host, id)?.checking === 1 && f.row(f.away, id)?.reason === "here_busy" && !f.sides.host.running.talk.channels().length, "all files", id);
  return { id, finish };
}

test("a stop ends every child of the received folder, also one that the system holds and that no transfer waits for", long, async t => {
  const f = await between(t, both), { away } = f, { made } = f.sides.away;
  await f.receive(true);
  await until(() => !held().length, "no child");
  made.put("wait");
  t.after(() => rmSync(made.at("wait"), { force: true }));
  const cleaning = store(away).clean();
  await until(() => held().length === 1, "the child");
  const [pid] = held();
  await pause(300);
  hold(t, pid!);
  const from = performance.now();
  await away.app.stop();
  assert.ok(performance.now() - from < 4_000, `${performance.now() - from}`);
  assert.throws(() => process.kill(pid!, 0), { code: "ESRCH" });
  assert.deepEqual(await cleaning, receivedRefusal("stopped"));
  rmSync(made.at("wait"));
  // Nothing begins any more after a stop.
  assert.deepEqual(held(), []);

  // What the next service receives stays there.
  await f.restart(away);
  let seen: string[] = [];
  const place = away.view().received!.path!, path = await f.folder(4), incoming = () => readdirSync(place).filter(name => name.startsWith(".incoming-"));
  f.before(2, async () => { await pause(500); seen = incoming(); });
  const id = await f.send(path);
  await f.ends(id);
  assert.deepEqual([f.said(id), seen.length, f.arrived().length], [["arrived null", "arrived null"], 1, 1]);
});

test("the close ends a held look at a folder that is to be sent from, and after it no child starts", long, async t => {
  const f = await between(t), { host } = f, { made } = f.sides.host, path = await f.folder(2);
  await until(() => !held().length, "no child");
  const looked = host.submit({ kind: "folder_look", path }).catch(() => null);
  while (!held().length) await new Promise(done => setImmediate(done));
  const [pid] = held();
  hold(t, pid!);
  // The part alone, because the page's server waits for its open requests, and this one would end by its own time limit.
  await f.sides.host.running.close();
  const left = held().includes(pid!);
  if (left) process.kill(pid!, "SIGKILL");
  assert.equal(left, false);
  await looked;

  const reader = createReader({ places: made.places });
  assert.equal((await reader.available()).ok, true);
  await reader.close();
  assert.deepEqual(await reader.available(), refusal("stopped"));
  await f.receive(true);
  await f.sides.away.running.close();
  assert.deepEqual([await store(f.away).clean(), held()], [receivedRefusal("stopped"), []]);
});

test("one that was sent in full can be ended by him where it came from. Its outcome stays unknown, and its place is free again", long, async t => {
  const f = await between(t, { host: { ...quick, limits: { outgoing: 1 } }, away: quick }), { host, away } = f;
  await f.receive(true);
  const { id, finish } = await sent(f), next = await f.wish(join(f.sides.host.made.home, "work", "art", "f0"), "file");
  assert.ok(next.ok);
  // It takes the only place, and at the other computer it cannot be cancelled.
  await pause(300);
  assert.equal(f.row(host, next.id), null);
  refused(await cancel(f, away, id), "held");
  confirmed(await cancel(f, host, id));
  assert.deepEqual([f.said(id)[0], f.line(host, id)!.state], ["outcome_unknown stopped", "outcome_unknown"]);
  store(away).finish = finish;
  await f.until(() => f.row(host, next.id)?.state === "arrived", "the next one", next.id);
  // It came whole there, so it still gets its name, and that changes nothing here.
  later(f, 20_000);
  await f.until(() => f.row(away, id)?.state === "arrived", "the name there", id);
  await pause(300);
  assert.equal(f.row(host, id)!.state, "outcome_unknown");
});

test("one that was sent in full waits while the other computer is away, and ends when the mark or the pairing is taken back here or belongs to another key", long, async t => {
  const gone: Record<string, (f: Between) => Promise<unknown>> = {
    "the mark": async f => { confirmed(await unmark(f.host, f.awayId)); },
    "the pairing": async f => { confirmed(await f.host.submit({ kind: "device", machineId: f.awayId, action: "revoke", fingerprint: null })); },
    // As after both were taken back and given again for another key, without a look in between.
    "the key": async f => { (f.host.app.tasks as unknown as { db: DatabaseSync }).db.exec("UPDATE dash_transfer_running SET peer_key='another'"); await f.linked(); f.sides.host.running.review(); }
  };
  for (const [what, take] of Object.entries(gone)) await t.test(what, async t => {
    const f = await between(t, both), { host } = f;
    await f.receive(true);
    const { id } = await sent(f);
    await f.restart(host);
    assert.equal(f.row(host, id)!.state, "checking");
    await f.linked();
    await cut(host, f.away, f.awayId);
    assert.equal(f.row(host, id)!.state, "checking");
    await take(f);
    await f.until(() => f.row(host, id)!.over !== null, "the end", id);
    assert.deepEqual([f.said(id)[0], f.line(host, id)!.state, f.sides.host.running.port.going!()], ["outcome_unknown rules", "outcome_unknown", []]);
  });
});

test("without a known key nothing ends, and a mark taken back ends one that still sends as cancelled", long, async t => {
  const f = await between(t, both), { host } = f, { devices } = host.app, { keyOf } = devices;
  await f.receive(true);
  const { id, finish } = await sent(f);
  // As after a start, as long as the credential store did not confirm the pairing.
  devices.keyOf = () => null;
  f.sides.host.running.review();
  devices.keyOf = keyOf;
  assert.equal(f.row(host, id)!.state, "checking");
  store(f.away).finish = finish;
  later(f, 400_000);
  await f.ends(id);
  assert.deepEqual(f.said(id), ["arrived null", "arrived null"]);

  f.before(1, async () => { confirmed(await unmark(host, f.awayId)); });
  const next = await f.send(await f.folder(3, "more"));
  await f.until(() => f.row(host, next)!.over !== null, "the end", next);
  assert.equal(f.said(next)[0], "cancelled over");
});

test("a wish that found the only connection in use starts by itself when that connection ends and its transfer does not", long, async t => {
  const f = await between(t, { host: { ...quick, limits: { running: 1 } }, away: quick }), { host, away } = f, { control } = f.sides.host;
  await f.receive(true);
  const path = await f.folder(3), wish = async (at: number) => { const said = await f.wish(join(path, `f${at}`), "file"); assert.ok(said.ok); return said.id; };
  // The connection stands in the middle of the first one, whose name is refused after that.
  const middle = async (from: Service, to: Service, start: () => Promise<string>) => {
    const { control } = from === host ? f.sides.host : f.sides.away, { finish } = store(to);
    let first = "", there = false, go = () => {};
    store(to).finish = async (...given) => store(to).parts().find(({ id }) => id === given[0])?.transfer === first ? receivedRefusal("busy") : finish(...given);
    control.before = () => { control.before = () => {}; there = true; return new Promise<void>(done => { go = done; }); };
    first = await start();
    await until(() => there, "the first one");
    return { first, go, done: () => { store(to).finish = finish; } };
  };
  // From here on no clock goes on and nobody calls goOn().
  const others = async (one: { first: string; go: () => void }, ats: number[]) => {
    const ids: string[] = [];
    for (const at of ats) ids.push(await wish(at));
    await pause(300);
    assert.deepEqual(ids.map(id => f.row(host, id)), ats.map(() => null));
    const looks = control.looks;
    one.go();
    await until(() => ids.every(id => f.row(host, id)?.state === "arrived"), "the others");
    const then = control.looks;
    await pause(700);
    // It came to rest. A start looks twice, and one of two wishes tries again when the other one ended.
    assert.ok(control.looks === then && then - looks <= 8, `${looks} ${then} ${control.looks}`);
  };
  await t.test("one that goes out", async () => {
    const one = await middle(host, away, () => wish(0));
    await others(one, [1, 2]);
    assert.equal(f.row(away, one.first)!.reason, "here_busy");
    one.done();
    later(f, 400_000);
    await f.ends(one.first);
    assert.deepEqual([f.arrived().length, f.counts()], [3, [3, 3]]);
  });
  await t.test("one that comes in", async () => {
    const { proposed } = host.view().received!, { made } = f.sides.away, back = join(made.home, "work", "back");
    confirmed(await host.submit({ kind: "receive_from", machineId: f.awayId, enabled: true, path: proposed }));
    await until(() => !host.view().received!.testing, "the test of the folder");
    made.put("users/me/work/back/b0", "back");
    await openRoutes(away);
    confirmed(await away.submit({ kind: "folder_look", path: back }));
    confirmed(await away.submit({ kind: "folder_add", lookId: away.view().folderLook!.id, path: back, users: { kind: "every" } }));
    const one = await middle(away, host, async () => {
      const said = await away.app.files.ask(f.iris.id, { what: { kind: "file", path: join(back, "b0") }, to: { kind: "agent", id: f.sableThere }, reason: null });
      assert.ok(said.ok, JSON.stringify(said));
      return said.id;
    });
    await others(one, [1]);
    assert.equal(f.row(host, one.first)!.reason, "here_busy");
    one.done();
    later(f, 400_000);
    await f.ends(one.first);
  });
});

test("a wish that found the only connection in use starts by itself when this computer refuses the offer on it", long, async t => {
  const f = await between(t, { host: { ...quick, limits: { running: 1 } }, away: quick }), { host, away } = f, { made } = f.sides.away, back = join(made.home, "work", "back");
  await f.receive(true);
  confirmed(await host.submit({ kind: "receive_from", machineId: f.awayId, enabled: true, path: host.view().received!.proposed }));
  await until(() => !host.view().received!.testing, "the test of the folder");
  made.put("users/me/work/back/b0", "back");
  await openRoutes(away);
  confirmed(await away.submit({ kind: "folder_look", path: back }));
  confirmed(await away.submit({ kind: "folder_add", lookId: away.view().folderLook!.id, path: back, users: { kind: "every" } }));
  const path = await f.folder(1);
  let there = false, go = () => {};
  store(host).accept = async () => { there = true; await new Promise<void>(done => { go = done; }); return receivedRefusal("list"); };
  const offered = await away.app.files.ask(f.iris.id, { what: { kind: "file", path: join(back, "b0") }, to: { kind: "agent", id: f.sableThere }, reason: null });
  assert.ok(offered.ok, JSON.stringify(offered));
  await until(() => there, "the offer");
  const wish = await f.wish(join(path, "f0"), "file");
  assert.ok(wish.ok && wish.state === "waiting", JSON.stringify(wish));
  await pause(300);
  assert.equal(f.row(host, wish.id), null);
  // From here on no clock goes on and nobody calls goOn().
  go();
  await until(() => f.row(host, wish.id)?.state === "arrived", "the wish");
  await until(() => f.row(away, offered.id)?.over != null, "the end of the offer");
  assert.deepEqual([f.row(away, offered.id)!.state, f.row(host, offered.id), f.arrived().length], ["failed", null, 1]);
});

test("a store that fails while a later try gives the name is looked at again by itself", long, async t => {
  const f = await between(t, both), { away } = f, { tasks } = away.app, { batch } = tasks, problems = quiet(t);
  await f.receive(true);
  const { id, finish } = await sent(f);
  let named = false;
  store(away).finish = async (...given) => { const said = await finish(...given); named = said.ok; tasks.batch = () => { throw new Error("database is locked"); }; return said; };
  away.time.advance(20_000);
  await until(() => named, "the name");
  await pause(300);
  tasks.batch = batch;
  store(away).finish = finish;
  assert.equal(f.row(away, id)!.state, "checking");
  // Only the clock of this computer goes on, by less than the next try would take.
  away.time.advance(6_000);
  await until(() => f.row(away, id)!.state === "arrived", "the end here");
  await f.ends(id);
  assert.deepEqual([f.said(id), f.arrived().length, problems], [["arrived null", "arrived null"], 1, []]);
});

test("a store that answers late with an error: the pause is stored once it works again, by the timers of this computer alone", long, async t => {
  const f = await between(t, both), { host } = f, { tasks } = host.app, { batch } = tasks;
  await f.receive(true);
  const path = await f.folder(5);
  let failed = 0;
  // As with a store that somebody else holds: each try waits for it before it fails, and the clock goes on meanwhile.
  f.before(2, () => { tasks.batch = () => { failed++; host.time.jump(3_000); throw new Error("database is locked"); }; });
  const id = await f.send(path);
  await until(() => failed > 1 && !f.sides.host.running.talk.channels().length, "the end of the work");
  await pause(300);
  tasks.batch = batch;
  assert.equal(f.row(host, id)!.state, "running");
  for (let at = 0; at < 60 && f.row(host, id)!.state === "running"; at++) { host.time.advance(1_000); await pause(15); }
  assert.notEqual(f.row(host, id)!.state, "running");
  await f.ends(id);
  assert.deepEqual([f.said(id), f.counts()], [["arrived null", "arrived null"], [1, 1]]);
});

test("a store that stays unwritable: the name is tried again after five seconds, and then less and less often", long, async t => {
  const f = await between(t, both), { away } = f, lines: string[] = [], { error } = console;
  await f.receive(true);
  const { id, finish } = await sent(f);
  await f.until(() => f.row(away, id)?.reason === "here_busy" && !f.sides.host.running.talk.channels().length, "the refusal", id);
  f.store(away).exec("CREATE TRIGGER full BEFORE UPDATE ON dash_transfer_running BEGIN SELECT RAISE(ABORT, 'full'); END");
  console.error = line => { lines.push(String(line)); };
  t.after(() => { console.error = error; });
  const at: number[] = [];
  let now = 0;
  store(away).finish = async () => { at.push(now); return receivedRefusal("busy"); };
  for (; now < 900; now += 5) { away.time.advance(5_000); await pause(20); }
  const gaps = at.slice(1).map((time, n) => time - at[n]!);
  // Five seconds, then twice as long each time, and at most five minutes.
  assert.equal(gaps[0], 5);
  assert.ok(gaps.every((gap, n) => gap <= 305 && (n === 0 || gap >= Math.min(gaps[n - 1]!, 295))) && at.length >= 6 && at.length <= 10, JSON.stringify(at));
  f.store(away).exec("DROP TRIGGER full");
  store(away).finish = finish;
  console.error = error;
  later(f, 400_000);
  await f.ends(id);
  assert.deepEqual([f.said(id), f.counts(), f.arrived().length], [["arrived null", "arrived null"], [1, 1], 1]);
  assert.ok(lines.length <= 1, JSON.stringify(lines));
});

test("a look that fails after a step does not end the process, and it is made again", long, async t => {
  const f = await between(t, both), { host } = f, { talk, review } = f.sides.host.running, look = talk.review;
  await f.receive(true);
  const path = await f.folder(1);
  let failed = 0;
  const lines: unknown[] = [], { error } = console;
  console.error = (...line) => { lines.push(line); };
  t.after(() => { console.error = error; });
  // As with a store that is locked just then. Outside of a step whoever calls gets the error, and here nobody does.
  const fails = async (run: () => unknown) => {
    const before = failed;
    talk.review = () => { failed++; throw Object.assign(new Error(`locked: ${path}`), { code: "ERR_MADE_UP" }); };
    try { await run(); await until(() => failed > before, "the look"); await pause(50); } finally { talk.review = look; }
  };
  await fails(() => host.app.tasks.batch(() => { review(); }));
  let id = "";
  await fails(async () => { id = await f.send(path); });
  host.time.advance(6_000);
  await until(() => f.row(host, id)?.state === "arrived", "the end");
  await f.ends(id);
  assert.deepEqual(f.said(id), ["arrived null", "arrived null"]);
  // One line until a look succeeds again, and nothing of the error but its kind.
  assert.ok(lines.length >= 1 && lines.length <= 2, JSON.stringify(lines));
  for (const line of lines) assert.deepEqual(line, ["AgentRelay could not look after its file transfers and tries it again (Error ERR_MADE_UP)."]);
});

test("a freeze in the middle of the list of names lets no further part of it leave", long, async t => {
  for (const side of ["host", "away"] as const) await t.test(side, async t => {
    const f = await between(t), { host } = f, name = "n".repeat(180), { talk } = f.sides.host.running;
    await f.receive(true);
    for (let at = 0; at < 1_500; at++) f.sides.host.made.put(`users/me/work/art/${name}${at}`, "x");
    const path = await f.folder(1), known = new WeakSet<object>();
    let parts = 0, then = 0;
    // Each connection for files of the sender, as soon as it is there.
    const look = () => { for (const { wire, direction } of talk.channels()) if (direction === "out" && !known.has(wire)) {
      known.add(wire);
      const { send } = wire;
      wire.send = async frame => {
        if (frame.op === "list" && ++parts === 3) { await freeze(f[side], true); if (side === "away") await until(() => host.app.transferParts.people.held(f.irisThere) !== null, "the freeze there"); then = parts; }
        return send(frame);
      };
    } };
    let on = true;
    t.after(() => { on = false; });
    void (async () => { while (on) { look(); await new Promise(done => setImmediate(done)); } })();
    const id = await f.send(path);
    await until(() => then === 3 && !talk.channels().length, "the end of the connection", 20_000);
    await pause(200);
    on = false;
    assert.deepEqual([parts, f.row(f.away, id), f.arrived()], [3, null, []]);
    await freeze(f[side], false);
    later(f, 30_000);
    await f.ends(id);
    assert.deepEqual(f.said(id), ["arrived null", "arrived null"]);
  });
});

test("a freeze or a pause while the name is prepared holds the name back, and it gets it by itself after that", long, async t => {
  const holds: Record<string, (f: Between, on: boolean) => Promise<unknown>> = {
    "a freeze here": (f, on) => freeze(f.away, on),
    "a freeze there": async (f, on) => { await freeze(f.host, on); await until(() => (f.away.app.transferParts.people.held(f.sableThere) !== null) === on, "the word of it"); },
    "the reader is paused": async (f, on) => { confirmed(await f.away.submit({ kind: "pause", agentId: f.iris.id, paused: on })); },
    "the writer is paused at its home": async (f, on) => { confirmed(await f.host.submit({ kind: "pause", agentId: f.sable.id, paused: on })); await until(() => !!f.away.agent("Sable").home?.paused === on, "the word of it"); }
  };
  for (const [what, hold] of Object.entries(holds)) await t.test(what, async t => {
    const f = await between(t, both), { away } = f, { made } = f.sides.away, { finish } = store(away);
    await f.receive(true);
    // The files are being compared.
    let begun = false;
    store(away).finish = (...given) => { store(away).finish = finish; made.put("wait"); begun = true; return finish(...given); };
    t.after(() => rmSync(made.at("wait"), { force: true }));
    const id = await f.send(await f.folder(2));
    await f.until(() => begun, "the name", id);
    await pause(500);
    await hold(f, true);
    rmSync(made.at("wait"));
    await until(() => f.row(away, id)?.reason, "the hold");
    assert.equal(f.row(away, id)!.reason, "held");
    later(f, 30_000);
    await pause(700);
    assert.deepEqual([f.arrived(), f.row(away, id)!.state, store(away).parts().map(({ state }) => state)], [[], "checking", ["full"]]);
    await hold(f, false);
    later(f, 400_000);
    await f.ends(id);
    assert.deepEqual([f.said(id), f.arrived().length], [["arrived null", "arrived null"], 1]);
  });
});

test("after its close the part counts nobody, starts no look and writes no row", long, async t => {
  const f = await between(t, both), { host } = f, { control } = f.sides.host;
  await f.receive(true);
  const path = await f.folder(2);
  control.ready = false;
  const id = await f.send(path);
  control.ready = true;
  const { running, transferRules } = host.app.transferParts, looks = control.looks, to = { session: f.irisThere, machine: f.awayId, key: "" };
  assert.equal(running.port.ready(to), true);
  await running.close();
  assert.deepEqual([transferRules.rules.counts(f.awayId), running.port.ready(to), running.port.ready(to, id)], [true, false, false]);
  host.app.files.goOn();
  running.review();
  await pause(700);
  // The words over the link and the connections ask counts() as well.
  assert.deepEqual([control.looks, f.row(host, id), f.line(host, id)!.state, running.talk.room(f.awayId), running.talk.over(f.awayId, id, false)], [looks, null, "allowed", false, false]);
  await f.restart(host);
  await f.ends(id);
  assert.deepEqual([f.said(id), f.counts()], [["arrived null", "arrived null"], [1, 1]]);
});

test("a store that cannot be written for a while ends nothing: the transfer stands still, and goes on when the store works again", long, async t => {
  for (const side of ["host", "away"] as const) await t.test(side, async t => {
    const f = await between(t, both), one = f[side], problems = quiet(t), { tasks } = one.app, { batch } = tasks;
    await f.receive(true);
    const path = await f.folder(5);
    let failed = 0;
    f.before(2, () => { tasks.batch = () => { failed++; throw new Error("database is locked"); }; });
    const id = await f.send(path);
    await until(() => failed > 1 && !f.sides[side].running.talk.channels().length, "the end of the work");
    await pause(300);
    // The store still says that it runs, and nothing tries again and again.
    const then = failed;
    await pause(500);
    assert.deepEqual([f.row(one, id)!.state, failed, problems], ["running", then, []]);
    tasks.batch = batch;
    later(f, 6_000);
    await f.until(() => f.row(one, id)!.state !== "running" || f.row(one, id)!.tries === 0, "the pause", id);
    later(f, 30_000);
    await f.ends(id);
    assert.deepEqual([f.said(id), f.counts(), f.arrived().length, problems], [["arrived null", "arrived null"], [1, 1], 1, []]);
  });
});

test("a start finds a transfer that the store calls running, and says that it is paused", long, async t => {
  for (const side of ["host", "away"] as const) await t.test(side, async t => {
    const f = await between(t, both), one = f[side], other = side === "host" ? f.away : f.host;
    await f.receive(true);
    const path = await f.folder(5);
    f.before(2, async () => { await freeze(other, true); });
    const id = await f.send(path);
    await f.until(() => f.both.every(one => f.row(one, id)?.state === "paused"), "both to stand still", id);
    // As a crash in the middle leaves it.
    const { db } = one.app.tasks as unknown as { db: DatabaseSync }, { close } = db;
    db.close = () => { db.exec("UPDATE dash_transfer_running SET state='running'; UPDATE dash_transfer_record SET state='running'"); close.call(db); };
    await f.restart(one);
    await f.until(() => f.row(one, id)!.state === "paused", "the pause", id);
    assert.deepEqual([f.line(one, id)!.state, one.view().transfers!.map(({ state }) => state)], ["paused", ["paused"]]);
    await freeze(other, false);
    later(f, 30_000);
    await f.ends(id);
    assert.deepEqual(f.said(id), ["arrived null", "arrived null"]);
  });
});

test("a connection for files is closed as long as nobody takes them", long, async t => {
  const a = station(t, "Studio", { files: true }), b = station(t, "Laptop", { files: true });
  for (const one of [a, b]) { one.create(); await one.devices.start(); }
  await linkFrom(b, a);
  const opened = await b.devices.openFiles(a.id);
  // Without a taker the limit for a connection that says nothing would close it too, but only after five seconds.
  const from = performance.now();
  if (opened) await until(() => opened.socket.destroyed, "its end");
  assert.ok(performance.now() - from < 2_500, `${performance.now() - from}`);
  let taken = 0;
  a.devices.takeFiles(({ socket }) => { taken++; socket.on("error", () => {}); });
  const second = await b.devices.openFiles(a.id);
  assert.ok(second);
  second.socket.on("error", () => {});
  await until(() => taken === 1, "the second one");
  await pause(200);
  assert.equal(second.socket.destroyed, false);
  assert.throws(() => a.devices.takeFiles(() => {}), /already/);
});
