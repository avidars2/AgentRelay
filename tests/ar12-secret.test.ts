// A text of the operator that looks like a secret (#63). He is warned and can send
// that one text anyway. Nobody else can, and it stays on this computer.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { join } from "node:path";
import { secretEvidence, secretMoved, secretNeedsReader, secretOtherReaders, secretShapes, secretsIn, secretStaysHere, secretWaits } from "../dashboard/src/shared/secret.js";
import { createMessageProvider, MessageRefused } from "../src/dashboard/messages/index.js";
import type { Posted } from "../src/dashboard/messages/index.js";
import { admits, freeze, lied, meanwhile, token, joins, across, write } from "./ar12-machines-kit.js";
import { opId, pair, settle, stateOf, tell, type Service } from "./ar12-text-kit.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled, hour } from "./ar4-assembly-fixture.js";
import { fakeProvider, grant, guest, reaches, twoMachines } from "./ar4-assembly-text-kit.js";
import { fakeTransport, intent, setup } from "./ar4-messages-doubles.js";

const slow = { timeout: 60_000 };
// Built here so no file holds anything that looks like a real credential.
const letters = "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcd";
const secret = `ghp_${letters}`;
const text = `Use ${secret} for the upload.`;
const masked = "Use [redacted] for the upload.";
// The operator confirmed it for these agents, the ones that the dialog named.
const sure = (...ids: string[]) => ({ secretConfirmedFor: ids });
const code = (wanted: string) => (error: unknown) => error instanceof MessageRefused && error.code === wanted;
const body = (to: object, extra: object = {}) =>
  ({ kind: "message", to, text, taskId: null, replyTo: null, ackRequested: false, ...extra });
const agent = (id: string) => ({ kind: "agent" as const, id });

test("each shape has a name, and naming what a text holds never repeats it", () => {
  const samples = [`-----BEGIN ${"RSA PRIVATE"} KEY-----\n${letters}`, `sk-${letters}`, secret, `github_pat_${letters}`, `xoxb-${letters}`,
    `AKIA${"ABCDEFGHIJKLMNOP"}`, `AIza${letters.slice(0, 35)}`, `Bearer ${letters}`,
    `eyJ${letters.slice(0, 12)}.${letters.slice(0, 12)}.${letters.slice(0, 12)}`, "pass" + `word = "${letters}"`];
  assert.equal(samples.length, secretShapes.length);
  samples.forEach((sample, at) => {
    // Twice, because a shape that keeps its place would miss the second time.
    for (let times = 0; times < 2; times++) assert.deepEqual(secretsIn(`Take ${sample}`), [secretShapes[at]!.name]);
    assert.ok(!secretsIn(sample).join().includes(letters.slice(0, 8)));
  });
  assert.deepEqual(secretsIn(`${secret} and github_pat_${letters}`), ["a GitHub token"]);
  assert.deepEqual(secretsIn("Rotate the token and the password."), []);
});

test("the operator can send one such text after he confirmed it, and it is stored, shown and handed over as written", async t => {
  const f = setup(t);
  await assert.rejects(f.provider.send(intent("sable", text), ["sable"]), code("invalid"));
  const sent = intent("sable", text, sure("sable"));
  await f.provider.send(sent, ["sable"]);
  assert.deepEqual(f.taken.map(item => item.text), [text]);
  const [message] = f.provider.list(10);
  assert.deepEqual([message!.text, message!.secretConfirmed], [text, true]);
  const [entry] = f.provider.history({}).entries;
  assert.deepEqual([entry!.summary, entry!.evidence], [text, secretEvidence]);
  assert.deepEqual([secret, "GitHub"].map(word => entry!.evidence!.includes(word)), [false, false]);
  // Whoever hands it over gets the text and no more fields than for any other.
  assert.equal(f.provider.read("m-1")!.text, text);
  assert.ok(!("secretConfirmed" in f.provider.read("m-1")!));
  // It counts for this one alone.
  await assert.rejects(f.provider.send(intent("sable", text), ["sable"]), code("invalid"));
  // A repeat is the same request, and without the confirmation it is another one.
  await f.provider.send(sent, ["sable"]);
  const { secretConfirmedFor: _, ...bare } = sent;
  await assert.rejects(f.provider.send(bare, ["sable"]), code("op_conflict"));
  assert.equal(f.provider.count(), 1);
  // Also after a restart. Only the body of the text holds it.
  const again = f.restart();
  assert.equal(again.provider.list(1)[0]!.text, text);
  for (const table of again.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(row => String(row.name))) {
    for (const row of again.db.prepare(`SELECT * FROM "${table}"`).all()) {
      for (const [column, value] of Object.entries(row)) {
        assert.equal(String(value).includes(secret), table === "dash_messages" && column === "body", `${table}.${column}`);
      }
    }
  }
});

