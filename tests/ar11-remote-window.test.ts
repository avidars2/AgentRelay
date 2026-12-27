// #49, step A. The minutes after a proof in which the same browser needs no other one for most
// actions. The door is the one of the host with its real state and proofs, and for the freeze the
// real task service. The page, its passkey and the credential store are simulated.
import "./no-store.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { workKinds, type Outcome, type Work } from "../dashboard/src/contracts.js";
import { beatMs } from "../dashboard/src/live/contracts/channel.js";
import { stricterSent } from "../dashboard/src/shared/remote-view.js";
import { remoteRefusalOf, type Facts, type Move, type ProofMove } from "../dashboard/src/shared/remote-role.js";
import { createActionProvider } from "../src/dashboard/actions/index.js";
import type { RelayDoor } from "../src/dashboard/host/access.js";
import { createRequests, type Covering, type MayAct, type Proof } from "../src/dashboard/host/requests.js";
import type { Session } from "../src/dashboard/host/sessions.js";
import { createMinutes, type ProofMinutes } from "../src/dashboard/remote/minutes.js";
import { mayWait, ownFrame } from "../src/dashboard/remote/waiting.js";
import { createWindows, type CoveringTime } from "../src/dashboard/remote/window.js";
import { TaskService } from "../src/task-service.js";
import { sessionDouble, workspace } from "./ar4-actions-fixture.js";
import { disposable } from "./helpers.js";
import { id, minute, ready } from "./ar11-remote-kit.js";
import { laptopId, phoneId, right, signInKit, turn, wrong, type Tab } from "./ar11-remote-sign-in-kit.js";

const general = "This action is not allowed from here. This attempt did nothing.";
const needsProof = "This needs your passkey or password. This attempt did nothing.";
const changed = "Something changed in the meantime. Look at the latest state, then try again. This attempt did nothing.";
const refusal = (message: string) => ({ status: 403, body: { status: "denied", code: "forbidden", message } });
const settle = async () => { for (let i = 0; i < 8; i++) await turn(); };

let operations = 0;
// The kinds that name no version of the rules by themselves.
const bare = new Set(["message", "correct", "deliver", "verify", "resolve", "reconcile", "handoff", "device"]);
type Body = { kind: string; [field: string]: unknown };
const text = (body: Body, policyVersion = 1) => JSON.stringify({ operationId: `relay:w${++operations}`, expectedVersion: 1, ...!bare.has(body.kind) && { policyVersion }, ...body });
const about = (kind: string, more: object = {}, taskId = "t"): Body => ({ kind, taskId, taskVersion: 1, ...more });
const evidence = "Looked at it";
const thaw: Body = { kind: "freeze", enabled: false }, unpause: Body = { kind: "pause", agentId: "a", paused: false };
const approve = about("decide", { approvalId: "gate-1", approved: true, note: "Go on" });
// One action for each move that costs a proof.
const costly: Record<ProofMove, Body> = {
  freeze_off: thaw, pause_off: unpause, approve, verify: about("verify", { evidence }), later_end: { kind: "session", agentId: "a", confirmed: false, durationMs: 7_200_000 },
  handoff_stopped: about("handoff", { target: "new", evidence }), handoff_looser: about("handoff", { target: "looser", evidence }),
  correct_looser: about("correct", { instruction: "Do it in another way" }, "loose"), deliver_looser: about("deliver"), resolve: about("resolve", { evidence }),
  reconcile: about("reconcile", { evidence, outcome: "no_effect" }), chain_resume: { kind: "chain_resume", waiting: 0 },
  message_secret: { kind: "message", to: { kind: "agent", id: "a" }, text: "A text", taskId: null, replyTo: null, ackRequested: false, secretConfirmedFor: ["a"] },
  device_revoke: { kind: "device", machineId: "m", action: "revoke", fingerprint: "abcd" },
  no_end: { kind: "session", agentId: "a", confirmed: true, durationMs: null, noEndConfirmed: true },
  tier_to_b: { kind: "tier", agentId: "asking", tier: "B", confirmed: false },
  remove: { kind: "remove", agentId: "a", tasks: [{ taskId: "t", taskVersion: 1 }], failing: 0 }
};

// For windows without a task service.
const covering = (minutes: () => ProofMinutes): CoveringTime => ({ minutes, onFreeze() {} });

type Known = { work: Work | null; version: number; policy: number; facts: Partial<Facts> };
// The sign-in of the kit, with minutes, rules and tasks that a test can change.
async function windowKit(t: TestContext, options: { minutes?: number; now?: (() => ProofMinutes) | null; onFreeze?: CoveringTime["onFreeze"]; doorHas?: (door: RelayDoor) => RelayDoor } = {}) {
  let set: ProofMinutes = { minutes: options.minutes ?? 5, change: 1 };
  const known: Known = { work: "edit", version: 1, policy: 1, facts: {} };
  let viewSwitched = () => {}, freeze = () => {};
  const kit = await signInKit(t, { ...options.doorHas && { doorHas: options.doorHas }, more: {
    ...options.now !== null && { covering: { minutes: options.now ?? (() => set), onFreeze: options.onFreeze ?? (run => { freeze = run; }) } }, policy: () => known.policy,
    shown: { sent: stricterSent, onChange(end) { viewSwitched = end; } },
    facts: () => ({ now: kit.of.clock.now, endOf: () => 0, agentOf: agent => ({ role: "builder", tier: agent === "looser" ? "C" : agent === "asking" ? "A" : "B" }), stoppedOf: () => true, limitOf: () => "B",
      taskOf: task => ({ version: known.version, owner: task === "loose" ? "looser" : "old", hidden: false, work: known.work }), primaryOf: () => "looser", readersShown: () => true,
      elsewhere: () => "no", wakeOf: () => null, numberOf: () => null, restarts: () => undefined, ...known.facts })
  } });
  let refs = 0;
  // As a page does it that has its first view.
  const pages: Tab[] = [];
  function at(number = 1, how?: Parameters<typeof kit.tab>[1]) {
    const page = kit.tab(number, how);
    page.view();
    pages.push(page);
    return page;
  }
  // The door lets a page go that answers no beat.
  function pass(ms: number) {
    for (; ms >= beatMs && pages.some(page => page.open); ms -= beatMs) {
      kit.pass(beatMs);
      for (const page of pages) if (page.open && !page.ends.length) page.beat();
    }
    kit.pass(ms);
  }
  // Sends it and does not wait.
  function send(page: Tab, body: Body | string, value: string, more: object = {}) {
    const ref = `r${++refs}`;
    page.send({ type: "covered", ref, value, policyVersion: known.policy, body: typeof body === "string" ? body : text(body, known.policy), ...more });
    return ref;
  }
  const outcome = (page: Tab, ref: string) => {
    const frame = page.frames.find(item => item.type === "outcome" && item.ref === ref);
    return frame && { status: frame.status as number, body: frame.body as { status: string; message?: string } };
  };
  async function cover(page: Tab, body: Body | string, value: string, more: object = {}) {
    const ref = send(page, body, value, more);
    await settle();
    return outcome(page, ref);
  }
  // A touch for one covered action. The value is what the page got.
  async function opened(page: Tab, body: Body = unpause) {
    await kit.prove(page, text(body, known.policy));
    await settle();
    return page.last("window")?.value as string;
  }
  const list = () => kit.browsers.windows.list();
  // Refused as over, listed nowhere and told to the page.
  async function over(page: Tab, value: string, what: string) {
    const ran = kit.acts.calls.length;
    assert.deepEqual(await cover(page, unpause, value), refusal(needsProof), what);
    assert.deepEqual([kit.acts.calls.length, list().filter(({ browser }) => browser === page.browser), page.last("account")!.window], [ran, [], null], what);
  }
  return { ...kit, get browsers() { return kit.browsers; }, known, at, send, outcome, cover, opened, list, over, pass,
    choose(minutes: number) { set = { minutes, change: (set.change ?? 50) + 1 }; },
    damage() { set = { minutes: 0, change: null, damaged: true }; },
    freeze: () => { freeze(); }, switchView: () => { viewSwitched(); } };
}
type Kit = Awaited<ReturnType<typeof windowKit>>;
const ok = (answer: { status: number; body: { status: string } } | undefined, what = "") => assert.deepEqual([answer?.status, answer?.body.status], [200, "confirmed"], `${what} ${JSON.stringify(answer)}`);

