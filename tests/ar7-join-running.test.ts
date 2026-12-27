// The running part of file sharing together with a working session without an end and with the list of chats (AR7): which
// chats it says take part, and that a transfer ends without the end of a session. ar7-join.test.ts has the rest.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { cut, day, folderOf, long, sites, stands, through, waits, type Site } from "./ar7-running-kit.js";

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
