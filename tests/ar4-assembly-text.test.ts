// Text from the operator to a managed session on this computer, over the real
// private socket. See ar4-assembly-text-kit for what is not real.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { assemble } from "../src/dashboard/assembly.js";
import { taskEndpoint } from "../src/dashboard/sessions/ipc.js";
import { model } from "../src/neon.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled, hour, minute } from "./ar4-assembly-fixture.js";
import { delivery, fakeProvider, grant, guest, rawGuest, reaches, relay, settle, tell, text } from "./ar4-assembly-text-kit.js";
import { until } from "./ar4-devices-kit.js";
import { within } from "./ar4-host-support.js";
import { cleanupChild, disposable, installedPackages } from "./helpers.js";

const slow = { timeout: 60_000 };

async function ready(t: TestContext) {
  const f = await assembled(t);
  const provider = fakeProvider(t);
  const neon = await guest(t, f, provider.binary);
  const key = await neon.registered();
  const id = await grant(f, key);
  const agent = () => f.agent("Neon");
  return { f, provider, neon, key, id, agent };
}

test("a guest without a session gets no text, and with one it answers exactly once", slow, async t => {
  const f = await assembled(t);
  const provider = fakeProvider(t);
  const neon = await guest(t, f, provider.binary);
  const key = await neon.registered();
  // Registered is listed and nothing else.
  assert.deepEqual(f.view().clients.map(item => item.id), [key]);
  assert.deepEqual(f.view().agents, []);
  await tell(f, key, "Too early");
  assert.equal(delivery(f, "Too early").state, "unsupported");
  assert.deepEqual(provider.turns(), []);

  const id = await grant(f, key);
  assert.deepEqual(f.agent("Neon").messaging, { available: true });
  const open = await f.tab();
  await tell(f, id, "$(touch owned); {\"op\":\"create\"} what do you think?");
  await open.shows(view => view.messages.some(item => item.sender === id), "the answer");
  f.settled("an answer");
  const said = "$(touch owned); {\"op\":\"create\"} what do you think?";
  assert.equal(delivery(f, said).state, "delivered");
  assert.deepEqual(provider.turns(), [said]);
  assert.equal(f.view().messages.find(item => item.sender === id)!.text, "Answer to: " + said);
  assert.deepEqual(f.view().tasks, []);
  // Neither the guest nor its events name any text.
  assert.doesNotMatch(JSON.stringify(neon.events), /touch|Answer/);
  // Two entries in the history: the text with its outcome, and the answer.
  const { entries } = await f.history();
  assert.ok(entries.some(item => item.summary === said) && entries.some(item => item.actor === id));
});

test("the provider starts with every tool denied, once, and the longest answer fits", slow, async t => {
  const { f, provider, id } = await ready(t);
  await tell(f, id, "LONG please");
  await reaches(f, "LONG please", "delivered");
  assert.equal(f.view().messages.find(item => item.sender === id)!.text.length, 3200);
  const [{ start }] = provider.starts() as [{ start: string[] }];
  assert.equal(provider.starts().length, 1);
  const settings = JSON.parse(start[start.indexOf("--settings") + 1]!);
  assert.equal(settings.useG1Credits, false);
  assert.deepEqual(settings.permissions.deny,
    ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "mcp(*)"]);
  assert.equal(start[start.indexOf("--model") + 1], model);
  assert.equal(start.some(item => /resume|continue|fallback/.test(item)), false);
});

for (const [word, what] of [["CRASH", "exits"], ["GARBAGE", "sends a malformed stream"]] as const) {
  test(`a provider that ${what} during a turn leaves it unknown and gets no other text`, slow, async t => {
    const { f, provider, neon, id, agent } = await ready(t);
    await tell(f, id, word);
    await reaches(f, word, "unknown");
    await until(() => neon.seen("turn_failed").length, "the failed turn");
    assert.equal(agent().messaging.available, false);
    await tell(f, id, "And now");
    assert.equal(delivery(f, "And now").state, "unsupported");
    assert.match(delivery(f, "And now").reason!, /unknown outcome/);
    f.time.advance(10 * minute);
    await settle();
    assert.deepEqual(provider.turns(), [word]);
    f.settled("a failed provider");
    assert.ok((await f.history("?importantOnly=true")).entries.length >= 1);
  });
}

