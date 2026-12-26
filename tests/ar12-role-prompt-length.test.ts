// A role prompt of the most characters, in the forms that take the most room, on its
// whole way: the action of the page, the store, the view and every tool of a chat.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { promptProblem, rolePromptBounds } from "../dashboard/src/shared/role-prompts.js";
import { taskEndpoint } from "../src/dashboard/sessions/ipc.js";
import { fit, viewBytes } from "../src/dashboard/state/fit.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { call, json, signIn } from "./ar4-host-support.js";
import { chat as connector } from "./ar12-connector-kit.js";
import { chat, route, settle, tell, type Reply, type Service } from "./ar12-text-kit.js";
import { claudeHello, codexHello, counts, desk, listenHello, watch, writer } from "./ar12-wake-kit.js";
import { answerBytes, fieldBytes, lineOf } from "../src/dashboard/text/client-frames.js";
import { wordsBytes } from "../src/dashboard/text/telling.js";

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

// A wait that stays open after the prompt alone is offered the same messages again and again,
// in microtasks. No timer runs then, so no time limit of the test runner can end it. This
// stops such a loop, and the answer that the test waits for fails with the reason.
function endless(t: TestContext) {
  const queue = globalThis.queueMicrotask;
  let queued = 0, fail = (_: Error) => {};
  const looped = new Promise<never>((_, reject) => { fail = reject; });
  looped.catch(() => {});
  t.mock.method(globalThis, "queueMicrotask", (task: () => void) => {
    if (!queued++) setImmediate(() => { queued = 0; });
    if (queued <= 1_000) queue(task);
    else fail(new Error("The wait did not end after an answer with the role prompt alone. It is offered the same messages without end."));
  });
  return <T>(answer: Promise<T>) => Promise.race([answer, looped]);
}

// A builder whose prompt is due and takes nearly all of an answer. The simulated connector
// of the kit reads 32,768 bytes, as every connector does.
async function crowded(t: TestContext, hello: object = { client: "other" }) {
  const ended = endless(t);
  const { f, codex, join } = await desk(t);
  confirmed(await set(f, wide.repeat(most)));
  const { who, id } = await join("Sable", hello);
  return { f, codex, who, id, ended };
}
const roleIn = ({ role }: Reply) => role && ("prompt" in role ? "prompt" : "reminder");
const states = (f: Service) => f.view().messages.map(({ text, deliveries }) => [text, deliveries[0]!.state]);
const besidePrompt = "Your role prompt left no room for";

test("with a long prompt and 25 waiting messages the chat gets each one, and none counts as handed over before", async t => {
  const { f, who, id } = await crowded(t);
  const texts = Array.from({ length: 25 }, (_, at) => `${wide.repeat(500)} ${at}`);
  for (const text of texts) await tell(f, id, text);
  const first = await who.call("inbox");
  assert.deepEqual([roleIn(first), first.texts, first.waiting, first.unacknowledged], ["prompt", [], 25, 0]);
  assert.equal(first.reason, `25 messages wait. ${besidePrompt} them in this answer. Call inbox now to get them.`);
  assert.ok(states(f).every(([, state]) => state === "queued"));
  const got: string[] = [];
  for (let turns = 0; got.length < 25; turns++) {
    assert.ok(turns < 6);
    const next = await who.call("inbox");
    assert.notEqual(roleIn(next), "prompt");
    assert.equal(next.reason, undefined);
    got.push(...next.texts!.map(({ text }) => text));
    assert.deepEqual(states(f).filter(([, state]) => state === "delivered").map(([text]) => text).sort(), [...got].sort());
    assert.equal(next.waiting, 25 - got.length);
  }
  assert.deepEqual(got, texts);

  // The chat lost all of it. A new connection has to hear the prompt first.
  await who.leave();
  const back = await chat(f, who.identity);
  const alone = await back.call("inbox", { repeat: true });
  assert.deepEqual([roleIn(alone), alone.texts, alone.reason, "unacknowledged" in alone],
    ["prompt", [], `25 messages that were handed over before are not acknowledged. ${besidePrompt} any of them in this answer. ` +
      "Call inbox with repeat true now to read them again.", false]);
  const again: string[] = [];
  for (let after: string | undefined; again.length < 25;) {
    const page = await back.call("inbox", { repeat: true, ...after !== undefined && { after } });
    assert.ok(page.texts!.length > 0 && page.unacknowledged === 25);
    again.push(...page.texts!.map(({ text }) => text));
    after = page.texts!.at(-1)!.message;
  }
  assert.deepEqual(again, texts);
  assert.ok([...who.frames, ...back.frames].every(({ bytes }) => bytes <= 32_768));
});

