import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { HistoryEntry, HistoryQuery } from "../dashboard/src/contracts.js";
import { keys, message, start, studio } from "./ar4-state-fixture.js";

const note = { evidence: "checked-the-local-log" };

// Twelve task changes and five messages, each at its own second.
function story(t: TestContext) {
  const s = studio(t);
  const say = (id: string, text: string) => s.messages.rows.push(message(id, s.clock(), text));
  const steps: (() => unknown)[] = [
    () => s.create("job"),
    () => say("m1", "Please start with the river bend."),
    () => s.act(keys.issuer, "deliver", "job", 1),
    () => s.act(keys.builder, "accept", "job", 2),
    () => say("m2", "The mesh is in the shared folder."),
    () => s.act(keys.builder, "start", "job", 3),
    () => s.act(keys.builder, "block", "job", 4, { evidence: "The-Asset-Is-Missing" }),
    () => say("m3", "Which asset is missing?"),
    () => s.act("", "resolve", "job", 5, { evidence: "the-asset-arrived" }),
    () => s.act(keys.builder, "report", "job", 6, { evidence: "built-and-opened" }),
    () => s.act(keys.issuer, "verify", "job", 7, note),
    () => say("m4", "Thank you. The river bend is done."),
    () => s.create("other"),
    () => s.act(keys.issuer, "correct", "other", 1, { instruction: "Use merge B" }),
    () => s.act(keys.issuer, "correct", "other", 1, { instruction: "Use merge C" }),
    () => say("m5", "Two instructions crossed. Please wait."),
    () => s.act(keys.issuer, "cancel", "other", 3)
  ];
  for (const step of steps) {
    s.advance(1_000);
    step();
  }
  return s;
}
const newestFirst = [
  "journal-12", "m5", "journal-11", "journal-10", "journal-9", "m4", "journal-8", "journal-7",
  "journal-6", "m3", "journal-5", "journal-4", "m2", "journal-3", "journal-2", "m1", "journal-1"
];

function everyPage(s: ReturnType<typeof studio>, query: HistoryQuery) {
  const entries: HistoryEntry[] = [];
  let pages = 0;
  for (let cursor = query.cursor; pages < 40; pages++) {
    const page = s.state.history({ ...query, cursor });
    assert.ok(page.entries.length <= (query.limit ?? 20));
    entries.push(...page.entries);
    if (page.next === null) return { entries, pages: pages + 1 };
    assert.ok(page.entries.length > 0);
    cursor = page.next;
  }
  throw Error("The history never ends");
}
const ids = (entries: HistoryEntry[]) => entries.map(entry => entry.id);

test("history merges the journal and messages newest first, in pages without repeats or gaps", t => {
  const s = story(t);
  for (const limit of [1, 2, 3, 4, 5, 7, 16, 17, 18, 50]) {
    const { entries, pages } = everyPage(s, { limit });
    assert.deepEqual(ids(entries), newestFirst, `page size ${limit}`);
    // A full last page cannot know that nothing follows, so one more may come.
    assert.ok(pages === Math.ceil(17 / limit) || pages === Math.ceil(17 / limit) + 1);
  }
  const times = everyPage(s, {}).entries.map(entry => entry.at);
  assert.deepEqual(times, [...times].sort((a, b) => b - a));
  // The page size is 1 to 50 and 20 when not given or not a count.
  assert.equal(s.state.history({ limit: 500 }).entries.length, 17);
  assert.equal(s.state.history({ limit: 2.9 }).entries.length, 2);
  assert.equal(s.state.history({ limit: -3 }).entries.length, 1);
  assert.equal(s.state.history({ limit: 0 }).entries.length, 17);
  s.messages.rows.push(...Array.from({ length: 60 }, (_, index) => message("late" + index, s.clock() + index)));
  assert.equal(s.state.history({}).entries.length, 20);
  assert.equal(s.state.history({ limit: 500 }).entries.length, 50);
});

