// #50, page slice 4. Three facts that the view did not say: how many messages from remote browsers
// wait, whether the name of an agent is a stored one, and whether its tier was last set from a remote
// browser. The assembled service with its real stores. Chats and passkey are simulated.
import "./no-store.js";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { IntentBody, Outcome, WorkspaceView } from "../dashboard/src/contracts.js";
import { mostNamed } from "../dashboard/src/shared/remote-parts.js";
import { factsOfView, ruleOf } from "../dashboard/src/shared/remote-role.js";
import { plainSent, stricterSent } from "../dashboard/src/shared/remote-view.js";
import { openLedger } from "../src/dashboard/actions/ledger.js";
import { people } from "../src/dashboard/state/view.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled, hour } from "./ar4-assembly-fixture.js";
import { doors, follow, secret, slow } from "./ar11-remote-view-kit.js";
import { chat } from "./ar12-text-kit.js";

type Body = { kind: string; [field: string]: unknown };
const message = (ids: string[], text: string, extra: object = {}): Body => ({ kind: "message", to: ids.length === 1 ? { kind: "agent", id: ids[0]! } : { kind: "group", ids },
  text, taskId: null, replyTo: null, ackRequested: false, ...extra });
const letsGo = (waiting: number): Body => ({ kind: "chain_resume", waiting });
const sets = { full: plainSent, stricter: stricterSent };

async function start(t: TestContext) {
  const f = await assembled(t), moss = await chat(f), iris = await chat(f);
  const mossId = await f.start(moss, "Moss", "builder"), irisId = await f.start(iris, "Iris", "reviewer");
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  t.after(() => db.close());
  const far = await doors(t, f), full = await doors(t, f, { sent: plainSent });
  const pages = { stricter: follow(far.door, far.session), full: follow(full.door, full.session) };
  const code = (answer: { body: unknown }) => { const outcome = answer.body as Outcome; return "code" in outcome ? outcome.code : outcome.status; };
  let turn = 0;
  // An action of its own each time, also from the two doors, which number theirs alike.
  const text = (body: Body) => JSON.stringify({ ...JSON.parse(far.text(body)) as object, operationId: `relay:f${++turn}` });
  return { f, moss, iris, mossId, irisId, db, far, pages,
    free: async (body: Body) => code(await far.act(JSON.parse(text(body)) as object, null)),
    async proven(body: Body) { const { action, given } = await far.proven(text(body)); return code(await far.act(action, given)); } };
}
// The number at the machine and on the pages that follow by deltas.
const waits = ({ f, pages }: Awaited<ReturnType<typeof start>>) => [f.view(), pages.full.view, pages.stricter.view].map(view => view.waitingFromAfar);
const all = (n: number | null) => [n, n, n];
const agentIn = (view: WorkspaceView, id: string) => view.agents.find(item => item.id === id)!;

test("the number of waiting messages is the one that the action counts, and every page gets it", slow, async t => {
  const s = await start(t), { f, moss, iris, mossId, irisId, free, proven } = s;
  assert.deepEqual(waits(s), all(0));
  // One at the machine is none of them.
  confirmed(await f.submit(message([mossId], "At the machine")));
  assert.deepEqual(waits(s), all(0));
  assert.equal(await free(message([mossId], "One")), "confirmed");
  // A group counts once.
  assert.equal(await free(message([mossId, irisId], "Both")), "confirmed");
  assert.deepEqual(waits(s), all(2));
  // So does one for a paused agent.
  confirmed(await f.submit({ kind: "pause", agentId: irisId, paused: true }));
  assert.equal(await free(message([irisId], "Paused")), "confirmed");
  assert.deepEqual(waits(s), all(3));
  // One less than the view says is refused, and the number of the view is enough.
  assert.equal(await proven(letsGo(2)), "stale");
  assert.deepEqual(waits(s), all(3));
  assert.equal(await proven(letsGo(3)), "confirmed");
  // Those that were let go still wait, and the action still counts them.
  assert.deepEqual(waits(s), all(3));
  assert.equal(await free(message([mossId], "Later")), "confirmed");
  assert.deepEqual(waits(s), all(4));
  assert.equal(await proven(letsGo(3)), "stale");
  assert.equal(await proven(letsGo(4)), "confirmed");
  await moss.reads();
  // "Both" waits for Iris still.
  assert.deepEqual(waits(s), all(2));
  confirmed(await f.submit({ kind: "pause", agentId: irisId, paused: false }));
  await iris.reads();
  assert.deepEqual(waits(s), all(0));
  assert.deepEqual([s.pages.full.gaps, s.pages.stricter.gaps], [0, 0]);
});