test("a confirmation of a text that holds nothing is not recorded, and it covers no name beside the text", async t => {
  const f = setup(t);
  await f.provider.send(intent("sable", "Hello.", sure("sable")), ["sable"]);
  assert.ok(!("secretConfirmed" in f.provider.list(1)[0]!));
  assert.equal(f.provider.history({}).entries[0]!.evidence, null);
  for (const extra of [{ taskId: secret }, { operationId: secret }]) {
    await assert.rejects(f.provider.send(intent("sable", text, { ...sure("sable"), ...extra }), ["sable"]), code("invalid"));
  }
  for (const value of [false, true, "sable", 1, null, [], [1], ["next primary builder"]]) {
    await assert.rejects(f.provider.send({ ...intent("sable", text), secretConfirmedFor: value } as never, ["sable"]), code("invalid"));
  }
  assert.equal(f.provider.count(), 1);
  // Any other row is still masked when it is read, also one of the operator.
  f.db.prepare(`INSERT INTO dash_messages (operation, digest, sender, kind, address, body, at, ack)
    VALUES ('send:old', '', 'operator', 'instruction', '{"kind":"agent","id":"sable"}', ?, 1, 0)`).run(text);
  assert.equal(f.provider.list(1)[0]!.text, masked);
});

test("no text of an agent can carry the confirmation or borrow it", async t => {
  const f = setup(t, { orchestrator: "iris" });
  await f.provider.send(intent("sable", text, sure("sable")), ["sable"]);
  const posted = (extra: object = {}) => ({ operationId: "one", sender: "sable", kind: "message", to: agent("flint"), text,
    taskId: null, replyTo: "m-1", ackRequested: false, ...extra }) as Posted;
  // With the field, without it, as an answer to that text, as a correction, and with the name of the operator.
  for (const extra of [{}, sure("flint"), { kind: "correction", taskId: "demo" }, { sender: "operator" }, { sender: "operator", ...sure("flint") }]) {
    assert.throws(() => f.provider.post(posted(extra), ["flint"]), code("invalid"));
    assert.throws(() => f.provider.write(posted(extra), () => ["flint"]), code("invalid"));
  }
  assert.equal(f.provider.count(), 1);
  // What a managed guest answers is masked as before.
  f.emit({ type: "outcome", request: f.request("sable"), state: "delivered", reply: `I used ${secret}.` });
  assert.equal(f.provider.list(1)[0]!.text, "I used [redacted].");
  assert.ok(!f.taken.some(item => item.agent === "iris"));
});

test("such a text goes to no agent on another computer, also when its role moves there later", async t => {
  const elsewhere = new Set(["flint"]);
  const f = setup(t, { primaries: { builder: "sable" }, elsewhere });
  const role = { kind: "role" as const, role: "builder" as const };
  await assert.rejects(f.provider.send(intent("flint", text, sure("flint")), ["flint"]), error =>
    code("forbidden")(error) && (error as Error).message === secretStaysHere);
  // Nobody of a group gets it when one of them is not here.
  await assert.rejects(f.provider.send(intent({ kind: "group", ids: ["sable", "flint"] }, text, sure("sable", "flint")), ["sable", "flint"]), code("forbidden"));
  assert.equal(f.provider.count(), 0);
  // Any other text goes there.
  await f.provider.send(intent("flint", "Hello."), ["flint"]);

  f.plan("sable", { state: "deferred", reason: "Busy." });
  await f.provider.send(intent(role, text, sure("sable")), ["sable"]);
  await f.provider.send(intent(role, "And this."), ["sable"]);
  f.primaries.builder = "flint";
  f.provider.reassign("builder", "sable", "flint");
  assert.deepEqual(f.taken.filter(item => item.agent === "flint").map(item => item.text), ["Hello.", "And this."]);
  const [delivery] = f.provider.list(10).find(item => item.text === text)!.deliveries;
  assert.deepEqual(delivery, { agent: "sable", state: "failed", reason: secretMoved });

  // One that waits already for an agent whose place is not certain any more.
  f.plan("sable", { state: "deferred", reason: "Busy." });
  await f.provider.send(intent("sable", `${text} Third.`, sure("sable")), ["sable"]);
  elsewhere.add("sable");
  f.provider.review();
  assert.equal(f.provider.list(1)[0]!.deliveries[0]!.state, "failed");
});

