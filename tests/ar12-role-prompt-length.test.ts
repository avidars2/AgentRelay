// A role prompt of the most characters, in the forms that take the most room, on its
// whole way: the action of the page, the store, the view and every tool of a chat.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { rolePromptBounds } from "../dashboard/src/shared/role-prompts.js";
import { taskEndpoint } from "../src/dashboard/sessions/ipc.js";
import { fit, viewBytes } from "../src/dashboard/state/fit.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { call, json, signIn } from "./ar4-host-support.js";
import { chat as connector } from "./ar12-connector-kit.js";
import { cleanupChild } from "./helpers.js";
import type { Service } from "./ar12-text-kit.js";

const most = 10_000;
const wide = String.fromCodePoint(0x4e00), emoji = String.fromCodePoint(0x1f600);
// Each of exactly 10,000 characters, as string.length counts them.
const longest: Record<string, string> = {
  "three bytes each": wide.repeat(most),
  "four bytes for a pair": emoji.repeat(most / 2),
  "quotes and backslashes": "\"\\".repeat(most / 2),
  "line breaks": "x\n".repeat(most / 2 - 1) + "xy"
};
const promptIn = (f: Service, role: string) => f.view().rolePrompts!.prompts.find(item => item.role === role)!;
const set = (f: Service, prompt: string) =>
  f.submit({ kind: "role_prompt", role: "builder", promptVersion: promptIn(f, "builder").version, prompt });

test("the page and the service agree on 10,000 characters, and the reminder keeps its 300", async t => {
  assert.deepEqual(rolePromptBounds, { prompt: most, reminder: 300, mostEvery: 1_000 });
  assert.deepEqual((await assembled(t)).view().rolePrompts!.bounds, rolePromptBounds);
});

test("the longest prompt of each kind reaches the chat unchanged with every tool, also after a restart", async t => {
  const f = await assembled(t);
  const endpoint = () => taskEndpoint(f.stateDirectory);
  const own = await connector(t, { endpoint });
  const id = await f.start(await own.ok("join") as { fingerprint: string }, "Sable", "builder");
  const heard = (answer: Record<string, unknown>) => (answer.role as { prompt?: string } | undefined)?.prompt;
  const text = (count: number) => f.submit({ kind: "message", to: { kind: "agent", id }, text: `Text ${count}`, taskId: null, replyTo: null, ackRequested: false });
  // The chat hears another prompt first, so that this one is due again.
  async function afresh(prompt: string) {
    confirmed(await set(f, "Something else."));
    assert.equal(heard(await own.ok("status")), "Something else.");
    confirmed(await set(f, prompt));
  }
  for (const [kind, prompt] of Object.entries(longest)) {
    assert.equal(prompt.length, most);
    confirmed(await text(1));
    confirmed(await set(f, prompt));
    assert.equal(promptIn(f, "builder").prompt, prompt, kind);
    const read = await own.ok("inbox");
    const { message } = (read.texts as { message: string }[])[0]!;
    assert.equal(heard(read), prompt, kind);
    for (const [tool, args] of [["join", {}], ["status", {}], ["inbox", { repeat: true }]] as const) assert.equal(heard(await own.ok(tool, args)), prompt, `${kind} ${tool}`);
    for (const [tool, args] of [["wait", { ms: 45_000 }], ["reply", { message, text: "Yes" }], ["acknowledge", { message }]] as const) {
      await afresh(prompt);
      if (tool === "wait") confirmed(await text(2));
      assert.equal(heard(await own.ok(tool, args)), prompt, `${kind} ${tool}`);
    }
    // A refusal brings it as well.
    await afresh(prompt);
    const denied = await own.call("send", { toRole: "reviewer", text: "Hello" });
    assert.deepEqual([denied.isError, heard(denied.value)], [true, prompt], kind);
  }
  const last = Object.values(longest).at(-1)!;
  await f.restart();
  assert.equal(promptIn(f, "builder").prompt, last);
  const later = await connector(t, { endpoint });
  await f.start(await later.ok("join") as { fingerprint: string }, "Iris", "builder");
  assert.equal(heard(await later.ok("status")), last);
});

