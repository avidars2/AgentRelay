// The kept "Revoke all" alone, with a clock and a storage of its own. The page around it is in screens.test.tsx.
import { expect, test } from "vitest";
import { openRevoke, revokePlace, revokeTiming, type RevokeOutside } from "./revoke";
import type { AccountFrame, AccountLine } from "./source";

const workspace = "A".repeat(43), start = 1_800_000_000_000;
const minute = 60_000;

function kit({ store = new Map<string, string>(), at = start, epoch = 4 as number | null, broken = false, takes = (): boolean => true, begin = workspace as string | null } = {}) {
  let wall = at, steady = 0, next = 0, drawn = 0;
  const waiting = new Map<number, { run(): void; due: number }>(), wakes: (() => void)[] = [];
  const outside: RevokeOutside = {
    clocks: { wall: () => wall, steady: () => steady },
    timers: { set: (run, ms) => { waiting.set(++next, { run, due: steady + ms }); return next; }, clear: handle => { waiting.delete(handle as number); } },
    onWake(call) { wakes.push(call); return () => { wakes.length = 0; }; },
    storage() {
      if (broken) throw Error("no");
      return { getItem: key => store.get(key) ?? null, setItem: (key, text) => { store.set(key, text); }, removeItem: key => { store.delete(key); } };
    },
    random: bytes => bytes.fill(++drawn)
  };
  let renewed = 0;
  const revoke = openRevoke(() => epoch, () => { renewed++; }, outside);
  if (begin) revoke.start(begin);
  let lines = 0;
  return {
    revoke, store, waiting, wakes,
    get renewed() { return renewed; },
    get step() { return revoke.state()?.step ?? null; },
    get kept() { return JSON.parse(store.get(revokePlace) ?? "null") as Record<string, unknown> | null; },
    // seals: whether a text gets its number at once.
    connect(seals = true, signedIn = true) {
      const sent: { request: string; epoch: number; freeze: boolean }[] = [];
      const line: AccountLine = { hash: new Uint8Array(32).fill(++lines), say(text) {
        if (!takes()) return null;
        sent.push(JSON.parse(text));
        return { seen: 0, number: seals ? sent.length : null, drop: () => false };
      } };
      revoke.account(line, signedIn);
      return { line, sent, say: (frame: object) => revoke.frame(frame as AccountFrame, line) };
    },
    // As a computer that is awake: every timer in its time.
    pass(ms: number, move = { wall: 1, steady: 1 }) {
      for (let left = ms; left > 0; left -= 250) {
        wall += 250 * move.wall;
        steady += 250 * move.steady;
        for (const [handle, { run, due }] of [...waiting]) if (steady >= due && waiting.delete(handle)) run();
      }
    },
    sleep(ms: number) { wall += ms; for (const call of wakes) call(); }
  };
}
const done = (request: string, more = {}) => ({ type: "revoke_result", request, saved: true, frozen: null, ...more });
const first = "01".repeat(16);

test("it goes once on each connection, and never again after the answer", () => {
  const k = kit(), one = k.connect();
  expect(one.sent).toEqual([]);
  expect(k.revoke.ask(false)).toBe(true);
  expect(one.sent).toEqual([{ type: "revoke_all", request: first, epoch: 4, freeze: false }]);
  expect(k.revoke.state()).toEqual({ step: "sent", freeze: false, until: start + 10 * minute, left: true, kept: true, connected: true });
  // Another account on the same connection is no new connection.
  k.revoke.account(one.line, true);
  k.pass(minute);
  expect([one.sent.length, k.step]).toEqual([1, "unconfirmed"]);
  k.revoke.connection(false);
  const two = k.connect(), three = k.connect();
  expect([two.sent, three.sent]).toEqual([one.sent, one.sent]);
  expect(three.say(done(first))).toBe(true);
  expect([k.step, k.kept, k.waiting.size]).toEqual(["done", null, 0]);
  k.revoke.goodbye("revoked");
  expect([k.step, k.revoke.open()]).toEqual(["done", null]);
  const four = k.connect();
  k.pass(minute);
  expect([four.sent, k.step]).toEqual([[], null]);
});

