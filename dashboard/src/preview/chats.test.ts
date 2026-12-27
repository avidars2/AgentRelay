import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";
import { scenarios, type IntentBody } from "../contracts";
import { fixture, seed } from "../fixtures";
import { clockFrom } from "../shared/format";
import { noTasks, onlySupporting, ownOperator } from "../shared/elsewhere";
import { fillCopies, readWaiting, spendTotal, spendWakes, textBetween, writeToOperator } from "./chats";
import { apply, step } from "./engine";
import { setConnected } from "./people";
import { derive, wakeReasons } from "./rules";
import type { State } from "./types";

const agent = (state: State, id: string) => state.view.agents.find(item => item.id === id)!;
const last = (state: State) => state.view.messages.at(-1)!;
const rules = (state: State) => ({ policyVersion: state.view.policyVersion });
let operation = 0;
function done(state: State, body: IntentBody) {
  const result = apply(state, { operationId: `c-${++operation}`, expectedVersion: state.view.version, ...body });
  expect(result.outcome).toMatchObject({ status: "confirmed" });
  return result.state;
}
function settled(state: State) {
  for (let next = step(state); next; next = step(state)) state = next.state;
  return state;
}

const daysOf = (state: State, id: string) => Object.fromEntries(agent(state, id).wakes!.days.map(({ day, outcome, count }) => [`${day.slice(-2)} ${outcome}`, count]));
const wakesIn = (state: State) => state.history.filter(item => item.action.startsWith("wake "));

test("the reasons are sentences that the service writes", () => {
  const source = readFileSync(resolve("../src/dashboard/wake/index.ts"), "utf8").replace(/" \+\s*"/g, "");
  for (const reason of Object.values(wakeReasons)) expect(source).toContain(`"${reason}"`);
});

test("the refusal to wake an agent is the one of the service", () => {
  const sentence = "Nothing here can wake it.";
  const words = (name: string) => readFileSync(resolve(name), "utf8").match(new RegExp(`"[^"]*${sentence}"`))![0];
  expect(words("src/preview/chats.ts")).toBe(words("../src/dashboard/actions/waking.ts"));
});

test("the scenario shows what the service sends for each kind of chat", () => {
  const state = seed("Joined chats");
  expect(agent(state, "iris")).toMatchObject({ reach: { way: "wakes", reason: null }, textsWaiting: 0, wakes: { lastHour: 1 } });
  expect(daysOf(state, "iris")).toEqual({ "14 read": 1, "13 read": 1, "13 unread": 1 });
  expect(agent(state, "flint")).toMatchObject({ textsWaiting: 1, wakes: { lastHour: 2 },
    reach: { way: "on request", reason: "It had 2 wake-ups in the last hour, which is its wake limit." } });
  expect(daysOf(state, "flint")).toEqual({ "14 read": 2, "14 refused": 1 });
  expect(agent(state, "sable")).toMatchObject({ textsWaiting: 1, wakes: { lastHour: 0 }, reach: { way: "on request", reason: wakeReasons.ignored } });
  expect(daysOf(state, "sable")).toEqual({ "14 unread": 2, "14 refused": 1 });
  expect(state.view.clients[0]!.claims).toMatchObject({ client: "antigravity", folder: "/work/map-tools", wake: "listen" });
  // Each counted wake stands in the history too, in the words of the service.
  expect(wakesIn(state)).toHaveLength(10);
  expect(state.view.textWait).toEqual({ hours: 2, mostHours: 48, waitingSince: [75, 12, 6].map(ago => state.view.now - ago * 60_000) });
  expect(wakesIn(state).at(-1)).toMatchObject({ actor: "service", action: "wake refused", important: true,
    summary: "Flint: No wake-up through its open listen call. It had 2 wake-ups in the last hour, which is its wake limit." });
});

test("other scenarios report nothing about chats, like a service that does not know them", () => {
  const { view } = seed("Normal day");
  expect(view.waking ?? view.chains ?? view.textWait).toBeUndefined();
  expect(view.agents.some(item => "reach" in item || "claims" in item || "wakes" in item)).toBe(false);
  expect(view.capabilities.wake).toMatchObject({ available: false });
});

