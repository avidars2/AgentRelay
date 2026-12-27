// The action that ends a transfer (AR7, slice 4b), at the action provider with the running part handed over by
// the test. The program itself does not do that yet, so there the action stays refused. See ar7-service.test.ts.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { createActionProvider } from "../src/dashboard/actions/index.js";
import { receivedRefusal } from "../dashboard/src/shared/received.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { before, done, folderOf, long, relinked, site, sites, stands, through, until, waits, type Site } from "./ar7-running-kit.js";

function provider(one: Site, connected = true) {
  let version = 1, operation = 0;
  const actions = createActionProvider({ db: one.db, tasks: one.tasks, invalidate: () => { version++; }, viewVersion: () => version, ...connected && { transfers: one.running.cancel } });
  return { actions, cancel: (machine: string, transferId: string, operationId = `op-${++operation}`) =>
    actions.submit({ kind: "transfer_cancel", operationId, expectedVersion: version, machine, transferId }) };
}
const empty = (one: Site) => until(() => one.parts().length === 0 && readdirSync(one.inbox.place).length === 0, "the part to go");
// Until one file came and the next one is about to go.
async function halfway(a: Site, b: Site) {
  const { path, ask } = await folderOf(a, 3);
  let go = () => {}, there = false;
  const held = new Promise<void>(open => { go = open; });
  before(a, 1, async () => { there = true; await held; });
  const { id } = await ask();
  await waits(a, id, () => there && a.one().files.done === 1, "one file");
  assert.equal(b.parts()[0]!.done, 1);
  return { path, id, go };
}

test("the operator ends a transfer at the sending or at the receiving computer, once for each action", long, async t => {
  for (const side of ["sender", "receiver"] as const) {
    const { a, b } = await sites(t), { path, id, go } = await halfway(a, b), [one, other] = side === "sender" ? [a, b] : [b, a], { actions, cancel } = provider(one);
    assert.deepEqual(actions.capabilities().transfer_cancel, { available: true });
    const said = confirmed(await cancel(a.id, id, "op-one"));
    go();
    assert.deepEqual([said.duplicate, said.summary], [false, "Cancelled a transfer. The unfinished part is deleted, and the original stays."]);
    assert.deepEqual([one.one().state, one.one().reason, one.line(id).state], ["cancelled", "stopped", "cancelled"]);
    await done(other, id);
    assert.deepEqual([other.one().state, other.one().saidBy], ["cancelled", "other_computer"]);
    await empty(b);
    assert.deepEqual(readdirSync(path), ["f0", "f1", "f2"]);
    // The same action once more is the same answer. A new one finds nothing.
    assert.equal(confirmed(await cancel(a.id, id, "op-one")).duplicate, true);
    refused(await cancel(a.id, id), "unknown_target");
    // The number counts only with the computer that sends.
    refused(await cancel(b.id, id), "unknown_target");
    const rows = actions.audit(null, 50);
    assert.deepEqual(rows.map(row => [row.kind, row.target]), [["transfer_cancel", null]]);
    assert.ok(!JSON.stringify(rows).includes(path) && !JSON.stringify(rows).includes(b.inbox.place));
  }
});

test("what waits for his answer is not cancelled. With all its files it is not at the receiving computer, and at the sending one its outcome stays unknown", long, async t => {
  const { a, b } = await sites(t), { id, go } = await halfway(a, b), { actions, cancel } = provider(a), there = provider(b);
  a.control.tier = "A";
  go();
  await stands(a, id, "asked");
  assert.match(refused(await cancel(a.id, id), "held").message, /under Approvals/);
  assert.equal(a.one().state, "asked");
  b.control.finish = async () => receivedRefusal("unmarked");
  await a.allow(id);
  await stands(a, id, "checking");
  await waits(b, id, () => b.one().reason === "here_unmarked", "the refusal");
  assert.deepEqual([actions.audit(null, 50), there.actions.audit(null, 50)], [[], []]);
  assert.match(refused(await there.cancel(a.id, id), "held").message, /being completed/);
  assert.equal(confirmed(await cancel(a.id, id)).summary, "Stopped waiting for the answer to a transfer that was sent in full. Its files may or may not have arrived under their name on the other computer.");
  assert.deepEqual([a.one().state, a.one().reason, a.line(id).state, a.line(id).saidBy], ["outcome_unknown", "stopped", "outcome_unknown", "this_computer"]);
  refused(await cancel(a.id, id), "unknown_target");
  // The word that it is over does not reach what came whole there.
  assert.deepEqual([b.one().state, there.actions.audit(null, 50)], ["checking", []]);
});

test("a crash right after the step loses nothing: the part goes at the next start, and the other computer hears of it", long, async t => {
  for (const side of ["sender", "receiver"] as const) {
    const { a, b } = await sites(t), { id, go } = await halfway(a, b), one = side === "sender" ? a : b;
    assert.equal(one.tasks.batch(tx => one.running.cancel.run(a.id, id, tx.now)), null);
    const crash = one.crash();
    go();
    await crash;
    await one.begin();
    assert.deepEqual([one.stored(id)!.state, one.line(id).state, one.toTell()], ["cancelled", "cancelled", [id]]);
    await relinked(a, b);
    await through(a, b, id);
    assert.deepEqual([a.stored(id)!.state, b.stored(id)!.state], ["cancelled", "cancelled"]);
    await empty(b);
  }
});

test("without that part the action is not there", long, async t => {
  const one = await site(t, "Studio"), { actions, cancel } = provider(one, false), able = actions.capabilities().transfer_cancel!;
  assert.equal(able.available, false);
  refused(await cancel(one.id, crypto.randomUUID()), "unavailable");
});