test("through the connector a chat is told to look again, and never that this does not help", async t => {
  const f = await assembled(t);
  const own = await connector(t, { endpoint: () => taskEndpoint(f.stateDirectory) });
  const id = await f.start(await own.ok("join") as { fingerprint: string }, "Sable", "builder");
  confirmed(await set(f, wide.repeat(most)));
  for (let count = 0; count < 3; count++) await tell(f, id, `${wide.repeat(840)} ${count}`);
  const first = await own.ok("inbox");
  assert.deepEqual([first.texts, first.waiting], [[], 3]);
  assert.match(String(first.reason), /Call inbox now to get them\.$/);
  assert.equal((await own.ok("inbox")).texts instanceof Array && f.view().messages.every(({ deliveries }) => deliveries[0]!.state === "delivered"), true);
  const alone = await own.ok("inbox", { repeat: true });
  assert.deepEqual([alone.texts, "hint" in alone], [[], false]);
  assert.match(String(alone.reason), /^3 messages that were handed over before are not acknowledged\. .* Call inbox with repeat true now/);
  assert.equal(((await own.ok("inbox", { repeat: true })).texts as unknown[]).length, 3);
});

test("messages that fit beside the prompt come with it, in order, and the others wait", async t => {
  const { f, who, id } = await crowded(t);
  // There is room for four messages and for a short one, and not for the fifth.
  confirmed(await set(f, wide.repeat(7_000)));
  for (let count = 0; count < 6; count++) await tell(f, id, count === 4 ? wide.repeat(1_600) : `${"x".repeat(1_500)} ${count}`);
  for (let count = 6; count < 9; count++) await tell(f, id, `Short ${count}`);
  const first = await who.call("inbox");
  const rest = await who.call("inbox");
  assert.equal(roleIn(first), "prompt");
  const [some, others] = [first, rest].map(({ texts }) => texts!.map(({ message }) => Number(message.slice(2))));
  // The big fifth one had no place, and no short one went ahead of it.
  assert.equal(some!.length, 4);
  assert.deepEqual([...some!, ...others!], [...some!, ...others!].sort((a, b) => a - b));
  assert.equal(some!.length + others!.length, 9);
  assert.equal(first.waiting, others!.length);
  assert.match(first.reason!, /messages wait\. Your role prompt left no room/);
});

test("a wait brings the prompt alone, says that a message waits, and counts as no wake-up", async t => {
  const { f, who, id, ended } = await crowded(t);
  const text = wide.repeat(840);
  // It waits already, and then it comes while the wait is open.
  await tell(f, id, text);
  const reason = `1 message waits. ${besidePrompt} it in this answer. Call inbox now to get it.`;
  const early = await ended(who.call("wait"));
  assert.deepEqual([early.end, roleIn(early), early.texts, early.waiting, early.reason], ["waiting", "prompt", [], 1, reason]);
  assert.deepEqual(counts(f, "Sable"), {});
  assert.deepEqual((await ended(who.call("wait"))).texts!.map(item => item.text), [text]);
  assert.deepEqual(counts(f, "Sable"), { "wait read": 1 });
  confirmed(await set(f, `${wide.repeat(most - 1)}x`));
  const open = who.start("wait");
  await settle();
  await tell(f, id, `${text}2`);
  const late = await ended(open.answer());
  assert.deepEqual([late.end, roleIn(late), late.texts, late.reason], ["waiting", "prompt", [], reason]);
  assert.deepEqual(states(f).map(([, state]) => state), ["delivered", "queued"]);
  assert.deepEqual([(await who.reads()), counts(f, "Sable")], [[`${text}2`], { "wait read": 1, "inbox read": 1 }]);
});

