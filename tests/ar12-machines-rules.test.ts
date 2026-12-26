// What the security review of text over two machines (#64) found: a yes that one
// machine withdraws must reach the other one, however busy the link is, and what
// a crash, a new link or a machine that lies does to it.
import assert from "node:assert/strict";
import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createMachineChats, folderOf } from "../src/dashboard/text/chats.js";
import { chatFrame, chatName, framesPerMinute, paces, type ChatFrame } from "../src/dashboard/text/chat-frames.js";
import { receive, send } from "../src/wire.js";
import { threadId } from "./ar12-connector-kit.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled, hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { across, admits, becomes, freeze, joins, liar, lied, meanwhile, sleeps, token, waits, write } from "./ar12-machines-kit.js";
import { chat, opId, route, settle, stateOf, tell, type Chat, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 90_000 };
const bodies = (f: Service) => f.view().messages.map(item => item.text);
const pause = async (f: Service, agentId: string, paused = true) => confirmed(await f.submit({ kind: "pause", agentId, paused }));

// How many frames of each kind one service sends.
function counted(f: Service) {
  const sent: Record<string, number> = {};
  const { devices } = f.app;
  const { send } = devices;
  devices.send = (machine, body) => {
    const { op } = body as { op: string };
    sent[op] = (sent[op] ?? 0) + 1;
    return send.call(devices, machine, body);
  };
  return sent;
}
// Changes what a chat says about itself as often as its key may in a minute.
async function restless(client: Chat & { name: string }, times = 118) {
  for (let at = 0; at < times; at++) {
    await client.call("hello", { client: "codex", folder: `/work/${at}`, wake: { route: "codex", thread: threadId(client.name) } });
  }
}
async function onItsWay(t: Parameters<typeof across>[0], text: string) {
  const pair = await across(t);
  await write(pair.sable, pair.irisThere, text);
  await waits(pair.away, text);
  await waits(pair.host, text);
  return pair;
}

test("a chat that comes and goes all the time cannot keep its own revocation from the other machine", slow, async t => {
  const { host, away, sable, iris } = await onItsWay(t, "Held?");
  const sent = counted(host);
  await sable.leave();
  for (let times = 0; times < 130; times++) {
    const socket = connect(join(host.stateDirectory, "tasks.sock"));
    socket.on("error", () => {});
    let step = 0;
    receive(socket, input => { if (step++ === 0) send(socket, sable.identity.prove(input, "AR3")); }, 32_768);
    await until(() => step > 1 || socket.destroyed, "the connection");
    socket.destroy();
    await until(() => !host.app.sessions.isConnected(sable.fingerprint), "its end");
  }
  confirmed(await host.submit({ kind: "revoke", agentId: sable.id }));
  await becomes(away, "Held?", "failed", /took this message back/);
  assert.deepEqual(await iris.reads(), []);
  assert.ok(sent.chat_list! <= paces.list.atOnce + 1, `${sent.chat_list} lists`);
});

test("claims that change all the time do not delay a pause or a closed route, and the newest claims arrive", slow, async t => {
  const { host, away, sable, iris } = await onItsWay(t, "Held?");
  const wren = await joins(host, "Wren", "reviewer");
  const sent = counted(host);
  await Promise.all([restless(sable), restless(wren)]);
  await pause(host, sable.id);
  await becomes(away, "Held?", "queued", /holds this message back/);
  confirmed(await host.submit({ kind: "route", from: "builder", to: "reviewer", tier: null }));
  await becomes(away, "Held?", "failed", /took this message back/);
  assert.deepEqual(await iris.reads(), []);
  assert.ok(sent.chat_list! <= paces.list.atOnce, `${sent.chat_list} lists`);
  for (const f of [host, away]) f.time.advance(paces.list.everyMs);
  await until(() => away.agent("Sable").claims?.folder === "117", "the newest claims");
});

test("busy and honest chats do not keep a pause from the other machine", slow, async t => {
  const { host, away, sable, iris, irisThere } = await across(t);
  const writers: Chat[] = [];
  const readers: [Chat, string][] = [];
  for (let at = 0; at < 3; at++) {
    writers.push(await joins(host, `W${at}`, "builder"));
    await admits(away, `W${at}`, "builder");
    readers.push([await joins(away, `R${at}`, "reviewer"), await admits(host, `R${at}`, "reviewer")]);
  }
  for (const f of [host, away]) f.time.advance(minute);
  await settle();
  await write(sable, irisThere, "Pause me");
  await waits(away, "Pause me");
  await waits(host, "Pause me");
  const sent = [counted(host), counted(away)];
  // All of it in no time at all. A minute may only be shorter than that in a test.
  for (let round = 0; round < 25; round++) for (let at = 0; at < 3; at++) {
    assert.equal((await write(writers[at]!, readers[at]![1], `Busy ${at} ${round}`)).error, undefined);
    await settle(2);
    await readers[at]![0].call("inbox");
    if (stateOf(host, `Busy ${at} ${round}`).state === "queued") for (const f of [host, away]) f.time.advance(100);
  }
  await pause(host, sable.id);
  for (const f of [host, away]) f.time.advance(paces.state.everyMs);
  await becomes(away, "Pause me", "queued", /holds this message back/);
  assert.deepEqual(await iris.reads(), []);
  for (const { chat_state: states } of sent) assert.ok(states! < framesPerMinute.chat_state, `${states} states`);
  await pause(host, sable.id, false);
  await meanwhile([host, away], () => /waits until/.test(stateOf(away, "Pause me").reason ?? ""), "the end of the pause");
  assert.deepEqual(await iris.reads(), ["Pause me"]);
});