test("a message that nobody can get now counts, as the action counts it", slow, async t => {
  const s = await start(t), { f, mossId, free, proven } = s;
  assert.equal(await free({ ...message([mossId], "For the role"), to: { kind: "role", role: "builder" } }), "confirmed");
  assert.deepEqual(waits(s), all(1));
  confirmed(await f.submit({ kind: "role", agentId: mossId, role: "reviewer", primary: false }));
  assert.equal(f.view().agents.find(agent => agent.id === mossId)!.textsWaiting, 0);
  assert.deepEqual(waits(s), all(1));
  assert.equal(await proven(letsGo(0)), "stale");
  assert.equal(await proven(letsGo(1)), "confirmed");
});

test("the number tells nothing of a hidden message but that there is one more", slow, async t => {
  const s = await start(t), { f, mossId, irisId, db, free } = s;
  const frames = s.pages.stricter.frames;
  for (const [text, to] of [["Plain words", mossId], [`Use ${secret}`, irisId]] as const) {
    // One without a known shape at that time, as a stored one can be.
    assert.equal(await free(message([to], "Placeholder")), "confirmed");
    assert.equal(db.prepare("UPDATE dash_messages SET body = ? WHERE body = 'Placeholder'").run(text).changes, 1);
  }
  f.app.state.invalidate();
  assert.deepEqual(waits(s), all(2));
  const sent = JSON.stringify(frames);
  assert.ok(!sent.includes(secret));
  // A number at every place where it is sent, never a list.
  for (const view of [s.pages.full.view, s.pages.stricter.view]) assert.equal(typeof view.waitingFromAfar, "number");
});