test("at the wake limit a wait stays open, and the look that follows costs one", async t => {
  const { f, who, id } = await crowded(t);
  const quill = await writer(f);
  confirmed(await f.submit({ kind: "wake", agentId: id, enabled: true, perHour: 1 }));
  confirmed(await set(f, "Short."));
  await quill.writes(id, "One");
  assert.deepEqual([(await who.call("wait")).texts!.length, counts(f, "Sable")], [1, { "wait read": 1 }]);
  confirmed(await set(f, wide.repeat(most)));
  const open = who.start("wait", { ms: 5_000 });
  await quill.writes(id, wide.repeat(840));
  await settle();
  assert.equal(open.done, false);
  f.time.advance(5_000);
  const end = await open.answer();
  assert.deepEqual([end.end, roleIn(end), end.waiting], ["time", "prompt", 1]);
  assert.match(end.reason!, /the wakes of this hour are used up/);
  // At a limit a look gets messages once in ten minutes. This is that look, and it counts.
  assert.deepEqual((await who.reads()).length, 1);
  assert.deepEqual(counts(f, "Sable"), { "wait read": 1, "wait refused": 1, "inbox read": 1 });
});

test("at the wake limit a look that brings the prompt alone does not use up the look of the ten minutes", async t => {
  const { f, who, id } = await crowded(t);
  const quill = await writer(f);
  confirmed(await f.submit({ kind: "wake", agentId: id, enabled: true, perHour: 1 }));
  confirmed(await set(f, "Short."));
  await quill.writes(id, "One");
  assert.equal((await who.reads()).length, 1);
  const before = counts(f, "Sable");
  confirmed(await set(f, wide.repeat(most)));
  await quill.writes(id, wide.repeat(840));
  const alone = await who.call("inbox");
  assert.deepEqual([roleIn(alone), alone.texts, alone.waiting], ["prompt", [], 1]);
  assert.match(alone.reason!, /Call inbox now to get it\.$/);
  assert.deepEqual(counts(f, "Sable"), before);
  assert.equal((await who.reads()).length, 1);
  // Now that look is used up. The limit holds the next one back, and the answer names the limit
  // and not the prompt.
  confirmed(await set(f, `${wide.repeat(most - 1)}x`));
  await quill.writes(id, wide.repeat(841));
  const held = await who.call("inbox");
  assert.deepEqual([roleIn(held), held.texts, held.waiting], ["prompt", [], 1]);
  assert.match(held.reason!, /^More messages wait, but /);
});

// Changes what the service measures, for states that no real text can bring about today.
function measures(t: TestContext, other: (text: string) => number | null) {
  const real = Buffer.byteLength;
  return t.mock.method(Buffer, "byteLength", (text: string, encoding?: BufferEncoding) =>
    (typeof text === "string" ? other(text) : null) ?? real.call(Buffer, text, encoding)).mock;
}

test("a wait whose first message has no place ends, also when no prompt is the reason", async t => {
  const { f, who, id, ended } = await crowded(t);
  // Long enough that the room is worked out, and short enough to leave 25,000 bytes.
  confirmed(await set(f, "x".repeat(6_000)));
  measures(t, text => text.startsWith('{"message":') ? 26_000 : null);
  await tell(f, id, "No place");
  const end = await ended(who.call("wait"));
  assert.deepEqual([end.end, end.texts, end.waiting, end.reason], ["waiting", [], 1, undefined]);
  assert.deepEqual(states(f), [["No place", "queued"]]);
  confirmed(await set(f, "y".repeat(6_000)));
  const open = who.start("wait");
  await settle();
  await tell(f, id, "No place either");
  assert.equal((await ended(open.answer())).end, "waiting");
});