test("the longest prompt and as many texts as one answer takes reach the chat through the connector", async t => {
  const f = await assembled(t);
  const own = await connector(t, { endpoint: () => taskEndpoint(f.stateDirectory) });
  const id = await f.start(await own.ok("join") as { fingerprint: string }, "Sable", "builder");
  confirmed(await set(f, wide.repeat(most)));
  for (let count = 0; count < 9; count++) {
    confirmed(await f.submit({ kind: "message", to: { kind: "agent", id }, text: wide.repeat(840), taskId: null, replyTo: null, ackRequested: false }));
  }
  const reply = await own.call("inbox");
  assert.equal(reply.isError, false, reply.text.slice(0, 200));
  assert.equal((reply.value.role as { prompt: string }).prompt, wide.repeat(most));
  // More than a connector read before the prompt could be this long.
  const bytes = Buffer.byteLength(reply.text);
  assert.ok(bytes > 50_000 && bytes < 60_000, String(bytes));
});

test("the plain task client prints the longest answer as well", async t => {
  const f = await assembled(t, { asHome: true });
  const home = f.stateDirectory.slice(0, f.stateDirectory.indexOf("/Library/"));
  const child = spawn(process.execPath, ["dist/src/tasks.js", "client"], { env: { HOME: home } });
  cleanupChild(t, child);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value ?? "{}") as Record<string, unknown>;
  const ask = (frame: object) => { child.stdin.write(`${JSON.stringify({ op: "text", id: 1, ...frame })}\n`); return next(); };
  const { fingerprint } = await next() as { fingerprint: string };
  assert.equal((await ask({ call: "hello", client: "other" })).error, undefined);
  const id = await f.start({ fingerprint }, "Sable", "builder");
  confirmed(await set(f, wide.repeat(most)));
  for (let count = 0; count < 9; count++) {
    confirmed(await f.submit({ kind: "message", to: { kind: "agent", id }, text: wide.repeat(840), taskId: null, replyTo: null, ackRequested: false }));
  }
  const answer = await ask({ call: "inbox" });
  assert.equal((answer.role as { prompt: string } | undefined)?.prompt, wide.repeat(most));
  assert.ok((answer.texts as unknown[]).length > 5);
});

test("one character more is refused by name in every form, and changes nothing", async t => {
  const f = await assembled(t);
  const before = f.view().rolePrompts;
  for (const [kind, prompt] of Object.entries(longest)) {
    const { message } = refused(await set(f, `${prompt}z`), "invalid");
    assert.equal(message, "Shorten the role prompt to 10,000 characters. It has 10,001.", kind);
  }
  // Another client than the page may write each character as six bytes.
  const session = await signIn(f.app);
  const { version, policyVersion } = f.view();
  for (const [count, status] of [[most + 1, "denied"], [most, "confirmed"]] as const) {
    const intent = { operationId: `escaped-${count}`, expectedVersion: version, kind: "role_prompt", role: "builder", promptVersion: 1, prompt: "", policyVersion };
    const body = JSON.stringify(intent).replace('"prompt":""', `"prompt":"${"\\u4e00".repeat(count)}"`);
    const reply = await call(f.app, paths.intents, { ...json({}, session.write), body });
    assert.deepEqual([reply.status, reply.json().status], [200, status]);
    if (status === "denied") assert.deepEqual([reply.json().message, f.view().rolePrompts], ["Shorten the role prompt to 10,000 characters. It has 10,001.", before]);
  }
  assert.equal(promptIn(f, "builder").prompt, wide.repeat(most));
  // Far beyond it the refusal names the field only.
  assert.equal(refused(await set(f, "x".repeat(14_001)), "invalid").message, "This action is not valid. Check “prompt”.");
});

test("three of the longest prompts leave a view with room for nearly all of its rows", async t => {
  const f = await assembled(t);
  for (const role of ["orchestrator", "builder", "reviewer"]) {
    confirmed(await f.submit({ kind: "role_prompt", role, promptVersion: 1, prompt: wide.repeat(most) }));
  }
  const bytes = Buffer.byteLength(JSON.stringify(f.view().rolePrompts));
  assert.ok(bytes > 90_000 && bytes < viewBytes / 10, String(bytes));
  // They are never cut, also when nothing else fits.
  const view = f.view();
  assert.equal(fit(view, Buffer.byteLength(JSON.stringify(view))), view);
  assert.throws(() => fit(view, 90_000), /too large for one view/);
});
