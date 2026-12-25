// The highest limits on texts between agents: a chain of 500 and 2,000 texts of
// one agent, for work without the operator. Simulated chats only, no model.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createMessageProvider, textLimits, TextRefused, type TextTransport, type TransportEvent } from "../src/dashboard/messages/index.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { becomes, lied, write } from "./ar12-machines-kit.js";
import { pair, settle, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 90_000 };
const set = (f: Service, kind: "chain" | "write_limit", limit: unknown) => f.submit({ kind, limit });

// Every text is taken and confirmed at once.
function provider(db = new DatabaseSync(":memory:")) {
  let tell: (event: TransportEvent) => void = () => {};
  let count = 0;
  const transport: TextTransport = {
    refusal: () => null, senderRefusal: () => null, freeze() {},
    subscribe(listener) { tell = listener; return () => {}; },
    submit() {
      const request = `r${++count}`;
      tell({ type: "outcome", request, state: "delivered", reply: null });
      return { state: "submitted", request };
    }
  };
  const messages = createMessageProvider({ db, transport, frozen: false, primary: () => null, clock: () => 1 });
  let step = 0;
  const say = (sender: string, reader: string) => {
    try {
      messages.write({ operationId: `o${++step}`, sender, kind: "coordination", to: { kind: "agent", id: reader }, text: "On we go",
        taskId: null, replyTo: null, ackRequested: false }, () => [reader]);
      return null;
    } catch (error) {
      if (error instanceof TextRefused) return error.refusal;
      throw error;
    }
  };
  return { db, messages, say };
}

test("a chain goes on for 500 texts and one agent writes 2,000, and then both end as before", slow, () => {
  const { messages, say } = provider();
  messages.setTextLimit("chain", textLimits.chain.most);
  messages.setTextLimit("perAgent", textLimits.perAgent.most);
  let texts = 0;
  let end: string | null = null;
  while (!(end = say(texts % 2 ? "iris" : "sable", texts % 2 ? "sable" : "iris"))) texts++;
  assert.deepEqual([texts, end], [500, "chain_ended"]);
  messages.letGoOn();
  // Nobody answers, so the chain stays short and only the number of texts counts.
  for (texts = 0; !(end = say("moss", "wren")); texts++);
  assert.deepEqual([texts, end], [2_000, "write_limit"]);
  // The record for the operator does not grow with the limits.
  for (let at = 0; at < 60; at++) say("moss", `reader-${at}`);
  const { ended, ...limits } = messages.chains();
  assert.equal(ended.length, 50);
  assert.deepEqual(limits, { limit: 500, mostLimit: 500, perAgent: 2_000, mostPerAgent: 2_000, copiesFull: [], unattended: { until: null, mostHours: 24 } });
  messages.close();
});

test("a new workspace starts at 50 and 200, and one that stored the earlier start values keeps them", () => {
  const first = provider();
  assert.deepEqual([first.messages.chains().limit, first.messages.chains().perAgent], [50, 200]);
  first.messages.setTextLimit("chain", 10);
  first.messages.setTextLimit("perAgent", 30);
  first.messages.close();
  const next = provider(first.db);
  assert.deepEqual([next.messages.chains().limit, next.messages.chains().perAgent], [10, 30]);
  assert.throws(() => next.messages.setTextLimit("chain", 501));
  assert.throws(() => next.messages.setTextLimit("perAgent", 2_001));
  assert.throws(() => next.messages.setTextLimit("unread", 51));
  next.messages.close();
});

test("the operator sets both numbers up to the ceilings, and a higher one lets agents go on", slow, async t => {
  const { f, sable, irisId, iris } = await pair(t);
  assert.match(refused(await set(f, "chain", 501), "invalid").message, /at most 500 messages/);
  assert.match(refused(await set(f, "write_limit", 2_001), "invalid").message, /at most 2000 messages/);
  for (const kind of ["chain", "write_limit"] as const) for (const limit of [0, 1.5, "5"]) refused(await set(f, kind, limit), "invalid");
  refused(await f.submit({ kind: "write_limit", limit: 5, policyVersion: f.view().policyVersion - 1 }), "stale");
  // No chat reaches it.
  for (const call of ["write_limit", "chain"]) assert.equal((await sable.call(call, { limit: 2_000 })).error, "invalid");
  confirmed(await set(f, "write_limit", 1));
  assert.equal((await write(sable, irisId, "One")).error, undefined);
  assert.equal((await write(sable, irisId, "Two")).error, "write_limit");
  assert.equal(f.view().chains!.ended.length, 1);
  confirmed(await set(f, "write_limit", 2_000));
  confirmed(await set(f, "chain", 500));
  assert.deepEqual([f.view().chains!.ended, f.view().chains!.limit, f.view().chains!.perAgent], [[], 500, 2_000]);
  assert.equal((await write(sable, irisId, "Two")).error, undefined);
  assert.equal((await iris.reads()).length, 2);
  await f.restart();
  assert.deepEqual([f.view().chains!.limit, f.view().chains!.perAgent], [500, 2_000]);
  const { entries } = await f.history("?limit=50");
  assert.deepEqual(entries.filter(item => item.action === "write_limit").map(item => item.summary), [
    "One agent may write 2000 messages to agents without you, and as many to you.", "One agent may write 1 message to agents without you, and as many to you."]);
});

test("a depth that another machine reports ends the chain here above this limit, whatever that machine allows", slow, async t => {
  const { f, line, iris, irisName, mallory, malloryId, said } = await lied(t);
  confirmed(await set(f, "chain", 500));
  assert.equal((await said(line.text(mallory, irisName, "As deep as may be", { depth: 500 }))).state, "waiting");
  assert.equal((await iris.reads()).length, 1);
  // Its reader is as deep now, by the word of that machine alone.
  assert.equal((await write(iris, malloryId, "One more")).error, "chain_ended");
  assert.equal(f.view().chains!.ended[0]!.reported, true);
  confirmed(await f.submit({ kind: "chain_resume" }));
  for (const depth of [501, 1_000]) assert.equal((await said(line.text(mallory, irisName, `Depth ${depth}`, { depth }))).code, "chain_ended");
  confirmed(await set(f, "chain", 10));
  assert.equal((await said(line.text(mallory, irisName, "Fine there, too deep here", { depth: 11 }))).code, "chain_ended");
});

test("a confirmation still arrives when more texts went to another machine than one list names", slow, async t => {
  const { f, line, iris, malloryId } = await lied(t);
  confirmed(await set(f, "write_limit", 2_000));
  for (let at = 0; at < 105; at++) {
    assert.equal((await write(iris, malloryId, `Text ${at}`)).error, undefined);
    await until(() => line.asked().length === at + 1, "the text");
    line.state({ in: [{ id: line.asked().at(-1)!.id, state: "delivered", code: null }] });
    await becomes(f, `Text ${at}`, "delivered");
    f.time.advance(minute / 30);
  }
  line.state({ in: [{ id: line.asked().at(-1)!.id, state: "acknowledged", code: null }] });
  await becomes(f, "Text 104", "acknowledged");
  await settle();
});
