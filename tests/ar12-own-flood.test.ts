// How many messages in the name of the operator a computer that he marked as his own
// can have stored here (#64), whatever becomes of them. The other side is a scripted
// peer that writes its frames itself.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { ownTextsPerHour } from "../src/dashboard/text/own-frames.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { openRoutes } from "./ar12-machines-kit.js";
import { grant, mallory, marked, open } from "./ar12-own-liar-kit.js";
import { settle, stateOf, tell, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 60_000 };
function storeOf(t: TestContext, f: Service) {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  return () => Number(db.prepare("SELECT COUNT(*) AS total FROM dash_messages WHERE operation LIKE 'own:%'").get()!.total);
}
// The operator writes one on this page.
const here = async (f: Service, agent: string, text: string) => {
  await tell(f, agent, text);
  assert.equal(stateOf(f, text).state, "queued");
};
const onPage = (f: Service) => f.view().messages.filter(item => item.writtenOn === undefined).map(item => item.text);

test("messages that fail a moment after they came are stored only so often in an hour, also over a restart", slow, async t => {
  const { f, other, line: first, iris, irisName } = await marked(t);
  let line = first;
  confirmed(await f.submit({ kind: "session", agentId: iris.id, durationMs: 8 * hour, confirmed: false }));
  const stored = storeOf(t, f);
  await here(f, iris.id, "Mine");
  const began = f.time.clock();
  const flood = async (count: number) => {
    for (let n = 0; n < count; n++) line.ownText(irisName, `Flood ${n}`, { ageMs: 2 * hour - 1 });
    await line.said(line.ownText(irisName, "The last of the round", { ageMs: 2 * hour - 1 }));
    f.time.advance(minute + 1);
  };
  // Ten wait, and all of them fail before the next ones come.
  for (let round = 0; round < 40; round++) {
    for (let n = 0; n < 10; n++) line.ownText(irisName, `Round ${round} ${n}`, { ageMs: 2 * hour - 1 });
    await settle(15);
    f.time.advance(6_100);
  }
  await until(() => stored() === ownTextsPerHour, "the limit");
  const refusal = async (text: string) => { const { state, code } = await line.said(line.ownText(irisName, text)); return [state, code]; };
  f.time.advance(minute);
  assert.deepEqual(await refusal("One more"), ["failed", "own_limit"]);
  await flood(50);
  assert.equal(stored(), ownTextsPerHour);
  // What he writes here is on the page, and has its own places.
  assert.deepEqual(onPage(f), ["Mine"]);
  for (let n = 0; n < 12; n++) await here(f, iris.id, `Mine too ${n}`);
  assert.equal(onPage(f).length, 13);

  await f.restart();
  const next = await open(f, other);
  await next.inTime({ mark: first.mark });
  next.state();
  await next.inTime({ mark: first.mark });
  line = next as typeof line;
  assert.deepEqual(await refusal("After a start"), ["failed", "own_limit"]);
  // The hour counts from when they came, and not from when they say they were written.
  assert.ok(f.time.clock() < began + 30 * minute);
  f.time.advance(began + hour - minute - f.time.clock());
  assert.deepEqual(await refusal("Still in the hour"), ["failed", "own_limit"]);
  f.time.advance(6 * minute);
  assert.equal((await line.said(line.ownText(irisName, "An hour later"))).state, "waiting");
  assert.equal(stored(), ownTextsPerHour + 1);
});

test("messages that are taken back again and again are stored only so often in an hour", slow, async t => {
  const { f, line, iris, irisName } = await marked(t);
  const stored = storeOf(t, f);
  await here(f, iris.id, "Mine");
  for (let round = 0; round < 30; round++) {
    const ids = Array.from({ length: 10 }, (_, n) => line.ownText(irisName, `Round ${round} ${n}`));
    line.state({ out: ids.map(id => ({ id, want: "go" })) });
    await settle(15);
    line.state({ out: [] });
    await settle(15);
    f.time.advance(6_100);
  }
  await until(() => stored() === ownTextsPerHour, "the limit");
  const { state, code } = await line.said(line.ownText(irisName, "One more"));
  assert.deepEqual([state, code], ["failed", "own_limit"]);
  assert.deepEqual(onPage(f), ["Mine"]);
  await here(f, iris.id, "Mine too");
  // One from there is on the page as well, among the newest that it may show.
  assert.equal(f.view().messages.filter(item => item.writtenOn !== undefined).length, 50);
  assert.ok(f.view().messages.some(item => item.text === "Round 23 9"));
});