test("a pause during a freeze still holds after the resume, however busy the chats were", slow, async t => {
  const { host, away, sable, iris } = await onItsWay(t, "Held?");
  await restless(sable);
  await freeze(host, true);
  await becomes(away, "Held?", "queued", /sender is frozen/);
  await pause(host, sable.id);
  const open = iris.start("wait");
  await settle();
  await freeze(host, false);
  await becomes(away, "Held?", "queued", /holds this message back/);
  assert.equal(open.done, false);
  assert.deepEqual(await iris.reads(), []);
});

test("states leave with a pause between them, the newest one always does, and nothing else uses up their places", slow, async t => {
  const { f, line, irisName, mallory, malloryId } = await lied(t);
  const id = line.text(mallory, irisName, "Mine");
  line.state({ out: [{ id, want: "go" }] });
  await until(() => bodies(f).includes("Mine"), "the text");
  for (let times = 0; times < 300; times++) line.text(mallory, irisName, "Flood");
  for (let times = 0; times < 100; times++) line.list([mallory]);
  line.state({ out: [{ id, want: "recall" }] });
  await becomes(f, "Mine", "failed", /took this message back/);

  // Each question is worth a state. In no time only the first ones leave.
  // One after the other, so that none is still on its way when the time moves.
  for (let done = false; !done;) {
    const rev = token();
    line.state({ rev });
    await until(() => { f.time.advance(paces.state.everyMs); return line.last("chat_state")!.seen === rev; }, "an answer");
    done = !line.last("chat_state")!.ask;
  }
  f.time.advance(2 * minute);
  await settle();
  const states = () => line.frames.filter(frame => frame.op === "chat_state").length;
  const before = states();
  for (let times = 0; times < 200; times++) line.state();
  await until(() => states() - before >= paces.state.atOnce, "the first ones");
  await settle(100);
  assert.equal(states() - before, paces.state.atOnce);
  f.time.advance(paces.state.everyMs);
  await until(() => states() - before === paces.state.atOnce + 1, "the next one");
  // It answers the newest state of the other machine.
  const rev = token();
  line.state({ rev });
  f.time.advance(paces.state.everyMs);
  await until(() => line.last("chat_state")!.seen === rev, "the newest answer");
  for (const kind of ["list", "state"] as const) {
    assert.ok(paces[kind].atOnce + minute / paces[kind].everyMs < framesPerMinute[`chat_${kind}`]);
  }
  assert.equal(f.agent("Mallory").id, malloryId);
});

test("a text waits while the session of its reader is over on the sender's machine", slow, async t => {
  const { host, away, sable, iris, irisThere } = await across(t);
  const extend = async (f: Service, agentId: string) => confirmed(await f.submit({ kind: "session", agentId, durationMs: 8 * hour, confirmed: false }));
  await extend(away, iris.id);
  await extend(away, away.agent("Sable").id);
  await extend(host, sable.id);
  sleeps([host, away], 100 * minute);
  await write(sable, irisThere, "Late one");
  await waits(away, "Late one");
  await waits(host, "Late one");
  sleeps([host, away], 25 * minute);
  // Nobody has looked at that machine since.
  await becomes(away, "Late one", "queued", /holds this message back/);
  assert.deepEqual(await iris.reads(), []);
  assert.equal(host.agent("Iris").state, "expired");
  await extend(host, irisThere);
  await waits(away, "Late one");
  assert.deepEqual(await iris.reads(), ["Late one"]);
});

test("the end of the sender's own session leaves its text on its way, as on one machine", slow, async t => {
  const { host, away, sable, iris, irisThere } = await across(t);
  for (const [f, agentId] of [[away, iris.id], [away, away.agent("Sable").id], [host, irisThere]] as const) {
    confirmed(await f.submit({ kind: "session", agentId, durationMs: 8 * hour, confirmed: false }));
  }
  sleeps([host, away], 100 * minute);
  await write(sable, irisThere, "Written in time");
  await waits(away, "Written in time");
  sleeps([host, away], 25 * minute);
  await settle();
  assert.equal(host.agent("Sable").state, "expired");
  assert.deepEqual(await iris.reads(), ["Written in time"]);
});

test("a crash between a text and its name leaves nothing that its machine cannot take back", slow, async t => {
  const { host, away, sable, iris, irisThere } = await onItsWay(t, "Orphan");
  await write(sable, irisThere, "Read before");
  await waits(host, "Read before");
  await away.restart(() => {
    const db = new DatabaseSync(join(away.stateDirectory, "tasks.sqlite"));
    assert.equal(db.prepare("DELETE FROM dash_link_in").run().changes, 2);
    db.close();
  });
  confirmed(await host.submit({ kind: "route", from: "builder", to: "reviewer", tier: null }));
  await meanwhile([host, away], () => stateOf(away, "Orphan").state === "failed", "the end of the text");
  assert.match(stateOf(away, "Orphan").reason!, /took this message back/);
  assert.deepEqual(await (await chat(away, iris.identity)).reads(), []);
});