test("after a restart a confirmed text that still waits stays on this computer when its role moves", async t => {
  const role = { kind: "role" as const, role: "builder" as const };
  const f = setup(t, { primaries: { builder: "sable" }, elsewhere: new Set(["flint"]) });
  f.plan("sable", { state: "deferred", reason: "Busy." });
  await f.provider.send(intent(role, text, sure("sable")), ["sable"]);
  await f.provider.send(intent(role, "And this."), ["sable"]);
  const again = f.restart(true);
  f.primaries.builder = "flint";
  again.provider.freeze(false);
  assert.deepEqual(again.taken.map(item => [item.agent, item.text]), [["flint", "And this."]]);
  const [delivery] = again.provider.list(10)[0]!.deliveries;
  assert.deepEqual(delivery, { agent: "sable", state: "failed", reason: secretMoved });
});

test("while everything is frozen a confirmed text fails as soon as its role moves away, and does not leave when the role comes back", async t => {
  const role = { kind: "role" as const, role: "builder" as const };
  const f = setup(t, { frozen: true, primaries: { builder: "sable" }, elsewhere: new Set(["flint"]) });
  await f.provider.send(intent(role, text, sure("sable")), ["sable"]);
  await f.provider.send(intent(role, "And this."), ["sable"]);
  for (const more of ["Second.", "Third."]) await f.provider.send(intent(role, `${text} ${more}`, sure("sable")), ["sable"]);
  f.primaries.builder = "flint";
  f.provider.reassign("builder", "sable", "flint");
  // What is stored, not only what is shown.
  assert.deepEqual(f.db.prepare("SELECT agent, state FROM dash_deliveries ORDER BY message").all().map(row => [row.agent, row.state]),
    [["sable", "failed"], ["flint", "queued"], ["sable", "failed"], ["sable", "failed"]]);
  const states = () => f.provider.list(10).map(item => item.deliveries[0]!.state);
  assert.deepEqual(states(), ["failed", "queued", "failed", "failed"]);
  assert.deepEqual(f.provider.list(10).map(item => item.deliveries[0]!.reason === secretMoved), [true, false, true, true]);
  assert.deepEqual(f.provider.history({ importantOnly: true }).entries.map(item => item.summary), [`${text} Third.`, `${text} Second.`, text]);
  f.primaries.builder = "sable";
  f.provider.reassign("builder", "flint", "sable");
  assert.deepEqual(states(), ["failed", "queued", "failed", "failed"]);
  f.provider.freeze(false);
  assert.deepEqual(f.taken.map(item => [item.agent, item.text]), [["sable", "And this."]]);
});

test("on this computer too, every waiting confirmed text fails when its role goes to another agent, and stays with the one it was for", async t => {
  const role = { kind: "role" as const, role: "builder" as const };
  for (const frozen of [false, true]) {
    const f = setup(t, { primaries: { builder: "sable" }, frozen });
    f.plan("sable", { state: "deferred", reason: "Busy." });
    const texts = ["One.", "Two.", "Three."].map(more => `${text} ${more}`);
    for (const each of texts) await f.provider.send(intent(role, each, sure("sable")), ["sable"]);
    await f.provider.send(intent("sable", `${text} By name.`, sure("sable")), ["sable"]);
    // Nobody holds the role for a while. They wait for the agent that was named.
    delete f.primaries.builder;
    f.provider.review();
    assert.deepEqual(f.provider.list(10).map(item => item.deliveries[0]!.state), Array(4).fill("queued"));
    // Three wait for the role. The next primary gets none of them, so the page must not say so.
    assert.deepEqual(f.provider.list(10).filter(item => item.to.kind === "role").map(item => item.deliveries[0]!.reason), Array(3).fill(secretWaits("builder")));
    f.primaries.builder = "moss";
    // The view says so before anybody reports the move.
    assert.deepEqual(f.provider.list(3 + 1).slice(0, 3).map(item => item.deliveries[0]!.reason), Array(3).fill(secretMoved));
    f.provider.reassign("builder", null, "moss");
    assert.deepEqual(f.db.prepare("SELECT agent, state FROM dash_deliveries ORDER BY message").all().map(row => [row.agent, row.state]),
      [...Array(3).fill(["sable", "failed"]), ["sable", "queued"]]);
    // The role comes back, and the agent takes texts again.
    f.primaries.builder = "sable";
    f.provider.reassign("builder", "moss", "sable");
    const before = f.taken.length;
    f.plan("sable", null);
    f.provider.freeze(true);
    f.provider.freeze(false);
    assert.deepEqual(f.taken.slice(before).map(item => [item.agent, item.text]), [["sable", `${text} By name.`]]);
    assert.ok(!f.taken.some(item => item.agent === "moss"));
  }
});