test("a provider that exits while nothing is asked ends the guest and its text session", slow, async t => {
  const { f, provider, neon, agent } = await ready(t);
  process.kill(provider.starts()[0]!.pid!);
  await within(neon.done, "the guest to end");
  assert.equal(neon.seen("provider_exit").length, 1);
  await until(() => agent().state === "offline", "the lost guest");
  assert.equal(agent().messaging.available, false);
  f.settled("a guest that ended");
});

test("revoking the session during a turn leaves it unknown, and the answer does not count", slow, async t => {
  const { f, provider, neon, id } = await ready(t);
  await tell(f, id, "SLOW one");
  await until(() => provider.turns().length, "the turn");
  confirmed(await f.submit({ kind: "revoke", agentId: id }));
  assert.equal(delivery(f, "SLOW one").state, "unknown");
  provider.open();
  // It may come back, but only to wait. It has no authority.
  await neon.registered(2);
  await until(() => neon.seen("answered").length, "the late answer");
  await settle();
  assert.equal(delivery(f, "SLOW one").state, "unknown");
  assert.equal(f.view().messages.length, 1);
  assert.equal(f.view().clients.length, 1);
  await tell(f, id, "Again");
  assert.equal(delivery(f, "Again").state, "unsupported");
  // A new session does not get the old worker, whose answers could be mixed up.
  const next = await grant(f, await neon.registered(2), "Later");
  assert.match((f.agent("Later").messaging as { reason: string }).reason, /already took messages/);
  await tell(f, next, "To the old worker");
  assert.equal(delivery(f, "To the old worker").state, "unsupported");
  assert.deepEqual(provider.turns(), ["SLOW one"]);
});

test("a paused or used-up agent gets no turn and no repeat, and its text leaves once it may work", slow, async t => {
  const { f, provider, id, agent } = await ready(t);
  await tell(f, id, "SLOW first");
  await until(() => provider.turns().length, "the turn");
  confirmed(await f.submit({ kind: "pause", agentId: id, paused: true }));
  await tell(f, id, "While paused");
  f.time.advance(5 * minute);
  // The answer to what it already had still counts. Nothing else leaves.
  provider.open();
  await reaches(f, "SLOW first", "delivered");
  await settle();
  assert.deepEqual([delivery(f, "While paused").state, /paused/.test(delivery(f, "While paused").reason!)], ["queued", true]);
  assert.deepEqual(provider.turns(), ["SLOW first"]);
  confirmed(await f.submit({ kind: "pause", agentId: id, paused: false }));
  await reaches(f, "While paused", "delivered");

  f.app.tasks.request(f.app.sessions.connected()[0]!.fingerprint, { op: "usage", used: 5, limit: 5, unit: "turns", resetsAt: null });
  assert.equal(agent().state, "usage limited");
  await tell(f, id, "While used up");
  await settle();
  assert.deepEqual([delivery(f, "While used up").state, /used up/.test(delivery(f, "While used up").reason!)], ["queued", true]);
  assert.equal(provider.turns().length, 2);
  f.app.tasks.request(f.app.sessions.connected()[0]!.fingerprint, { op: "usage", used: 0, limit: 5, unit: "turns", resetsAt: null });
  await reaches(f, "While used up", "delivered");
  assert.deepEqual(provider.turns(), ["SLOW first", "While paused", "While used up"]);
});