test("messages of the chats there do not use up the number", slow, async t => {
  const { f, other, line, irisName } = await marked(t);
  await openRoutes(f);
  await line.does({ grants: [grant(mallory)] });
  line.list([mallory]);
  const id = line.text(mallory, irisName, "Of a chat");
  line.state({ out: [{ id, want: "go" }] });
  await until(() => f.view().messages.some(item => item.text === "Of a chat"), "the message of the chat");
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  t.after(() => db.close());
  // As if they had written that many.
  const { message } = db.prepare("SELECT message FROM dash_link_in WHERE id = ?").get(id)!;
  const add = db.prepare("INSERT INTO dash_link_in VALUES (?, ?, ?, 'nobody', ?)");
  for (let n = 0; n < ownTextsPerHour; n++) add.run(other.id, n.toString(16).padStart(32, "0"), message!, f.time.clock());
  assert.equal((await line.said(line.ownText(irisName, "His"))).state, "waiting");
});

test("a store from before the indexes of the page gets them at the next start, and the page reads no more than it shows", slow, async t => {
  const { f, iris } = await marked(t);
  for (const text of ["One", "Two", "Three"]) await here(f, iris.id, text);
  const names = ["dash_messages_other", "dash_messages_own"];
  await f.restart(() => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
    try {
      for (const name of names) db.exec(`DROP INDEX ${name}`);
      const copy = db.prepare(`INSERT INTO dash_messages (operation, digest, sender, kind, address, body, at, ack)
        SELECT ?, digest, sender, kind, address, ?, at, ack FROM dash_messages WHERE body = 'One'`);
      for (let n = 0; n < 9; n++) copy.run(`own:${"d".repeat(32)}:${n}`, `There ${n}`);
    } finally { db.close(); }
  });
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'dash_messages_o%' ORDER BY name").all().map(row => row.name), names);
  assert.equal(f.view().messages.length, 12);
  // Half of the places at most, rounded down, and in the order in which they came.
  const list = (count: number) => f.app.messages.list(count).map(item => item.text);
  assert.deepEqual(list(5), ["One", "Two", "Three", "There 7", "There 8"]);
  assert.deepEqual([list(1), list(0)], [["Three"], []]);
});

test("the page where he writes says that the other computer takes no more in this hour", slow, async t => {
  const { f, line } = await marked(t);
  await line.does({ grants: [grant(mallory)] });
  line.list([mallory]);
  await until(() => f.agent("Mallory").state === "waiting", "the chat");
  await tell(f, f.agent("Mallory").id, "Hello there");
  await until(() => line.texts().length === 1, "the message");
  line.state({ in: [{ id: line.texts()[0]!.id, state: "failed", code: "own_limit" }] });
  await until(() => stateOf(f, "Hello there").state === "failed", "the refusal");
  assert.equal(stateOf(f, "Hello there").reason, "Not handed over on the machine of this chat: as many messages of yours from this computer " +
    "as it takes in an hour came there. Send it again later.");
});

test("each computer has a number of its own", slow, async t => {
  const { f, line, irisName } = await marked(t);
  await line.said(line.ownText(irisName, "The first one"));
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  t.after(() => db.close());
  // As if all of the hour had come from another computer.
  const seq = db.prepare("SELECT MAX(seq) AS seq FROM dash_messages").get()!.seq as number;
  const add = db.prepare("INSERT INTO dash_link_in VALUES (?, ?, ?, 'nobody', ?)");
  for (let n = 0; n < ownTextsPerHour; n++) add.run("d".repeat(32), n.toString(16).padStart(32, "0"), seq, f.time.clock());
  line.ownText(irisName, "The second one");
  await until(() => f.view().messages.some(item => item.text === "The second one"), "the second message");
});