test("a confirmation holds only for the agents that it names, also when the same request is tried again", async t => {
  const role = { kind: "role" as const, role: "builder" as const };
  const f = setup(t, { primaries: { builder: "moss" } });
  const changed = (error: unknown) => code("stale")(error) && (error as Error).message === secretOtherReaders;
  // The page named Sable, and Moss has the role now. A retry sends the same.
  const lost = intent(role, text, sure("sable"));
  await assert.rejects(f.provider.send(lost, ["moss"]), changed);
  await assert.rejects(f.provider.send(lost, ["moss"]), changed);
  const group = { kind: "group" as const, ids: ["sable", "moss"] };
  for (const named of [["sable"], ["sable", "sable"], ["sable", "iris"], ["sable", "moss", "iris"]]) {
    await assert.rejects(f.provider.send(intent(group, text, sure(...named)), ["sable", "moss"]), changed);
  }
  assert.deepEqual([f.provider.count(), f.taken.length], [0, 0]);
  await f.provider.send(intent(group, text, sure("moss", "sable")), ["sable", "moss"]);
  // One that arrived before the role moved is recorded once, and the retry sends nothing.
  const arrived = intent(role, `${text} Again.`, sure("moss"));
  await f.provider.send(arrived, ["moss"]);
  f.primaries.builder = "sable";
  await f.provider.send(arrived, ["sable"]);
  assert.deepEqual(f.taken.map(item => item.agent), ["sable", "moss", "moss"]);
  // Other names are another request.
  await assert.rejects(f.provider.send({ ...arrived, ...sure("sable") }, ["sable"]), code("op_conflict"));
});

test("a confirmed text to a role that nobody holds is refused, because nobody can be named", async t => {
  const role = { kind: "role" as const, role: "builder" as const };
  const f = setup(t);
  // Also when the page names the one whose session has ended.
  for (const [named, readers] of [["sable", "next primary builder"], ["sable", "sable"]] as const) {
    await assert.rejects(f.provider.send(intent(role, text, sure(named)), [readers]), error =>
      code("unavailable")(error) && (error as Error).message === secretNeedsReader("builder"));
  }
  assert.equal(f.provider.count(), 0);
  await f.provider.send(intent(role, "Hello."), ["next primary builder"]);
  assert.equal(f.provider.count(), 1);
});

test("a waiting text that the rules of this moment fail is shown as failed before anything stored it", async t => {
  const elsewhere = new Set<string>();
  const f = setup(t, { frozen: true, elsewhere });
  await f.provider.send(intent("sable", text, sure("sable")), ["sable"]);
  assert.equal(f.provider.list(1)[0]!.deliveries[0]!.state, "queued");
  elsewhere.add("sable");
  assert.deepEqual(f.provider.list(1)[0]!.deliveries, [{ agent: "sable", state: "failed", reason: secretStaysHere }]);
  assert.equal(f.provider.history({}).entries[0]!.important, true);
});