test("an expired session gets no turn, and an extension brings back only a worker that took none", slow, async t => {
  const { f, provider, id, agent } = await ready(t);
  f.time.advance(2 * hour);
  assert.equal(agent().state, "expired");
  assert.equal(agent().messaging.available, false);
  await tell(f, id, "Too late");
  assert.notEqual(delivery(f, "Too late").state, "delivered");
  assert.deepEqual(provider.turns(), []);
  confirmed(await f.submit({ kind: "session", agentId: id, durationMs: 2 * hour, confirmed: false }));
  assert.deepEqual(agent().messaging, { available: true });
  await tell(f, id, "In time");
  await reaches(f, "In time", "delivered");

  await tell(f, id, "SLOW at the end");
  await until(() => provider.turns().length === 2, "the turn");
  f.time.advance(2 * hour);
  assert.equal(delivery(f, "SLOW at the end").state, "unknown");
  provider.open();
  await settle();
  assert.equal(delivery(f, "SLOW at the end").state, "unknown");
  confirmed(await f.submit({ kind: "session", agentId: id, durationMs: 2 * hour, confirmed: false }));
  assert.match((agent().messaging as { reason: string }).reason, /already took messages/);
  await tell(f, id, "After it");
  assert.equal(delivery(f, "After it").state, "unsupported");
  assert.deepEqual(provider.turns(), ["In time", "SLOW at the end"]);
});

test("freeze holds text and resume sends it once", slow, async t => {
  const { f, provider, id } = await ready(t);
  confirmed(await f.submit({ kind: "freeze", enabled: true }));
  await tell(f, id, "Held");
  f.time.advance(5 * minute);
  await settle();
  assert.deepEqual([delivery(f, "Held").state, /frozen/.test(delivery(f, "Held").reason!)], ["queued", true]);
  assert.deepEqual(provider.turns(), []);
  confirmed(await f.submit({ kind: "freeze", enabled: false }));
  await reaches(f, "Held", "delivered");
  assert.deepEqual(provider.turns(), ["Held"]);
});

test("a guest that lost its connection comes back to the same turn", slow, async t => {
  const f = await assembled(t);
  const provider = fakeProvider(t);
  const line = await relay(t, f);
  const neon = await guest(t, f, provider.binary, { directory: line.directory });
  const key = await neon.registered();
  const id = await grant(f, key);
  await tell(f, id, "SLOW and lost");
  await until(() => provider.turns().length, "the turn");
  line.cut();
  await until(() => delivery(f, "SLOW and lost").state === "unknown", "the lost connection");
  assert.equal(await neon.registered(2), key);
  await tell(f, id, "Behind it");
  assert.equal(delivery(f, "Behind it").state, "queued");
  provider.open();
  await reaches(f, "SLOW and lost", "delivered");
  await reaches(f, "Behind it", "delivered");
  assert.deepEqual(provider.turns(), ["SLOW and lost", "Behind it"]);
  f.settled("a guest that came back");
});

test("an answer that is lost with the connection is given again without a second turn", slow, async t => {
  const f = await assembled(t);
  const provider = fakeProvider(t);
  const line = await relay(t, f);
  const neon = await guest(t, f, provider.binary, { directory: line.directory });
  const id = await grant(f, await neon.registered());
  line.state.swallow = true;
  await tell(f, id, "Lost answer");
  await until(() => neon.seen("answered").length, "the answer");
  await settle();
  assert.equal(delivery(f, "Lost answer").state, "queued");
  line.state.swallow = false;
  line.cut();
  await reaches(f, "Lost answer", "delivered");
  assert.deepEqual(provider.turns(), ["Lost answer"]);
});

test("after a service restart the turn stays unknown and the used worker gets nothing more", slow, async t => {
  const { f, provider, neon, id, agent } = await ready(t);
  await tell(f, id, "SLOW over the restart");
  await until(() => provider.turns().length, "the turn");
  await f.restart();
  assert.equal(delivery(f, "SLOW over the restart").state, "unknown");
  await neon.registered(2);
  provider.open();
  await until(() => neon.seen("answered").length, "the late answer");
  await settle();
  assert.equal(delivery(f, "SLOW over the restart").state, "unknown");
  assert.match((agent().messaging as { reason: string }).reason, /already took messages/);
  await tell(f, id, "After the restart");
  assert.equal(delivery(f, "After the restart").state, "unsupported");
  assert.deepEqual(provider.turns(), ["SLOW over the restart"]);
  f.settled("a restart");
});