test("the sentence about the room comes only with the prompt and with a message that waits", async t => {
  for (const paused of [false, true]) {
    const { f, who, id } = await crowded(t);
    const quill = await writer(f);
    confirmed(await f.submit({ kind: "wake", agentId: id, enabled: true, perHour: 1 }));
    confirmed(await set(f, "Short."));
    await quill.writes(id, "One");
    await who.call("inbox");
    confirmed(await set(f, wide.repeat(most)));
    const open = who.start("wait", { ms: 5_000 });
    await quill.writes(id, wide.repeat(840));
    await settle();
    assert.equal(open.done, false);
    // The message goes while the wait is open: its sender is paused, or the chat reads it
    // with another call.
    if (paused) confirmed(await f.submit({ kind: "pause", agentId: quill.id, paused: true }));
    else {
      assert.equal(roleIn(await who.call("inbox")), "prompt");
      assert.equal((await who.reads()).length, 1);
    }
    f.time.advance(5_000);
    const end = await open.answer();
    assert.deepEqual([end.end, roleIn(end), end.waiting, end.reason], ["time", paused ? "prompt" : undefined, 0, undefined], String(paused));
  }
});

test("a wait that ends without the prompt says nothing of its room, also while messages still wait", async t => {
  const { f, who, id } = await crowded(t);
  const quill = await writer(f);
  confirmed(await f.submit({ kind: "wake", agentId: id, enabled: true, perHour: 1 }));
  confirmed(await set(f, "Short."));
  await quill.writes(id, "One");
  await who.call("inbox");
  confirmed(await set(f, wide.repeat(most)));
  const open = who.start("wait", { ms: 5_000 });
  for (let count = 0; count < 8; count++) await quill.writes(id, wide.repeat(1_590 + count));
  // Two other calls bring the prompt and as many messages as one answer holds.
  assert.equal(roleIn(await who.call("inbox")), "prompt");
  assert.ok((await who.reads()).length > 0);
  assert.equal(open.done, false);
  f.time.advance(5_000);
  const end = await open.answer();
  assert.deepEqual([end.end, roleIn(end), end.waiting! > 0], ["time", undefined, true]);
  assert.match(end.reason!, /^Messages wait, but /);
  // That was no answer with the prompt alone.
  assert.equal(roleIn(await who.call("inbox", { repeat: true })), "prompt");
});

test("a chat has one connection, so no other wait of it can take the message", async t => {
  const { f, who } = await crowded(t);
  await assert.rejects(chat(f, who.identity));
  assert.equal(roleIn(await who.call("inbox")), "prompt");
});

test("a prompt that becomes due between two pages of a repeat costs one call, and the sentence names no number", async t => {
  const { f, who, id } = await crowded(t);
  for (let count = 0; count < 12; count++) await tell(f, id, `${wide.repeat(840)} ${count}`);
  for (let got = 0; got < 12;) got += (await who.call("inbox")).texts!.length;
  const page = await who.call("inbox", { repeat: true });
  assert.equal(roleIn(page), "prompt");
  const first = (await who.call("inbox", { repeat: true })).texts!;
  const after = first.at(-1)!.message;
  confirmed(await set(f, `${wide.repeat(most - 1)}x`));
  const alone = await who.call("inbox", { repeat: true, after });
  assert.deepEqual([roleIn(alone), alone.texts, alone.waiting, "unacknowledged" in alone], ["prompt", [], 0, false]);
  assert.equal(alone.reason, `Messages after ${after} were handed over before and are not acknowledged. ${besidePrompt} any of them in this answer. ` +
    `Call inbox with repeat true and after ${after} now to read them again.`);
  const next = await who.call("inbox", { repeat: true, after });
  assert.deepEqual([roleIn(next), next.reason, Number(next.texts![0]!.message.slice(2))], [undefined, undefined, Number(after.slice(2)) + 1]);
});