// Opening.
test("a proof for a covered action opens the minutes, by passkey and by password, and the receipt says covered", async t => {
  for (const number of [1, 2]) {
    const kit = await windowKit(t), page = kit.at(number), other = kit.at(number);
    kit.pass(minute);
    const { now } = kit.of.clock, method = number === 1 ? "passkey" : "password";
    const value = await kit.opened(page);
    assert.equal(page.last("prove_with")!.minutes, 5);
    assert.equal(Buffer.from(value, "base64url").length, 32);
    assert.deepEqual(page.last("window"), { type: "window", value, until: now + 5 * minute });
    // Before the answer to the action, once, and to nobody else.
    assert.deepEqual(page.types().filter(type => ["window", "outcome"].includes(type)), ["window", "outcome"]);
    assert.equal(other.last("window"), undefined);
    for (const each of [page, other]) assert.deepEqual(each.last("account")!.window, { until: now + 5 * minute, count: 0 });
    kit.pass(2 * minute);
    ok(await kit.cover(page, thaw, value));
    const { covered, proven, transport, session } = kit.origins.at(-1)!;
    assert.deepEqual([covered, proven, transport, session], [{ method, at: now }, undefined, "relay", id(number)]);
    assert.ok(!("proven" in kit.origins.at(-1)!));
    assert.deepEqual(kit.origins[0], { transport: "relay", session: id(number), proven: { method, at: now } });
    // Another page of this browser that got the value from the first one.
    ok(await kit.cover(other, approve, value));
    for (const each of [page, other]) assert.deepEqual(each.last("account")!.window, { until: now + 5 * minute, count: 2 });
    assert.deepEqual(kit.list(), [{ browser: id(number), until: now + 5 * minute, count: 2 }]);
  }
});

test("a sign-in, an action with its own touch, 0 minutes, damaged minutes and none at all open nothing", async t => {
  const none = async (kit: Kit, page: Tab, what: string) => {
    assert.deepEqual([page.last("window"), kit.list(), page.last("account")!.window], [undefined, [], null], what);
  };
  const kit = await windowKit(t);
  kit.of.state.signOut(phoneId);
  const locked = kit.tab(1);
  await kit.prove(locked);
  assert.equal(locked.last("prove_with")!.minutes, 0);
  await none(kit, locked, "a sign-in");
  locked.view();
  await kit.prove(locked);
  await none(kit, locked, "a sign-in again");
  const page = kit.at(1);
  for (const move of ["later_end", "no_end", "tier_to_b", "chain_resume", "message_secret"] as const) {
    await kit.opened(page, costly[move]);
    assert.deepEqual([page.last("prove_with")!.minutes, kit.origins.at(-1)!.proven?.method], [0, "passkey"], move);
    await none(kit, page, move);
  }
  kit.known.work = "deploy";
  await kit.opened(page, approve);
  await none(kit, page, "a deploy");
  kit.known.work = "edit";
  for (const [what, prepare] of [["0 minutes", () => kit.choose(0)], ["damaged", kit.damage]] as const) {
    prepare();
    await kit.opened(page);
    assert.equal(page.last("prove_with")!.minutes, 0, what);
    await none(kit, page, what);
    assert.equal(kit.origins.at(-1)!.proven?.method, "passkey");
  }
  for (const now of [null, () => { throw Error("SECRET"); }, () => ({ minutes: 5, change: null, damaged: true }) as unknown as ProofMinutes]) {
    const bareKit = await windowKit(t, { now }), only = bareKit.at(1);
    await bareKit.opened(only);
    await none(bareKit, only, String(now));
    assert.equal(bareKit.origins.length, 1);
  }
});

test("without the minutes and the way to hear of a freeze together there is no window or no door", async t => {
  // Without the option every action asks for its own proof.
  const bareKit = await windowKit(t, { now: null }), page = bareKit.at(1);
  await bareKit.opened(page);
  assert.deepEqual([page.last("prove_with")!.minutes, page.last("window"), bareKit.list(), bareKit.acts.calls.length], [0, undefined, [], 1]);
  for (const value of ["", Buffer.alloc(32).toString("base64url")]) for (const body of [thaw, unpause, approve]) assert.deepEqual(await bareKit.cover(page, body, value), refusal(needsProof));
  assert.equal(bareKit.acts.calls.length, 1);
  // Asked for once, and before the door is taken.
  const steps: string[] = [], doorHas = (door: RelayDoor) => { steps.push("door"); return door; };
  await windowKit(t, { doorHas, onFreeze() { steps.push("freeze"); } });
  assert.deepEqual(steps.splice(0), ["freeze", "door"]);
  // A listener too many, and an option that is only half there.
  for (const onFreeze of [() => { throw Error("The freeze has its listener already"); }, null as never]) {
    await assert.rejects(signInKit(t, { doorHas, more: { covering: { minutes: () => ({ minutes: 5, change: 1 }), onFreeze } } }));
    assert.deepEqual(steps, []);
  }
});

test("no option makes a window longer than 120 minutes, and what is no whole number opens none", async t => {
  const of = await ready(t, 1), session = { id: phoneId, transport: "relay" as const, expires: of.clock.now + 1e12 };
  const lasts = (minutes: unknown) => {
    const windows = createWindows({ state: of.state, covering: covering(() => ({ minutes, change: 1 }) as ProofMinutes), clock: () => of.clock.now, steady: () => of.steady.now });
    const until = windows.open({ browser: phoneId, session, note: { method: "passkey", at: 1 }, change: 1 })?.show()?.until;
    return [windows.now().minutes, until && (until - of.clock.now) / minute];
  };
  for (const minutes of [1, 120]) assert.deepEqual(lasts(minutes), [minutes, minutes]);
  for (const minutes of [0, 121, 30 * 24 * 60, 1.5, -1, NaN, Infinity, "5", null, undefined]) assert.deepEqual(lasts(minutes), [0, undefined], String(minutes));
  // The page is told of none either.
  const kit = await windowKit(t, { minutes: 121 }), page = kit.at(1);
  await kit.opened(page);
  assert.deepEqual([page.last("prove_with")!.minutes, page.last("window"), kit.list()], [0, undefined, []]);
});

test("what changes between the prompt and the end of the proof opens nothing", async t => {
  const cases: [string, (kit: Kit) => void, boolean][] = [
    ["other minutes", kit => kit.choose(10), true], ["the same minutes again", kit => kit.choose(5), true], ["damaged minutes", kit => kit.damage(), true],
    ["the work is a deploy now", kit => { kit.known.work = "deploy"; }, true], ["a new rule", kit => { kit.known.policy = 2; }, false], ["another version of the task", kit => { kit.known.version = 2; }, false]
  ];
  for (const [what, change, runs] of cases) for (const when of ["at the prompt", "in the turn of the proof"]) for (const number of [1, 2]) {
    const kit = await windowKit(t), page = kit.at(number), body = text(approve), label = `${what} ${when} ${number}`;
    kit.ask(page, body);
    assert.equal(page.last("prove_with")!.minutes, 5);
    const sent = kit.answer(page, body), { onProven } = kit.of;
    if (when === "at the prompt") change(kit);
    // Stored, and not looked at again yet.
    else kit.of.onProven = browser => { onProven!(browser); change(kit); };
    page.send(sent);
    await settle();
    assert.deepEqual([page.last("window"), kit.list(), kit.acts.calls.length], [undefined, [], runs ? 1 : 0], label);
  }
});