test("a guest that took no text goes on after a service restart, with the session it had", slow, async t => {
  const { f, provider, neon, id, agent } = await ready(t);
  const { session } = agent();
  await f.restart();
  await neon.registered(2);
  await until(() => agent().messaging.available, "the text session");
  assert.deepEqual(agent().session, session);
  await tell(f, id, "After all");
  await reaches(f, "After all", "delivered");
  assert.deepEqual(provider.turns(), ["After all"]);
});

test("repeated and replayed frames of a guest change nothing", slow, async t => {
  const f = await assembled(t);
  const raw = await rawGuest(f);
  const owner = randomUUID();
  raw.say({ kind: "answer", owner, id: 1, text: "Nobody asked" });
  raw.say({ kind: "online", model, owner });
  await until(() => raw.frames.some(frame => frame.state === "registered"), "the registration");
  const id = await grant(f, raw.fingerprint);
  raw.say({ kind: "online", model, owner });
  await tell(f, id, "One");
  await until(() => raw.asked().length, "the request");
  assert.deepEqual(raw.asked(), [{ kind: "ask", owner, id: 1, text: "One" }]);
  raw.say({ kind: "answer", owner, id: 2, text: "Ahead" });
  for (let times = 0; times < 3; times++) raw.say({ kind: "answer", owner, id: 1, text: `Answer ${times}` });
  await reaches(f, "One", "delivered");
  await tell(f, id, "Two");
  raw.say({ kind: "answer", owner, id: 1, text: "Answer to the first again" });
  await settle();
  assert.equal(delivery(f, "Two").state, "queued");
  raw.say({ kind: "answer", owner, id: 2, text: "Second" });
  await reaches(f, "Two", "delivered");
  assert.deepEqual(f.view().messages.filter(item => item.sender === id).map(item => item.text), ["Answer 0", "Second"]);
  assert.equal(raw.asked().length, 2);
  assert.equal(raw.closed(), false);
});

test("a request without an answer is not repeated while its agent is paused", slow, async t => {
  const f = await assembled(t);
  const raw = await rawGuest(f);
  raw.say({ kind: "online", model, owner: randomUUID() });
  const id = await grant(f, raw.fingerprint);
  await tell(f, id, "Perhaps lost");
  await until(() => raw.asked().length === 1, "the request");
  confirmed(await f.submit({ kind: "pause", agentId: id, paused: true }));
  f.time.advance(minute);
  // Resuming everything else does not resume this agent.
  confirmed(await f.submit({ kind: "freeze", enabled: true }));
  confirmed(await f.submit({ kind: "freeze", enabled: false }));
  await settle();
  assert.equal(raw.asked().length, 1);
  confirmed(await f.submit({ kind: "pause", agentId: id, paused: false }));
  await until(() => raw.asked().length === 2, "its repeat");
  assert.deepEqual(raw.asked()[1], raw.asked()[0]);
});

test("a second worker behind the same key never takes over a text", slow, async t => {
  const f = await assembled(t);
  const first = await rawGuest(f);
  const owner = randomUUID();
  first.say({ kind: "online", model, owner });
  const id = await grant(f, first.fingerprint);
  await tell(f, id, "For the first");
  await until(() => first.asked().length, "the request");
  // On the same connection it ends the connection.
  first.say({ kind: "online", model, owner: randomUUID() });
  await until(first.closed, "the end of the connection");
  const second = await rawGuest(f, first.identity);
  second.say({ kind: "online", model, owner: randomUUID() });
  await until(() => !f.agent("Neon").messaging.available, "the stopped session");
  assert.deepEqual(second.asked(), []);
  assert.equal(delivery(f, "For the first").state, "unknown");
});