test("a new link that replaces the old one unnoticed gets the list of chats again, once", slow, async t => {
  const { f, other, line } = await lied(t);
  await settle();
  const second = await other.open();
  await until(() => line.socket.destroyed, "the end of the old link");
  second.state();
  await until(() => second.last("chat_list")?.chats.length === 1, "the list");
  second.state();
  await settle();
  const lists = second.frames.filter(frame => frame.op === "chat_list").length;
  second.state();
  for (let times = 0; times < 5; times++) { f.time.advance(minute); await settle(10); }
  assert.equal(second.frames.filter(frame => frame.op === "chat_list").length, lists);
});

test("a service that starts again speaks first to a machine whose chats had a session here", slow, async t => {
  const { f, other, line, iris } = await lied(t);
  // This machine has no chat and no text of its own to name.
  confirmed(await f.submit({ kind: "revoke", agentId: iris.id }));
  await f.restart();
  await until(() => line.socket.destroyed, "the end of the old link");
  const second = await other.open();
  await until(() => second.last("chat_state")?.ask, "its question");
});

test("a state that the other machine does not confirm is still sent again after an hour", slow, async t => {
  const { f, line, iris, malloryId } = await lied(t);
  await write(iris, malloryId, "Nobody confirms");
  await until(() => line.asked().length === 1, "the text");
  // From here on the other machine reads and says nothing.
  const sent = counted(f);
  f.time.advance(hour);
  const before = sent.chat_state!;
  assert.ok(before > 100, `${before} states in the hour`);
  f.time.advance(31_000);
  assert.ok(sent.chat_state! > before, "no state after the hour");
});

test("the end of a freeze comes after what the same state holds or takes back", slow, async t => {
  for (const [want, state] of [["hold", "queued"], ["recall", "failed"]] as const) {
    const { f, line, iris, irisName, mallory } = await lied(t);
    const id = line.text(mallory, irisName, want);
    line.state({ frozen: true, out: [{ id, want: "go" }] });
    await becomes(f, want, "queued", /frozen/);
    const open = iris.start("wait");
    await settle();
    line.state({ frozen: false, out: [{ id, want }] });
    await becomes(f, want, state, /holds this message back|took this message back/);
    await settle();
    assert.equal(open.done, false);
  }
});

test("a freeze that only the state tells of holds, too", slow, async t => {
  const { f, line, iris, irisName, mallory, malloryId } = await lied(t);
  const id = line.text(mallory, irisName, "Not yet");
  line.state({ frozen: true, out: [{ id, want: "go" }] });
  await becomes(f, "Not yet", "queued", /sender is frozen/);
  assert.deepEqual(await iris.reads(), []);
  await write(iris, malloryId, "Nor this");
  await becomes(f, "Nor this", "queued", /machine of this agent is frozen/);
  assert.deepEqual(line.asked(), []);
  line.state({ frozen: false, out: [{ id, want: "go" }] });
  await until(() => line.asked().length === 1, "the text for the other machine");
  assert.deepEqual(await iris.reads(), ["Not yet"]);
});

test("one list is one change of the view, and a repeated list is none", slow, async t => {
  const { f, line } = await lied(t);
  await settle();
  const names = () => Array.from({ length: 16 }, () => token());
  for (let times = 0; times < 5; times++) {
    const { version } = f.view();
    const chats = names();
    line.list(chats);
    await until(() => f.view().clients.length === 16 && f.view().version > version, "the chats");
    await settle();
    assert.equal(f.view().version, version + 1);
  }
  const { version } = f.view();
  const same = { op: "chat_list", rev: token(), chats: [] };
  for (let times = 0; times < 5; times++) line.tell(same);
  await until(() => f.view().clients.length === 0, "the end of the chats");
  await settle();
  assert.equal(f.view().version, version + 1);
  line.socket.destroy();
});

test("a chat that found no place gets one when another machine leaves", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const links = [];
  for (const id of ["a1", "b2", "c3"]) {
    const link = await (await liar(f, id.repeat(16))).open();
    link.list(Array.from({ length: id === "c3" ? 2 : 16 }, (_, at) => String(at + 10).repeat(16)));
    await until(() => link.last("chat_state")?.listed, "the confirmation");
    links.push(link);
  }
  const third = () => f.view().clients.filter(item => item.machine === "c3".repeat(16)).length;
  assert.deepEqual([f.view().clients.length, third()], [32, 0]);
  // One place from a shorter list, and the others from a link that ends.
  links[0]!.list(Array.from({ length: 15 }, (_, at) => String(at + 10).repeat(16)));
  await until(() => third() === 1, "the first of its chats");
  assert.equal(f.view().clients.length, 32);
  links[0]!.socket.destroy();
  await until(() => third() === 2, "both of its chats");
  assert.equal(f.view().clients.length, 18);
});