test("a number that the action does not take is not known, and never zero or cut", slow, async t => {
  const s = await start(t), { f, mossId, db, free } = s;
  assert.equal(await free(message([mossId], "One")), "confirmed");
  const more = db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
    INSERT INTO dash_messages (operation, digest, sender, kind, address, body, at, task, reply_to, ack)
    SELECT 'send:relay:many' || i, digest || i, sender, kind, address, body, at, task, reply_to, ack FROM dash_messages, n WHERE operation GLOB 'send:relay:f*'`);
  more.run(mostNamed - 1);
  db.exec(`INSERT INTO dash_deliveries (message, agent, position, copy, state, reason, changed)
    SELECT m.seq, d.agent, 0, 0, 'queued', NULL, d.changed FROM dash_messages m, (SELECT * FROM dash_deliveries LIMIT 1) d WHERE m.operation GLOB 'send:relay:many*'`);
  f.app.state.invalidate();
  assert.deepEqual(waits(s), all(mostNamed));
  assert.equal(await free(message([s.irisId], "One too many")), "confirmed");
  assert.deepEqual(waits(s), all(null));
  // One that got too old counts until it has failed, for the view and the action alike.
  db.exec("DELETE FROM dash_deliveries WHERE message > (SELECT min(message) + 1 FROM dash_deliveries); UPDATE dash_messages SET at = 1");
  f.app.state.invalidate();
  assert.deepEqual(waits(s), all(2));
  assert.deepEqual([await s.proven(letsGo(1)), await s.proven(letsGo(2))], ["stale", "confirmed"]);
});

test("a session from a terminal has no stored name, and then the page and the service say the same of a confirmed secret", slow, async t => {
  const s = await start(t), { f, mossId, far, pages, db } = s, other = await chat(f);
  const session = String((f.app.tasks.operator({ op: "grant", fingerprint: other.fingerprint, role: "builder", tier: "B", ttlMs: hour, supporting: true }) as { session: string }).session);
  f.app.state.invalidate();
  const views = () => [f.view(), pages.full.view, pages.stricter.view];
  assert.deepEqual(views().map(view => [agentIn(view, mossId).named, agentIn(view, session).named]), Array(3).fill([true, false]));
  // The label says who it is, and it is no name that the operator gave.
  assert.equal(agentIn(f.view(), session).name, `Builder ${session.slice(0, 8)}`);
  for (const [id, move] of [[mossId, "message_secret"], [session, "message_secret_hidden"]] as const) {
    const body = message([id], `Use ${secret}`, { secretConfirmedFor: [id] }) as IntentBody;
    assert.equal(ruleOf(body, far.role.facts()).move, move);
    for (const page of [pages.full, pages.stricter]) assert.equal(ruleOf(body, factsOfView(page.view, f.time.clock())).move, move);
  }
  // Something else in the place of a name is none either.
  db.prepare("DELETE FROM dash_sessions WHERE session = ?").run(mossId);
  f.app.state.invalidate();
  assert.deepEqual(views().map(view => agentIn(view, mossId).named), [false, false, false]);
  // A view that does not say it is no reason to trust the name.
  const missing = structuredClone(f.view());
  for (const agent of missing.agents) { agent.name = "Moss"; delete agent.named; }
  assert.equal(ruleOf(message([mossId], secret, { secretConfirmedFor: [mossId] }) as IntentBody, factsOfView(missing, f.time.clock())).move, "message_secret_hidden");
});

test("the page at the machine learns that a tier was last set from a remote browser, and no remote page does", slow, async t => {
  const s = await start(t), { f, mossId, irisId, db, free, pages } = s;
  const says = () => [mossId, irisId].map(id => agentIn(f.view(), id).tierFromAfar);
  // yes, no or null, and everybody else keeps "no".
  const now = (value: boolean | null, what: string) => {
    assert.deepEqual(says(), [value, false], what);
    for (const set of Object.values(sets)) assert.ok(!JSON.stringify(set.view(f.view())).includes("tierFromAfar"), what);
  };
  const tier = (next: string): Body => ({ kind: "tier", agentId: mossId, tier: next, confirmed: next === "C" });
  now(false, "nobody chose one");
  confirmed(await f.submit(tier("C")));
  now(false, "raised at the machine");
  assert.equal(await free(tier("B")), "confirmed");
  now(true, "lowered from afar");
  // The same tier again does not wipe it out.
  assert.equal(await free(tier("B")), "confirmed");
  now(true, "the same again");
  confirmed(await f.submit({ kind: "role", agentId: mossId, role: "builder", primary: false }));
  now(true, "another action");
  confirmed(await f.submit(tier("B")));
  now(false, "chosen at the machine");
  assert.equal(await free(tier("A")), "confirmed");
  now(true, "lowered again");
  // Another computer of the operator changes a tier without an action here.
  db.prepare("UPDATE task_grants SET tier = 'B' WHERE session = ?").run(mossId);
  f.app.state.invalidate();
  now(false, "another tier than the one that was chosen");
  db.prepare("UPDATE task_grants SET tier = 'A' WHERE session = ?").run(mossId);
  for (const damaged of ["{", "{}", '{"tier":7}', '{"tier":"D"}', '{"tier":["A"]}']) {
    db.prepare("UPDATE dash_actions SET detail = ? WHERE seq = (SELECT max(seq) FROM dash_actions WHERE kind = 'tier')").run(damaged);
    f.app.state.invalidate();
    now(null, damaged);
  }
  // The tier is whole, but nothing says where it was set. What a remote browser sent says "relay".
  const edits = db.prepare("UPDATE dash_actions SET operation = ?, detail = ? WHERE seq = (SELECT max(seq) FROM dash_actions WHERE kind = 'tier')");
  const from = (transport: unknown) => JSON.stringify({ tier: "A", origin: { transport, session: "s" } });
  for (const operation of ["", "RELAY:f1", "other:f1", "f1"]) for (const detail of [from("relay"), from("Local"), from(null), from(["local"]), '{"tier":"A"}', '{"tier":"A","origin":"local"}']) {
    edits.run(operation, detail);
    f.app.state.invalidate();
    now(null, `${operation} ${detail}`);
  }
  // An id of the page at the machine may look like anything.
  edits.run("RELAY:f1", from("local"));
  f.app.state.invalidate();
  now(false, "a stored origin of the machine");
  edits.run("relay:edited", '{"tier":"A"}');
  f.app.state.invalidate();
  now(true, "the prefix of a remote browser");
  db.exec("ALTER TABLE dash_actions RENAME TO dash_lost");
  f.app.state.invalidate();
  assert.deepEqual(says(), [null, null]);
  for (const page of Object.values(pages)) {
    assert.equal(page.gaps, 0);
    assert.ok(page.raw.length > 5 && !page.raw.join("").includes("tierFromAfar"));
  }
});

test("without a source the view says neither, and the newest tier is read by an index", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const ledger = openLedger(db);
  assert.equal(ledger.lastTiers(["a"]).size, 0);
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT seq FROM dash_actions WHERE kind = 'tier' AND target = ? ORDER BY seq DESC LIMIT 1").all("a").map(row => row.detail).join();
  assert.match(plan, /USING COVERING INDEX dash_actions_tier/);
  const made = (known: Parameters<typeof people>[5]) => people([{ session: "a", fingerprint: "f", role: "builder", tier: "B", expires: 9, primary: false }] as never, [], [], 1, () => ({ available: true }), known).agents[0]!;
  assert.deepEqual([undefined, () => new Map()].map(known => ["tierFromAfar" in made(known), made(known).named]), [[false, undefined], [false, false]]);
});