test("a page that is gone before it gets the value leaves no window, and the others hear nothing of one", async t => {
  const cases: [string, (kit: Kit, page: Tab) => void][] = [
    ["closed", (_, page) => page.over()], ["its line breaks", (_, page) => { page.breaks = true; }], ["too much waits for it", (_, page) => { page.waiting = 1e9; }],
    ["the time of the request is up", kit => { kit.of.clock.now += 121_000; }], ["the session is over", kit => kit.door.end(kit.begun[0]!)]
  ];
  for (const [what, happen] of cases) for (const before of [false, true]) {
    const kit = await windowKit(t), other = kit.at(1), page = kit.at(1);
    const old = before ? await kit.opened(other) : null;
    const body = text(unpause);
    kit.ask(page, body);
    const { length } = other.frames;
    page.send(kit.answer(page, body));
    // The proof is stored and nothing was handed over yet.
    happen(kit, page);
    await settle();
    assert.deepEqual([kit.list(), page.last("window")], [[], undefined], what);
    if (other.open) assert.equal(other.last("account")!.window, null, what);
    // Not for a moment either.
    if (!before) assert.ok(other.frames.slice(length).every(({ type, window }) => type !== "account" || window === null), what);
    // The one before was replaced in the turn of the proof.
    if (old && other.open) await kit.over(other, old, what);
  }
});

// Which actions.
const [yes, no] = [true, false];
// Written out by hand, as in the test of the table.
const cells: Record<ProofMove, boolean | "work"> = {
  freeze_off: yes, pause_off: yes, approve: "work", verify: "work", later_end: no, handoff_stopped: yes, handoff_looser: yes,
  correct_looser: yes, deliver_looser: yes, message_secret: no, resolve: yes, reconcile: yes, chain_resume: no, device_revoke: yes,
  no_end: no, tier_to_b: no, remove: yes
};
const byWork: Record<Work, boolean> = {
  research: yes, documentation: yes, edit: yes, build: yes, commit: yes, assign: yes, push: yes, merge: yes, security: yes,
  upload: no, spend: no, deploy: no, destructive: no
};
test("each move that costs a proof, with every kind of work, passes only where the list says covered", async t => {
  const kit = await windowKit(t), page = kit.at(1), value = await kit.opened(page);
  let count = 0;
  for (const [move, body] of Object.entries(costly) as [ProofMove, Body][]) for (const work of [...workKinds, null]) {
    kit.known.work = work;
    const cell = cells[move], expected = cell !== "work" ? cell : work !== null && byWork[work], ran = kit.acts.calls.length;
    const answer = await kit.cover(page, body, value), what = `${move} ${work}`;
    if (expected) {
      ok(answer, what);
      count++;
      assert.deepEqual([!!kit.origins.at(-1)!.covered, kit.origins.at(-1)!.proven], [true, undefined], what);
    } else assert.deepEqual([answer, kit.acts.calls.length], [refusal(needsProof), ran], what);
  }
  assert.deepEqual(kit.list().map(item => item.count), [count]);
  // What is free goes the other way, and what is only at the machine is told so.
  kit.known.work = "edit";
  for (const [body, message] of [[{ kind: "freeze", enabled: true }, general], [{ kind: "remote_minutes", minutes: 120 }, "Only at the machine. How long one proof counts can only be turned down from a remote browser. This attempt did nothing."],
    [{ kind: "launch" }, general]] as const) assert.deepEqual(await kit.cover(page, body, value), refusal(message));
  assert.deepEqual(kit.list().map(item => item.count), [count]);
});

test("the limit of it: a page that has the value approves a merge, and a deploy that is called an edit is covered", async t => {
  const kit = await windowKit(t), page = kit.at(1), value = await kit.opened(page);
  kit.known.work = "merge";
  ok(await kit.cover(page, approve, value));
  // The word is that of whoever wrote the task. What the task does is not looked at.
  kit.known.work = "edit";
  ok(await kit.cover(page, about("decide", { approvalId: "deploy-the-site", approved: true, note: "It deploys" }), value));
});

test("an approval without a note is covered like one with a note, and needs the value just the same", async t => {
  const kit = await windowKit(t), page = kit.at(1), { note: _, ...bare } = approve, value = await kit.opened(page), ran = kit.acts.calls.length;
  for (const body of [bare, { ...bare, note: "" }] as Body[]) {
    kit.known.work = "edit";
    for (const wrongValue of ["", Buffer.alloc(32).toString("base64url")]) assert.deepEqual(await kit.cover(page, body, wrongValue), refusal(needsProof));
    // A deploy needs a proof of its own each time.
    kit.known.work = "deploy";
    assert.deepEqual(await kit.cover(page, body, value), refusal(needsProof));
  }
  assert.equal(kit.acts.calls.length, ran);
  kit.known.work = "edit";
  ok(await kit.cover(page, bare, value));
});

// The value.
test("the value counts only in its browser and session, and a new window makes the old one worthless", async t => {
  const kit = await windowKit(t), page = kit.at(1), other = kit.at(1), laptop = kit.at(2);
  const value = await kit.opened(page);
  for (const [what, wrongValue] of [["none", ""], ["another", Buffer.alloc(32).toString("base64url")], ["one letter more", value + "A"], ["one less", value.slice(1)],
    ["its hash", createHash("sha256").update(value).digest("base64url")]] as const) {
    assert.deepEqual(await kit.cover(other, unpause, wrongValue), refusal(needsProof), what);
  }
  assert.deepEqual(await kit.cover(laptop, unpause, value), refusal(needsProof));
  const laptops = await kit.opened(laptop);
  assert.notEqual(laptops, value);
  // Each its own, and one does not end the other.
  assert.deepEqual(await kit.cover(laptop, unpause, value), refusal(needsProof));
  ok(await kit.cover(laptop, unpause, laptops));
  ok(await kit.cover(page, unpause, value));
  kit.pass(minute);
  const next = await kit.opened(other);
  assert.notEqual(next, value);
  assert.deepEqual(await kit.cover(page, unpause, value), refusal(needsProof));
  ok(await kit.cover(page, unpause, next));
  assert.deepEqual(kit.list(), [{ browser: phoneId, until: kit.of.clock.now + 5 * minute, count: 1 }, { browser: laptopId, until: kit.of.clock.now + 4 * minute, count: 1 }]);
});

test("a window belongs to one session object, not to its name", async t => {
  const of = await ready(t, 1), session = { id: phoneId, transport: "relay" as const, expires: of.clock.now + 1e9 };
  const windows = createWindows({ state: of.state, covering: covering(() => ({ minutes: 5, change: 1 })), clock: () => of.clock.now, steady: () => of.steady.now });
  const { value } = windows.open({ browser: phoneId, session, note: { method: "passkey", at: 1 }, change: 1 })!.show()!;
  const finds = [windows.find(phoneId, session, value), windows.find(phoneId, { ...session }, value), windows.find(laptopId, session, value)];
  assert.deepEqual(finds.map(found => found !== null), [true, false, false]);
});