test("a text that the reader's operator withdrew is reported as that", slow, async t => {
  const { host, away } = await onItsWay(t, "Not wanted");
  away.app.messages.withdraw(away.view().messages.find(item => item.text === "Not wanted")!.id);
  await becomes(host, "Not wanted", "failed", /operator there withdrew it/);
});

test("a depth that only another machine reports is marked, and leaves places in the record", slow, async t => {
  const { f, line, iris, irisName, mallory, malloryId } = await lied(t);
  const wren = await joins(f, "Wren", "builder");
  await write(iris, wren.id, "Before");
  line.text(mallory, irisName, "Deep", { depth: 50 });
  await until(() => bodies(f).includes("Deep"), "the text");
  // The limit stays strict, and the operator can see on whose word.
  assert.equal((await write(iris, wren.id, "After")).error, "chain_ended");
  line.text(mallory, irisName, "Too deep", { depth: 1_000 });
  await until(() => f.view().chains!.ended.length === 2, "both records");
  assert.deepEqual(f.view().chains!.ended.map(({ sender, limit, reported }) => [sender, limit, reported]).sort(),
    [[iris.id, "chain", true], [malloryId, "chain", true]].sort());
  await f.restart();
  assert.equal(f.view().chains!.ended.filter(item => item.reported).length, 2);
  confirmed(await f.submit({ kind: "chain_resume" }));
  confirmed(await f.submit({ kind: "chain", limit: 1 }));
  const [reader, writer] = [await chat(f, iris.identity), await chat(f, wren.identity)];
  await write(writer, iris.id, "Counted here");
  await reader.reads();
  assert.equal((await write(reader, wren.id, "One too many")).error, "chain_ended");
  assert.deepEqual(f.view().chains!.ended.map(item => [item.sender, "reported" in item]), [[iris.id, false]]);
});

test("a chain that ended only on the word of another machine is cleared when the operator takes part, also after a restart", slow, async t => {
  const { f, line, iris, irisName, mallory, malloryId } = await lied(t);
  // No agent has written here, so this record is all there is.
  const deep = async (body: string) => {
    line.text(mallory, irisName, body, { depth: 1_000 });
    await until(() => f.view().chains!.ended.some(item => item.sender === malloryId), "the record");
  };
  await deep("First");
  confirmed(await f.submit({ kind: "chain_resume" }));
  assert.deepEqual(f.view().chains!.ended, []);
  await deep("Second");
  await tell(f, iris.id, "The operator takes part");
  assert.deepEqual(f.view().chains!.ended, []);
  await deep("Third");
  await f.restart();
  assert.equal(f.view().chains!.ended.length, 1);
  confirmed(await f.submit({ kind: "chain_resume" }));
  assert.deepEqual(f.view().chains!.ended, []);
});

test("reported depths of many chats fill at most half of the record", slow, async t => {
  const { f, line, iris } = await lied(t);
  const names = Array.from({ length: 13 }, (_, at) => String(at + 10).repeat(16));
  line.list(names);
  await until(() => f.view().clients.length === 13, "its chats");
  for (const [at, client] of [...f.view().clients].entries()) await f.start(client, `M${at}`, "builder");
  for (let at = 0; at < 2; at++) await joins(f, `L${at}`, "reviewer");
  await until(() => line.last("chat_list")!.chats.length === 3, "the readers");
  for (const from of names) for (const { chat: to } of line.last("chat_list")!.chats) line.text(from, to, "x", { depth: 1_000 });
  await until(() => f.view().chains!.ended.length === 25, "the record");
  await settle();
  assert.equal(f.view().chains!.ended.length, 25);
  confirmed(await f.submit({ kind: "chain", limit: 1 }));
  const wren = await joins(f, "Wren", "builder");
  await write(wren, iris.id, "First");
  await write(iris, wren.id, "Second");
  assert.ok(f.view().chains!.ended.some(item => item.sender === iris.id && !item.reported));
});

test("only chats of this machine are named to another one, and only they can be written to from there", slow, async t => {
  const { host, away } = await across(t);
  const other = await liar(host);
  const line = await other.open();
  const eve = "aa".repeat(16);
  line.list([eve]);
  await until(() => line.last("chat_list")?.chats.length, "the list");
  await until(() => host.view().clients.length === 1, "the chat");
  await host.start(host.view().clients[0]!, "Eve", "builder");
  await settle();
  assert.deepEqual(line.last("chat_list")!.chats.map(item => item.chat), [chatName(host.agent("Sable").id, other.id)]);
  const names = [host.agent("Iris").id, away.agent("Iris").id, host.agent("Eve").id].map(id => chatName(id, other.id));
  const ids = names.map(name => line.text(eve, name, "Passed on"));
  line.state({ out: ids.map(id => ({ id, want: "go" })) });
  await until(() => line.last("chat_state")!.in.length === 3, "the answers");
  assert.deepEqual(line.last("chat_state")!.in.map(item => item.code), Array(3).fill("unknown_agent"));
  assert.deepEqual([bodies(host), bodies(away)], [[], []]);
});

