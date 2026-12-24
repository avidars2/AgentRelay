// A text of the operator that looks like a secret (#63). He is warned and can send
// that one text anyway. Nobody else can, and it stays on this computer.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { join } from "node:path";
import { secretEvidence, secretShapes, secretsIn, secretStaysHere } from "../dashboard/src/shared/secret.js";
import { createMessageProvider, MessageRefused } from "../src/dashboard/messages/index.js";
import type { Posted } from "../src/dashboard/messages/index.js";
import { admits, freeze, lied, meanwhile, token, joins, across, write } from "./ar12-machines-kit.js";
import { opId, pair, settle, tell, type Service } from "./ar12-text-kit.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { fakeProvider, grant, guest, reaches, twoMachines } from "./ar4-assembly-text-kit.js";
import { fakeTransport, intent, setup } from "./ar4-messages-doubles.js";

const slow = { timeout: 60_000 };
// Built here so no file holds anything that looks like a real credential.
const letters = "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcd";
const secret = `ghp_${letters}`;
const text = `Use ${secret} for the upload.`;
const masked = "Use [redacted] for the upload.";
const sure = { secretConfirmed: true as const };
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
  const sent = intent("sable", text, sure);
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
  const { secretConfirmed: _, ...bare } = sent;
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
  await f.provider.send(intent("sable", "Hello.", sure), ["sable"]);
  assert.ok(!("secretConfirmed" in f.provider.list(1)[0]!));
  assert.equal(f.provider.history({}).entries[0]!.evidence, null);
  for (const extra of [{ taskId: secret }, { operationId: secret }]) {
    await assert.rejects(f.provider.send(intent("sable", text, { ...sure, ...extra }), ["sable"]), code("invalid"));
  }
  for (const value of [false, "true", 1, null]) {
    await assert.rejects(f.provider.send({ ...intent("sable", text), secretConfirmed: value } as never, ["sable"]), code("invalid"));
  }
  assert.equal(f.provider.count(), 1);
  // Any other row is still masked when it is read, also one of the operator.
  f.db.prepare(`INSERT INTO dash_messages (operation, digest, sender, kind, address, body, at, ack)
    VALUES ('send:old', '', 'operator', 'instruction', '{"kind":"agent","id":"sable"}', ?, 1, 0)`).run(text);
  assert.equal(f.provider.list(1)[0]!.text, masked);
});