test("the value is in no account, action, table, receipt or error, and neither is its hash", async t => {
  const kit = await windowKit(t), page = kit.at(1), other = kit.at(1), value = await kit.opened(page);
  await kit.cover(page, unpause, value);
  await kit.cover(page, unpause, value, { policyVersion: 9 });
  await kit.cover(other, "no action", value);
  kit.browsers.windows.end(phoneId);
  const hash = createHash("sha256").update(value).digest();
  const frames = [...page.frames.filter(({ type }) => type !== "window"), ...other.frames];
  const places = JSON.stringify([frames, kit.acts.calls, kit.origins, kit.of.dump(), kit.list(), kit.of.state.log(), kit.browsers.windows, kit.view.provider.snapshot()]);
  for (const part of [value, hash.toString("hex"), hash.toString("base64"), hash.toString("base64url")]) assert.ok(!places.includes(part));
  assert.equal(page.types().filter(type => type === "window").length, 1);
});

// The object for the door.
test("a covering counts for one question, for its own action and session, and only the one that was made here", async t => {
  const caught: { session: Session; action: object; given: Covering }[] = [];
  let hold = false;
  const kit = await windowKit(t, { doorHas: door => ({ ...door, submit(session, body, onGone, given) {
    if (!hold) return door.submit(session, body, onGone, given);
    caught.push({ session, action: (body as { value: object }).value, given: given as Covering });
    return new Promise(() => {});
  } }) });
  const page = kit.at(1), asks = kit.asked.mayAct, value = await kit.opened(page);
  hold = true;
  // Two at once is the most, so there is a new kit of pages for each pair.
  kit.send(page, thaw, value);
  kit.send(page, unpause, value);
  const [first, second] = caught as [typeof caught[0], typeof caught[0]];
  assert.deepEqual(Object.getOwnPropertyDescriptors(first.given), Object.fromEntries([["covering", true], ["method", "passkey"], ["at", kit.of.clock.now]]
    .map(([name, value_]) => [name, { value: value_, writable: false, enumerable: true, configurable: false }])));
  const forged = [{ ...first.given }, Object.freeze({ ...first.given }), Object.freeze(structuredClone(first.given)), new Proxy(first.given, {}), Object.freeze(Object.create(first.given)),
    Object.freeze({ method: "passkey", at: first.given.at })];
  for (const other of forged) assert.equal(asks(first.action, first.session, other as unknown as Covering), false);
  // Its own action only, and the question used it up.
  assert.equal(asks(second.action, first.session, first.given), false);
  assert.equal(asks(first.action, first.session, first.given), false);
  assert.equal(asks(second.action, second.session, second.given), true);
  assert.equal(asks(second.action, second.session, second.given), false);
  assert.deepEqual(kit.list().map(({ count }) => count), [1]);
});

test("the receipt names the kind by a field of the object itself, and any other form does not run", async () => {
  const ran: object[] = [], mayAct: MayAct = () => true;
  const host = createRequests({ holds: () => true, mayAct, state: null as never, actionMs: 1_000, timers: { set: () => 0, clear() {} },
    actions: { capabilities: () => ({}), async submit(_, origin) { ran.push(origin); return { status: "confirmed" } as never; } } });
  const act = async (given: unknown) => (await host.submit({ id: "s", transport: "relay", expires: 1 }, { value: {} }, () => {}, given as Proof)).status;
  const note = { method: "passkey", at: 5 };
  assert.equal(await act(Object.freeze({ ...note })), 200);
  assert.equal(await act(Object.freeze({ covering: true, ...note })), 200);
  assert.deepEqual(ran, [{ transport: "relay", session: "s", proven: note }, { transport: "relay", session: "s", covered: note }]);
  for (const odd of [{ covering: true, ...note }, Object.freeze({ covering: false, ...note }), Object.freeze({ covering: 1, ...note }), Object.freeze({ covering: undefined, ...note }),
    Object.freeze({ get covering() { return true; }, ...note }), Object.freeze(Object.assign(Object.create({ covering: true }) as object, note)), Object.freeze({ covering: true, method: "key", at: 5 })]) {
    assert.equal(await act(odd), 403);
  }
  assert.equal(ran.length, 2);
});

// Endings. Each one before a use, and between the frame and the action.
const endings: [string, (kit: Kit, page: Tab) => unknown, "stays" | "goes"][] = [
  ["the wall clock alone", kit => { kit.of.clock.now += 5 * minute; }, "stays"],
  ["the steady clock alone", kit => { kit.of.steady.now += 5 * minute; }, "stays"],
  ["lower minutes", kit => kit.choose(1), "stays"], ["higher minutes", kit => kit.choose(120), "stays"], ["the same minutes again", kit => kit.choose(5), "stays"],
  ["0 and 5 minutes", kit => { kit.choose(0); kit.choose(5); }, "stays"], ["damaged minutes", kit => kit.damage(), "stays"],
  ["a new password for the other browser", kit => { kit.of.state.guard.rise(); }, "stays"],
  ["a freeze", kit => kit.freeze(), "stays"], ["End now at the machine", (kit, page) => assert.equal(kit.browsers.windows.end(page.browser), true), "stays"],
  ["End now on the page", (_, page) => page.send({ type: "end_window" }), "stays"],
  ["another view", kit => kit.switchView(), "goes"], ["the end of the session", kit => kit.door.end(kit.begun[0]!), "goes"],
  ["a sign-out", (kit, page) => kit.of.state.signOut(page.browser), "goes"], ["a removal", (kit, page) => void kit.of.state.remove(page.browser), "goes"],
  ["a revoke", kit => kit.of.state.revoke(), "goes"], ["off", kit => kit.of.state.turnOff(), "goes"], ["a stop", kit => void kit.browsers.stop(), "goes"]
];
test("each ending ends it, before the next use and between the frame and the action", async t => {
  for (const [what, end, after] of endings) for (const between of [false, true]) {
    const kit = await windowKit(t), page = kit.at(1), value = await kit.opened(page), label = `${what} ${between ? "between" : "before"}`;
    const ref = between ? kit.send(page, unpause, value) : null;
    end(kit, page);
    await settle();
    assert.equal(kit.acts.calls.length, 1, label);
    if (after === "stays") {
      if (ref) assert.deepEqual(kit.outcome(page, ref), refusal(needsProof), label);
      await kit.over(page, value, label);
      // A new touch opens a new one.
      const next = what !== "damaged minutes" ? await kit.opened(page) : null;
      if (next) ok(await kit.cover(page, unpause, next), label);
    } else {
      assert.ok(page.ends.length > 0, label);
      assert.deepEqual(kit.list(), [], label);
      if (ref) assert.equal(kit.outcome(page, ref), undefined, label);
    }
    await kit.of.idle();
  }
});

test("five wrong passwords of another browser leave the minutes of this one", async t => {
  const kit = await windowKit(t), page = kit.at(1), laptop = kit.at(2), value = await kit.opened(page), own = await kit.opened(laptop);
  assert.equal(kit.list().length, 2);
  for (let i = 0; i < 5; i++) await kit.prove(laptop, null, wrong);
  assert.deepEqual([laptop.ends, page.ends, kit.list().map(({ browser }) => browser)], [["locked"], [], [phoneId]]);
  ok(await kit.cover(page, unpause, value));
  // Its own minutes are over for good, also after it was let back in.
  assert.deepEqual(await kit.of.state.letBackOne(laptopId), { ok: true });
  const back = kit.tab(2);
  await kit.prove(back);
  back.view();
  await kit.over(back, own, "let back in");
});