test("a confirmed text that could not be stored leaves no mark on the next one, which gets its number", async t => {
  const role = { kind: "role" as const, role: "builder" as const };
  const f = setup(t, { primaries: { builder: "sable" }, elsewhere: new Set(["flint"]) });
  f.plan("sable", { state: "deferred", reason: "Busy." });
  f.db.exec("CREATE TRIGGER full BEFORE INSERT ON dash_deliveries BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  await assert.rejects(f.provider.send(intent(role, text, sure("sable")), ["sable"]), /disk full/);
  f.db.exec("DROP TRIGGER full");
  assert.deepEqual([f.provider.count(), f.db.prepare("SELECT COUNT(*) AS marks FROM dash_confirmed").get()!.marks], [0, 0]);
  await f.provider.send(intent(role, "Hello."), ["sable"]);
  assert.equal(f.provider.list(1)[0]!.id, "m-1");
  f.primaries.builder = "flint";
  f.provider.reassign("builder", "sable", "flint");
  assert.deepEqual(f.taken.filter(item => item.agent === "flint").map(item => item.text), ["Hello."]);
});

test("a service that does not know where its agents are sends no such text", async t => {
  const f = setup(t);
  f.provider.close();
  const { transport, taken } = fakeTransport();
  const provider = createMessageProvider({ db: f.db, transport, frozen: false, primary: () => null });
  t.after(() => provider.close());
  await assert.rejects(provider.send(intent("sable", text, sure("sable")), ["sable"]), code("forbidden"));
  assert.equal(taken.length, 0);
});

const store = (f: Service) => new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });

test("over the service a chat gets the confirmed text, can send none itself, and the audit keeps only that it was confirmed", slow, async t => {
  const { f, sable, iris, irisId } = await pair(t);
  assert.deepEqual(await f.submit(body(agent(irisId))), { status: "denied", code: "invalid",
    message: "This message looks like it holds a credential. Remove it, then send again." });
  const done = confirmed(await f.submit(body(agent(irisId), sure(irisId))));
  assert.ok(!done.summary.includes(secret));
  assert.deepEqual(await iris.reads(), [text]);
  assert.equal(f.view().messages[0]!.secretConfirmed, true);
  // A chat that answers with it, or says that somebody confirmed it, is refused.
  const { message } = (await iris.call("inbox", { repeat: true })).texts![0]!;
  assert.equal((await iris.call("reply", { opId: opId(), message, text: `Done with ${secret}` })).error, "credential");
  assert.equal((await write(sable, irisId, text)).error, "credential");
  // No frame of a chat has such a field.
  assert.equal((await write(sable, irisId, text, sure(irisId))).error, "invalid");
  assert.equal((await iris.call("reply", { opId: opId(), message, text, ...sure(irisId) })).error, "invalid");
  assert.equal(f.view().messages.length, 1);
  const db = store(f);
  t.after(() => db.close());
  const audit = db.prepare("SELECT * FROM dash_actions").all().map(row => JSON.stringify(row));
  assert.equal(audit.filter(row => row.includes("secretConfirmedFor")).length, 1);
  assert.ok(!audit.join().includes(letters));
});

test("a text for a chat or a guest on another computer is refused, and one for a guest here is not", slow, async t => {
  const { host, away } = await twoMachines(t);
  const provider = fakeProvider(t);
  const far = await guest(t, away, provider.binary, { machine: "Studio" });
  const farId = await grant(host, await far.registered(), "Far");
  assert.deepEqual(await host.submit(body(agent(farId), sure(farId))), { status: "denied", code: "forbidden", message: secretStaysHere });
  const near = await guest(t, host, provider.binary);
  const nearId = await host.start({ fingerprint: await near.registered() }, "Near", "builder");
  await tell(host, farId, "Hello");
  await reaches(host, "Hello", "delivered");
  confirmed(await host.submit(body(agent(nearId), sure(nearId))));
  await reaches(host, text, "delivered");
  assert.deepEqual(provider.turns(), ["Hello", text]);
  // Nothing of it is on the other computer, or in what a guest prints.
  assert.ok(!JSON.stringify([away.view(), far.events, near.events, host.terminal]).includes(letters));
});

test("a chat of a paired machine gets no such text, and that machine can say nothing that lets one in", slow, async t => {
  const { host, irisThere } = await across(t);
  refused(await host.submit(body(agent(irisThere), sure(irisThere))), "forbidden");
  assert.deepEqual(host.view().messages, []);

  const { f, line, irisName, mallory, malloryId, said } = await lied(t);
  refused(await f.submit(body(agent(malloryId), sure(malloryId))), "forbidden");
  assert.equal((await said(line.text(mallory, irisName, text))).code, "credential");
  line.tell({ op: "chat_text", id: token(), from: mallory, to: irisName, text, ageMs: 0, depth: 1, ack: false, replyTo: null, ...sure(malloryId) });
  await settle();
  assert.deepEqual(f.view().messages, []);
});