test("a machine with more than 16 chats names 16, those that are connected first", slow, async t => {
  const { f, line, iris } = await lied(t);
  await iris.leave();
  for (let at = 0; at < 17; at++) {
    const client = await joins(f, `Many${at}`, "reviewer");
    if (at < 16) await client.leave();
  }
  f.time.advance(minute);
  await until(() => line.last("chat_list")!.chats.some(item => item.claims?.folder === "Many16"), "the newest chat");
  assert.equal(line.last("chat_list")!.chats.length, 16);
  assert.deepEqual(line.last("chat_list")!.chats.map(item => item.connected), [true, ...Array(15).fill(false)]);
  assert.ok(line.frames.every(frame => chatFrame.safeParse(frame).success));
});

test("a text that became too old is taken back by the machine of its sender", slow, async t => {
  const { f, line, iris, malloryId } = await lied(t);
  confirmed(await f.submit({ kind: "session", agentId: malloryId, durationMs: 168 * hour, confirmed: false }));
  confirmed(await f.submit({ kind: "session", agentId: iris.id, durationMs: 168 * hour, confirmed: false }));
  await write(iris, malloryId, "Old one");
  await until(() => line.asked().length === 1, "the text");
  const { id } = line.asked()[0]!;
  line.state({ in: [{ id, state: "waiting", code: null }] });
  await waits(f, "Old one");
  // The limit of the machine that holds it counts, and that can be 48 hours.
  // Its last state may still be unconfirmed. In 47 hours of repeats at once it would close the link.
  const wants = async () => {
    const rev = token();
    line.state({ rev, in: [{ id, state: "waiting", code: null }] });
    await until(() => line.last("chat_state")!.seen === rev, "the answer");
    return line.last("chat_state")!.out.find(item => item.id === id)?.want;
  };
  sleeps([f], 47 * hour);
  assert.equal(await wants(), "go");
  sleeps([f], hour + minute);
  assert.equal(await wants(), "recall");
  // Also asked again, it does not say that this one may be handed over.
  assert.equal(await wants(), "recall");
  line.state({ in: [{ id, state: "failed", code: "recalled" }] });
  await becomes(f, "Old one", "failed", /longer than a message may wait/);
});

test("the copy of a text is held as long as its sender is", slow, async t => {
  const { host, away, sable, iris, irisThere } = await across(t);
  const moss = await joins(away, "Moss", "orchestrator");
  await write(sable, irisThere, "With a copy");
  await waits(away, "With a copy");
  await waits(host, "With a copy");
  await pause(host, sable.id);
  await becomes(away, "With a copy", "queued", /holds this message back/);
  assert.deepEqual([await moss.reads(), await iris.reads()], [[], []]);
  await pause(host, sable.id, false);
  await waits(away, "With a copy");
  assert.deepEqual([await moss.reads(), await iris.reads()], [["With a copy"], ["With a copy"]]);
});

test("a chat is listed only while its machine is trusted with the key that the link came with", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE task_grants (session TEXT, fingerprint TEXT, expires INTEGER)");
  const machine = "b2".repeat(16);
  const trust = { proven: true, fingerprint: "old" };
  let here = 0;
  const sent: ChatFrame[] = [];
  const never = () => { throw Error("not asked"); };
  const chats = createMachineChats({
    db, rules: { grantOfKey: () => null } as never, kinds: { of: () => null } as never, stopOf: never, standingOf: never, primary: never,
    own: { up() {}, down() {}, sync() {}, restore() {}, close() {}, agreed: () => false } as never,
    devices: { proven: () => trust.proven, list: () => [{ id: machine, fingerprint: trust.fingerprint }],
      send: (_: string, frame: ChatFrame) => { sent.push(frame); return true; } } as never,
    frozen: () => false, ownClaims: () => new Map(), isConnected: () => false, together: work => work(), changed() {},
    connect() { here++; return () => { here--; }; }, clock: () => 0, timers: { set: () => 0, clear() {} }
  });
  chats.begin({ onChange: () => () => {} } as never, () => false);
  chats.up(machine);
  let last = 0;
  const list = () => chats.receive(machine, { op: "chat_list", rev: String(++last).padStart(32, "0"), chats: [{ chat: "aa".repeat(16), connected: true, claims: null }] }, () => {});
  const none = () => chats.receive(machine, { op: "chat_list", rev: String(++last).padStart(32, "0"), chats: [] }, () => {});
  for (const [change, expected] of [[{}, 1], [{ proven: false }, 0], [{ fingerprint: "new" }, 0]] as const) {
    Object.assign(trust, { proven: true, fingerprint: "old" }, change);
    list();
    assert.equal(here, expected);
    none();
    assert.equal(here, 0);
  }
  chats.close();
});