test("another view leaves no window for the pages that come back", async t => {
  const kit = await windowKit(t), page = kit.at(1), value = await kit.opened(page);
  kit.switchView();
  const back = kit.at(1);
  assert.equal(back.frames[0]!.window, null);
  await kit.over(back, value, "another view");
});

test("every page of the browser hears of each end that leaves it there, and no other browser does", async t => {
  for (const [what, end, after] of endings) {
    if (after === "goes") continue;
    const kit = await windowKit(t), page = kit.at(1), other = kit.at(1), laptop = kit.at(2);
    await kit.opened(page);
    const seen = laptop.frames.filter(({ type }) => type === "account").length;
    assert.ok(other.last("account")!.window);
    end(kit, page);
    await settle();
    // A clock that is set and other minutes are noticed at the next beat of any page, which comes every 20 seconds.
    if (/clock|minutes/.test(what)) {
      laptop.beat();
      await settle();
    }
    assert.deepEqual([page.last("account")!.window, other.last("account")!.window], [null, null], what);
    assert.equal(laptop.frames.filter(({ type }) => type === "account").length, seen, what);
  }
});

test("the time runs out by itself, at the millisecond, and nothing makes it longer", async t => {
  const kit = await windowKit(t), page = kit.at(1), other = kit.at(1), timers = kit.waiting.size;
  await kit.prove(page, text(unpause));
  await settle();
  const value = page.last("window")!.value as string, { until } = page.last("window")!, provenAt = kit.row(1).provenAt, { expires } = kit.begun[0]!;
  for (let i = 0; i < 4; i++) {
    kit.pass(minute);
    ok(await kit.cover(page, unpause, value));
    assert.deepEqual([other.last("account")!.window, page.last("account")!.window], [{ until, count: i + 1 }, { until, count: i + 1 }]);
  }
  kit.pass(minute - 1);
  ok(await kit.cover(page, unpause, value));
  // A use is no proof. It moves neither the 30 days nor the session.
  assert.deepEqual([kit.row(1).provenAt, kit.begun[0]!.expires, page.last("account")!.expires], [provenAt, expires, expires]);
  assert.equal(kit.waiting.size, timers + 1);
  const { length } = page.frames;
  kit.pass(1);
  // Without a text of any page.
  assert.deepEqual([page, other].map(each => each.last("account")!.window), [null, null]);
  assert.ok(page.frames.length > length);
  await kit.over(page, value, "at the end");
  assert.equal(kit.waiting.size, timers);
});

test("a clock that is set back adds no time, and a computer that slept has used it up", async t => {
  const kit = await windowKit(t), page = kit.at(1), value = await kit.opened(page);
  kit.pass(3 * minute);
  kit.of.clock.now -= 2 * minute;
  ok(await kit.cover(page, unpause, value));
  kit.pass(2 * minute);
  await kit.over(page, value, "set back");
  const slept = await windowKit(t), there = slept.at(1), held = await slept.opened(there);
  slept.of.clock.now += 5 * minute;
  slept.of.steady.now += 1;
  await slept.over(there, held, "slept");
});

test("120 minutes end with a sign-in that has 30 left, and never reach past it", async t => {
  const of = await ready(t, 1), session = { id: phoneId, transport: "relay" as const, expires: of.clock.now + 30 * minute };
  const windows = createWindows({ state: of.state, covering: covering(() => ({ minutes: 120, change: 1 })), clock: () => of.clock.now, steady: () => of.steady.now });
  const { value, until } = windows.open({ browser: phoneId, session, note: { method: "password", at: 1 }, change: 1 })!.show()!;
  assert.deepEqual([until, windows.of(phoneId)?.until, windows.list()[0]!.until, windows.nextEnd()], [session.expires, session.expires, session.expires, 30 * minute]);
  of.clock.now += 30 * minute - 1;
  assert.ok(windows.find(phoneId, session, value));
  // A clock that gives no number leaves nothing.
  const { now } = of.clock;
  of.clock.now = NaN;
  assert.deepEqual([windows.find(phoneId, session, value), windows.list()], [null, []]);
  of.clock.now = now + 1;
  assert.deepEqual([windows.find(phoneId, session, value), windows.of(phoneId), windows.list()], [null, null, []]);
  // At the door a proof moves the sign-in first, so there are the full two hours.
  const kit = await windowKit(t, { minutes: 120 });
  kit.pass(30 * 24 * 60 * minute - 30 * minute);
  const page = kit.at(1), held = await kit.opened(page);
  assert.equal(page.last("window")!.until, kit.of.clock.now + 120 * minute);
  kit.pass(119 * minute);
  ok(await kit.cover(page, unpause, held));
  kit.pass(minute);
  await kit.over(page, held, "two hours");
});

test("a refused proof in that browser ends it, and nothing else about a proof does", async t => {
  const refused: [string, number, (kit: Kit, page: Tab) => unknown][] = [
    ["a wrong password", 2, (kit, page) => kit.prove(page, text(thaw), wrong)],
    ["a wrong password for a sign-in", 2, (kit, page) => kit.prove(page, null, wrong)],
    ["a wrong signature", 1, (kit, page) => { const body = text(thaw); kit.ask(page, body); page.send(kit.answer(page, body + " ")); }],
    ["a counter that went back", 1, (kit, page) => { kit.phone.counter = 1; return kit.prove(page, text(thaw)); }]
  ];
  for (const [what, number, fail] of refused) {
    const kit = await windowKit(t), page = kit.at(number), other = kit.at(number), another = kit.at(3 - number);
    const kept = await kit.opened(another), value = await kit.opened(page), ran = kit.acts.calls.length;
    await fail(kit, other);
    await settle();
    assert.equal(kit.acts.calls.length, ran, what);
    await kit.over(page, value, what);
    ok(await kit.cover(another, unpause, kept), what);
  }
  const harmless: [string, (kit: Kit, page: Tab) => unknown][] = [
    ["a prompt that stays open", (kit, page) => kit.ask(page, text(thaw))],
    ["one that is too old", (kit, page) => { const body = text(thaw); kit.ask(page, body); const sent = kit.answer(page, body); kit.pass(121_000); page.send(sent); }],
    ["a frame of no form", (_, page) => page.send({ type: "prove", ref: "none" })], ["another name", (_, page) => page.send({ type: "prove", ref: "none", password: right })],
    ["an action that needs none", (kit, page) => kit.ask(page, text({ kind: "freeze", enabled: true }))],
    ["a proof for a heavy action", (kit, page) => kit.prove(page, text(costly.chain_resume))], ["a sign-in", (kit, page) => kit.prove(page)],
    ["a lost connection", (_, page) => { page.over(); }], ["a malformed covered action", (_, page) => page.send({ type: "covered" })]
  ];
  for (const [what, happen] of harmless) for (const number of [1, 2]) {
    const kit = await windowKit(t), page = kit.at(number), value = await kit.opened(page);
    await happen(kit, kit.at(number));
    await settle();
    ok(await kit.cover(page, unpause, value), `${what} ${number}`);
  }
});

test("End now of a page ends the window of its own browser alone, and answers also when there is none", async t => {
  const kit = await windowKit(t), page = kit.at(1), other = kit.at(1), laptop = kit.at(2);
  const [value, kept] = [await kit.opened(page), await kit.opened(laptop)];
  other.send({ type: "end_window" });
  await kit.over(page, value, "End now");
  ok(await kit.cover(laptop, unpause, kept));
  const { length } = page.frames;
  page.send({ type: "end_window" });
  assert.deepEqual([page.frames.length, page.last("account")!.window, page.ends], [length + 1, null, []]);
  assert.equal(kit.browsers.windows.end(phoneId), false);
  page.send({ type: "end_window", browser: laptopId });
  assert.deepEqual([page.ends, kit.list().length], [["cut"], 1]);
});