test("one message that was handed over before has its own sentence", async t => {
  const { f, who, id } = await crowded(t);
  await tell(f, id, wide.repeat(1_600));
  await who.call("inbox");
  assert.equal((await who.reads()).length, 1);
  assert.equal((await who.call("inbox", { repeat: true })).reason, `1 message that was handed over before is not acknowledged. ${besidePrompt} it in this answer. ` +
    "Call inbox with repeat true now to read it again.");
});

test("a repeat leaves the prompt out only right after an answer that had no room for a message", async t => {
  const { f, who, id } = await crowded(t);
  await tell(f, id, wide.repeat(1_600));
  confirmed(await set(f, "Something."));
  await who.call("inbox");
  // The prompt without a message, because none waits: from inbox and from a wait.
  confirmed(await set(f, "Something else."));
  assert.deepEqual([roleIn(await who.call("inbox")), roleIn(await who.call("inbox", { repeat: true }))], ["prompt", "prompt"]);
  confirmed(await set(f, "Something."));
  const wait = who.start("wait", { ms: 5 });
  await settle();
  f.time.advance(5);
  assert.deepEqual([roleIn(await wait.answer()), roleIn(await who.call("inbox", { repeat: true }))], ["prompt", "prompt"]);
  // With a message that had no place, and another call of the chat in between.
  await tell(f, id, wide.repeat(1_600));
  confirmed(await set(f, wide.repeat(most)));
  assert.match((await who.call("inbox")).reason!, /left no room/);
  await who.call("agents");
  const later = await who.call("inbox", { repeat: true });
  assert.deepEqual([roleIn(later), later.texts], ["prompt", []]);
  // What its program does by itself is no call of the chat.
  const listener = watch(who);
  await who.call("hello", { client: "other" });
  await who.call("stop", { wait: listener.id });
  const again = await who.call("inbox", { repeat: true });
  assert.deepEqual([roleIn(again), again.texts!.length], [undefined, 1]);
});

test("a prompt in an answer that was not sent whole is not told", async t => {
  for (const [name, fields] of [["role", {}], ["inbox", {}], ["wait", {}], ["inbox", { repeat: true }]] as const) {
    const { f, who, id } = await crowded(t);
    const label = JSON.stringify([name, fields]);
    confirmed(await set(f, "First."));
    await tell(f, id, "Before");
    await who.call("inbox");
    confirmed(await set(f, "Second."));
    if (name !== "role" && !("repeat" in fields)) await tell(f, id, "Lost");
    // Only what the service measures before it sends has this id.
    const long = measures(t, text => text.startsWith('{"op":"text","id":2147483647') && text.includes('"prompt":"Second."') ? 40_000 : null);
    assert.equal((await who.call(name, fields)).error, "failed", label);
    long.restore();
    assert.ok(!states(f).some(([text, state]) => text === "Lost" && state !== "unknown"), label);
    const next = await who.call("inbox");
    assert.ok(next.role && "prompt" in next.role && next.role.prompt === "Second." && "replaces" in next.role, label);
    const { texts } = await who.call("inbox", { repeat: true });
    assert.deepEqual(texts!.map(({ text }) => text), name !== "role" && !("repeat" in fields) ? ["Before", "Lost"] : ["Before"], label);
  }
});