test("no text of an agent can carry the confirmation or borrow it", async t => {
  const f = setup(t, { orchestrator: "iris" });
  await f.provider.send(intent("sable", text, sure), ["sable"]);
  const posted = (extra: object = {}) => ({ operationId: "one", sender: "sable", kind: "message", to: agent("flint"), text,
    taskId: null, replyTo: "m-1", ackRequested: false, ...extra }) as Posted;
  // With the field, without it, as an answer to that text, as a correction, and with the name of the operator.
  for (const extra of [{}, sure, { kind: "correction", taskId: "demo" }, { sender: "operator" }, { sender: "operator", ...sure }]) {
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
  await assert.rejects(f.provider.send(intent("flint", text, sure), ["flint"]), error =>
    code("forbidden")(error) && (error as Error).message === secretStaysHere);
  // Nobody of a group gets it when one of them is not here.
  await assert.rejects(f.provider.send(intent({ kind: "group", ids: ["sable", "flint"] }, text, sure), ["sable", "flint"]), code("forbidden"));
  assert.equal(f.provider.count(), 0);
  // Any other text goes there.
  await f.provider.send(intent("flint", "Hello."), ["flint"]);

  f.plan("sable", { state: "deferred", reason: "Busy." });
  await f.provider.send(intent(role, text, sure), ["sable"]);
  await f.provider.send(intent(role, "And this."), ["sable"]);
  f.primaries.builder = "flint";
  f.provider.reassign("builder", "sable", "flint");
  assert.deepEqual(f.taken.filter(item => item.agent === "flint").map(item => item.text), ["Hello.", "And this."]);
  const [delivery] = f.provider.list(10).find(item => item.text === text)!.deliveries;
  assert.equal(delivery!.state, "failed");
  assert.ok(delivery!.reason!.endsWith(secretStaysHere));

  // While nobody holds the role it waits, and the next one here gets it.
  delete f.primaries.builder;
  await f.provider.send(intent(role, `${text} Later.`, sure), ["next primary builder"]);
  f.primaries.builder = "moss";
  f.provider.reassign("builder", null, "moss");
  assert.deepEqual(f.taken.filter(item => item.agent === "moss").map(item => item.text), [`${text} Later.`]);

  // One that waits already for an agent whose place is not certain any more.
  f.plan("sable", { state: "deferred", reason: "Busy." });
  await f.provider.send(intent("sable", `${text} Third.`, sure), ["sable"]);
  elsewhere.add("sable");
  f.provider.review();
  assert.equal(f.provider.list(1)[0]!.deliveries[0]!.state, "failed");
});

test("after a restart a confirmed text that still waits stays on this computer when its role moves", async t => {
  const role = { kind: "role" as const, role: "builder" as const };
  const f = setup(t, { primaries: { builder: "sable" }, elsewhere: new Set(["flint"]) });
  f.plan("sable", { state: "deferred", reason: "Busy." });
  await f.provider.send(intent(role, text, sure), ["sable"]);
  await f.provider.send(intent(role, "And this."), ["sable"]);
  const again = f.restart(true);
  f.primaries.builder = "flint";
  again.provider.freeze(false);
  assert.deepEqual(again.taken.map(item => [item.agent, item.text]), [["flint", "And this."]]);
  const [delivery] = again.provider.list(10)[0]!.deliveries;
  assert.equal(delivery!.state, "failed");
  assert.ok(delivery!.reason!.endsWith(secretStaysHere));
});

test("while everything is frozen a confirmed text fails as soon as its role moves away, and does not leave when the role comes back", async t => {
  const role = { kind: "role" as const, role: "builder" as const };
  const f = setup(t, { frozen: true, primaries: { builder: "sable" }, elsewhere: new Set(["flint"]) });
  await f.provider.send(intent(role, text, sure), ["sable"]);
  await f.provider.send(intent(role, "And this."), ["sable"]);
  f.primaries.builder = "flint";
  f.provider.reassign("builder", "sable", "flint");
  const states = () => f.provider.list(10).map(item => item.deliveries[0]!.state);
  assert.deepEqual(states(), ["failed", "queued"]);
  assert.ok(f.provider.list(10)[0]!.deliveries[0]!.reason!.endsWith(secretStaysHere));
  assert.deepEqual(f.provider.history({ importantOnly: true }).entries.map(item => [item.summary, item.important]), [[text, true]]);
  f.primaries.builder = "sable";
  f.provider.reassign("builder", "flint", "sable");
  assert.deepEqual(states(), ["failed", "queued"]);
  f.provider.freeze(false);
  assert.deepEqual(f.taken.map(item => [item.agent, item.text]), [["sable", "And this."]]);
});

test("a waiting text that the rules of this moment fail is shown as failed before anything stored it", async t => {
  const elsewhere = new Set<string>();
  const f = setup(t, { frozen: true, elsewhere });
  await f.provider.send(intent("sable", text, sure), ["sable"]);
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
  await assert.rejects(f.provider.send(intent(role, text, sure), ["sable"]), /disk full/);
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
  await assert.rejects(provider.send(intent("sable", text, sure), ["sable"]), code("forbidden"));
  assert.equal(taken.length, 0);
});

const store = (f: Service) => new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });

test("over the service a chat gets the confirmed text, can send none itself, and the audit keeps only that it was confirmed", slow, async t => {
  const { f, sable, iris, irisId } = await pair(t);
  assert.deepEqual(await f.submit(body(agent(irisId))), { status: "denied", code: "invalid",
    message: "This text looks like it holds a credential. Remove it, then send again." });
  const done = confirmed(await f.submit(body(agent(irisId), sure)));
  assert.ok(!done.summary.includes(secret));
  assert.deepEqual(await iris.reads(), [text]);
  assert.equal(f.view().messages[0]!.secretConfirmed, true);
  // A chat that answers with it, or says that somebody confirmed it, is refused.
  const { message } = (await iris.call("inbox", { repeat: true })).texts![0]!;
  assert.equal((await iris.call("reply", { opId: opId(), message, text: `Done with ${secret}` })).error, "credential");
  assert.equal((await write(sable, irisId, text)).error, "credential");
  // No frame of a chat has such a field.
  assert.equal((await write(sable, irisId, text, sure)).error, "invalid");
  assert.equal((await iris.call("reply", { opId: opId(), message, text, ...sure })).error, "invalid");
  assert.equal(f.view().messages.length, 1);
  const db = store(f);
  t.after(() => db.close());
  const audit = db.prepare("SELECT * FROM dash_actions").all().map(row => JSON.stringify(row));
  assert.equal(audit.filter(row => row.includes("secretConfirmed")).length, 1);
  assert.ok(!audit.join().includes(letters));
});

test("a text for a chat or a guest on another computer is refused, and one for a guest here is not", slow, async t => {
  const { host, away } = await twoMachines(t);
  const provider = fakeProvider(t);
  const far = await guest(t, away, provider.binary, { machine: "Studio" });
  const farId = await grant(host, await far.registered(), "Far");
  assert.deepEqual(await host.submit(body(agent(farId), sure)), { status: "denied", code: "forbidden", message: secretStaysHere });
  const near = await guest(t, host, provider.binary);
  const nearId = await host.start({ fingerprint: await near.registered() }, "Near", "builder");
  await tell(host, farId, "Hello");
  await reaches(host, "Hello", "delivered");
  confirmed(await host.submit(body(agent(nearId), sure)));
  await reaches(host, text, "delivered");
  assert.deepEqual(provider.turns(), ["Hello", text]);
  // Nothing of it is on the other computer, or in what a guest prints.
  assert.ok(!JSON.stringify([away.view(), far.events, near.events, host.terminal]).includes(letters));
});