test("one wake covers all texts that wait, and a chat that is not woken reads when it looks", () => {
  let state = seed("Joined chats");
  textBetween(state, "sable", "iris");
  textBetween(state, "sable", "iris");
  expect(last(state)).toMatchObject({ sender: "sable", deliveries: [{ agent: "iris", state: "queued" }] });
  state = settled(state);
  expect(last(state).deliveries[0]!.state).toBe("delivered");
  expect(daysOf(state, "iris")).toMatchObject({ "14 read": 2 });
  expect(agent(state, "iris").wakes!.lastHour).toBe(2);

  textBetween(state, "iris", "sable");
  state = settled(state);
  expect(last(state).deliveries[0]).toMatchObject({ state: "queued", reason: "It waits until this agent looks for its messages." });
  expect(agent(state, "sable").textsWaiting).toBe(2);
  expect(daysOf(state, "sable")).toEqual({ "14 unread": 2, "14 refused": 2 });
  readWaiting(state, "sable");
  expect(last(state).deliveries[0]!.state).toBe("delivered");
  // It looked, so the next text wakes it again.
  expect(agent(state, "sable")).toMatchObject({ textsWaiting: 0, reach: { way: "wakes", reason: null } });
});

test("the sentences about a look at a limit are those of the service", () => {
  const hold = (name: string) => [/`Choose \$\{least\}[^`]*`/, /`At a limit on wake-ups[^`]*`/].map(part => readFileSync(resolve(name), "utf8").match(part)![0]);
  expect(hold("src/preview/chats.ts")).toEqual(hold("../src/dashboard/actions/waking.ts"));
});

test("a chat that used up its hour is refused once for each text, and woken when the limit is raised", () => {
  let state = seed("Joined chats");
  spendWakes(state, "iris");
  state = settled(state);
  expect(agent(state, "iris")).toMatchObject({ textsWaiting: 1, wakes: { lastHour: 30 },
    reach: { way: "on request", reason: "It had 30 wake-ups in the last hour, which is its wake limit." } });
  expect(daysOf(state, "iris")).toMatchObject({ "14 refused": 1 });
  spendWakes(state, "iris");
  expect(daysOf(state, "iris")).toMatchObject({ "14 refused": 1 });
  state = settled(done(state, { kind: "wake", agentId: "iris", enabled: true, perHour: 40, ...rules(state) }));
  expect(agent(state, "iris")).toMatchObject({ textsWaiting: 0, wakes: { lastHour: 31 }, reach: { way: "wakes", reason: null } });
});

test("a look that nobody was woken for counts, and at a limit it gets texts once in the time that is set", () => {
  let state = seed("Joined chats");
  // Iris had its hour. The text that comes for it waits.
  spendWakes(state, "iris");
  readWaiting(state, "iris");
  expect(agent(state, "iris")).toMatchObject({ textsWaiting: 0, wakes: { lastHour: 31 } });
  expect(agent(state, "iris").wakes!.days).toContainEqual({ day: "2026-09-14", route: "inbox", outcome: "read", count: 1 });
  expect(wakesIn(state).at(-1)!.summary).toBe("Iris: Looked at its inbox by itself and got messages that nobody had woken it for. This counts as a wake-up.");
  textBetween(state, "sable", "iris");
  readWaiting(state, "iris");
  expect(agent(state, "iris")).toMatchObject({ textsWaiting: 1, wakes: { lastHour: 31 } });
  state = done(state, { kind: "inbox_hold", minutes: 5, ...rules(state) });
  state.view.now = state.looked.iris! + 5 * 60_000 - 1;
  readWaiting(state, "iris");
  expect(agent(state, "iris").textsWaiting).toBe(1);
  state.view.now += 1;
  readWaiting(state, "iris");
  expect(agent(state, "iris").textsWaiting).toBe(0);
});