test("a history page costs one statement and never more than two message reads", t => {
  const s = story(t);
  let cursor: string | undefined;
  const costs: [number, number][] = [];
  do {
    s.messages.pages = 0;
    let next: string | null = null;
    const sql = s.sql(() => { next = s.state.history({ limit: 8, cursor }).next; });
    costs.push([sql, s.messages.pages]);
    cursor = next ?? undefined;
  } while (cursor);
  // Eight rows are one page and one statement. A second message read finds
  // the provider's cursor when only a part of its page was used.
  assert.deepEqual(costs, [[1, 2], [1, 1], [1, 0]]);
  // History never touches the cached view.
  assert.equal(s.devices.lists, 0);
});

test("a cursor keeps its place when new entries arrive", t => {
  const s = story(t);
  const first = s.state.history({ limit: 5 });
  assert.deepEqual(ids(first.entries), newestFirst.slice(0, 5));
  s.advance(1_000);
  s.create("newer");
  s.messages.rows.push(message("m6", s.clock() + 1));
  const second = s.state.history({ limit: 5, cursor: first.next! });
  assert.deepEqual(ids(second.entries), newestFirst.slice(5, 10));
  // The same cursor gives the same page again.
  assert.deepEqual(s.state.history({ limit: 5, cursor: first.next! }), second);
  assert.deepEqual(ids(everyPage(s, { limit: 5, cursor: second.next! }).entries), newestFirst.slice(10));
  assert.deepEqual(ids(s.state.history({ limit: 3 }).entries), ["m6", "journal-13", "journal-12"]);
});

test("history searches and filters in the store", t => {
  const s = story(t);
  const found = (query: HistoryQuery) => ids(everyPage(s, { limit: 3, ...query }).entries);
  // Evidence, without regard to case.
  assert.deepEqual(found({ search: "the-asset" }), ["journal-6", "journal-5"]);
  assert.deepEqual(found({ search: "  ASSET-IS-MISSING " }), ["journal-5"]);
  // Action, task and actor. Messages match on their text.
  assert.deepEqual(found({ search: "correct" }), ["journal-11", "journal-10"]);
  assert.deepEqual(found({ search: "other" }), ["journal-12", "journal-11", "journal-10", "journal-9"]);
  assert.deepEqual(found({ search: "operator" }), ["journal-6"]);
  assert.deepEqual(found({ search: s.builder.slice(0, 13).toUpperCase() }),
    ["journal-7", "journal-5", "journal-4", "journal-3"]);
  assert.deepEqual(found({ search: "river bend" }), ["m4", "m1"]);
  assert.deepEqual(found({ search: "no such words" }), []);
  // A wildcard is plain text.
  assert.deepEqual(found({ search: "%" }), []);

  assert.deepEqual(found({ taskId: "other" }), ["journal-12", "journal-11", "journal-10", "journal-9"]);
  assert.deepEqual(found({ taskId: "job", search: "verify" }), ["journal-8"]);
  assert.deepEqual(found({ taskId: "nothing" }), []);
  const important = everyPage(s, { importantOnly: true, limit: 2 }).entries;
  assert.deepEqual(ids(important), ["journal-12", "journal-11", "journal-10", "journal-6", "journal-5"]);
  assert.deepEqual(everyPage(s, {}).entries.filter(entry => entry.important), important);
});