test("over the service a confirmed text to a role reaches the agent that was named, or nobody", slow, async t => {
  const f = await assembled(t);
  const role = { kind: "role", role: "builder" };
  assert.deepEqual(await f.submit(body(role, sure("sable"))), { status: "denied", code: "unavailable", message: secretNeedsReader("builder") });
  const sable = await joins(f, "Sable", "builder");
  const moss = await joins(f, "Moss", "builder");
  const waits = (more: string) => body(role, { ...sure(sable.id), text: `${text} ${more}` });
  for (const more of ["One.", "Two."]) confirmed(await f.submit(waits(more)));
  confirmed(await f.submit({ kind: "role", agentId: moss.id, role: "builder", primary: true }));
  assert.deepEqual(f.view().messages.map(item => item.deliveries[0]), Array(2).fill({ agent: sable.id, state: "failed", reason: secretMoved }));
  // From a view of before the move, or as a retry of a send that was lost.
  assert.deepEqual(await f.submit(waits("Three.")), { status: "denied", code: "stale", message: secretOtherReaders });
  confirmed(await f.submit({ ...body(role), text: "Hello" }));
  assert.deepEqual(await moss.reads(), ["Hello"]);
  assert.deepEqual(await sable.reads(), []);
  // Replaced, which moves the role too.
  confirmed(await f.submit(body(role, { ...sure(moss.id), text: `${text} Four.` })));
  confirmed(await f.submit({ kind: "replace", agentId: moss.id, replacementId: sable.id, evidence: "Checked.", tasks: [] }));
  assert.deepEqual([await sable.reads(), await moss.reads()], [[], []]);
  assert.equal(f.view().messages.at(-1)!.deliveries[0]!.reason, secretMoved);
});

test("over the service a confirmed text whose agent is revoked says that only this agent could get it, and fails with the next primary", slow, async t => {
  const f = await assembled(t);
  const role = { kind: "role", role: "builder" };
  const [sable, wren, moss] = [await joins(f, "Sable", "builder"), await joins(f, "Wren", "builder"), await joins(f, "Moss", "builder")];
  const first = () => f.view().messages.find(item => item.text === text)!.deliveries[0]!;
  confirmed(await f.submit(body(role, sure(sable.id))));
  confirmed(await f.submit({ kind: "revoke", agentId: sable.id }));
  assert.deepEqual(first(), { agent: sable.id, state: "queued", reason: secretWaits("builder") });
  // An ordinary text to the role does go to the next one.
  confirmed(await f.submit({ ...body(role), text: "Hello" }));
  assert.match(f.view().messages.find(item => item.text === "Hello")!.deliveries[0]!.reason!, /It is sent after you choose one/);
  confirmed(await f.submit({ kind: "role", agentId: moss.id, role: "builder", primary: true }));
  assert.deepEqual(first(), { agent: sable.id, state: "failed", reason: secretMoved });
  assert.deepEqual([await moss.reads(), await wren.reads()], [["Hello"], []]);
  assert.ok(secretWaits("orchestrator").length <= 240);
});

test("over the service a confirmed text to a role never reaches another agent, whether its reader loses the role before, after or while it is sent", slow, async t => {
  const f = await assembled(t);
  const role = { kind: "role", role: "builder" };
  const [sable, moss] = [await joins(f, "Sable", "builder"), await joins(f, "Moss", "builder")];
  const { version } = f.view();
  const at = (more: string) => f.view().messages.find(item => item.text === `${text} ${more}`)?.deliveries[0];
  const say = (more: string) => f.app.actions.submit({ operationId: opId(), expectedVersion: version, ...body(role, { ...sure(sable.id), text: `${text} ${more}` }) });
  const lead = (agentId: string, primary: boolean) => f.app.actions.submit({ operationId: opId(), expectedVersion: version,
    kind: "role", agentId, role: "builder", primary, policyVersion: f.view().policyVersion });
  // In one turn of the loop: the readers are looked up, the role moves, the text is sent.
  const [during, moved] = await Promise.all([say("During."), lead(moss.id, true)]);
  confirmed(moved);
  assert.ok(during.status === "denied" || at("During.")!.state === "failed", JSON.stringify([during, at("During.")]));
  // Only made supporting. Nobody holds the role, and the text waits for the named one.
  confirmed(await lead(sable.id, true));
  confirmed(await say("After."));
  confirmed(await lead(sable.id, false));
  assert.deepEqual([at("After.")!.state, at("After.")!.reason], ["queued", secretWaits("builder")]);
  assert.deepEqual([await sable.reads(), await moss.reads()], [[], []]);
  confirmed(await lead(moss.id, true));
  assert.deepEqual([at("After.")!.state, at("After.")!.reason], ["failed", secretMoved]);
  assert.equal((await say("Before.")).status, "denied");
  confirmed(await lead(sable.id, true));
  assert.deepEqual([await sable.reads(), await moss.reads()], [[], []]);
});