test("no character that a role prompt may have takes more than three bytes in JSON", () => {
  const refusedByCheck = (text: string) => promptProblem("role prompt", `a${text}a`) !== null;
  for (let code = 0; code < 0x20; code++) if (![10, 13].includes(code)) assert.ok(refusedByCheck(String.fromCharCode(code)), String(code));
  let widest = 0;
  for (let code = 0; code <= 0xffff; code++) {
    const unit = String.fromCharCode(code);
    if (code >= 0xd800 && code <= 0xdfff) assert.ok(refusedByCheck(unit), String(code));
    else if (!refusedByCheck(unit)) widest = Math.max(widest, Buffer.byteLength(JSON.stringify(unit)) - 2);
  }
  // A pair of halves takes four bytes for two characters. The test of all answers says that three
  // bytes for each leave room for all else in an answer.
  assert.deepEqual([widest, Buffer.byteLength(JSON.stringify(emoji)) - 2, promptProblem("role prompt", emoji)], [3, 4, null]);
});

test("one wake-up brings the prompt and then the message, with no second notice", async t => {
  for (const hello of [codexHello("sable"), claudeHello("s-1"), listenHello]) {
    const { f, codex, who, id } = await crowded(t, hello);
    const route = hello.client === "codex" ? "codex" : hello.client === "claude-code" ? "claude-code" : "listen";
    const listener = route === "codex" ? null : watch(who);
    await settle();
    await tell(f, id, wide.repeat(840));
    if (listener) assert.equal((await listener.answer()).end, "waiting");
    else await codex.ran(1);
    const wakes = () => Object.entries(counts(f, "Sable")).filter(([, count]) => count > 0);
    assert.deepEqual(wakes(), [[`${route} asked`, 1]]);
    // The plugin of Claude Code listens again by itself meanwhile.
    const next = route === "claude-code" ? watch(who, { again: true }) : null;
    assert.deepEqual((await who.call("inbox")).texts, []);
    await settle();
    assert.deepEqual([wakes(), next?.done ?? false], [[[`${route} asked`, 1]], false], route);
    f.time.advance(30_000);
    assert.equal((await who.call("inbox")).texts!.length, 1);
    await settle();
    assert.deepEqual([wakes(), next?.done ?? false], [[[`${route} read`, 1]], false], route);
    if (route === "codex") await codex.ran(1);
  }
});

test("the reminder counts from the prompt, also when the messages came one call later", async t => {
  const { f, who, id } = await crowded(t);
  confirmed(await f.submit({ kind: "role_reminder", role: "builder", promptVersion: promptIn(f, "builder").version, reminder: null, every: 3 }));
  await tell(f, id, wide.repeat(840));
  const heard = [roleIn(await who.call("inbox")), roleIn(await who.call("inbox"))];
  for (let count = 0; count < 5; count++) {
    await tell(f, id, "Short");
    heard.push(roleIn(await who.call("inbox")));
  }
  assert.deepEqual(heard, ["prompt", undefined, undefined, "reminder", undefined, undefined, "reminder"]);
});

