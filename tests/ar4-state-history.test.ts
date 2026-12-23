import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { HistoryEntry, HistoryQuery } from "../dashboard/src/contracts.js";
import { createHistory } from "../src/dashboard/state/history.js";
import type { EntrySource } from "../src/dashboard/state/index.js";
import { limits } from "../dashboard/src/live/contracts/wire.js";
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
    "garbage", next.slice(0, -4), "x".repeat(513), cursor(null), cursor({ at: 1 }),
    cursor({ at: 1, after: { journal: "3" } }), cursor({ at: 1, after: { journal: "3", messages: null, extra: "1" } }),
    cursor({ at: 1, after: { journal: "3", messages: null }, extra: 1 }), cursor({ at: "1", after: { journal: "3", messages: null } }),
    ...[3, true, "-1", "", "3 OR 1=1", "m1", "9".repeat(16)].map(journal => cursor({ at: 1, after: { journal, messages: null } })),
    ...[true, "", "a b", "x".repeat(49)].map(messages => cursor({ at: 1, after: { journal: "3", messages } }))
  ]) {
    assert.throws(() => s.state.history({ cursor: bad }), /invalid/, bad);
  }
  for (const bad of [{ taskId: "x".repeat(49) }, { search: 7 }, { limit: "all" }, { importantOnly: "yes" }, null]) {
    assert.throws(() => s.state.history(bad as HistoryQuery), /^Error: invalid$/);
  }
  // A search past the bound is cut to it, not refused.
  assert.deepEqual(s.state.history({ search: "x".repeat(5_000) }), { entries: [], next: null });
});

test("search ignores case in every alphabet and takes the text literally", t => {
  const s = studio(t);
  const notes = ["Überprüfung fehlt", "ÉCOLE fermée", "Straße gesperrt", "ΟΔΟΣ ΑΒ", "ПРОВЕРКА", "U\u0308bung", "100%_done \\ 'x' OR 1=1"];
  notes.forEach((evidence, index) => {
    s.create("task" + index);
    s.act(keys.issuer, "block", "task" + index, 1, { evidence });
  });
  const found = (search: string) => s.state.history({ search }).entries.map(entry => entry.taskId);
  for (const [index, evidence] of notes.entries()) {
    for (const search of [evidence, evidence.toLowerCase(), evidence.toUpperCase()]) {
      assert.deepEqual(found(search), ["task" + index], search);
    }
  }
  assert.deepEqual(found("ÜBERPRÜFUNG"), ["task0"]);
  assert.deepEqual(found("überprüfung"), ["task0"]);
  // Two ways to write the same letter.
  assert.deepEqual(found("übung"), ["task5"]);
  assert.deepEqual(found("οδοσ"), ["task3"]);
  for (const search of ["%", "_", "\\", "'"]) assert.deepEqual(found(search), ["task6"], search);
  assert.deepEqual(found("U%g"), []);
  assert.deepEqual(found("' OR 1=1 --"), []);
});

test("a filter looks at a bounded number of rows for each page and then continues", t => {
  const s = studio(t);
  for (let index = 0; index < 25; index++) {
    s.advance(1_000);
    s.create("task" + index);
    if (index === 2) s.messages.rows.push(message("needle", s.clock(), "A needle in the messages"));
  }
  s.act(keys.issuer, "block", "task0", 1, { evidence: "needle" });
  const scans: number[] = [];
  const history = createHistory({
    timeline(filter) {
      scans.push(filter.scan);
      const page = s.service.timeline(filter);
      if (page.rest) assert.equal(page.rest, (filter.before ?? 27) - filter.scan);
      return page;
    }
  }, s.messages, {}, 10);
  const pages: string[][] = [];
  let cursor: string | undefined;
  do {
    const page = history({ search: "needle", cursor });
    pages.push(ids(page.entries));
    cursor = page.next ?? undefined;
  } while (cursor);
  // The message waits until every newer journal row was looked at.
  assert.deepEqual(pages, [["journal-26"], [], ["needle"]]);
  assert.deepEqual(scans, [10, 10, 10]);
  assert.equal(s.sql(() => history({ search: "needle" })), 2);
  assert.equal(s.sql(() => history({})), 1);
});

test("what arrives while a reader pages never shows below older entries", t => {
  const s = studio(t);
  s.messages.rows.push(message("old", start));
  for (let index = 0; index < 6; index++) {
    s.advance(1_000);
    s.create("task" + index);
  }
  const first = s.state.history({ limit: 3 });
  assert.deepEqual(ids(first.entries), ["journal-6", "journal-5", "journal-4"]);
  s.advance(1_000);
  for (let index = 0; index < 4; index++) s.messages.rows.push(message("new" + index, s.clock()));
  assert.deepEqual(ids(everyPage(s, { limit: 3, cursor: first.next! }).entries),
    ["journal-3", "journal-2", "journal-1", "old"]);

  // More than one read of arrivals gives a short page, never a wrong one.
  s.messages.rows.push(...Array.from({ length: 60 }, (_, index) => message("many" + index, s.clock())));
  const short = s.state.history({ limit: 3, cursor: first.next! });
  assert.deepEqual(short.entries, []);
  assert.deepEqual(ids(everyPage(s, { limit: 3, cursor: short.next! }).entries),
    ["journal-3", "journal-2", "journal-1", "old"]);

  // The same for the journal when messages filled the first page.
  const later = Array.from({ length: 3 }, (_, index) => message("top" + index, s.clock() + 1 + index));
  s.messages.rows.push(...later);
  const top = s.state.history({ limit: 3 });
  assert.deepEqual(ids(top.entries), ["top2", "top1", "top0"]);
  s.advance(5_000);
  s.create("late");
  assert.deepEqual(ids(s.state.history({ limit: 1, cursor: top.next! }).entries), ["many59"]);
});