test("a restart ends every window", async t => {
  const kit = await windowKit(t), page = kit.at(1), value = await kit.opened(page);
  assert.deepEqual(await kit.restart(), { ok: true });
  const back = kit.at(1);
  assert.equal(back.frames[0]!.window, null);
  await kit.over(back, value, "a restart");
});

// Asked again directly before the action.
test("an action that something overtook says so, and one that is no longer covered needs its own proof", async t => {
  const cases: [string, Body, (kit: Kit) => void, string][] = [
    ["a new rule", approve, kit => { kit.known.policy = 2; }, changed], ["a new rule, and an action that names none", costly.handoff_looser, kit => { kit.known.policy = 2; }, changed],
    ["another version of the task", approve, kit => { kit.known.version = 2; }, changed], ["the work is a deploy now", approve, kit => { kit.known.work = "deploy"; }, needsProof],
    ["a part is hidden now", approve, kit => { kit.known.facts = { taskOf: () => ({ version: 1, owner: "old", hidden: true, work: "edit" }) }; },
      "Only at the machine. Part of this request is hidden from a remote browser. Read it there. You can still reject it here. This attempt did nothing."],
    ["the facts throw", approve, kit => { kit.known.facts = { taskOf() { throw Error("SECRET"); } }; }, general]
  ];
  for (const [what, body, change, message] of cases) {
    const kit = await windowKit(t), page = kit.at(1), value = await kit.opened(page), ref = kit.send(page, body, value);
    change(kit);
    await settle();
    assert.deepEqual([kit.outcome(page, ref), kit.acts.calls.length, kit.list()[0]!.count], [refusal(message), 1, 0], what);
  }
  // Before the frame: the version that the page showed, and the one that the action names.
  const kit = await windowKit(t), page = kit.at(1), value = await kit.opened(page);
  for (const policyVersion of [0, 2]) for (const body of [thaw, costly.handoff_looser]) assert.deepEqual(await kit.cover(page, body, value, { policyVersion }), refusal(changed));
  assert.deepEqual(await kit.cover(page, text(thaw, 2), value), refusal(changed));
  assert.deepEqual(await kit.cover(page, { ...approve, taskVersion: 2 }, value), refusal(changed));
  assert.equal(kit.acts.calls.length, 1);
  // Tier C comes back only when the operator says so, and with a touch for just that.
  kit.known.facts = { agentOf: () => ({ role: "builder", tier: "C" }), endOf: () => 0 };
  for (const confirmed of [false, true]) assert.equal((await kit.cover(page, { ...costly.later_end, confirmed }, value))!.status, 403);
  assert.equal(kit.acts.calls.length, 1);
});

test("the minutes after a proof never cover a working session without an end, however it is asked for", async t => {
  const kit = await windowKit(t), page = kit.at(1), value = await kit.opened(page), none = { ...costly.later_end, confirmed: true, durationMs: null };
  for (const end of [0, kit.of.clock.now + 1e9, Infinity]) {
    kit.known.facts = { agentOf: () => ({ role: "builder", tier: "C" }), endOf: () => end };
    for (const [body, move] of [[none, "no_end"], [{ ...none, noEndConfirmed: true }, "no_end"], [{ ...costly.later_end, noEndConfirmed: true }, "no_end_mixed"],
      [{ kind: "tier", agentId: "a", tier: "A", confirmed: false, noEndConfirmed: true }, "tier_higher"]] as [Body, Move][]) {
      assert.deepEqual(await kit.cover(page, body, value), refusal(remoteRefusalOf(move)!), `${end} ${JSON.stringify(body)}`);
    }
  }
  assert.equal(kit.acts.calls.length, 1);
  assert.equal(kit.list()[0]!.count, 0);
});

test("a page that is gone before its covered action runs takes it along, and the others keep the time", async t => {
  for (const withOther of [true, false]) {
    const kit = await windowKit(t), page = kit.at(1), other = withOther ? kit.at(1) : null, value = await kit.opened(page);
    kit.send(page, unpause, value);
    page.over();
    await settle();
    assert.deepEqual([kit.acts.calls.length, kit.list().map(({ count }) => count)], [1, [0]], String(withOther));
    ok(await kit.cover(other ?? kit.at(1), unpause, value));
  }
});

test("the time ends when the door refuses the proven action itself, and stays when only the action is denied", async t => {
  const refusedAt = (change: (kit: Kit) => void) => {
    let armed = true;
    const made: Promise<Kit> = windowKit(t, { doorHas: door => ({ ...door, async submit(...asked) {
      if (armed) { armed = false; change(await made); }
      return door.submit(...asked);
    } }) });
    return made;
  };
  // The window was opened and shown, and then the last look of the door refuses.
  const kit = await refusedAt(made => { made.known.version = 2; }), page = kit.at(1), other = kit.at(1), value = await kit.opened(page, approve);
  assert.ok(value);
  assert.deepEqual([page.last("outcome")!.status, kit.acts.calls.length, kit.list()], [403, 0, []]);
  assert.deepEqual([page, other].map(each => each.last("account")!.window), [null, null]);
  kit.known.version = 1;
  await kit.over(other, value, "refused at the door");
  // By what the door answers.
  for (const [code, stays] of [[401, false], [403, false], [429, true], [500, true], [504, true]] as const) {
    let armed = true;
    const by = await windowKit(t, { doorHas: door => ({ ...door, submit(...asked) {
      if (!armed) return door.submit(...asked);
      armed = false;
      return Promise.resolve({ status: code, body: { error: "x" } });
    } }) }), there = by.at(1), held = await by.opened(there);
    if (stays) ok(await by.cover(there, unpause, held), String(code));
    else await by.over(there, held, String(code));
  }
  // The operator proved himself, and the action layer says no for a reason of its own.
  const denied = await windowKit(t), only = denied.at(1), answer = denied.acts.answer;
  denied.acts.answer = async () => ({ status: "denied", code: "failed", message: "There is no such task." });
  const kept = await denied.opened(only);
  assert.deepEqual([only.last("outcome")!.status, (only.last("outcome")!.body as { status: string }).status], [200, "denied"]);
  denied.acts.answer = answer;
  ok(await denied.cover(only, unpause, kept));
});

test("a proven action that the door refuses late ends only its own time, not a newer one of another page", async t => {
  for (const code of [401, 403]) {
    let refuse: (() => void) | null = null;
    const kit = await windowKit(t, { doorHas: door => ({ ...door, submit(...asked) {
      if (refuse) return door.submit(...asked);
      return new Promise(done => { refuse = () => done({ status: code, body: { error: "x" } }); });
    } }) }), page = kit.at(1), other = kit.at(1);
    const old = await kit.opened(page), value = await kit.opened(other);
    assert.ok(old && value && old !== value);
    refuse!();
    await settle();
    assert.equal(page.last("outcome")!.status, code);
    assert.ok(other.last("account")!.window, String(code));
    ok(await kit.cover(other, unpause, value), String(code));
    assert.deepEqual(await kit.cover(page, unpause, old), refusal(needsProof));
  }
});