test("a frame that no guest sends, a long one and too many end only that connection", slow, async t => {
  const f = await assembled(t);
  const other = await f.peer();
  const owner = randomUUID();
  const online = { op: "text", packet: { kind: "online", model, owner } };
  const bad = [
    { op: "text" }, { ...online, extra: 1 }, { ...online, packet: { ...online.packet, model: "other" } },
    { op: "text", packet: { kind: "ask", owner, id: 1, text: "Do it" } }, { op: "text", packet: { op: "status" } },
    { op: "text", packet: { kind: "answer", owner, id: 21, text: "x" } },
    { op: "text", packet: { kind: "answer", owner, id: 1, text: "x".repeat(3201) } },
    { op: "text", packet: { kind: "answer", owner, id: 1, text: "x".repeat(25_000) } }
  ];
  for (const frame of bad) {
    const raw = await rawGuest(f);
    raw.raw(frame);
    await until(raw.closed, JSON.stringify(frame).slice(0, 80));
    assert.deepEqual(raw.frames, []);
  }
  const busy = await rawGuest(f);
  for (let times = 0; times < 60; times++) busy.raw(online);
  await until(() => busy.frames.length === 60, "the answers");
  assert.equal(busy.closed(), false);
  busy.raw(online);
  await until(busy.closed, "the end of the flood");
  assert.equal((await other.call({ op: "status" })).error, "unpaired");
});

test("a connection may send a large frame only after it has proven its key", slow, async t => {
  const f = await assembled(t);
  const unproven = async (bytes: number) => {
    const socket = connect(join(f.stateDirectory, "tasks.sock"));
    socket.on("error", () => {});
    socket.resume();
    const closed = new Promise<boolean>(done => { socket.once("close", () => done(true)); });
    socket.write(" ".repeat(bytes));
    const ended = await Promise.race([closed, settle(200).then(() => false)]);
    socket.destroy();
    return ended;
  };
  assert.deepEqual([await unproven(8_192), await unproven(8_193)], [false, true]);
  const proven = await f.peer();
  const frame = (bytes: number) => '{"op":"status"}'.padEnd(bytes) + "\n";
  const next = () => new Promise<boolean>(done => {
    proven.socket.once("data", () => done(true));
    void proven.closed.then(() => done(false));
  });
  for (const [bytes, answered] of [[8_193, true], [24_576, true], [24_577, false]] as const) {
    const answer = next();
    proven.socket.write(frame(bytes));
    assert.equal(await answer, answered, String(bytes));
  }
});

test("a guest checks the directory and the endpoint before it connects", slow, async t => {
  const f = await assembled(t);
  const provider = fakeProvider(t);
  const real = taskEndpoint(f.stateDirectory);
  for (const broken of ["directory", "channel"] as const) {
    const calls: string[] = [];
    const check = (name: "directory" | "channel") => {
      calls.push(name);
      if (name === broken) throw Error(`Not private: ${name}`);
    };
    const endpoint = { address: real.address, directory: () => check("directory"), channel: () => check("channel") };
    await assert.rejects(guest(t, f, provider.binary, { endpoint }), new RegExp(`Not private: ${broken}`));
    assert.deepEqual(calls, broken === "directory" ? ["directory"] : ["directory", "channel"]);
    await settle();
    assert.deepEqual(f.view().clients, []);
  }
  assert.deepEqual(provider.starts(), []);
});