test("ten seconds, a break or no connection is not confirmed", () => {
  const slow = kit();
  slow.connect();
  slow.revoke.ask(true);
  slow.pass(revokeTiming.answerMs - 250);
  expect(slow.step).toBe("sent");
  slow.pass(250);
  expect(slow.step).toBe("unconfirmed");
  const cut = kit();
  cut.connect();
  cut.revoke.ask(false);
  cut.revoke.connection(false);
  expect(cut.step).toBe("unconfirmed");
  const none = kit();
  none.revoke.ask(false);
  expect(none.revoke.state()).toMatchObject({ step: "unconfirmed", left: false });
  expect(none.connect().sent).toHaveLength(1);
  expect(none.revoke.state()).toMatchObject({ step: "unconfirmed", left: true });
});

test("one that the connection did not take, or that never left, is tried again on it", () => {
  let takes = false;
  const full = kit({ takes: () => takes }), line = full.connect();
  full.revoke.ask(false);
  expect(full.revoke.state()).toMatchObject({ step: "unconfirmed", left: false });
  takes = true;
  full.pass(revokeTiming.retryMs);
  expect(line.sent).toHaveLength(1);
  const stuck = kit(), waits = stuck.connect(false);
  stuck.revoke.ask(false);
  stuck.pass(revokeTiming.unsentMs - 1_000);
  expect(waits.sent).toHaveLength(1);
  stuck.pass(revokeTiming.lookMs + 1_000);
  expect(waits.sent).toEqual([waits.sent[0], waits.sent[0]]);
});

test("only the first answer in its exact form, to what was said on this connection, counts", () => {
  const wrong: [string, object][] = [
    ["wrong id", done("ff".repeat(16))], ["no id", { type: "revoke_result", saved: true, frozen: null }], ["more", { ...done(first), more: 1 }],
    ["saved", done(first, { saved: "yes" })], ["frozen", done(first, { frozen: true })], ["no frozen", { type: "revoke_result", request: first, saved: true }],
    ["old with more", { type: "revoke_old", request: first, saved: false }], ["old, wrong id", { type: "revoke_old", request: "ff".repeat(16) }]
  ];
  const k = kit(), one = k.connect();
  // Nothing was asked for yet.
  expect(() => one.say(done(first))).toThrow();
  k.revoke.ask(false);
  for (const [name, frame] of wrong) {
    expect(() => one.say(frame), name).toThrow("does not understand");
    expect([k.step, k.kept?.request], name).toEqual(["sent", first]);
  }
  k.revoke.connection(false);
  // After the break it was not said on any connection yet.
  expect(() => one.say(done(first))).toThrow();
  const two = k.connect();
  // The right answer from another connection.
  expect(() => one.say(done(first))).toThrow();
  expect(k.step).toBe("unconfirmed");
  two.say(done(first));
  expect(() => two.say(done(first))).toThrow();
  expect(k.step).toBe("done");
  const freeze = kit(), line = freeze.connect();
  freeze.revoke.ask(true);
  expect(() => line.say(done(first))).toThrow();
  line.say(done(first, { saved: false, frozen: false }));
  expect(freeze.revoke.state()).toEqual({ step: "done", saved: false, frozen: false });
});

test("an answer that comes after the operator took the request away, or after the ten minutes, still counts", () => {
  const k = kit(), one = k.connect();
  k.revoke.ask(false);
  k.revoke.forget();
  expect([k.step, k.kept]).toEqual([null, null]);
  expect([k.connect().sent, one.sent.length]).toEqual([[], 1]);
  // That it was not carried out is no news about a request that he took away.
  const gone = kit(), old = gone.connect();
  gone.revoke.ask(true);
  gone.revoke.forget();
  expect([old.say({ type: "revoke_old", request: first }), gone.step]).toEqual([false, null]);
  const late = kit(), line = late.connect();
  late.revoke.ask(false);
  late.pass(10 * minute);
  expect(late.step).toBe("over");
  line.say(done(first));
  expect(late.step).toBe("done");
  // A second request on the same connection reaches nobody, so its freeze was not done.
  const two = kit(), both = two.connect();
  two.revoke.ask(false);
  two.revoke.forget();
  two.revoke.ask(true);
  both.say(done(first));
  expect([two.revoke.state(), two.kept]).toEqual([{ step: "done", saved: true, frozen: false }, null]);
});