test("the switches and the limit of an hour stop a wake with their reason", () => {
  const start = seed("Joined chats");
  const reason = (state: State) => agent(state, "iris").reach!.reason;
  const all = done(start, { kind: "wake_all", enabled: false, policyVersion: 1 });
  expect(reason(all)).toMatch(/whole workspace/);
  expect(reason(done(all, { kind: "wake_all", enabled: true, ...rules(all) }))).toBeNull();
  expect(reason(done(start, { kind: "wake", agentId: "iris", enabled: false, perHour: 5, policyVersion: 1 }))).toMatch(/this agent/);
  const few = done(start, { kind: "wake", agentId: "iris", enabled: true, perHour: 1, ...rules(start) });
  expect(reason(few)).toBe("It had 1 wake-up in the last hour, which is its wake limit.");
  expect(reason(done(few, { kind: "freeze", enabled: true, ...rules(few) }))).toMatch(/frozen/);
  // The number that goes with it never stops turning waking off.
  expect(agent(done(start, { kind: "wake", agentId: "iris", enabled: false, perHour: 900, policyVersion: 1 }), "iris").wake)
    .toEqual({ enabled: false, perHour: 120 });
  // Approvals given before stay good, because no authority changed.
  expect(few.view.policyVersion).toBe(start.view.policyVersion);
});

test("the total of the workspace stops every chat, and room goes to the one with the fewest wakes", () => {
  let state = seed("Joined chats");
  const total = (now: State) => now.view.waking!.total;
  expect(total(state)).toEqual({ perHour: 100, most: 600, lastHour: 3, roomAt: null });
  spendTotal(state);
  expect(total(state)).toMatchObject({ lastHour: 100, roomAt: state.view.now + 10 * 60_000 });
  textBetween(state, "sable", "iris");
  state = settled(state);
  expect(last(state).deliveries[0]!.state).toBe("queued");
  expect(agent(state, "iris").reach!.reason)
    .toBe(`The whole workspace had 100 wake-ups in the last hour, and its limit is 100. There is room again at ${clockFrom(total(state).roomAt!)}.`);
  // Its own limit comes first, and a total never lifts it.
  expect(agent(state, "flint").reach!.reason).toMatch(/^It had 2 wake-ups/);
  state = settled(done(state, { kind: "wake", agentId: "flint", enabled: true, perHour: 30, ...rules(state) }));
  expect(agent(state, "flint").textsWaiting).toBe(1);
  // One place: Iris had one wake, Flint two, though the text for Flint is older.
  state = settled(done(state, { kind: "wake_total", perHour: 101, ...rules(state) }));
  expect([agent(state, "iris").textsWaiting, agent(state, "flint").textsWaiting, total(state).lastHour]).toEqual([0, 1, 101]);
  state = settled(done(state, { kind: "wake_total", perHour: 200, ...rules(state) }));
  expect([agent(state, "flint").textsWaiting, total(state).roomAt]).toEqual([0, null]);
});

test("a text of the operator wakes its chat at the limits, counts, and takes the others along", () => {
  const mine = (id: string): IntentBody => ({ kind: "message", to: { kind: "agent", id }, text: "Look now", taskId: null, replyTo: null, ackRequested: false });
  const total = (now: State) => now.view.waking!.total;
  let state = settled(seed("Joined chats"));
  // Flint had its two wakes of this hour, and the whole workspace all of its own.
  spendTotal(state);
  expect(agent(state, "flint").reach!.yours).toEqual({ way: "wakes while it listens", reason: null });
  expect(agent(state, "flint").textsWaiting).toBe(1);
  state = settled(done(state, mine("flint")));
  expect(agent(state, "flint")).toMatchObject({ textsWaiting: 0, wakes: { lastHour: 3 } });
  expect(total(state).lastHour).toBe(101);
  // Sable left two notices unread. That rule holds for the operator too.
  const { yours } = agent(state, "sable").reach!;
  expect(yours).toEqual({ way: "on request", reason: wakeReasons.ignored });
  state = settled(done(state, mine("sable")));
  expect([last(state).deliveries[0]!.state, total(state).lastHour]).toEqual(["queued", 101]);
  // Nor does his text get through a switch.
  state = settled(done(done(state, { kind: "wake_all", enabled: false, ...rules(state) }), mine("iris")));
  expect([last(state).deliveries[0]!.state, agent(state, "iris").reach]).toEqual(["queued", { way: "on request", reason: wakeReasons.all }]);
});

