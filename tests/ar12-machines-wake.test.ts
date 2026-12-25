// Waking over two paired machines (#62, #64): only the reader's own machine wakes
// it, by its own rules. A stand-in takes the place of Codex. No client, no model.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { notice } from "../src/connector/chat.js";
import { threadId } from "./ar12-connector-kit.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { across, becomes, freeze, listed, meanwhile, waits, write } from "./ar12-machines-kit.js";
import { chat, settle, stateOf, type Service } from "./ar12-text-kit.js";
import { codexHello, counts, fakeCodex, quiet, reported, watch } from "./ar12-wake-kit.js";

const slow = { timeout: 60_000 };

async function awake(t: TestContext) {
  const [here, there] = [fakeCodex(t), fakeCodex(t)];
  return { ...await across(t, { host: here.program, away: there.program }), here, there };
}
const extend = async (f: Service, ...agents: string[]) => {
  for (const agentId of agents) confirmed(await f.submit({ kind: "session", agentId, durationMs: 8 * hour, confirmed: false }));
};

test("a text from the other machine wakes its reader there, with the fixed notice and within the reader's limit", slow, async t => {
  const { host, away, sable, iris, irisThere, sableThere, here, there } = await awake(t);
  await extend(host, sable.id, irisThere);
  await extend(away, iris.id, sableThere);
  confirmed(await away.submit({ kind: "wake", agentId: iris.id, enabled: true, perHour: 2 }));
  quiet(away);
  for (const count of [1, 2]) {
    await write(sable, irisThere, `Secret plan ${count}`);
    await there.ran(count);
    // Repeats, a freeze and a pause of its sender give no second wake.
    await freeze(host, true);
    await becomes(away, `Secret plan ${count}`, "queued", /frozen/);
    await freeze(host, false);
    await waits(away, `Secret plan ${count}`);
    await there.ran(count);
    assert.deepEqual(await iris.reads(), [`Secret plan ${count}`]);
    quiet(away);
  }
  assert.deepEqual(there.runs()[0]!.args, ["queue", "--thread", threadId("Iris"), "--message", notice]);
  const said = JSON.stringify(there.runs());
  for (const word of ["Secret", "Sable", threadId("Sable"), sable.id, sableThere, "Studio"]) assert.ok(!said.includes(word), word);
  await write(sable, irisThere, "One more");
  await waits(away, "One more");
  await there.ran(2);
  assert.deepEqual(counts(away, "Iris"), { "codex read": 2, "codex refused": 1 });
  away.time.advance(61 * minute);
  await there.ran(3);
  // The machine of the sender never wakes, whatever the other one claims.
  await here.ran(0);
});

test("a text that its machine holds or takes back wakes nobody", slow, async t => {
  const { host, away, sable, iris, irisThere, there } = await awake(t);
  // She is in a turn, so the wake would come 20 seconds later.
  await iris.reads();
  await write(sable, irisThere, "Held");
  await waits(away, "Held");
  await waits(host, "Held");
  confirmed(await host.submit({ kind: "pause", agentId: sable.id, paused: true }));
  await becomes(away, "Held", "queued", /holds this message back/);
  quiet(away);
  await there.ran(0);
  const open = watch(iris);
  await settle();
  assert.equal(open.done, false);
  confirmed(await host.submit({ kind: "pause", agentId: sable.id, paused: false }));
  await waits(away, "Held");
  quiet(away);
  await there.ran(1);
  await iris.reads();
  await write(sable, irisThere, "Taken back");
  await waits(away, "Taken back");
  confirmed(await host.submit({ kind: "route", from: "builder", to: "reviewer", tier: null }));
  await becomes(away, "Taken back", "failed", /took this message back/);
  quiet(away);
  await there.ran(1);
});

test("a wake of a chat on another machine cannot be set, and is not shown", slow, async t => {
  const { host, away, iris, irisThere, here } = await awake(t);
  for (const enabled of [true, false]) {
    const refusal = await host.submit({ kind: "wake", agentId: irisThere, enabled, perHour: 5 });
    assert.deepEqual([refusal.status, "code" in refusal && refusal.code], ["denied", "invalid"]);
    assert.match((refusal as { message: string }).message, /chat on another computer/);
  }
  assert.deepEqual([reported(host, "Iris").wake, reported(host, "Iris").reach], [null, null]);
  // A dialog that sends a choice along still starts the session.
  const back = await chat(away, undefined, { ...codexHello("wren"), folder: "/work/Wren" });
  await away.start(back, "Wren", "reviewer");
  await until(() => listed(host, "Wren"), "the chat");
  confirmed(await host.submit({ kind: "grant", clientId: listed(host, "Wren")!.id, name: "Wren", role: "reviewer", tier: "B", confirmed: false,
    durationMs: 2 * hour, wake: { enabled: true, perHour: 5 } }));
  assert.deepEqual([reported(host, "Wren").wake, reported(host, "Wren").reach], [null, null]);
  assert.equal(reported(away, "Iris").wake!.enabled, true);
  assert.equal(away.agent("Iris").id, iris.id);
  await here.ran(0);
});

test("after a restart a chat of another machine does not keep the chats here from waking", slow, async t => {
  const pair = await awake(t);
  const { host, away, sable, iris, irisThere, there } = pair;
  await iris.reads();
  await write(sable, irisThere, "Over a restart");
  await waits(away, "Over a restart");
  await waits(host, "Over a restart");
  await away.restart();
  await chat(away, iris.identity, codexHello("Iris"));
  await meanwhile([host, away], () => /waits until/.test(stateOf(away, "Over a restart").reason ?? ""), "the link");
  await there.ran(1);
});