test("ten minutes end it by either clock, also through a sleep, and nothing is sent any more", () => {
  for (const [name, move] of [["both", { wall: 1, steady: 1 }], ["the wall stands", { wall: 0, steady: 1 }], ["the wall goes back", { wall: -1, steady: 1 }]] as const) {
    const k = kit();
    k.revoke.ask(true);
    k.pass(10 * minute - 250, move);
    expect(k.step, name).toBe("unconfirmed");
    k.pass(250, move);
    expect(k.revoke.state(), name).toEqual({ step: "over", freeze: true, asked: start });
    expect([k.kept, k.waiting.size, k.connect().sent], name).toEqual([null, 0, []]);
  }
  const asleep = kit(), line = asleep.connect();
  asleep.revoke.ask(false);
  asleep.sleep(10 * minute);
  expect([asleep.step, line.sent.length]).toEqual(["over", 1]);
});

test("a reload goes on with the same request and the time that is left", () => {
  const store = new Map<string, string>(), before = kit({ store });
  before.connect();
  before.revoke.ask(true);
  expect(before.kept).toEqual({ request: first, epoch: 4, freeze: true, asked: start, workspace });
  before.revoke.close();
  // The epoch of now is another one. The request stays what it was.
  const k = kit({ store, at: start + 9 * minute, epoch: 6 });
  expect(k.revoke.state()).toEqual({ step: "unconfirmed", freeze: true, until: start + 10 * minute, left: true, kept: true, connected: false });
  const line = k.connect();
  expect(line.sent).toEqual([{ type: "revoke_all", request: first, epoch: 4, freeze: true }]);
  expect(line.say({ type: "revoke_old", request: first })).toBe(false);
  expect([k.revoke.state(), k.kept, k.connect().sent]).toEqual([{ step: "old", freeze: true }, null, []]);
  store.set(revokePlace, JSON.stringify({ request: first, epoch: 4, freeze: true, asked: start, workspace }));
  const later = kit({ store, at: start + 9 * minute });
  later.pass(minute);
  expect(later.step).toBe("over");
});

test("what is read back counts only in its exact form, for this workspace and within its time", () => {
  const right = { request: first, epoch: 4, freeze: true, asked: start, workspace };
  const { freeze: _, ...short } = right;
  const never: [string, unknown, string | null][] = [
    ["older than ten minutes", { ...right, asked: start - 10 * minute }, "over"], ["days old", { ...right, asked: start - 5_000 * minute }, "over"],
    ["from later", { ...right, asked: start + 1 }, "over"], ["another workspace", { ...right, workspace: "B".repeat(43) }, null], ["one field less", short, null],
    ["one field more", { ...right, more: 1 }, null], ["id", { ...right, request: "x" }, null], ["epoch 0", { ...right, epoch: 0 }, null], ["epoch text", { ...right, epoch: "4" }, null],
    ["freeze", { ...right, freeze: 1 }, null], ["time", { ...right, asked: null }, null], ["null", null, null], ["list", [right], null]
  ];
  for (const [name, value, step] of never) {
    const store = new Map([[revokePlace, JSON.stringify(value)]]), k = kit({ store });
    expect([k.step, store.size, k.connect().sent], name).toEqual([step, 0, []]);
  }
  expect(kit({ store: new Map([[revokePlace, "{"]]) }).store.size).toBe(0);
  expect(kit({ store: new Map([[revokePlace, JSON.stringify(right)]]) }).connect().sent).toHaveLength(1);
});

test("without an epoch, a workspace or a free place nothing is asked, and without a storage the page says so", () => {
  for (const given of [{ epoch: null }, { begin: null }]) {
    const k = kit(given), line = k.connect();
    expect([k.revoke.ask(true), k.step, k.store.size, line.sent]).toEqual([false, null, 0, []]);
  }
  const k = kit({ broken: true }), line = k.connect();
  expect(k.revoke.ask(false)).toBe(true);
  expect(k.revoke.ask(true)).toBe(false);
  expect(k.revoke.state()).toMatchObject({ step: "sent", freeze: false, kept: false });
  line.say(done(first));
  expect(k.step).toBe("done");
});

