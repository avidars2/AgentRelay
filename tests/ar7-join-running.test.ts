// The running part of file sharing together with a working session without an end and with the list of chats (AR7): which
// chats it says take part, and that a transfer ends without the end of a session. ar7-join.test.ts has the rest.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { cut, day, folderOf, long, minute, sites, stands, through, until, waits, type Site } from "./ar7-running-kit.js";

const isOver = (one: Site, id: string) => one.stored(id)!.over !== null;

test("the running part names the chats of what is not over, in both directions, and the desk counts each transfer once", long, async t => {
  const { a, b } = await sites(t);
  const { ask } = await folderOf(a, 3);
  let during: unknown[] = [];
  a.control.before = (_, at) => { if (at === 1) during = [a.running.port.chats(), b.running.port.chats(), [...a.desk.holding()], [...b.desk.holding()]]; };
  const { id } = await ask();
  await through(a, b, id);
  const own = { machine: a.id, id };
  assert.deepEqual(during, [[{ ...own, chats: [a.sable, a.peer.chat] }], [{ ...own, chats: [b.peer.chat, b.sable] }],
    [[a.sable, 1], [a.peer.chat, 1]], [[b.peer.chat, 1], [b.sable, 1]]]);
  assert.deepEqual([a.stored(id)!.state, a.desk.holding().size, b.desk.holding().size], ["arrived", 0, 0]);
  // One that waits for a new yes is known to the desk and to the running part, and is still one.
  a.control.before = (_, at) => { if (at === 1) a.control.tier = "A"; };
  const second = await ask();
  await stands(a, second.id, "asked");
  assert.deepEqual([...a.desk.holding()], [[a.sable, 1], [a.peer.chat, 1]]);
  assert.equal(a.running.port.chats().length, 1);
  a.refuse(second.id);
  await waits(a, second.id, () => isOver(a, second.id), "the end");
  assert.equal(a.desk.holding().size, 0);
});

test("a transfer that stands still ends after its seven days, however long the sessions last", long, async t => {
  const { a, b } = await sites(t);
  a.db.exec("UPDATE task_grants SET expires=NULL");
  b.db.exec("UPDATE task_grants SET expires=NULL");
  const { ask } = await folderOf(a, 3);
  a.control.before = (_, at) => { if (at === 1) { a.control.before = () => {}; cut(a); } };
  const { id } = await ask();
  await stands(a, id, "paused");
  await b.stop();
  a.pass(8 * day);
  assert.equal(isOver(a, id), true);
  assert.deepEqual(a.running.port.chats(), []);
});

for (const yes of [false, true]) test(`one that stood still and became a question ends with its seven days${yes ? ", also after his yes" : ""}, and the record says so`, long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  a.control.before = (_, at) => { if (at === 1) { a.control.before = () => {}; cut(a); } };
  const { id } = await ask();
  await stands(a, id, "paused");
  a.control.held = "paused";
  for (const one of [a, b]) { one.pass(6.5 * day); one.review(); }
  a.control.held = null;
  a.control.tier = "A";
  a.review();
  await stands(a, id, "asked");
  a.pass(day / 2 - 6 * minute);
  assert.deepEqual([a.stored(id)!.state, a.line(id).state, a.desk.view().transferQuestions.length], ["asked", "asked", 1]);
  if (yes) {
    // The other computer is away, so the yes starts nothing.
    await b.stop();
    await waits(a, id, () => !a.running.port.ready({ session: a.peer.chat, key: a.peer.key, machine: b.id }), "the end of the link");
    assert.equal(await a.allow(id), "waiting");
    assert.equal(a.line(id).state, "allowed");
  }
  a.pass(6 * minute);
  // The question had half a day left, and the yes four minutes.
  assert.deepEqual([a.stored(id)!.state, a.stored(id)!.reason, a.line(id).state, a.line(id).reason], ["cancelled", "late", "cancelled", "late"]);
  assert.deepEqual([a.desk.view().transferQuestions, a.desk.holding().size], [[], 0]);
  assert.equal(a.db.prepare("SELECT notice FROM dash_transfer_requests WHERE id=?").get(id)!.notice, "late");
  a.tasks.batch(tx => a.desk.actions.clearRecord(tx.now));
  assert.equal(a.line(id), undefined);
});

test("one of which everything went or came holds its chats, and without the session of a chat only the side that sends goes on waiting", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2);
  b.control.finish = async () => ({ ok: false, code: "busy", words: "Not now." }) as never;
  const { id } = await ask();
  for (const one of [a, b]) await stands(one, id, "checking");
  assert.deepEqual([[...a.desk.holding()], [...b.desk.holding()]], [[[a.sable, 1], [a.peer.chat, 1]], [[b.peer.chat, 1], [b.sable, 1]]]);
  await until(() => { a.review(); cut(a); return a.running.talk.channels().length === 0; }, "the end of the connection");
  // The rules there say the same for a chat without a session as for a limit that he took away.
  a.control.counts = false;
  a.control.chat = false;
  a.review();
  b.control.may = "route";
  await waits(b, id, () => { b.pass(1_000); b.review(); return isOver(b, id); }, "the end there");
  assert.deepEqual([b.stored(id)!.state, b.stored(id)!.reason, b.desk.holding().size], ["cancelled", "rules", 0]);
  await b.stop();
  a.control.counts = true;
  a.review();
  assert.deepEqual([a.stored(id)!.state, [...a.desk.holding()]], ["checking", [[a.sable, 1], [a.peer.chat, 1]]]);
  a.pass(8 * day);
  // A try that was on its way ends first.
  await waits(a, id, () => { a.pass(1_000); a.review(); return isOver(a, id); }, "the end of the seven days");
  assert.deepEqual([a.stored(id)!.state, a.line(id).state, a.desk.holding().size], ["outcome_unknown", "outcome_unknown", 0]);
});