test("a chat of a paired machine gets no such text, and that machine can say nothing that lets one in", slow, async t => {
  const { host, irisThere } = await across(t);
  refused(await host.submit(body(agent(irisThere), sure)), "forbidden");
  assert.deepEqual(host.view().messages, []);

  const { f, line, irisName, mallory, malloryId, said } = await lied(t);
  refused(await f.submit(body(agent(malloryId), sure)), "forbidden");
  assert.equal((await said(line.text(mallory, irisName, text))).code, "credential");
  line.tell({ op: "chat_text", id: token(), from: mallory, to: irisName, text, ageMs: 0, depth: 1, ack: false, replyTo: null, ...sure });
  await settle();
  assert.deepEqual(f.view().messages, []);
});

test("a confirmed text to a role that nobody holds waits, and the first chat here that takes the role gets it", slow, async t => {
  const f = await assembled(t);
  const role = { kind: "role", role: "builder" };
  confirmed(await f.submit(body(role, sure)));
  assert.equal(f.view().messages[0]!.deliveries[0]!.state, "queued");
  const sable = await joins(f, "Sable", "builder");
  assert.deepEqual(await sable.reads(), [text]);
});

// A guest or a chat of the other computer becomes the primary reviewer here, while a confirmed text waits for that role.
const reviewer = { kind: "role", role: "reviewer" };
const last = (f: Service) => f.view().messages.find(item => item.text === text)!.deliveries[0]!;
const failedHere = (f: Service) => {
  assert.equal(last(f).state, "failed");
  assert.ok(last(f).reason!.endsWith(secretStaysHere));
};
const waitsHere = async (f: Service) => {
  confirmed(await f.submit(body(reviewer, sure)));
  assert.equal(last(f).state, "queued");
};

test("a confirmed text fails when a guest of another computer takes its role, and nothing of it gets there", slow, async t => {
  const { host, away } = await twoMachines(t);
  const provider = fakeProvider(t);
  const far = await guest(t, away, provider.binary, { machine: "Studio" });
  const key = await far.registered();
  await waitsHere(host);
  confirmed(await host.submit({ ...body(reviewer), text: "Hello" }));
  const farId = await grant(host, key, "Far");
  assert.equal(host.agent("Far").primary, true);
  // The ordinary text shows that the way there is open.
  await reaches(host, "Hello", "delivered");
  failedHere(host);
  assert.equal(last(host).agent, farId);
  assert.deepEqual(provider.turns(), ["Hello"]);
  assert.ok(!JSON.stringify([away.view(), far.events, host.terminal]).includes(letters));
});

test("a confirmed text fails when a chat of another computer takes its role, and nothing of it gets there", slow, async t => {
  const { host, away } = await twoMachines(t);
  await waitsHere(host);
  const iris = await joins(away, "Iris", "reviewer");
  await admits(host, "Iris", "reviewer");
  assert.equal(host.agent("Iris").primary, true);
  failedHere(host);
  await settle();
  assert.deepEqual(await iris.reads(), []);
  assert.deepEqual(away.view().messages, []);
});

test("while frozen it fails at the move too, and stays failed when the role comes back before the resume", slow, async t => {
  const { host, away } = await twoMachines(t);
  const provider = fakeProvider(t);
  const far = await guest(t, away, provider.binary, { machine: "Studio" });
  const key = await far.registered();
  await freeze(host, true);
  await waitsHere(host);
  const farId = await grant(host, key, "Far");
  failedHere(host);
  confirmed(await host.submit({ kind: "revoke", agentId: farId }));
  const wren = await joins(host, "Wren", "reviewer");
  assert.equal(host.agent("Wren").primary, true);
  confirmed(await host.submit({ ...body(reviewer), text: "Hello" }));
  await freeze(host, false);
  assert.deepEqual(await wren.reads(), ["Hello"]);
  failedHere(host);
  assert.deepEqual(provider.turns(), []);
});

test("after a restart it still fails when a guest of another computer takes its role", slow, async t => {
  const { host, away, awayId } = await twoMachines(t);
  const provider = fakeProvider(t);
  const far = await guest(t, away, provider.binary, { machine: "Studio" });
  const key = await far.registered();
  await waitsHere(host);
  await host.restart();
  assert.equal(last(host).state, "queued");
  await meanwhile([host, away], () => host.machine(awayId)?.connected && host.view().clients.some(item => item.id === key), "the guest after the restart");
  confirmed(await host.submit({ ...body(reviewer), text: "Hello" }));
  await grant(host, key, "Far");
  await reaches(host, "Hello", "delivered");
  failedHere(host);
  assert.deepEqual(provider.turns(), ["Hello"]);
  assert.ok(!JSON.stringify([away.view(), far.events, host.terminal]).includes(letters));
});