test("two goodbyes end the request, and every other one leaves it", () => {
  for (const reason of ["revoked", "locked"] as const) {
    const k = kit();
    k.connect();
    k.revoke.ask(true);
    k.revoke.goodbye(reason);
    expect([k.step, k.revoke.open(), k.kept, k.connect().sent], reason).toEqual([null, { freeze: true, until: null }, null, []]);
    // In again: the note goes with the end that it was about.
    expect(k.revoke.open(), reason).toBeNull();
  }
  for (const reason of ["off", "removed", "idle", "expired", "signed_out", "shutdown", "slow", "tabs", "busy", "view_changed"] as const) {
    const k = kit();
    k.connect();
    k.revoke.ask(true);
    k.revoke.goodbye(reason);
    expect([k.step, k.revoke.open(), k.kept?.request], reason).toEqual(["unconfirmed", { freeze: true, until: start + 10 * minute }, first]);
    expect(k.connect().sent, reason).toHaveLength(1);
  }
});

test("another tab's own request stays in the storage", () => {
  const k = kit(), line = k.connect(), other = JSON.stringify({ request: "ab".repeat(16), epoch: 4, freeze: true, asked: start, workspace });
  k.revoke.ask(false);
  k.store.set(revokePlace, other);
  line.say(done(first));
  expect(k.store.get(revokePlace)).toBe(other);
});

test("a page that was closed sends nothing and waits for nothing", () => {
  const k = kit(), line = k.connect();
  k.revoke.ask(false);
  k.revoke.close();
  expect([k.waiting.size, k.wakes.length, k.revoke.ask(true)]).toEqual([0, 0, false]);
  k.revoke.account({ ...line.line, hash: new Uint8Array(32).fill(9) }, true);
  expect(line.sent).toHaveLength(1);
});

test("the page knows whether a connection stands, also before its account and after a goodbye", () => {
  const k = kit(), on = () => (k.revoke.state() as { connected: boolean }).connected;
  k.revoke.ask(false);
  expect(on()).toBe(false);
  k.revoke.connection(true);
  expect([on(), k.revoke.state()]).toMatchObject([true, { step: "unconfirmed", left: false }]);
  k.connect();
  k.revoke.connection(false);
  expect(on()).toBe(false);
  k.connect();
  expect(on()).toBe(true);
  k.revoke.goodbye("expired");
  expect(on()).toBe(false);
});

test("without a sign-in it is kept and not sent, and it goes on the same connection once he is signed in and the view is there", () => {
  const k = kit(), locked = k.connect(true, false);
  k.revoke.ask(true);
  k.pass(9 * minute);
  expect([locked.sent, k.kept?.request, k.revoke.state()]).toMatchObject([[], first, { step: "unconfirmed", left: false }]);
  k.revoke.account(locked.line, true);
  k.pass(30_000);
  expect(locked.sent).toEqual([]);
  k.revoke.viewed();
  expect(locked.sent).toMatchObject([{ request: first, epoch: 4 }]);
  // Locked again on it: what was said there is still answered.
  k.revoke.account(locked.line, false);
  expect(locked.say(done(first, { frozen: true }))).toBe(true);
  // A connection that begins signed in needs no view, and one that he asks for now waits for none.
  expect(kit({ store: new Map([[revokePlace, JSON.stringify({ request: first, epoch: 4, freeze: true, asked: start, workspace })]]) }).connect().sent).toHaveLength(1);
  const now = kit(), here = now.connect(true, false);
  now.revoke.account(here.line, true);
  now.revoke.ask(false);
  expect(here.sent).toHaveLength(1);
  const old = kit(), never = old.connect(true, false);
  old.revoke.ask(false);
  old.pass(10 * minute);
  old.revoke.account(never.line, true);
  old.revoke.viewed();
  expect([old.step, never.sent]).toEqual(["over", []]);
});

test("one that waits for the first view after a sign-in asks once for another connection, and never while that view is there", async () => {
  const k = kit(), one = k.connect(true, false);
  const turn = () => Promise.resolve();
  k.revoke.ask(false);
  k.revoke.account(one.line, true);
  k.pass(revokeTiming.viewMs - 500);
  await turn();
  expect([k.renewed, one.sent.length]).toEqual([0, 0]);
  k.pass(1_000);
  await turn();
  k.pass(30_000);
  await turn();
  expect([k.renewed, one.sent.length]).toEqual([1, 0]);
  k.revoke.connection(false);
  expect(k.connect().sent).toHaveLength(1);
  const seen = kit(), two = seen.connect(true, false);
  seen.revoke.ask(false);
  seen.revoke.account(two.line, true);
  seen.revoke.viewed();
  seen.pass(30_000);
  await turn();
  expect([seen.renewed, two.sent.length]).toEqual([0, 1]);
});