// Wren is the primary reviewer here, and a confirmed text waits for her. Then a guest
// or a chat of the other computer gets the role.
const reviewer = { kind: "role", role: "reviewer" };
const last = (f: Service) => f.view().messages.find(item => item.text === text)!.deliveries[0]!;
const waitsHere = async (f: Service) => {
  const wren = await joins(f, "Wren", "reviewer");
  confirmed(await f.submit(body(reviewer, sure(wren.id))));
  assert.equal(last(f).state, "queued");
  return wren;
};
const failedHere = (f: Service, wren: { id: string }) => assert.deepEqual(last(f), { agent: wren.id, state: "failed", reason: secretMoved });
const lead = async (f: Service, agentId: string) => confirmed(await f.submit({ kind: "role", agentId, role: "reviewer", primary: true }));

test("a confirmed text fails when a guest of another computer takes its role, and nothing of it gets there", slow, async t => {
  const { host, away } = await twoMachines(t);
  const provider = fakeProvider(t);
  const far = await guest(t, away, provider.binary, { machine: "Studio" });
  const key = await far.registered();
  const wren = await waitsHere(host);
  confirmed(await host.submit({ ...body(reviewer), text: "Hello" }));
  await lead(host, await grant(host, key, "Far"));
  // The ordinary text shows that the way there is open.
  await reaches(host, "Hello", "delivered");
  failedHere(host, wren);
  assert.deepEqual(provider.turns(), ["Hello"]);
  assert.ok(!JSON.stringify([away.view(), far.events, host.terminal]).includes(letters));
});

test("a confirmed text fails when a chat of another computer takes its role, and nothing of it gets there", slow, async t => {
  const { host, away } = await twoMachines(t);
  const wren = await waitsHere(host);
  const iris = await joins(away, "Iris", "reviewer");
  await lead(host, await admits(host, "Iris", "reviewer"));
  failedHere(host, wren);
  await settle();
  assert.deepEqual([await iris.reads(), await wren.reads()], [[], []]);
  assert.deepEqual(away.view().messages, []);
});

test("while frozen it fails at the move too, and stays failed when the role comes back before the resume", slow, async t => {
  const { host, away } = await twoMachines(t);
  const provider = fakeProvider(t);
  const far = await guest(t, away, provider.binary, { machine: "Studio" });
  const key = await far.registered();
  await freeze(host, true);
  const wren = await waitsHere(host);
  await lead(host, await grant(host, key, "Far"));
  failedHere(host, wren);
  await lead(host, wren.id);
  confirmed(await host.submit({ ...body(reviewer), text: "Hello" }));
  await freeze(host, false);
  assert.deepEqual(await wren.reads(), ["Hello"]);
  failedHere(host, wren);
  assert.deepEqual(provider.turns(), []);
});

test("after a restart it still fails when a guest of another computer takes its role", slow, async t => {
  const { host, away, awayId } = await twoMachines(t);
  const provider = fakeProvider(t);
  const far = await guest(t, away, provider.binary, { machine: "Studio" });
  const key = await far.registered();
  const wren = await waitsHere(host);
  await host.restart();
  assert.equal(last(host).state, "queued");
  await meanwhile([host, away], () => host.machine(awayId)?.connected && host.view().clients.some(item => item.id === key), "the guest after the restart");
  confirmed(await host.submit({ ...body(reviewer), text: "Hello" }));
  await lead(host, await grant(host, key, "Far"));
  await reaches(host, "Hello", "delivered");
  failedHere(host, wren);
  assert.deepEqual(provider.turns(), ["Hello"]);
  assert.ok(!JSON.stringify([away.view(), far.events, host.terminal]).includes(letters));
});