test("what is shown is never more than the steady clock leaves", async t => {
  const kit = await windowKit(t), page = kit.at(1), value = await kit.opened(page);
  kit.pass(minute);
  kit.of.clock.now -= 4 * minute;
  ok(await kit.cover(page, unpause, value));
  const end = kit.of.clock.now + 4 * minute;
  assert.deepEqual([page.last("account")!.window, kit.list()], [{ until: end, count: 1 }, [{ browser: phoneId, until: end, count: 1 }]]);
  kit.pass(4 * minute);
  await kit.over(page, value, "at the time that was shown");
  // Set forward: the wall clock leaves less, and a part of a millisecond is no time.
  const ahead = await windowKit(t), there = ahead.at(1);
  await ahead.opened(there);
  const { until } = there.last("window")!;
  ahead.of.clock.now += minute;
  assert.equal(ahead.list()[0]!.until, until);
  ahead.of.clock.now -= minute;
  ahead.of.steady.now += 0.5;
  assert.equal(ahead.list()[0]!.until, until - 1);
});

test("a covered action that waits does not run after a refused proof in its browser", async t => {
  for (const number of [1, 2]) {
    let go = () => {}, hold = false;
    const kit = await windowKit(t, { doorHas: door => ({ ...door, async submit(...asked) {
      if (hold) await new Promise<void>(done => { go = done; });
      return door.submit(...asked);
    } }) }), page = kit.at(number), other = kit.at(number), value = await kit.opened(page);
    hold = true;
    const ref = kit.send(page, unpause, value), body = text(thaw);
    if (number === 2) await kit.prove(other, body, wrong);
    else { kit.ask(other, body); other.send(kit.answer(other, body + " ")); }
    await settle();
    assert.deepEqual([kit.outcome(page, ref), kit.list()], [undefined, []]);
    go();
    await settle();
    assert.deepEqual([kit.outcome(page, ref), kit.acts.calls.length], [refusal(needsProof), 1]);
  }
});

test("two covered actions of a browser can wait at once, the next is told so, and a freeze gets in", async t => {
  const kit = await windowKit(t), page = kit.at(1), laptop = kit.at(2), [value, kept] = [await kit.opened(page), await kit.opened(laptop)];
  const answers: (() => void)[] = [];
  kit.acts.answer = () => new Promise<Outcome>(done => { answers.push(() => done({ status: "confirmed", duplicate: false, version: 1, summary: "Done." })); });
  const ran = kit.acts.calls.length, busy = { status: 429, body: { status: "denied", code: "failed", message: "Too many actions wait for an answer. Nothing was sent. Try again in a moment." } };
  const refs = [kit.send(page, unpause, value), kit.send(page, thaw, value)];
  assert.deepEqual(await kit.cover(page, unpause, value), busy);
  // A page that goes frees no place.
  page.over();
  const back = kit.at(1);
  assert.deepEqual(await kit.cover(back, unpause, value), busy);
  assert.equal(kit.acts.calls.length, ran + 2);
  kit.send(laptop, unpause, kept);
  back.send({ type: "intent", id: 1, body: text({ kind: "freeze", enabled: true }) });
  await settle();
  assert.equal(kit.acts.calls.length, ran + 4);
  assert.equal(kit.list().find(({ browser }) => browser === phoneId)!.count, 2);
  for (const answer of answers.splice(0)) answer();
  await settle();
  const again = kit.send(back, unpause, value);
  await settle();
  answers[0]!();
  await settle();
  ok(kit.outcome(back, again));
  assert.equal(refs.some(ref => kit.outcome(back, ref)), false);
});

// Frames.
test("the two frames count only after the first view, with exactly their fields and at the size of an action", async t => {
  const frame = (more: object = {}) => JSON.stringify({ type: "covered", ref: "a", value: "v", policyVersion: 1, body: "{}", ...more });
  for (const place of ["signed_in", "locked", "enrolment"] as const) for (const sent of [frame(), '{"type":"end_window"}']) assert.equal(mayWait(place, sent), false);
  assert.equal(ownFrame(frame({ body: "x".repeat(20_000) }))?.type, "covered");
  assert.equal(ownFrame('{"type":"end_window"}')?.type, "end_window");
  for (const odd of [`{"type":"end_window","pad":"${"x".repeat(9_000)}"}`, `{"ref":"a","type":"covered","body":"${"x".repeat(9_000)}"}`, `{"type":"covered","type":"prove","password":"${"x".repeat(9_000)}"}`,
    `{"type":"covered","type":"prove_begin","body":"${"x".repeat(9_000)}"}`]) assert.equal(ownFrame(odd), null);

  const kit = await windowKit(t), page = kit.at(1), value = await kit.opened(page);
  for (const number of [1, 2]) for (const kind of ["covered", "end_window"]) {
    const waiting = kit.tab(number);
    waiting.send({ type: kind });
    assert.deepEqual([waiting.ends, waiting.frames.length], [["early"], 1], kind);
  }
  kit.of.state.signOut(laptopId);
  const locked = kit.tab(2);
  locked.page!.onText(frame({ value }));
  assert.deepEqual([locked.ends, kit.list().length], [["cut"], 1]);
  const { length } = page.frames;
  for (const more of [{ ref: "" }, { ref: "a b" }, { ref: "x".repeat(65) }, { ref: 1 }, { value: null }, { policyVersion: "1" }, { policyVersion: 1.5 }, { body: {} }, { more: 1 }]) page.send(frame({ value, body: text(unpause), ...more }));
  await settle();
  assert.deepEqual(page.frames.slice(length), Array(9).fill({ type: "refused", ...refusal(general) }));
  // A note as long as the action may be, and one byte more.
  const whole = text({ ...approve, note: "" }), most = 16_384;
  const sized = (bytes: number) => whole + " ".repeat(bytes - Buffer.byteLength(whole));
  assert.deepEqual(await kit.cover(page, sized(most + 1), value), refusal(general));
  ok(await kit.cover(page, text(approve) + " ".repeat(most - Buffer.byteLength(text(approve))), value));
  for (const odd of ["", "[]", "{", JSON.stringify({ kind: "freeze" }), text(thaw).replace("relay:", "local-"), text({ ...approve, note: "\ud800" })]) assert.deepEqual(await kit.cover(page, odd, value), refusal(general), odd);
  assert.equal(kit.acts.calls.length, 2);
});

// With the real task service and its ledger.
async function real(t: TestContext) {
  const db = new DatabaseSync(join(disposable(t), "tasks.sqlite"));
  t.after(() => db.close());
  let now = () => 1;
  const tasks = new TaskService(db, () => now());
  // Nothing here connects the freeze. createBrowsers() does it.
  const kit = await windowKit(t, { onFreeze: run => tasks.onFreeze(run) });
  now = () => kit.of.clock.now;
  const minutes = createMinutes({ db });
  const provider = createActionProvider({ db, tasks, viewVersion: () => 1, invalidate() {}, remoteMinutes: minutes });
  const policy = () => Number(tasks.operator({ op: "status" }).version);
  // The rule and the page go by the version that is stored.
  Object.defineProperty(kit.known, "policy", { get: policy });
  kit.acts.answer = input => provider.submit(input, kit.origins.at(-1)!);
  let local = 0;
  return { kit, db, tasks, provider, policy, minutes, here: (body: Body) => provider.submit({ operationId: `op-${++local}`, expectedVersion: 1, ...body, policyVersion: policy() }) };
}
const status = async (answer: Promise<Outcome>) => { const { status, ...more } = await answer; assert.equal(status, "confirmed", JSON.stringify(more)); };

