import assert from "node:assert/strict";
import { test } from "node:test";
import { MessageRefused } from "../src/dashboard/messages/index.js";
import { hasCredential, redact } from "../src/dashboard/messages/redact.js";
import { intent, setup } from "./ar4-messages-doubles.js";

const invalid = (error: unknown) => error instanceof MessageRefused && error.code === "invalid";
// Built here so no file holds anything that looks like a real credential.
const letters = "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcd";
const credentials = [
  `sk-${letters}`, `sk-ant-api03-${letters}`, `ghp_${letters}`, `github_pat_${letters}`, `xoxb-${letters}`,
  `AKIA${"ABCDEFGHIJKLMNOP"}`, `ASIA${"ABCDEFGHIJKLMNOP"}`, `AIza${letters.slice(0, 35)}`, `Bearer ${letters}`,
  `eyJ${letters.slice(0, 12)}.${letters.slice(0, 12)}.${letters.slice(0, 12)}`,
  "pass" + `word = "${letters}"`, "api_" + `key: '${letters}'`,
  `-----BEGIN ${"RSA PRIVATE"} KEY-----\n${letters}\n-----END ${"RSA PRIVATE"} KEY-----`
];
const quotedKeys = ["pass" + "word", "api_" + "key", "API" + "-KEY", "access_" + "token", "access" + "Token"]
  .flatMap(key => [`{"${key}": "${letters}"}`, `{"${key}":"${letters}"}`, `{'${key}' : '${letters}'}`]);

test("history is newest first in bounded pages and a cursor never repeats or skips a row", async t => {
  const f = setup(t);
  for (let index = 1; index <= 45; index++) {
    f.time.advance(1_000);
    await f.provider.send(intent("sable", `Text ${index}.`), ["sable"]);
  }
  const first = f.provider.history({});
  assert.deepEqual(first.entries.map(entry => entry.id), Array.from({ length: 20 }, (_, index) => `m-${45 - index}`));
  assert.deepEqual(first.entries[0], { id: "m-45", at: 1_045_000, actor: "operator", category: "message",
    action: "instruction", summary: "Text 45.", taskId: null, revision: null, taskVersion: null, evidence: null,
    deliveries: [{ agent: "sable", state: "queued", reason: "Sent. No answer has arrived yet." }], important: false });
  assert.equal(typeof first.next, "string");
  assert.doesNotMatch(first.next!, /^m-\d+$/);

  // Newer messages arrive between two pages.
  await f.provider.send(intent("sable", "Text 46."), ["sable"]);
  const second = f.provider.history({ cursor: first.next! });
  const third = f.provider.history({ cursor: second.next! });
  assert.deepEqual([...second.entries, ...third.entries].map(entry => entry.id),
    Array.from({ length: 25 }, (_, index) => `m-${25 - index}`));
  assert.equal(third.next, null);
  assert.deepEqual(f.provider.history({ cursor: first.next!, limit: 20 }), second);

  for (let index = 47; index <= 60; index++) await f.provider.send(intent("sable", `Text ${index}.`), ["sable"]);
  assert.equal(f.provider.history({ limit: 500 }).entries.length, 50);
  assert.equal(f.provider.history({ limit: 0 }).entries.length, 20);
  assert.equal(f.provider.history({ limit: 1.9 }).entries.length, 1);
  assert.equal(f.provider.history({ limit: -4 }).entries.length, 1);
  assert.equal(f.provider.history({ limit: 60 }).next, "m.b");
  for (const cursor of ["", "m-3", "m.", "m.ZZ", "3", "m.1 OR 1=1"]) {
    assert.throws(() => f.provider.history({ cursor }),
      error => invalid(error) && /not available any more/.test((error as Error).message));
  }
  assert.throws(() => f.provider.history({ limit: "20" } as never), invalid);
  assert.throws(() => f.provider.history({ order: "seq; DROP TABLE dash_messages" } as never), invalid);
  assert.equal(f.provider.count(), 60);
});

test("history search is literal, bounded and combines with task, importance and cursor", async t => {
  const f = setup(t, { orchestrator: null });
  f.plan("moss", { state: "unsupported", reason: "No text session is connected." });
  await f.provider.send(intent("flint", "Package the Canyon map.", { taskId: "canyon" }), ["flint"]);
  await f.provider.send(intent("moss", "Progress is 100% done.", { taskId: "canyon" }), ["moss"]);
  await f.provider.send(intent("flint", "Progress is 100 of 200. See fileXa."), ["flint"]);
  await f.provider.send(intent("flint", "Use file_a."), ["flint"]);
  f.provider.post({ operationId: "one", sender: "iris", kind: "correction", to: { kind: "agent", id: "flint" },
    text: "Package only the river part.", taskId: "site", replyTo: null, ackRequested: true }, ["flint"]);
  const found = (query: Parameters<typeof f.provider.history>[0]) =>
    f.provider.history(query).entries.map(entry => entry.id);

  assert.deepEqual(found({ search: "  canyon MAP " }), ["m-1"]);
  assert.deepEqual(found({ search: "100%" }), ["m-2"]);
  assert.deepEqual(found({ search: "file_a" }), ["m-4"]);
  assert.deepEqual(found({ search: "\\" }), []);
  assert.deepEqual(found({ search: "iris" }), ["m-5"]);
  assert.deepEqual(found({ search: "correction" }), ["m-5"]);
  assert.deepEqual(found({ search: "canyon" }), ["m-2", "m-1"]);
  assert.deepEqual(found({ search: "package", taskId: "site" }), ["m-5"]);
  assert.deepEqual(found({ taskId: "canyon" }), ["m-2", "m-1"]);
  assert.deepEqual(found({ importantOnly: true }), ["m-2"]);
  assert.deepEqual(found({ importantOnly: true, taskId: "site" }), []);
  assert.deepEqual(found({ search: "   " }), ["m-5", "m-4", "m-3", "m-2", "m-1"]);
  assert.deepEqual(found({ search: "' OR 1=1 --" }), []);
  const page = f.provider.history({ search: "progress", limit: 1 });
  assert.deepEqual(page.entries.map(entry => entry.id), ["m-3"]);
  assert.deepEqual(found({ search: "progress", limit: 1, cursor: page.next! }), ["m-2"]);
  // Only the first 200 characters of a search are used.
  await f.provider.send(intent("flint", "y".repeat(200)), ["flint"]);
  assert.deepEqual(found({ search: "y".repeat(100_000) }), ["m-6"]);
});