test("every answer with the longest prompt and no message fits in one line, with room to spare", async t => {
  const ended = endless(t);
  const f = await assembled(t);
  const [old, next, iris] = [await chat(f), await chat(f), await chat(f)];
  const id = await f.start(old, "Old", "orchestrator", { tier: "C", confirmed: true });
  const nextId = await f.start(next, "New", "orchestrator");
  const irisId = await f.start(iris, wide.repeat(40), "reviewer");
  for (const [from, to] of [["orchestrator", "reviewer"], ["orchestrator", "orchestrator"]] as const) await route(f, from, to);
  await old.call("inbox");
  const fresh = async (prompt: string) => confirmed(await f.submit({ kind: "role_prompt", role: "orchestrator", promptVersion: promptIn(f, "orchestrator").version, prompt }));
  // Every field that a role can have: a changed prompt, and a place that was lost.
  await fresh("Something else.");
  confirmed(await f.submit({ kind: "role", agentId: nextId, role: "orchestrator", primary: true }));
  await old.call("inbox");
  await tell(f, id, "Read this");
  const message = (await old.call("inbox")).texts![0]!.message;
  const seen: Record<string, number> = {};
  async function measure(kind: string, call: string, fields: object = {}, before: () => Promise<unknown> = async () => {}) {
    await fresh("Something else.");
    await old.call("role");
    await before();
    await fresh(wide.repeat(most));
    const answer = await ended(old.call(call, fields));
    assert.ok(answer.role && "prompt" in answer.role && "replaces" in answer.role, `${kind} brought no prompt`);
    assert.match(answer.role.standing, /supporting orchestrator.* Your place has changed/);
    assert.ok(Buffer.byteLength(JSON.stringify(answer.role)) - Buffer.byteLength(JSON.stringify(answer.role.prompt)) <= wordsBytes, kind);
    assert.equal((answer.texts ?? []).length, 0, kind);
    seen[kind] = old.frames.at(-1)!.bytes;
    return answer;
  }
  // join and status ask with this one, in a call of its own.
  await measure("role", "role");
  await measure("inbox", "inbox");
  // The time goes on until the answer is there. Passed once, it could be over before the service had the wait.
  const passes = setInterval(() => f.time.advance(1), 20);
  await measure("wait", "wait", { ms: 1 }).finally(() => clearInterval(passes));
  await measure("agents", "agents");
  // The answer about a message to another agent, with a copy for the primary orchestrator.
  assert.equal((await measure("send", "send", { opId: "long".repeat(16), to: { agent: irisId }, text: "Hello", ack: true })).deliveries!.length, 2);
  assert.equal((await measure("send refused", "send", { opId: "a", to: { role: "builder" }, text: "Hello" })).error !== undefined, true);
  assert.ok((await measure("reply", "reply", { opId: "b", message, text: "Yes" })).deliveries);
  assert.equal((await measure("acknowledge", "acknowledge", { message })).state, "acknowledged");
  assert.ok((await measure("repeat", "inbox", { repeat: true })).texts);
  // With a message that had no place.
  const waits = () => tell(f, id, wide.repeat(1_000));
  assert.match((await measure("inbox, one waits", "inbox", {}, waits)).reason!, /left no room/);
  assert.match((await measure("wait, one waits", "wait")).reason!, /left no room/);
  await old.call("inbox");
  assert.match((await measure("repeat, one waits", "inbox", { repeat: true })).reason!, /left no room/);
  t.diagnostic(JSON.stringify(seen));
  for (const [kind, bytes] of Object.entries(seen)) assert.ok(bytes <= 32_768 - 300, `${kind}: ${bytes}`);
  // The widest prompt, all the words that may go with it and the other fields.
  assert.ok(most * 3 + 2 + wordsBytes + fieldBytes <= answerBytes);
  assert.equal(answerBytes, 32_768);
});

test("an answer without room for the prompt goes without it, and the prompt stays due", async t => {
  const { f, who } = await crowded(t);
  // Agents of this workspace, with names that take the most room.
  for (let count = 0; count < 13; count++) await f.start(await chat(f), `${count}${wide.repeat(38)}`, "reviewer");
  const list = await who.call("agents");
  assert.deepEqual([list.error, list.agents!.length, list.role], [undefined, 13, undefined]);
  assert.equal(roleIn(await who.call("inbox")), "prompt");
});

test("an answer that no connector reads is replaced by a refusal", () => {
  const sized = (bytes: number) => {
    const empty = { error: "failed", reason: "" } as const;
    // The line break counts as well.
    return { ...empty, reason: "x".repeat(bytes - Buffer.byteLength(JSON.stringify({ op: "text", id: 2_147_483_647, ...empty })) - 1) };
  };
  const longest = sized(32_768);
  assert.deepEqual(lineOf(2_147_483_647, longest), { frame: { op: "text", id: 2_147_483_647, ...longest }, whole: true });
  const { frame, whole } = lineOf(7, sized(32_769));
  assert.deepEqual([frame.id, "error" in frame && frame.error, whole], [7, "failed", false]);
  assert.match("reason" in frame ? frame.reason! : "", /longer than a connector can read/);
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