test("every freeze of the task service ends all windows before it writes, and a resume ends none", async t => {
  const { kit, db, tasks, here } = await real(t), page = kit.at(1), laptop = kit.at(2);
  const both = async () => [await kit.opened(page, thaw), await kit.opened(laptop, thaw)] as const;
  const frozen = () => tasks.operator({ op: "status" }).frozen;
  const ways: [string, () => unknown][] = [
    ["at the machine", () => status(here({ kind: "freeze", enabled: true }))],
    ["from a page", async () => { laptop.send({ type: "intent", id: 1, body: text({ kind: "freeze", enabled: true }, kit.known.policy) }); await settle(); }],
    ["a command of the operator", () => tasks.operator({ op: "freeze", enabled: true })]
  ];
  for (const [what, freeze] of ways) {
    const [value, other] = await both();
    ok(await kit.cover(page, thaw, value), what);
    await status(here({ kind: "freeze", enabled: false }));
    assert.equal(kit.list().length, 2, "a resume ends none");
    await freeze();
    assert.equal(frozen(), true, what);
    await kit.over(page, value, what);
    await kit.over(laptop, other, what);
  }
  // While a covered resume waits: it does not undo the freeze.
  for (const [what, freeze] of ways) {
    const [held] = await both();
    await status(here({ kind: "freeze", enabled: false }));
    const ran = kit.acts.calls.length, first = what === "from a page";
    // Two texts of pages run in the order in which they came, so there the resume comes second.
    const early = first ? freeze() : null, ref = kit.send(page, { kind: "freeze", enabled: false }, held);
    await (early ?? freeze());
    await settle();
    assert.deepEqual([kit.outcome(page, ref)?.status, frozen()], [403, true], what);
    assert.equal(kit.acts.calls.length, ran + (first ? 1 : 0), what);
  }
  // One that fails has ended them all the same.
  const [value] = await both();
  db.exec("CREATE TRIGGER full BEFORE UPDATE OF frozen ON task_policy BEGIN SELECT RAISE(ABORT, 'full'); END");
  assert.notEqual((await here({ kind: "freeze", enabled: true })).status, "confirmed");
  assert.equal(frozen(), false);
  await kit.over(page, value, "the write fails");
  db.exec("DROP TRIGGER full");
});

test("what throws while windows end stops no freeze and leaves none of them", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const tasks = new TaskService(db);
  const seen: unknown[] = [];
  tasks.onFreeze(() => { seen.push(db.prepare("SELECT frozen FROM task_policy").get()!.frozen); throw Error("SECRET"); });
  assert.throws(() => tasks.onFreeze(() => {}), /already/);
  assert.doesNotThrow(() => tasks.operator({ op: "freeze", enabled: true }));
  assert.equal(tasks.operator({ op: "status" }).frozen, true);
  assert.equal(tasks.operator({ op: "freeze", enabled: false }).frozen, false);
  // Before the write, and not at the resume.
  assert.deepEqual(seen, [0]);
  const of = await ready(t, 2), clocks = { clock: () => of.clock.now, steady: () => of.steady.now };
  const windows = createWindows({ state: of.state, covering: covering(() => ({ minutes: 5, change: 1 })), ...clocks }), told: string[] = [];
  windows.onEnd(browser => { told.push(browser); throw Error("SECRET"); });
  for (const browser of [phoneId, laptopId]) windows.open({ browser, session: { id: browser, transport: "relay", expires: of.clock.now + 1e9 }, note: { method: "passkey", at: 1 }, change: 1 });
  windows.endAll();
  assert.deepEqual([told, windows.list()], [[phoneId, laptopId], []]);
});

test("only freeze() writes that everything is frozen", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".ts"));
  assert.ok(files.length > 50);
  const writes = files.flatMap(file => (readFileSync(join("src", file), "utf8").match(/(UPDATE|INTO)\s+task_policy\b[^`"]*/g) ?? []).map(found => [file, found]));
  // The table with its first row, the next version, and the one write of the freeze.
  assert.deepEqual(writes.map(([file, found]) => [file, found!.trim()]), [["task-authority.ts", "INTO task_policy VALUES (1,1,0);"],
    ["task-authority.ts", "UPDATE task_policy SET version=version+1"], ["task-authority.ts", "UPDATE task_policy SET frozen=?"]]);
});

test("the ledger keeps covered by name, and the history says which proof it was", async t => {
  const { kit, db, provider, policy } = await real(t), page = kit.at(2), at = kit.of.clock.now, value = await kit.opened(page, thaw);
  kit.pass(2 * minute);
  ok(await kit.cover(page, thaw, value));
  const [covered, proven] = provider.audit(null, 2);
  assert.deepEqual(covered!.origin, { transport: "relay", session: laptopId, covered: { method: "password", at } });
  assert.deepEqual(proven!.origin, { transport: "relay", session: laptopId, proven: { method: "password", at } });
  const time = new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const [last, before] = provider.history({}).entries;
  assert.ok(last!.summary.endsWith(` Covered by the password proof of ${time}, given for another action.`), last!.summary);
  assert.doesNotMatch(before!.summary, /Covered by/);
  // Nothing else of the origin gets in, and the value never.
  await provider.submit({ operationId: "relay:extra", expectedVersion: 1, kind: "freeze", enabled: false, policyVersion: policy() },
    { transport: "relay", session: "s", covered: { method: "passkey", at, more: value } as never });
  assert.deepEqual(provider.audit(null, 1)[0]!.origin, { transport: "relay", session: "s", covered: { method: "passkey", at } });
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) assert.ok(!JSON.stringify(db.prepare(`SELECT * FROM "${String(name)}"`).all()).includes(value));
});

test("with the stored minutes a choice ends the window, also 0 and back to 5, and none comes back", async t => {
  const { kit, minutes, here } = await real(t);
  const windows = createWindows({ state: kit.of.state, covering: covering(minutes.now), clock: () => kit.of.clock.now, steady: () => kit.of.steady.now });
  const session = { id: phoneId, transport: "relay" as const, expires: kit.of.clock.now + 1e9 };
  const open = () => windows.open({ browser: phoneId, session, note: { method: "passkey", at: 1 }, change: minutes.now().change })!.show()!.value;
  for (const choice of [[5], [0, 5], [120, 5]]) {
    const value = open();
    assert.ok(windows.find(phoneId, session, value));
    for (const number of choice) await status(here({ kind: "remote_minutes", minutes: number }));
    assert.equal(windows.find(phoneId, session, value), null, String(choice));
  }
});

test("a covered action never counts as a touch for a secret or for a longer working session", async t => {
  const held: { db: () => DatabaseSync } = { db: () => { throw Error("not yet"); } };
  const { sessions } = sessionDouble(() => held.db(), {}), sent: unknown[] = [];
  const f = workspace(t, { sessions, messages: { freeze() {}, async send(_intent, _to, proof) { sent.push(proof); return []; } } });
  held.db = () => f.db;
  const origin = { transport: "relay" as const, session: phoneId }, note = { method: "passkey" as const, at: 1 };
  const end = () => f.sessions().find(({ session }) => session === f.builder)!.expires, before = end();
  const longer = (kind: object) => f.actions.submit({ operationId: `relay:x${++operations}`, expectedVersion: f.view.version, kind: "session", agentId: f.builder, confirmed: true, durationMs: 28_800_000, policyVersion: f.policy() }, { ...origin, ...kind } as never);
  await longer({ covered: note });
  assert.equal(end(), before);
  await longer({ proven: note });
  assert.ok(end() > before);
  const secret = { kind: "message", to: { kind: "agent", id: f.builder }, text: "A text", taskId: null, replyTo: null, ackRequested: false, secretConfirmedFor: [f.builder] };
  for (const kind of [{ covered: note }, { proven: note }]) await f.actions.submit({ operationId: `relay:x${++operations}`, expectedVersion: f.view.version, ...secret }, { ...origin, ...kind } as never);
  assert.deepEqual(sent, [undefined, { secretProven: true }]);
});