test("a Codex chat is shown with the program of its version", () => {
  const state = seed("Joined chats");
  const [path, code] = state.view.waking!.codex!.programs;
  expect(agent(state, "sable").wakeProgram).toEqual({ program: code!.program, from: "vscode", fits: true });
  expect(agent(state, "iris").wakeProgram).toBeUndefined();
  agent(state, "sable").claims!.version = "0.1.0";
  derive(state);
  // The first one is in a folder where a chat worked, until that folder is removed.
  expect(agent(state, "sable").wakeProgram).toEqual({ program: code!.program, from: "vscode", fits: false, insteadOf: path!.program });
  const after = done(state, { kind: "forget_folder", folder: "/work/old-tools", ...rules(state) });
  expect(agent(after, "sable").wakeProgram).toEqual({ program: path!.program, from: "path", fits: false });
  expect(after.view.waking!.codex!.folders).toEqual([]);
});

test("the sentence about the total is the one of the service", () => {
  const sentence = (name: string) => readFileSync(resolve(name), "utf8").match(/`The whole workspace had[\s\S]*?room again at/)![0]
    .replace(/total\.|\s+/g, "");
  expect(sentence("src/preview/rules.ts")).toBe(sentence("../src/dashboard/wake/index.ts"));
  const refusal = /`Choose at most [^`]*whole workspace\.`/;
  const words = (name: string) => readFileSync(resolve(name), "utf8").match(refusal)![0].replace(/\$\{[^}]*\}/, "N");
  expect(words("src/preview/chats.ts")).toBe(words("../src/dashboard/actions/waking.ts"));
});

function round(state: State, from: string, to: string) {
  textBetween(state, from, to);
  readWaiting(state, to);
}
const ended = (state: State) => state.view.chains!.ended;
// Three texts at a limit of two, so the last one is refused.
function stopped() {
  let state = seed("Joined chats");
  state = done(state, { kind: "chain", limit: 2, ...rules(state) });
  round(state, "sable", "iris");
  round(state, "iris", "sable");
  round(state, "sable", "iris");
  return state;
}

test("a look that the operator asked for is no wake", () => {
  const state = seed("Joined chats");
  const wakes = structuredClone(agent(state, "iris").wakes);
  textBetween(state, "sable", "iris");
  readWaiting(state, "iris");
  expect(last(state).deliveries[0]!.state).toBe("delivered");
  expect(agent(state, "iris").wakes).toEqual(wakes);
});

test("a chain ends at its limit, and nothing of the refused text is stored", () => {
  const state = stopped();
  const sent = state.view.messages.length;
  const row = { at: state.view.now, sender: "sable", to: { kind: "agent", id: "iris" }, replyTo: last(state).id, limit: "chain" };
  expect(ended(state)).toEqual([row]);
  // The first refusal is kept. The service writes nothing in the history for it.
  state.view.now += 1_000;
  textBetween(state, "sable", "iris");
  expect(ended(state)).toEqual([row]);
  expect(state.view.messages).toHaveLength(sent);
  expect(state.history.some(item => item.action === "chain_end")).toBe(false);
});

test("in the time without the operator no chain ends, and afterwards each one counts from 0", () => {
  let state = seed("Joined chats");
  state = done(state, { kind: "chain", limit: 2, ...rules(state) });
  state = done(state, { kind: "unattended", hours: 1, ...rules(state) });
  expect(state.view.chains!.unattended!.until).toBe(state.view.now + 60 * 60_000);
  const volley = (most: number) => { for (let at = 0; at < most && !ended(state).length; at++) {
    const [from, to] = at % 2 ? ["iris", "sable"] : ["sable", "iris"];
    textBetween(state, from!, to!);
    readWaiting(state, to!);
    if (ended(state).length) return at;
  } return most; };
  expect(volley(9)).toBe(9);
  state.view.now += 60 * 60_000;
  expect(volley(9)).toBe(2);
  expect(state.view.chains!.unattended!.until).toBeNull();
  state = done(state, { kind: "unattended", hours: 5, ...rules(state) });
  expect(ended(state)).toEqual([]);
  state = done(state, { kind: "freeze", enabled: true, ...rules(state) });
  expect(state.view.chains!.unattended!.until).toBeNull();
  expect(apply(state, { operationId: "frozen", expectedVersion: 1, kind: "unattended", hours: 5, ...rules(state) }).outcome).toMatchObject({ code: "frozen" });
});

test("the number of one agent still counts in the time without the operator, and goes on after it", () => {
  let state = seed("Joined chats");
  state = done(state, { kind: "write_limit", limit: 3, ...rules(state) });
  state = done(state, { kind: "unattended", hours: 1, ...rules(state) });
  const say = () => { textBetween(state, "sable", "iris"); readWaiting(state, "iris"); return ended(state).length; };
  expect([say(), say()]).toEqual([0, 0]);
  const more = structuredClone(state);
  expect([say(), say()]).toEqual([0, 1]);
  expect(ended(state)).toMatchObject([{ sender: "sable", limit: "perAgent" }]);
  // Two were written in that time, so one is left after it.
  state = done(more, { kind: "unattended", hours: null, ...rules(more) });
  expect([say(), say()]).toEqual([0, 1]);
});

test("an unread text counts for the chain too", () => {
  let state = seed("Joined chats");
  state = done(state, { kind: "chain", limit: 1, ...rules(state) });
  textBetween(state, "sable", "iris");
  textBetween(state, "iris", "sable");
  expect(ended(state)).toMatchObject([{ sender: "iris", limit: "chain" }]);
});

test("only a text to an agent, a resume and the button start the chains again", () => {
  const to = (body: Partial<Extract<IntentBody, { kind: "message" }>>): IntentBody => ({ kind: "message", to: { kind: "agent", id: "flint" },
    text: "Go on", taskId: null, replyTo: null, ackRequested: false, ...body });
  const keep: ((state: State) => IntentBody)[] = [
    state => ({ kind: "tier", agentId: "flint", tier: "A", confirmed: false, ...rules(state) }),
    state => ({ kind: "wake", agentId: "iris", enabled: true, perHour: 9, ...rules(state) }),
    state => ({ kind: "wake_all", enabled: false, ...rules(state) }),
    state => ({ kind: "chain", limit: 1, ...rules(state) }),
    state => ({ kind: "pause", agentId: "flint", paused: true, ...rules(state) }),
    state => ({ kind: "session", agentId: "sable", confirmed: false, durationMs: 7_200_000, ...rules(state) })
  ];
  for (const body of keep) {
    const before = stopped();
    expect(ended(done(before, body(before))), body(before).kind).toHaveLength(1);
  }
  const paused = stopped();
  const frozen = done(paused, { kind: "freeze", enabled: true, ...rules(paused) });
  expect(ended(frozen)).toHaveLength(1);
  for (const [before, body] of [
    [stopped(), to({})], [stopped(), to({ to: { kind: "role", role: "builder" } })],
    [frozen, { kind: "freeze", enabled: false, ...rules(frozen) }],
    [paused, { kind: "pause", agentId: "flint", paused: false, ...rules(paused) }],
    [stopped(), { kind: "chain_resume", ...rules(paused) }],
    [stopped(), { kind: "chain", limit: 3, ...rules(paused) }]
  ] as [State, IntentBody][]) expect(ended(done(before, body)), body.kind).toEqual([]);
  const free = done(stopped(), { kind: "chain_resume", ...rules(paused) });
  const sent = free.view.messages.length;
  round(free, "sable", "iris");
  expect(free.view.messages).toHaveLength(sent + 1);
});

test("one agent may write only so many texts, to agents and to the operator apart", () => {
  const state = seed("Joined chats");
  state.view.chains!.perAgent = 2;
  for (let count = 0; count < 3; count++) textBetween(state, "sable", "iris");
  writeToOperator(state, "sable");
  expect(ended(state)).toMatchObject([{ to: { id: "iris" }, limit: "perAgent" }, { to: { id: "operator" }, limit: "perAgent" }]);
});

test("full copies end when the orchestrator reads, and not by the button", () => {
  let state = seed("Joined chats");
  fillCopies(state, "iris");
  expect(state.view.chains!.copiesFull).toMatchObject([{ sender: "rowan", to: { kind: "agent" } }]);
  expect(agent(state, "iris").textsWaiting).toBe(10);
  // It was woken for them and has not looked.
  expect(daysOf(state, "iris")).toMatchObject({ "14 asked": 1, "14 read": 1 });
  state = done(state, { kind: "chain_resume", ...rules(state) });
  expect(state.view.chains!.copiesFull).toHaveLength(1);
  readWaiting(state, "iris");
  expect(state.view.chains!.copiesFull).toEqual([]);
  expect(agent(state, "iris").textsWaiting).toBe(0);
  expect(daysOf(state, "iris")).toEqual({ "14 read": 2, "13 read": 1, "13 unread": 1 });
  expect(wakesIn(state).at(-1)).toMatchObject({ action: "wake read", summary: expect.stringMatching(/The chat looked at its inbox\.$/) });
});

test("closing a route or tier A fails the text that waits, and the writer goes on only with both", () => {
  for (const body of [{ kind: "route", from: "orchestrator", to: "builder", tier: null },
    { kind: "tier", agentId: "iris", tier: "A", confirmed: false }] as const) {
    const before = seed("Joined chats");
    const state = done(before, { ...body, ...rules(before) });
    const waited = state.view.messages.find(item => item.text === "Good. Which files did you change?")!;
    expect(waited.deliveries[0]).toMatchObject({ agent: "sable", state: "failed", reason: expect.stringContaining("access rules") });
    expect(agent(state, "sable").textsWaiting).toBe(0);
    const { version } = state.view;
    textBetween(state, "iris", "sable");
    expect(state.view.version).toBe(version);
  }
});

test("a chat of another computer is shown as the service shows it", () => {
  const start = seed("Paired computers");
  const own = { available: false, reason: ownOperator };
  const all = (state: State) => state.view.agents.map(item => [item.id, item.machine]).filter(([, machine]) => machine !== "studio");
  expect(all(start)).toEqual([["moss", "remote"], ["heron", "mobile"]]);
  expect(agent(start, "heron")).toMatchObject({ reach: null, wake: null, textsWaiting: 0, messaging: own, claims: { wake: "none", folder: "map-tools" } });
  expect(agent(start, "heron")).not.toHaveProperty("wakes");
  expect(agent(start, "heron").kind).toBe("remote");
  expect(agent(start, "heron")).not.toHaveProperty("unlisted");
  expect(agent(start, "moss")).toMatchObject({ kind: "remote", unlisted: true, state: "offline", claims: null, messaging: own });
  expect(start.view.clients).toMatchObject([{ kind: "remote", machine: "remote" }]);
  expect(ended(start)).toMatchObject([{ sender: "heron", reported: true }]);

  const grant = { kind: "grant", clientId: start.view.clients[0]!.id, name: "Linden", role: "orchestrator", tier: "B",
    confirmed: false, durationMs: 7_200_000 } as const;
  const refused = (state: State, body: IntentBody) => apply(state, { operationId: `c-${++operation}`, expectedVersion: state.view.version, ...body }).outcome;
  // Also when nobody holds the role.
  const empty = done(start, { kind: "revoke", agentId: "iris", ...rules(start) });
  const state = done(empty, { ...grant, ...rules(empty) });
  expect(agent(state, "linden")).toMatchObject({ primary: false, machine: "remote", reach: null, wake: null, messaging: own });
  const sentence = onlySupporting.orchestrator;
  expect(refused(state, { kind: "role", agentId: "linden", role: "orchestrator", primary: true, ...rules(state) }))
    .toMatchObject({ status: "denied", code: "forbidden", message: sentence });
  expect(refused(state, { kind: "replace", agentId: "iris", replacementId: "linden", evidence: "Try", tasks: [], ...rules(state) }))
    .toMatchObject({ status: "denied", code: "forbidden", message: sentence });
  expect(refused(state, { kind: "wake", agentId: "linden", enabled: true, perHour: 5, ...rules(state) }))
    .toMatchObject({ status: "denied", message: expect.stringMatching(/Nothing here can wake it\.$/) });

  // Builder too, and no task by any way.
  const flint = done(start, { kind: "revoke", agentId: "flint", ...rules(start) });
  const builder = done(flint, { ...grant, role: "builder", ...rules(flint) });
  expect(agent(builder, "linden").primary).toBe(false);
  expect(refused(builder, { kind: "role", agentId: "linden", role: "builder", primary: true, ...rules(builder) }))
    .toMatchObject({ status: "denied", code: "forbidden", message: onlySupporting.builder });
  const day = done(start, { ...grant, role: "builder", ...rules(start) });
  const task = day.view.tasks.find(item => item.id === "load-stall")!;
  expect(task.owner).toBe("sable");
  const moves = { target: "linden", evidence: "Try", taskId: task.id, taskVersion: task.version };
  expect(refused(day, { kind: "handoff", ...moves })).toMatchObject({ code: "forbidden", message: noTasks });
  const tasks = [{ taskId: task.id, taskVersion: task.version }];
  expect(refused(day, { kind: "replace", agentId: "flint", replacementId: "linden", evidence: "Try", tasks: [], ...rules(day) }))
    .toMatchObject({ code: "forbidden", message: onlySupporting.builder });
  const second = done(day, { kind: "role", agentId: "sable", role: "builder", primary: true, ...rules(day) });
  expect(refused(second, { kind: "replace", agentId: "flint", replacementId: "linden", evidence: "Try", tasks, ...rules(second) }))
    .toMatchObject({ code: "forbidden", message: noTasks });
  // It can be primary reviewer.
  expect(agent(done(start, { kind: "role", agentId: "heron", role: "reviewer", primary: true, ...rules(start) }), "heron").primary).toBe(true);
  // One that is not listed is no waiting client after its access ended.
  const cleared = done(start, { kind: "revoke", agentId: "moss", ...rules(start) });
  // It owns and directs no open task, so it is not on the list either.
  expect(cleared.view.agents.map(item => item.id)).not.toContain("moss");
  expect(cleared.unlisted).not.toContain("moss");
  expect(cleared.view.clients).toHaveLength(1);

  // Its words are forgotten while its computer is away. The reason stays.
  setConnected(state, "mobile", false);
  derive(state);
  expect(agent(state, "heron")).toMatchObject({ claims: null, state: "offline", messaging: own });
  setConnected(state, "mobile", true);
  derive(state);
  expect(agent(state, "heron").claims).toMatchObject({ client: "claude-code" });
  // While a task keeps it on the list it still reads as one of another computer.
  const busy = structuredClone(state);
  busy.view.tasks.find(item => item.id === "load-stall")!.owner = "heron";
  const kept = agent(done(busy, { kind: "revoke", agentId: "heron", ...rules(busy) }), "heron");
  expect(kept).toMatchObject({ session: null, kind: "remote" });
  // What stops a message now is that its session is over.
  expect(kept.messaging).not.toMatchObject(own);
  expect(kept).not.toHaveProperty("unlisted");
  const gone = done(state, { kind: "revoke", agentId: "heron", ...rules(state) });
  expect(gone.view.agents.map(item => item.id)).not.toContain("heron");
  expect(gone.view.clients.at(-1)).toMatchObject({ machine: "mobile", claims: { wake: "none" } });
});

test("chats with a way to be woken joined on the computer of the workspace", () => {
  for (const scenario of scenarios) for (const item of [...fixture(scenario).agents, ...fixture(scenario).clients]) {
    if (!item.claims) continue;
    const local = item.machine === "studio";
    expect(item.claims.wake === "none", item.id).toBe(!local);
    expect(item.claims.folder!.includes("/"), item.id).toBe(local);
  }
});

test("two agents that name one Codex thread are both not woken until one is revoked", () => {
  const state = seed("Joined chats");
  for (const id of ["rowan", "moss"]) expect(agent(state, id)).toMatchObject({ wakeShared: true,
    reach: { way: "on request", reason: wakeReasons.shared } });
  // The session of Moss ends. Its key still has access, so the thread stays in doubt.
  state.view.now = agent(state, "moss").session!.expires!;
  textBetween(state, "sable", "iris");
  expect(agent(state, "moss").reach!.reason).toBe(wakeReasons.expired);
  expect(agent(state, "rowan")).toMatchObject({ reach: { reason: wakeReasons.contested } });
  expect(agent(state, "rowan")).not.toHaveProperty("wakeShared");
  const free = done(state, { kind: "revoke", agentId: "moss", ...rules(state) });
  expect(agent(free, "rowan")).toMatchObject({ reach: { way: "wakes", reason: null } });
  expect(agent(free, "moss")).not.toHaveProperty("claims");
});

test("without a route no text is sent", () => {
  let state = seed("Joined chats");
  state = done(state, { kind: "route", from: "builder", to: "orchestrator", tier: null, ...rules(state) });
  const { version } = state.view;
  textBetween(state, "sable", "iris");
  expect(state.view.version).toBe(version);
});

test("a new session keeps the claims of its client and starts with the chosen waking", () => {
  const start = seed("Joined chats");
  const grant = { kind: "grant", clientId: start.view.clients[0]!.id, name: "Juniper", role: "builder", tier: "B",
    confirmed: false, durationMs: 7_200_000, ...rules(start) } as const;
  expect(agent(done(start, grant), "juniper")).toMatchObject({ wake: { enabled: true, perHour: 30 } });
  const state = done(start, { ...grant, wake: { enabled: false, perHour: 4 } });
  expect(agent(state, "juniper")).toMatchObject({ claims: { client: "antigravity" }, wake: { enabled: false, perHour: 4 },
    reach: { way: "on request", reason: "You turned waking off for this agent." } });
  const on = done(state, { kind: "wake", agentId: "juniper", enabled: true, perHour: 4, ...rules(state) });
  expect(agent(on, "juniper").reach).toEqual({ way: "wakes while it listens", reason: null });
  const gone = done(on, { kind: "revoke", agentId: "juniper", ...rules(on) });
  expect(gone.view.clients.at(-1)!.claims).toMatchObject({ client: "antigravity" });
});

test("a longer time keeps the texts, and a shorter one fails only what was named", () => {
  const start = seed("Joined chats");
  const wait = (state: State, hours: number, failing = 0) => ({ kind: "text_wait", hours, failing, ...rules(state) }) as const;
  const longer = done(start, wait(start, 5));
  longer.view.now += 3 * 60 * 60_000;
  expect(agent(settled(longer), "moss").textsWaiting).toBe(1);
  const late = apply(longer, { operationId: "late", expectedVersion: 1, ...wait(longer, 4) });
  expect(late.outcome).toMatchObject({ status: "denied", code: "stale", message: expect.stringContaining("would fail 1 waiting message now") });
  const shorter = done(longer, wait(longer, 4, 1));
  expect([agent(shorter, "moss").textsWaiting, agent(shorter, "sable").textsWaiting]).toEqual([0, 1]);
  expect(shorter.history.at(-1)).toMatchObject({ action: "text_wait", summary: "A message that waits fails after 4 hours. 1 waiting message failed because of this." });
  // Fewer fail than were named, for example because one was read meanwhile.
  expect(agent(done(longer, wait(longer, 4, 3)), "moss").textsWaiting).toBe(0);
  for (const hours of [0, 49, 1.5]) expect(apply(start, { operationId: `h${hours}`, expectedVersion: 1, ...wait(start, hours) }).outcome).toMatchObject({ code: "invalid" });
});

test("a confirmed text that looks like a secret waits as long as any other, and is named with the others", () => {
  const text = "Use gh" + "p_" + "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123";
  const start = seed("Joined chats");
  const wait = (state: State, hours: number, failing = 0) => ({ kind: "text_wait", hours, failing, ...rules(state) }) as const;
  const sent = done(done(start, wait(start, 6)), { kind: "message", to: { kind: "agent", id: "sable" }, text, taskId: null, replyTo: null,
    ackRequested: false, secretConfirmedFor: ["sable"] });
  const { id, at } = last(sent);
  const state = (of: State) => of.view.messages.find(item => item.id === id)!.deliveries[0]!.state;
  sent.view.now += 3 * 60 * 60_000;
  const later = settled(sent);
  expect(later.view.messages.find(item => item.id === id)).toMatchObject({ secretConfirmed: true, deliveries: [{ state: "queued" }] });
  expect(later.view.textWait!.waitingSince).toContain(at);
  const old = later.view.textWait!.waitingSince.filter(since => later.view.now - since > 2 * 60 * 60_000).length;
  expect(apply(later, { operationId: "fewer", expectedVersion: later.view.version, ...wait(later, 2, old - 1) }).outcome).toMatchObject({ code: "stale" });
  const shorter = done(later, wait(later, 2, old));
  expect([state(shorter), shorter.view.textWait!.waitingSince.includes(at)]).toEqual(["failed", false]);
});

test("a text that waited longer than two hours fails and is not counted as waiting", () => {
  const state = seed("Joined chats");
  state.view.now += 2 * 60 * 60_000;
  const next = step(state)!.state;
  expect(agent(next, "sable").textsWaiting).toBe(0);
  expect(last(next)).toMatchObject({ sender: "iris" });
});
