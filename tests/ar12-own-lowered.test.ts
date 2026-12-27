// The mark in the view that the operator set tier A here himself for a chat of another
// computer of his: when it is there, what keeps it, and who gets it. No client, no model.
import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmed } from "./ar4-actions-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { cut, meanwhile } from "./ar12-machines-kit.js";
import { inStep, mark, own, ownOf, unmark } from "./ar12-own-kit.js";
import { chat, settle, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 60_000 };
const tier = async (f: Service, agentId: string, tier: "A" | "B" | "C") =>
  confirmed(await f.submit({ kind: "tier", agentId, tier, confirmed: tier === "C" }));
const plain = (tier: string) => ({ tier, paused: false }), chosen = (tier: string) => ({ ...plain(tier), lowered: true });
// Iris has tier A at home, and so here.
async function atA(t: Parameters<typeof own>[0]) {
  const pair = await own(t);
  await tier(pair.away, pair.iris.id, "A");
  await until(() => pair.host.agent("Iris").tier === "A", "tier A from home");
  return pair;
}

test("the view says that tier A is his own choice only while it is, and leaves the word out otherwise", slow, async t => {
  const { host, away, iris, irisThere, sable } = await atA(t);
  const shown = () => { const { tier, home } = host.agent("Iris"); return [tier, home]; };
  // deepEqual of node:assert/strict tells a missing field from one that is false or undefined.
  assert.deepEqual(shown(), ["A", plain("A")]);
  await tier(host, irisThere, "A");
  assert.deepEqual(shown(), ["A", chosen("A")]);
  for (const there of ["B", "C"] as const) {
    await tier(away, iris.id, there);
    await until(() => host.agent("Iris").home!.tier === there, `tier ${there} at home`);
    assert.deepEqual(shown(), ["A", chosen(there)]);
  }
  for (const here of ["B", "C"] as const) {
    await tier(host, irisThere, here);
    assert.deepEqual(shown(), [here, plain("C")]);
    await tier(host, irisThere, "A");
    assert.deepEqual(shown(), ["A", chosen("C")]);
  }
  await tier(host, irisThere, "B");
  // Tier A from home after that is no choice of his.
  await tier(away, iris.id, "A");
  await until(() => host.agent("Iris").tier === "A", "tier A from home again");
  assert.deepEqual(shown(), ["A", plain("A")]);
  // A chat of this computer has no home elsewhere, so nothing of this.
  await tier(host, sable.id, "A");
  assert.deepEqual([host.agent("Sable").tier, "home" in host.agent("Sable")], ["A", false]);
});

test("his choice and its mark outlast a restart, a lost link and a new mark, and a new chat from there starts without them", slow, async t => {
  const { host, away, awayId, hostId, iris, irisThere } = await atA(t);
  await tier(host, irisThere, "A");
  await host.restart();
  assert.deepEqual(host.agent("Iris").home, chosen("A"), "before the link is back");
  await meanwhile([host, away], () => ownOf(host, awayId).counts, "the marks after the restart");
  await cut(host, away, awayId);
  assert.deepEqual(host.agent("Iris").home, chosen("A"), "without the link");
  await meanwhile([host, away], () => ownOf(host, awayId).counts && ownOf(away, hostId).counts, "the marks after the cut");
  await tier(away, iris.id, "B");
  await meanwhile([host, away], () => host.agent("Iris").home!.tier === "B", "tier B at home");
  assert.deepEqual([host.agent("Iris").tier, host.agent("Iris").home], ["A", chosen("B")]);
  // The mark goes and comes: the session here is a new one, and what he set is kept for it.
  confirmed(await unmark(host, awayId));
  assert.equal(host.agent("Iris"), undefined);
  confirmed(await mark(host, awayId));
  await meanwhile([host, away], () => !ownOf(away, hostId).here || host.agent("Iris"), "the end of the old mark");
  if (!ownOf(away, hostId).here) confirmed(await mark(away, hostId));
  await meanwhile([host, away], () => host.agent("Iris")?.home, "the chat with the new mark");
  assert.notEqual(host.agent("Iris").id, irisThere);
  assert.deepEqual([host.agent("Iris").tier, host.agent("Iris").home], ["A", chosen("B")]);
  // Home revokes it and starts another one. That is a chat with a new name on the link, so nothing of the old one holds for it.
  const before = host.agent("Iris").id;
  confirmed(await away.submit({ kind: "revoke", agentId: iris.id }));
  await meanwhile([host, away], () => !host.agent("Iris"), "the end of the session");
  await away.start(await chat(away, iris.identity), "Iris", "reviewer");
  await meanwhile([host, away], () => host.agent("Iris")?.home, "the new session");
  assert.notEqual(host.agent("Iris").id, before);
  assert.deepEqual([host.agent("Iris").tier, host.agent("Iris").home], ["B", plain("B")]);
});

test("no other computer and no chat is told that he lowered a chat here", slow, async t => {
  const { host, away, iris, irisThere, sable } = await atA(t);
  const agree = inStep([host, away]);
  const sent: string[] = [];
  const { devices } = host.app, { send } = devices;
  devices.send = (machine, body) => { sent.push(JSON.stringify(body)); return send.call(devices, machine, body); };
  // Without what differs in every frame.
  const states = () => sent.filter(body => body.includes('"own_state"'))
    .map(body => { const { rev, seen, ask, grants, ...rest } = JSON.parse(body); return JSON.stringify({ ...rest,
      grants: grants.map(({ left, ...grant }: { left: number }) => grant) }); });
  // The first answer to a chat also has its role prompt, so that one is not compared.
  const said = async () => JSON.stringify([(await iris.call("agents")).agents, (await sable.call("agents")).agents]);
  await said();
  // A pause makes Studio send its state, before the choice and after it.
  const nudge = async () => {
    for (const paused of [true, false]) {
      confirmed(await host.submit({ kind: "pause", agentId: sable.id, paused }));
      await until(() => away.agent("Sable").home!.paused === paused, `Sable paused there: ${paused}`);
    }
    await until(agree, "both in step");
  };
  await nudge();
  const [before, chats, there] = [states().slice(-2), await said(), JSON.stringify(away.agent("Iris"))];
  assert.equal(before.length, 2);
  sent.length = 0;
  await tier(host, irisThere, "A");
  await settle(200);
  assert.deepEqual(sent, [], "the choice itself sends nothing");
  await nudge();
  assert.deepEqual(states().slice(-2), before);
  assert.deepEqual([await said(), JSON.stringify(away.agent("Iris"))], [chats, there]);
  assert.equal(JSON.stringify(host.view()).split('"lowered"').length, 2, "once, in the view of the page here");
  for (const text of [...sent, JSON.stringify(away.view()), await said()]) assert.doesNotMatch(text, /lowered/);
});