test("a restart entry does not repeat the note of an earlier action", t => {
  const s = studio(t);
  s.accepted("job");
  s.act(keys.builder, "start", "job", 3);
  s.act(keys.builder, "block", "job", 4, { evidence: "the-asset-is-missing" });
  s.restart();
  const [restart, block] = s.state.history({ limit: 2 }).entries;
  assert.deepEqual([restart!.actor, restart!.action, restart!.evidence], ["service", "interrupt", null]);
  assert.equal(block!.evidence, "the-asset-is-missing");
});

const decision = (seq: number, at: number): HistoryEntry => ({
  id: "action-" + seq, at, actor: "operator", category: "authority", action: "freeze",
  summary: "Stopped new work.", taskId: null, revision: null, taskVersion: null, evidence: null,
  deliveries: null, important: true
});

test("another source joins the pages, the filters and the cursor", t => {
  const recorded: HistoryEntry[] = [];
  const asked: HistoryQuery[] = [];
  const actions: EntrySource = query => {
    asked.push(query);
    const all = [...recorded].reverse().filter(entry => !query.taskId || entry.taskId === query.taskId);
    const from = query.cursor ? all.findIndex(entry => entry.id === query.cursor) + 1 : 0;
    const entries = all.slice(from, from + query.limit!);
    return { entries, next: from + entries.length < all.length ? entries.at(-1)!.id : null };
  };
  const s = studio(t, { history: { actions } });
  for (let index = 1; index <= 4; index++) {
    s.advance(1_000);
    s.create("task" + index);
    s.messages.rows.push(message("m" + index, s.clock()));
    recorded.push(decision(index, s.clock()));
  }
  // On equal times: journal, messages, then the others.
  const whole = [4, 3, 2, 1].flatMap(index => ["journal-" + index, "m" + index, "action-" + index]);
  for (const limit of [1, 2, 3, 5, 12, 50]) {
    assert.deepEqual(ids(everyPage(s, { limit }).entries), whole, `page size ${limit}`);
  }
  assert.deepEqual(ids(everyPage(s, { taskId: "task1" }).entries), ["journal-1"]);
  asked.length = 0;
  s.state.history({ search: " Freeze ", importantOnly: true, limit: 500 });
  assert.deepEqual(asked, [{ search: "Freeze", taskId: undefined, importantOnly: true, cursor: undefined, limit: limits.historyPage }]);
});

test("a source that breaks its page rules fails by name, and the largest cursor passes the host", t => {
  const s = studio(t);
  s.create("job");
  s.create("other");
  const using = (more: Record<string, EntrySource>) => createHistory(s.service, s.messages, more);
  const empty: EntrySource = () => ({ entries: [], next: null });
  for (const next of ["x".repeat(49), "a b", "", "é"]) {
    assert.throws(() => using({ actions: () => ({ entries: [], next }) })({}), /source actions broke its page rules/);
  }
  assert.throws(() => using({ actions: () => ({ entries: [decision(1, 1), decision(2, 1)], next: null }) })({ limit: 1 }),
    /source actions broke/);
  // A cursor that never moves would page for ever.
  const stuck = using({ actions: () => ({ entries: [decision(1, start + 1)], next: "same" }) });
  assert.throws(() => stuck({ limit: 1, cursor: stuck({ limit: 1 }).next! }), /source actions broke/);
  for (const name of ["journal", "messages", "Actions", "a".repeat(13)]) {
    assert.throws(() => using({ [name]: empty }), /Not a free history source name/);
  }
  assert.throws(() => using({ a: empty, b: empty, c: empty, d: empty }), /Too many/);

  const long: EntrySource = ({ cursor, limit }) => ({ next: (cursor ? "y" : "z").repeat(48),
    entries: Array.from({ length: limit! }, (_, index) => decision(index, start + 0.12345)) });
  const names = ["a", "b", "c"].map(letter => letter.repeat(12));
  const page = createHistory(s.service, { history: long }, Object.fromEntries(names.map(name => [name, long])));
  s.messages.rows.push(message("m", start));
  const next = page({ limit: 1 }).next!;
  assert.ok(next.length <= 512, `${next.length}`);
  assert.equal(page({ limit: 1, cursor: next }).entries.length, 1);
});