test("only the last name of a folder crosses the link", slow, async t => {
  const { f, line, iris } = await lied(t);
  const said = () => line.last("chat_list")!.chats[0]!.claims!.folder;
  const heard = async (folder: string, name: string | null) => {
    await iris.call("hello", { client: "codex", folder, wake: { route: "codex", thread: threadId("Iris") } });
    f.time.advance(paces.list.everyMs);
    // The list is on its way. On a slow machine a fixed wait is over before it has arrived.
    const end = Date.now() + 5000;
    while (said() !== name && Date.now() < end) await settle();
    await settle();
    return said();
  };
  for (const [folder, name] of [["/Users/someone/Customer/site", "site"], ["/Users/someone/Customer/site//", "site"], ["C:\\Users\\someone\\Lights", "Lights"],
    ["/", null], [`/a/${"x".repeat(300)}`, "x".repeat(200)], [`/a/${"x".repeat(199)}\u{1f512}y`, "x".repeat(199)],
    [homedir(), null], [`${homedir()}/`, null], [`${homedir()}/site`, "site"]] as const) {
    assert.equal(await heard(folder, name), name);
    assert.equal(f.agent("Iris").claims!.folder, folder);
  }
  assert.doesNotMatch(JSON.stringify(line.frames), /someone|Customer/);
});

test("the home folder is known by its name as the system compares names", () => {
  const home = "C:\\Users\\Someone";
  // Also with the marks of a device, through other folders, with what Windows drops, and from Git Bash.
  for (const path of ["\\\\?\\C:\\Users\\Someone", "\\\\.\\C:\\Users\\Someone", "C:\\Users\\.\\Someone", "C:\\Users\\other\\..\\Someone", "C:\\..\\Users\\Someone",
    "C:\\Users\\Someone.", "C:\\Users\\Someone ", "C:\\Users.\\Someone. .\\", "C:\\Users\\Someone\\Site\\..", "/c/Users/Someone", "/C/users/someone/", home, "c:\\Users\\Someone", "C:/users/SOMEONE/", "c:\\users\\someone\\\\"]) assert.equal(folderOf(path, "win32", home), null, path);
  for (const [path, name] of [["c:\\users\\someone\\Site", "Site"], ["D:\\Users\\Someone", "Someone"], ["C:\\Lights", "Lights"],
    ["/c/Users/Someone/Site", "Site"], ["/d/Users/Someone", "Someone"], ["\\\\?\\C:\\Users\\Someone\\Site", "Site"]] as const) {
    assert.equal(folderOf(path, "win32", home), name);
  }
  const share = "\\\\server\\share\\Someone";
  for (const path of [share, "\\\\?\\UNC\\server\\share\\Someone", "\\\\.\\unc\\SERVER\\share\\someone", "\\\\server\\share\\..\\Someone", "\\\\?\\UNC\\server\\share\\..\\..\\Someone"]) assert.equal(folderOf(path, "win32", share), null, path);
  // Known gaps. Only Windows can tell what a short name stands for, and which drive or share is meant.
  for (const [path, name] of [["C:\\Users\\SOMEON~1", "SOMEON~1"], ["\\Users\\Someone", "Someone"], ["/mnt/c/Users/Someone", "Someone"], ["\\\\localhost\\C$\\Users\\Someone", "Someone"]] as const) {
    assert.equal(folderOf(path, "win32", home), name);
  }
  // Elsewhere exact, but for dots on the way to the home folder. Its name crossed with them.
  for (const platform of ["darwin", "linux"] as const) {
    assert.equal(folderOf("/home/Someone/", platform, "/home/Someone"), null);
    for (const path of ["/home/./Someone", "/home/other/../Someone", "/../home/Someone"]) assert.equal(folderOf(path, platform, "/home/Someone"), null, path);
    for (const [path, name] of [["/home/Someone/.", "."], ["/home/Someone.", "Someone."], ["/home/Someone ", "Someone "], ["/c/Users/Someone", "Someone"], ["/home/Someone/../Site", "Site"]] as const) {
      assert.equal(folderOf(path, platform, "/home/Someone"), name);
    }
    assert.equal(folderOf("/home/someone", platform, "/home/Someone"), "someone");
    assert.equal(folderOf("/home/Someone/Site", platform, "/home/Someone"), "Site");
  }
});

test("no other name of a folder crosses than with an exact comparison, and on macOS and Linux only the name of the home folder is kept back", () => {
  // The comparison as it was before Windows had its own.
  const exact = (path: string, home: string) => {
    const names = (text: string) => text.split(/[\\/]/).filter(Boolean);
    const last = names(path).at(-1);
    return !last || names(path).join("/") === names(home).join("/") ? null : last.slice(0, 200).replace(/[\uD800-\uDBFF]$/, "") || null;
  };
  // Always the same made-up paths, from parts that matter here.
  let seed = 7;
  const pick = <T>(items: readonly T[]) => items[(seed = (seed * 48271) % 2147483647) % items.length]!;
  const parts = ["Users", "users", "home", "Someone", "someone", "SOMEON~1", "Someone.", "C:", "c:", "C", "c", "d", "D:", "mnt", "?", ".", "..", "Site", "\u0130", "\ud83d", "x".repeat(201)];
  const starts = ["", "/", "\\", "//", "\\\\", "\\\\?\\", "/c/", "C:\\", "c:/"], between = ["/", "\\", "//"];
  const homes = ["C:\\Users\\Someone", "/home/Someone", "/Users/Someone", "\\\\?\\C:\\Users\\Someone", "\\\\server\\share\\Someone"];
  const made = () => {
    // Some are a home folder with something between its parts.
    if (pick([0, 1, 2, 3]) === 0) return pick(homes).replace(/(?<=\w)[\\/]/g, sign => sign + pick(["", "", "./", ".\\", "Site/../", "/"]));
    let path = pick(starts);
    for (let left = pick([0, 1, 2, 3, 3, 3, 4, 5]); left > 0; left--) path += pick(parts) + (left > 1 ? pick(between) : pick(["", "", "/", "\\"]));
    return path;
  };
  let dots = 0;
  const less: Record<string, number> = Object.fromEntries(homes.map(home => [home, 0]));
  for (let run = 0; run < 50_000; run++) {
    const path = made();
    for (const home of homes) {
      const before = exact(path, home);
      for (const platform of ["darwin", "linux"] as const) {
        const now = folderOf(path, platform, home);
        if (now === before) continue;
        assert.deepEqual([now, before], [null, home.split(/[\\/]/).at(-1)], path);
        assert.match(path, /(^|[\\/])\.\.?[\\/]/);
        dots++;
      }
      const now = folderOf(path, "win32", home);
      if (now !== before) { assert.equal(now, null, path); less[home]!++; }
    }
  }
  assert.ok(dots > 20, "too few paths with dots");
  assert.ok(less["C:\\Users\\Someone"]! > 20, "too few paths that name the home folder in another way");
});

