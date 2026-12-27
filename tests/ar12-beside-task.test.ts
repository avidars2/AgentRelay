// What a chat is told about tasks of two computers of one operator beside the tasks
// themselves: a message that names one, a pause, and `status`. Two assembled services,
// simulated chats. The kits load the stand-in store and keep real clients away.
import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultPrompts } from "../dashboard/src/shared/role-prompts.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { across, joins, write } from "./ar12-machines-kit.js";
import { appears } from "./ar12-own-kit.js";
import { asks, boards, computers, does, makePrimary, ready, wire } from "./ar12-own-tasks-kit.js";
import { opId, route, settle, type Reply } from "./ar12-text-kit.js";

const slow = { timeout: 60_000 };
const refusal = ({ error, reason }: Reply) => ({ error, reason });
const elsewhere = { error: "unknown_task", reason: "The reader is a chat on another machine, and the field task does not go there. Nothing was sent. " +
  "Send the message again without that field, and write the id of the task in the text." };
const notHere = { error: "unknown_task", reason: "There is no such task on this computer that this agent may read. If the task is on another computer, " +
  "send the message again without the field task, and write the id of the task in the text." };
const title = "Paint the secret fence", instruction = "Use the green from the cellar";
// All that a message puts on the link. A field more would be something new for the other machine.
const textFields = ["ack", "ageMs", "depth", "from", "id", "op", "replyTo", "text", "to"];

test("a message about a task goes to a chat of an own computer with the id alone, and says how when it is refused", slow, async t => {
  const { host, away, hostId, fable, sable, heron, heronThere } = await boards(t);
  for (const [from, to] of [["orchestrator", "builder"], ["builder", "orchestrator"]] as const) for (const f of [host, away]) await route(f, from, to, "B");
  const [there, back] = [wire(away), wire(host)];
  const crossed = () => JSON.stringify([...there.sent, ...back.sent]);
  const task = await host.delivered({ title, instruction });

  // The same words whether or not there is such a task, so they tell nothing about it.
  assert.deepEqual(refusal(await write(fable, heronThere, "Refused", { task })), elsewhere);
  assert.deepEqual(refusal(await write(fable, heronThere, "Refused", { task: "no-such" })), elsewhere);
  await settle();
  assert.deepEqual([host.view().messages, away.view().messages], [[], []]);
  assert.equal(crossed().includes(task), false);

  // As the words ask. Heron is not the primary builder, so it may not read the task.
  const text = `Task ${task} is delivered.`;
  assert.equal((await write(fable, heronThere, text)).error, undefined);
  await until(() => away.view().messages.length, "the message");
  const { texts } = await heron.call("inbox");
  assert.deepEqual(texts!.map(item => [item.text, item.task]), [[text, null]]);
  assert.equal((await asks(heron, hostId, { op: "read", id: task })).error, "forbidden");
  await settle();
  const sent = back.sent.filter(frame => frame.op === "chat_text");
  assert.ok(sent.length > 0);
  for (const frame of sent) assert.deepEqual([Object.keys(frame).sort(), frame.text], [textFields, text]);
  const heard = JSON.stringify(heron.frames) + JSON.stringify(away.view()) + crossed();
  for (const word of [title, instruction]) assert.equal(heard.includes(word), false, word);

  // Once it may read the task, the id is enough for it.
  await makePrimary(host, heronThere);
  await ready({ hostId }, heron);
  assert.equal((await asks(heron, hostId, { op: "read", id: task }) as { job?: { title: string } }).job?.title, title);
  assert.equal((await does(host, heron, hostId, "accept", task)).phase, "accepted");

  // The way back: the task is on the computer of the reader.
  const fableThere = (await appears(away, "Fable")).id;
  assert.deepEqual(refusal(await write(heron, fableThere, "Refused", { task })), elsewhere);
  // To a chat beside it the service of Laptop knows no such task.
  const moss = await joins(away, "Moss", "orchestrator");
  assert.deepEqual(refusal(await write(heron, moss.id, "Refused", { task })), notHere);
  // On one computer a message still names a task, and only one that its sender may read.
  assert.deepEqual(refusal(await write(sable, fable.id, "Refused", { task })), notHere);
  assert.deepEqual(refusal(await write(sable, fable.id, "Refused", { task: "no-such" })), notHere);
  assert.equal((await write(fable, sable.id, "On one computer", { task })).error, undefined);
  assert.deepEqual((await sable.call("inbox")).texts!.map(item => [item.text, item.task]), [["On one computer", task]]);
  assert.deepEqual([host.view(), away.view()].map(({ messages }) => messages.some(item => item.text === "Refused")), [false, false]);
});

test("a machine that is only paired gets nothing more with a message about a task", slow, async t => {
  const { host, away, irisThere } = await across(t);
  const back = wire(host);
  const fable = await joins(host, "Fable", "orchestrator");
  await route(host, "orchestrator", "reviewer", "B");
  const task = await host.create({ title, instruction });
  assert.deepEqual(refusal(await write(fable, irisThere, "Refused", { task })), elsewhere);
  await settle();
  assert.deepEqual([host.view().messages, away.view().messages], [[], []]);
  for (const word of [task, title, instruction]) assert.equal(JSON.stringify(back.sent).includes(word), false, word);
});