test("an entry says what happened and carries no instruction, key or receipt", t => {
  const s = story(t);
  s.accepted("lost");
  s.act(keys.builder, "start", "lost", 3);
  assert.equal(s.restart(), 1);
  const { entries } = everyPage(s, { limit: 50 });
  const by = (id: string) => entries.find(entry => entry.id === id)!;
  assert.deepEqual(by("journal-1"), {
    id: "journal-1", at: start + 1_000, actor: s.origin, category: "task", action: "create",
    summary: "Created “job”.", taskId: "job", revision: 1, taskVersion: 1, evidence: null,
    deliveries: null, important: false
  });
  assert.deepEqual(by("journal-6"), {
    id: "journal-6", at: start + 9_000, actor: "operator", category: "task", action: "resolve",
    summary: "Resolved the hold on “job”.", taskId: "job", revision: 1, taskVersion: 6,
    evidence: "the-asset-arrived", deliveries: null, important: true
  });
  assert.deepEqual(by("m3"), {
    id: "m3", at: start + 8_000, actor: "operator", category: "message", action: "instruction",
    summary: "Which asset is missing?", taskId: null, revision: null, taskVersion: null, evidence: null,
    deliveries: [], important: false
  });
  assert.deepEqual(entries.filter(entry => entry.category === "task").reverse().map(entry => entry.summary), [
    "Created “job”.", "Offered “job” to the primary builder.", "“job” was accepted.",
    "Work on “job” started.", "“job” is blocked.", "Resolved the hold on “job”.",
    "A result for “job” was reported.", "“job” was checked. It is done.", "Created “other”.",
    "Changed the instruction for “other”.",
    "“other” has two different instructions. Work waits for a decision.", "Cancelled “other”.",
    "Created “lost”.", "Offered “lost” to the primary builder.", "“lost” was accepted.",
    "Work on “lost” started.", "The service restarted during “lost”. Its outcome is unknown."
  ]);
  const restart = entries[0]!;
  assert.deepEqual([restart.actor, restart.action, restart.important], ["service", "interrupt", true]);
  assert.doesNotMatch(JSON.stringify(entries),
    /Shape the canyon|Use merge|a{32}|b{32}|d{32}|opId|"op\d+"|"policy"|"instruction":/);
});

test("the outcome of a settled, stopped, handed over or closed task is told as recorded", t => {
  const s = studio(t);
  const other = s.grant(keys.second, "builder");
  s.accepted("job", "push");
  s.act("", "approve", "job", 3, note);
  s.act(keys.builder, "start", "job", 4);
  s.act(keys.issuer, "cancel", "job", 5);
  s.act("", "reconcile", "job", 6, { ...note, outcome: "partial" });
  s.act("", "reconcile", "job", 7, { ...note, outcome: "stopped" });
  s.accepted("next");
  s.act(keys.builder, "start", "next", 3);
  s.act(keys.issuer, "interrupt", "next", 4);
  s.act("", "reconcile", "next", 5, { ...note, outcome: "no_effect" });
  s.act("", "handoff", "next", 6, { ...note, target: other });
  s.act("", "supersede", "next", 7, note);
  const told = (taskId: string) => s.state.history({ taskId, importantOnly: true }).entries
    .map(entry => entry.summary).reverse();
  assert.deepEqual(told("job"), [
    "Approved the push work for “job”.", "Asked to stop “job”. Settle its outcome to finish.",
    "“job” is partly done. It stays on hold.", "Settled the outcome of “job”. It is cancelled."
  ]);
  assert.deepEqual(told("next"), [
    "Interrupted “next”. Its outcome is unknown.", "Confirmed that “next” had no effect.",
    "Handed “next” to another builder.", "Closed “next” as replaced."
  ]);
});

test("a cursor or query that the service did not hand out is refused", t => {
  const s = story(t);
  const cursor = (place: unknown) => Buffer.from(JSON.stringify(place)).toString("base64url");
  const next = s.state.history({ limit: 2 }).next!;
  for (const bad of [
    "garbage", next.slice(0, -4), cursor({ before: 3 }), cursor({ before: -1, messages: null }),
    cursor({ before: 3, messages: null, extra: 1 }), cursor({ before: "3", messages: null }),
    cursor({ before: 3, messages: true }), "x".repeat(1_025)
  ]) {
    assert.throws(() => s.state.history({ cursor: bad }), /invalid/, bad);
  }
  for (const bad of [{ taskId: "x".repeat(49) }, { search: 7 }, { limit: "all" }, { importantOnly: "yes" }, null]) {
    assert.throws(() => s.state.history(bad as HistoryQuery), /^Error: invalid$/);
  }
  // A search past the bound is cut to it, not refused.
  assert.deepEqual(s.state.history({ search: "x".repeat(5_000) }), { entries: [], next: null });
});