const agents = (f: Service, text: string) => f.view().messages.find(item => item.text === text)!.deliveries.map(item => item.agent);

test("a chat of another machine is only a supporting orchestrator, and texts between other agents go without a copy", slow, async t => {
  const { host, away, sable, iris, irisThere, sableThere } = await across(t);
  const wren = await joins(host, "Wren", "reviewer");
  const moss = await joins(away, "Moss", "orchestrator");
  const mossThere = await admits(host, "Moss", "orchestrator");
  assert.equal(host.agent("Moss").primary, false);
  // As on one machine without an orchestrator: there is no copy, and the text goes.
  await write(sable, wren.id, "Between two here");
  assert.deepEqual([agents(host, "Between two here"), await wren.reads()], [[wren.id], ["Between two here"]]);
  await write(sable, irisThere, "To the other machine");
  await waits(away, "To the other machine");
  assert.deepEqual(agents(host, "To the other machine"), [irisThere]);
  await write(iris, sableThere, "From there");
  await waits(host, "From there");
  assert.deepEqual([agents(host, "From there"), await sable.reads()], [[sable.id], ["From there"]]);
  // A text for the role waits for one of this machine. By its id that chat gets one.
  await route(host, "builder", "orchestrator");
  await route(away, "builder", "orchestrator");
  await sable.call("send", { opId: opId(), to: { role: "orchestrator" }, text: "To the role" });
  assert.match(stateOf(host, "To the role").reason!, /No agent is the primary orchestrator/);
  await write(sable, mossThere, "To that chat");
  await waits(away, "To that chat");
  assert.deepEqual((await moss.call("inbox")).texts!.filter(item => !item.copy).map(item => item.text), ["To that chat"]);
  const fable = await joins(host, "Fable", "orchestrator");
  assert.equal(host.agent("Fable").primary, true);
  assert.deepEqual(await fable.reads(), ["To the role"]);
  // Only that role is meant. Another one goes to a chat of that machine too.
  assert.equal(host.agent("Iris").primary, true);
});

test("an orchestrator whose session has ended keeps its place next to a chat of another machine", slow, async t => {
  const { host, away, sable, irisThere } = await across(t);
  const fable = await joins(host, "Fable", "orchestrator");
  const wren = await joins(host, "Wren", "reviewer");
  for (const id of [sable.id, wren.id, irisThere]) confirmed(await host.submit({ kind: "session", agentId: id, durationMs: 8 * hour, confirmed: false }));
  host.time.advance(2 * hour + 1);
  await joins(away, "Moss", "orchestrator");
  const mossThere = await admits(host, "Moss", "orchestrator");
  assert.equal(host.agent("Moss").primary, false);
  await write(sable, wren.id, "While it is over");
  assert.deepEqual([agents(host, "While it is over"), await wren.reads()], [[wren.id], ["While it is over"]]);
  confirmed(await host.submit({ kind: "session", agentId: fable.id, durationMs: 2 * hour, confirmed: false }));
  assert.deepEqual([host.agent("Fable").primary, host.agent("Moss").primary], [true, false]);
  await write(sable, wren.id, "Seen again");
  assert.deepEqual(await fable.reads(), ["Seen again"]);
  assert.equal(agents(host, "Seen again").includes(mossThere), false);
});

test("no action makes a chat of another machine the primary orchestrator", slow, async t => {
  const { host, away, irisThere } = await across(t);
  const fable = await joins(host, "Fable", "orchestrator");
  await joins(away, "Moss", "orchestrator");
  const mossThere = await admits(host, "Moss", "orchestrator");
  const words = "A chat on another computer can only be a supporting orchestrator here.";
  for (const action of [{ kind: "role", agentId: mossThere, role: "orchestrator", primary: true },
    { kind: "role", agentId: irisThere, role: "orchestrator", primary: true },
    { kind: "replace", agentId: fable.id, replacementId: mossThere, evidence: "Moss leads from now on.", tasks: [] }]) {
    assert.deepEqual(await host.submit(action), { status: "denied", code: "forbidden", message: words });
  }
  assert.deepEqual([host.agent("Fable").primary, host.agent("Moss").primary, host.agent("Iris").role], [true, false, "reviewer"]);
  // A supporting one it can be, and one of this machine can lead.
  confirmed(await host.submit({ kind: "role", agentId: irisThere, role: "orchestrator", primary: false }));
  const wren = await joins(host, "Wren", "orchestrator");
  confirmed(await host.submit({ kind: "replace", agentId: fable.id, replacementId: wren.id, evidence: "Wren leads from now on.", tasks: [] }));
  assert.equal(host.agent("Wren").primary, true);
});