test("a credential in operator text is refused before it is stored or sent", async t => {
  const f = setup(t);
  for (const secret of [...credentials, ...quotedKeys]) {
    assert.ok(hasCredential(secret));
    await assert.rejects(f.provider.send(intent("sable", `Use this: ${secret} today.`), ["sable"]), invalid);
  }
  for (const secret of quotedKeys) assert.ok(!redact(secret).includes(letters));
  // The names that are stored next to the text are checked too.
  for (const extra of [{ taskId: credentials[2]! }, { operationId: credentials[2]! }]) {
    await assert.rejects(f.provider.send(intent("sable", "Hello.", extra), ["sable"]), invalid);
  }
  assert.equal(f.provider.count(), 0);
  assert.equal(f.taken.length, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS rows FROM dash_messages").get()!.rows, 0);
  // Ordinary words about credentials are not credentials.
  const plain = "Rotate the token and the password. Do not put sk- or Bearer keys in chat. See AKIA docs. " +
    '{"password": "short", "passwords": 12, "api_key": null}';
  assert.equal(redact(plain), plain);
  assert.equal((await f.provider.send(intent("sable", plain), ["sable"])).length, 1);
});

test("history and the view hold no credential, provider payload or internal identity", async t => {
  const f = setup(t);
  const operation = intent("sable", "What is the state?", { taskId: "demo-1" });
  await f.provider.send(operation, ["sable"]);
  const request = f.request("sable");
  const [secret, other] = credentials;
  f.emit({ type: "outcome", request, state: "delivered", reply: `The key is ${secret} and it works.` });
  await f.provider.send(intent("flint", "Second."), ["flint"]);
  f.emit({ type: "outcome", request: f.request("flint"), state: "failed",
    reason: `HTTP 401 {"authorization":"${other}"} ` + "x".repeat(400) });

  const stored = f.db.prepare("SELECT body FROM dash_messages ORDER BY seq").all().map(row => row.body);
  assert.deepEqual(stored, ["What is the state?", "The key is [redacted] and it works.", "Second."]);
  const page = f.provider.history({});
  const view = f.provider.list(10);
  assert.equal(page.entries[1]!.summary, "The key is [redacted] and it works.");
  const reason = page.entries[0]!.deliveries![0]!.reason!;
  assert.equal(reason.length, 240);
  assert.ok(reason.startsWith("HTTP 401 {\"authorization\":\"[redacted]\"} xxx"));
  const shown = JSON.stringify([page, view]) + JSON.stringify(f.db.prepare("SELECT * FROM dash_deliveries").all());
  for (const hidden of [secret!, other!]) assert.ok(!shown.includes(hidden));
  for (const hidden of [request, operation.operationId, "digest", "operation"]) {
    assert.ok(!JSON.stringify([page, view]).includes(hidden));
  }
  for (const entry of page.entries) {
    assert.deepEqual(Object.keys(entry).sort(), ["action", "actor", "at", "category", "deliveries", "evidence", "id",
      "important", "revision", "summary", "taskId", "taskVersion"]);
    for (const delivery of entry.deliveries!) assert.deepEqual(Object.keys(delivery), ["agent", "state", "reason"]);
  }
  for (const message of view) {
    assert.deepEqual(Object.keys(message).sort(), ["ackRequested", "at", "deliveries", "id", "kind", "replyTo",
      "sender", "taskId", "text", "to"]);
  }

  // A row from before a shape was known is still masked when it is read.
  f.db.prepare(`INSERT INTO dash_messages (operation, digest, sender, kind, address, body, at, ack)
    VALUES ('old', '', 'moss', 'message', '{"kind":"agent","id":"operator"}', ?, 1, 0)`).run(`Old ${secret}`);
  assert.equal(f.provider.list(1)[0]!.text, "Old [redacted]");
  assert.equal(f.provider.history({ limit: 1 }).entries[0]!.summary, "Old [redacted]");
  for (const shape of credentials) {
    assert.equal(redact(`a ${shape} b`).replace(/\[redacted\].*/s, "[redacted]"), "a [redacted]");
  }
});