test("text from an agent stays unsupported, and text that looks like a credential is refused", slow, async t => {
  const { f, provider, id } = await ready(t);
  const lead = await f.start(await f.peer(), "Fable", "orchestrator");
  const [row] = f.app.messages.post({ operationId: "a1", sender: lead, kind: "message", to: { kind: "agent", id },
    text: "From an agent", taskId: null, replyTo: null, ackRequested: false }, [id]);
  assert.equal(row!.state, "unsupported");
  assert.match(row!.reason!, /only the operator's own messages/);
  refused(await f.submit(text(id, "Use ghp_" + "a1B2".repeat(9))), "invalid");
  // An agent without a text session is as before.
  await tell(f, lead, "To a plain client");
  assert.equal(delivery(f, "To a plain client").state, "unsupported");
  await settle();
  assert.deepEqual(provider.turns(), []);
});

test("while nothing is asked there is no statement and no turn", slow, async t => {
  const { f, provider, id } = await ready(t);
  await tell(f, id, "Once");
  await reaches(f, "Once", "delivered");
  f.time.advance(4 * minute);
  // Everything that this process asks SQLite, whoever holds the statement.
  let statements = 0;
  const count = (target: object, name: string) => {
    const real = (target as Record<string, (...args: unknown[]) => unknown>)[name]!;
    (target as Record<string, unknown>)[name] = function (this: unknown, ...args: unknown[]) {
      statements++;
      return real.apply(this, args);
    };
    t.after(() => { (target as Record<string, unknown>)[name] = real; });
  };
  const probe = new DatabaseSync(":memory:");
  const statement = Object.getPrototypeOf(probe.prepare("SELECT 1"));
  probe.close();
  for (const name of ["run", "get", "all"]) count(statement, name);
  count(DatabaseSync.prototype, "exec");
  f.app.messages.count();
  assert.equal(statements, 1);
  await settle(300);
  f.time.advance(30 * minute);
  assert.equal(statements, 1);
  assert.deepEqual(provider.turns(), ["Once"]);
});

test("a guest stops trying after its waits, comes back when told to, and ends after its time", slow, async t => {
  const f = await assembled(t);
  const line = await relay(t, f);
  // The time of a guest runs from before its provider starts, and that start is
  // a real program. The test ends the time by hand, after what comes before it.
  // A timer that the guest has cleared is gone here too, so it cannot end anything.
  const lifetimeMs = hour + 1;
  const ends = new Map<unknown, () => void>();
  const { setTimeout: set, clearTimeout: clear } = globalThis;
  let planned = 0;
  // Or a guest that does not clear its timer would keep this process for an hour.
  t.after(() => { for (const timer of ends.keys()) clear(timer as NodeJS.Timeout); });
  t.mock.method(globalThis, "setTimeout", ((run: () => void, ms?: number) => {
    const timer = set(run, ms);
    if (ms === lifetimeMs) {
      ends.set(timer, run);
      planned++;
    }
    return timer;
  }) as typeof setTimeout);
  t.mock.method(globalThis, "clearTimeout", ((timer?: NodeJS.Timeout) => {
    ends.delete(timer);
    clear(timer);
  }) as typeof clearTimeout);
  const neon = await guest(t, f, fakeProvider(t).binary, { directory: line.directory, retryAfter: [], lifetimeMs });
  await neon.registered();
  line.cut();
  await until(() => neon.seen("waiting").length, "the end of the tries");
  assert.equal(neon.status().connected, false);
  neon.reconnect();
  await neon.registered(2);
  assert.equal(neon.seen("time_over").length, 0);
  assert.equal(ends.size, 1, "a guest that came back still has the one end of its time");
  assert.equal(planned, 1, "its time does not start again when it comes back");
  for (const end of ends.values()) end();
  await within(neon.done, "the end of its time");
  assert.equal(neon.seen("time_over").length, 1);
  assert.equal(ends.size, 0, "a guest that ended keeps no timer");
  await until(() => f.view().clients.length === 0, "the ended guest");
});

test("the AR6 kit still builds from its own files", () => {
  // docs/milestones/AR6.md lists them. A static import of any other breaks it.
  const imports = [...readFileSync("src/coordinate.ts", "utf8").matchAll(/(?:from|import\() ?"(\.[^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(imports, ["./lan-peer.js", "./coordination.js", "./neon.js"]);
});

test("nothing in the service starts a guest or a provider", () => {
  const files = readdirSync("src/dashboard", { recursive: true }).map(name => join("src/dashboard", String(name)))
    .filter(name => name.endsWith(".ts") && !name.endsWith(join("text", "guest.ts")));
  assert.ok(files.length > 30);
  for (const file of [...files, "src/dashboard.ts", "src/task-socket.ts"]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /startNeon|text\/guest|\.\/guest\.js|joinService|runGuest/, file);
  }
});

test("the real command joins, shows no text and ends with its input", slow, async t => {
  const f = await assembled(t);
  const provider = fakeProvider(t);
  // The command knows only the real place, so a temporary home gets one.
  await f.stop();
  const home = join(f.root, "h");
  const directory = join(home, "Library", "Application Support", "AgentRelay", "ar3");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const command = (...args: string[]) => {
    const child = spawn(process.execPath, ["dist/src/coordinate.js", "join", ...args],
      { env: { HOME: home, PATH: "", TMPDIR: f.root }, stdio: ["pipe", "pipe", "pipe"] });
    cleanupChild(t, child);
    const events: { event: string; [field: string]: unknown }[] = [];
    createInterface({ input: child.stdout }).on("line", line => { events.push(JSON.parse(line)); });
    const exit = new Promise<number | null>(done => { child.once("close", done); });
    return { child, events, exit };
  };
  // Without a service no provider is started.
  const alone = command(provider.binary);
  assert.equal(await within(alone.exit, "the refusal", 15_000), 1);
  assert.match(JSON.stringify(alone.events), /setup_failed.*Start it first/);
  assert.equal(await within(command("provider").exit, "the refusal of a short path", 15_000), 1);
  assert.equal(await within(command().exit, "the usage", 15_000), 1);
  assert.deepEqual(provider.starts(), []);

  const app = await assemble({ ...f.setup, stateDirectory: directory });
  t.after(() => { const stopped = app.stop(); f.time.advance(5_000); return stopped; });
  const run = command(provider.binary);
  await until(() => run.events.some(item => item.event === "registered"), "the registration", 15_000);
  const { fingerprint } = run.events.find(item => item.event === "registered")!;
  const submit = (body: object) => {
    const { version, policyVersion } = app.state.snapshot();
    return app.actions.submit({ operationId: randomUUID(), expectedVersion: version, ...body,
      ...("clientId" in body ? { policyVersion } : {}) } as Parameters<typeof app.actions.submit>[0]);
  };
  confirmed(await submit({ kind: "grant", clientId: fingerprint, name: "Neon", role: "reviewer", tier: "B", confirmed: false, durationMs: 2 * hour }));
  confirmed(await submit(text(app.state.snapshot().agents[0]!.id, "Private words")));
  await until(() => app.state.snapshot().messages.some(item => item.text === "Answer to: Private words"), "the answer");
  run.child.stdin.end();
  assert.equal(await within(run.exit, "the end", 15_000), 0);
  assert.doesNotMatch(JSON.stringify(run.events), /Private/);
  assert.deepEqual(provider.turns(), ["Private words"]);
  // The provider ended first, and its directory went with it.
  assert.deepEqual(readdirSync(f.root).filter(name => name.startsWith("ar6-")), []);
  assert.equal(run.events.some(item => item.event === "provider_still_running"), false);
});

test("join says so where it is not part of the kit", slow, async t => {
  // The AR6 kit has these files and no dashboard.
  const root = disposable(t);
  for (const name of ["coordinate", "coordination", "lan-peer", "neon", "wire"]) cpSync(`dist/src/${name}.js`, join(root, `${name}.js`));
  cpSync("package.json", join(root, "package.json"));
  symlinkSync(installedPackages(), join(root, "node_modules"), "junction");
  const child = spawn(process.execPath, [join(root, "coordinate.js"), "join", "/provider"], { stdio: ["ignore", "ignore", "pipe"] });
  cleanupChild(t, child);
  let errors = "";
  child.stderr.on("data", data => { errors += data; });
  assert.equal(await within(new Promise(done => { child.once("close", done); }), "the end", 15_000), 1);
  assert.equal(errors.trim(), "join is not part of this kit.");
});