test("a guest of another machine can still be the primary orchestrator", slow, async t => {
  const { host, awayId } = await across(t);
  const id = await host.start(host.remote(awayId), "Gus", "orchestrator");
  assert.equal(host.agent("Gus").primary, true);
  const fable = await joins(host, "Fable", "orchestrator");
  confirmed(await host.submit({ kind: "role", agentId: fable.id, role: "orchestrator", primary: true }));
  confirmed(await host.submit({ kind: "role", agentId: id, role: "orchestrator", primary: true }));
  assert.equal(host.agent("Gus").primary, true);
});

test("a route that closes after three hundred other changes still stops a text that waits there", slow, async t => {
  const { host, away, sable, iris, irisThere } = await across(t);
  await write(sable, irisThere, "Taken back");
  await waits(away, "Taken back");
  await waits(host, "Taken back");
  const sent = counted(host);
  for (let at = 0; at < 300; at++) await pause(host, sable.id, at % 2 === 0);
  // More changes than states may leave at once.
  assert.ok(sent.chat_state! < 100, `${sent.chat_state} states`);
  confirmed(await host.submit({ kind: "route", from: "builder", to: "reviewer", tier: null }));
  // The newest state leaves half a second later, whatever came before it.
  host.time.advance(paces.state.everyMs);
  await becomes(away, "Taken back", "failed", /took this message back/);
  assert.deepEqual(await iris.reads(), []);
});

test("a text for a role that nobody holds leaves when a chat of another machine gets the role", slow, async t => {
  const { host, away, sable, iris } = await across(t);
  confirmed(await host.submit({ kind: "revoke", agentId: host.agent("Iris").id }));
  await sable.call("send", { opId: opId(), to: { role: "reviewer" }, text: "Whoever reviews" });
  assert.match(stateOf(host, "Whoever reviews").reason!, /No agent is the primary reviewer/);
  await admits(host, "Iris", "reviewer");
  await waits(away, "Whoever reviews");
  assert.deepEqual(await iris.reads(), ["Whoever reviews"]);
});

// The sentences of an earlier version, in rows that it stored.
function reword(f: Service, text: string, reason: string) {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  const { changes } = db.prepare("UPDATE dash_deliveries SET reason = ? WHERE message = (SELECT seq FROM dash_messages WHERE body = ?)").run(reason, text);
  db.close();
  assert.equal(changes, 1);
}

test("a text that was taken back or became too old is reported as that, also with the words of an earlier version", slow, async t => {
  const { f, line, mallory, irisName } = await lied(t);
  const id = line.text(mallory, irisName, "Taken back");
  await waits(f, "Taken back");
  line.state({ out: [{ id, want: "recall" }] });
  await becomes(f, "Taken back", "failed", /took this message back/);
  const reported = async (code: string) => {
    line.state({ out: [{ id, want: "recall" }] });
    await meanwhile([f], () => line.last("chat_state")!.in.find(item => item.id === id)?.code === code, `the code ${code}`);
  };
  await reported("recalled");
  for (const [reason, code] of [["Not handed over. The machine of its sender took this text back.", "recalled"],
    ["Not sent. It waited longer than a message may wait. Send it again if it still applies.", "old"],
    ["Not sent. It waited longer than a text may wait. Send it again if it still applies.", "old"]] as const) {
    // In between another one, so that no report of before counts.
    reword(f, "Taken back", "Something else.");
    await reported("closed");
    reword(f, "Taken back", reason);
    await reported(code);
  }
});

test("a text whose hand-over there was cut off is named after the open ones, also with the words of an earlier version", slow, async t => {
  const { f, line, iris, malloryId } = await lied(t);
  await write(iris, malloryId, "Cut off");
  await write(iris, malloryId, "Still open");
  await until(() => line.asked().length === 2, "both texts");
  const [first, second] = line.asked().map(item => item.id);
  const order = async (ids: unknown[]) => {
    // It confirms no list, or a text that it says nothing about would be sent again.
    line.state({ seen: null });
    await meanwhile([f], () => JSON.stringify(line.last("chat_state")!.out.map(item => item.id)) === JSON.stringify(ids), "that order");
  };
  await order([first, second]);
  line.state({ in: [{ id: first, state: "unknown", code: null }] });
  await becomes(f, "Cut off", "unknown", /ended while the message was handed over there/);
  await order([second, first]);
  reword(f, "Cut off", "Something else.");
  await order([first, second]);
  reword(f, "Cut off", "The connection of this chat ended while the text was handed over there. It is not known whether the chat got it.");
  await order([second, first]);
});