test("a pause at home says that the chat reports on tasks of its own computer alone, and so it is", slow, async t => {
  const { host, away, hostId, heron, heronThere } = await boards(t);
  await makePrimary(host, heronThere);
  await ready({ hostId }, heron);
  const there = await host.delivered();
  assert.equal((await does(host, heron, hostId, "accept", there)).phase, "accepted");
  assert.equal((await does(host, heron, hostId, "start", there)).execute, true);
  await joins(away, "Moss", "orchestrator");
  const here = await away.delivered();
  const step = (op: string, extra: object = {}) =>
    heron.raw({ op, id: here, version: away.row(here).version, opId: `own-${op}`, ...extra });
  step("accept");
  await until(() => away.row(here).phase === "accepted", "the task of its own computer");
  step("start");
  await until(() => away.row(here).phase === "running", "its start");

  const { summary } = confirmed(await away.submit({ kind: "pause", agentId: heron.id, paused: true }));
  assert.equal(summary, "Paused the agent. It takes no new work. It can still report on tasks of the computer where its chat runs, " +
    "but not on tasks of another computer before you resume it.");
  assert.equal((await does(host, heron, hostId, "report", there, { evidence: "Done." })).error, "paused");
  assert.equal(host.row(there).phase, "running");
  step("report", { evidence: "Done." });
  await until(() => away.row(here).phase === "verification", "the report on its own computer");
});

test("status tells an orchestrator where its tasks are and how a builder on the other computer sees them", slow, async t => {
  const { host, away, hostId, awayId, fable, heron, heronThere } = await boards(t);
  const why = "An orchestrator has its tasks on its own computer. Call task_list without computer to see them. A builder on that other computer can get one of them: " +
    "an offered task when it is the primary builder on this computer, or one that the operator hands to it. It sees the task when it calls task_list with the id of this computer.";
  assert.deepEqual((await computers(fable)).map(({ id, ready, why }) => ({ id, ready, why })), [{ id: awayId, ready: false, why }]);
  assert.deepEqual(await asks(fable, awayId, { op: "list" }), { error: "not_builder", reason: why });
  // The words hold: a builder there sees the offered task as the primary builder here, and not before.
  const id = await host.delivered();
  const seen = async () => (await asks(heron, hostId, { op: "list" }) as { tasks?: { id: string }[] }).tasks?.map(item => item.id);
  assert.deepEqual(await seen(), []);
  await makePrimary(host, heronThere);
  await ready({ hostId }, heron);
  assert.deepEqual(await seen(), [id]);
  // Nobody else is told that it has tasks to direct.
  const iris = await joins(away, "Iris", "reviewer");
  assert.equal((await computers(iris))[0]!.why, "Only a builder has tasks on another computer. This agent is none, here or there.");
});

test("the place of the reader counts for a role as well, and a chat without a role communication limit does not learn it", slow, async t => {
  const { host, away, fable, sable, heron, heronThere } = await boards(t);
  await route(host, "orchestrator", "builder", "B");
  const task = await host.create({ title, instruction });
  const toRole = (id: string) => fable.call("send", { opId: opId(), to: { role: "builder" }, text: "To the role", task: id });
  // Sable has the place, and then Heron on the other computer.
  assert.equal((await toRole(task)).error, undefined);
  assert.deepEqual(refusal(await toRole("no-such")), notHere);
  await makePrimary(host, heronThere);
  // One that nobody has read yet goes along with the role, without its task.
  await until(() => away.view().messages.length, "the message for the role");
  assert.deepEqual((await heron.call("inbox")).texts!.map(item => [item.text, item.task]), [["To the role", null]]);
  for (const id of [task, "no-such"]) assert.deepEqual(refusal(await toRole(id)), elsewhere);
  await settle();
  assert.equal(away.view().messages.length, 1);
  // No limit lets a builder write to a builder. That comes first, with a task or without one.
  const plain = refusal(await write(sable, heronThere, "Refused"));
  assert.equal(plain.error, "no_route");
  for (const id of [task, "no-such"]) assert.deepEqual(refusal(await write(sable, heronThere, "Refused", { task: id })), plain);
});

test("an orchestrator reads of builders elsewhere only for an own computer", slow, async t => {
  const { host, awayId } = await across(t);
  const fable = await joins(host, "Fable", "orchestrator");
  // One that is only paired, and an id that no machine has.
  for (const machine of [awayId, "f".repeat(32)]) assert.deepEqual(await asks(fable, machine, { op: "list" }),
    { error: "not_builder", reason: "Only a builder has tasks on another computer. This agent is none, here or there." });
});

test("the default role prompts ask for a message beside a task step", () => {
  const paragraphs = (text: string) => text.split("\n\n");
  assert.ok(paragraphs(defaultPrompts.orchestrator).includes("A task step wakes nobody. After you deliver or correct a task, send the builder a message that names the task by its id in the text. Do the same when you learn that the operator answered an approval for it."));
  assert.ok(paragraphs(defaultPrompts.builder).includes("A task step wakes nobody. After you report or block a task, make sure that whichever orchestrator gave you the work has a message from you that names the task by its id in the text. One message is enough: if you tell it with reply, name the task there."));
  // A reviewer takes no task step that another chat acts on.
  assert.doesNotMatch(defaultPrompts.reviewer, /task step/);
});