test("a confirmed text that waits follows the time that the operator sets, and still fails when its role moves", async t => {
  const role = { kind: "role" as const, role: "builder" as const };
  const f = setup(t, { primaries: { builder: "sable" } });
  f.plan("sable", { state: "deferred", reason: "Busy." });
  await f.provider.send(intent("sable", text, sure("sable")), ["sable"]);
  await f.provider.send(intent("sable", "Hello."), ["sable"]);
  await f.provider.send(intent(role, `${text} For the role.`, sure("sable")), ["sable"]);
  f.provider.setTextLimit("wait", 6);
  f.provider.followTextWait();
  f.time.advance(6 * hour);
  const states = () => f.provider.list(10).map(item => item.deliveries[0]!.state);
  assert.deepEqual(states(), ["queued", "queued", "queued"]);
  // All that name it as waiting do so too.
  assert.deepEqual([f.provider.waitingFor("sable").length, f.provider.waitingFromOperator("sable").length, f.provider.waiting().get("sable"),
    f.provider.waitingTexts().since.length, f.provider.tooOldAfter(2)], [3, 3, 3, 3, 3]);
  // A longer time does not take it to another agent.
  f.primaries.builder = "moss";
  assert.deepEqual(states(), ["queued", "queued", "failed"]);
  f.provider.reassign("builder", "sable", "moss");
  assert.deepEqual(states(), ["queued", "queued", "failed"]);
  assert.equal(f.provider.list(1)[0]!.deliveries[0]!.reason, secretMoved);
  const before = f.taken.length;
  f.plan("sable", null);
  f.emit({ type: "route", agent: "sable" });
  assert.deepEqual(f.taken.slice(before).map(item => [item.agent, item.text]), [["sable", text], ["sable", "Hello."]]);
});

test("a confirmed text waits longer than two hours for a chat when the operator sets that, and fails after that time", slow, async t => {
  const { f, iris, irisId } = await pair(t);
  confirmed(await f.submit({ kind: "session", agentId: irisId, durationMs: 168 * hour, confirmed: false }));
  confirmed(await f.submit({ kind: "text_wait", hours: 6, failing: 0 }));
  await tell(f, irisId, text, sure(irisId));
  f.time.advance(6 * hour);
  assert.equal(stateOf(f, text).state, "queued");
  assert.deepEqual(await iris.reads(), [text]);
  const unread = `${text} Unread.`;
  await tell(f, irisId, unread, sure(irisId));
  f.time.advance(6 * hour);
  assert.equal(stateOf(f, unread).state, "queued");
  f.time.advance(1);
  assert.deepEqual([stateOf(f, unread).state, stateOf(f, unread).reason],
    ["failed", "Not sent. It waited longer than a message may wait. Send it again if it still applies."]);
  // Stored, and not only shown so.
  const db = store(f);
  t.after(() => db.close());
  assert.equal(db.prepare("SELECT state FROM dash_deliveries ORDER BY message DESC LIMIT 1").get()!.state, "failed");
});

test("a shorter time fails a confirmed text with the others, and it counts among those that the operator was told", slow, async t => {
  const { f, iris, irisId } = await pair(t);
  confirmed(await f.submit({ kind: "session", agentId: irisId, durationMs: 168 * hour, confirmed: false }));
  confirmed(await f.submit({ kind: "text_wait", hours: 6, failing: 0 }));
  await tell(f, irisId, text, sure(irisId));
  await tell(f, irisId, "Hello.");
  f.time.advance(3 * hour);
  const young = `${text} Young.`;
  await tell(f, irisId, young, sure(irisId));
  assert.equal(f.view().textWait!.waitingSince.length, 3);
  const shorter = (failing: number) => f.submit({ kind: "text_wait", hours: 2, failing });
  assert.match(refused(await shorter(1), "stale").message, /would fail 2 waiting messages now/);
  assert.deepEqual([text, "Hello.", young].map(item => stateOf(f, item).state), ["queued", "queued", "queued"]);
  assert.equal(confirmed(await shorter(2)).summary, "A message that waits fails after 2 hours. 2 waiting messages failed because of this.");
  assert.deepEqual([text, "Hello.", young].map(item => stateOf(f, item).state), ["failed", "failed", "queued"]);
  assert.equal(stateOf(f, text).reason, stateOf(f, "Hello.").reason);
  assert.equal(f.view().textWait!.waitingSince.length, 1);
  assert.deepEqual(await iris.reads(), [young]);
});
