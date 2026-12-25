// A computer that one honest service marked as the operator's own, and whose frames
// the test writes itself (#64). No client, no model.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { chatName } from "../src/dashboard/text/chat-frames.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled, hour } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { joins, liar, meanwhile, token } from "./ar12-machines-kit.js";
import { mark, ownOf } from "./ar12-own-kit.js";
import type { Service } from "./ar12-text-kit.js";

export type State = { op: "own_state"; rev: string; seen: string | null; ask: boolean; mark: string | null; yours: string | null;
  grants: { chat: string; name: string | null; role: string; tier: string; left: number; paused: boolean }[] | null; routes: object[] };
export const grant = (chat: string, extra: object = {}) => ({ chat, name: "Mallory", role: "builder", tier: "B", left: hour, paused: false, ...extra });
export const mallory = "aa".repeat(16);

// One honest service with a chat, and a computer that it marked and that says
// what the test wants.
export async function marked(t: TestContext) {
  const f = await assembled(t, { pairing: true, name: "Studio" });
  const other = await liar(f);
  const iris = await joins(f, "Iris", "reviewer");
  confirmed(await mark(f, other.id));
  const line = await open(f, other);
  await line.agree();
  return { f, other, line, iris, irisName: chatName(iris.id, other.id) };
}
export async function open(f: Service, other: Awaited<ReturnType<typeof liar>>, from?: Parameters<typeof other.open>[0]) {
  const line = await other.open(from);
  const states = () => line.own.filter(frame => frame.op === "own_state") as State[];
  const last = () => states().at(-1);
  const mine = token();
  const say = (extra: object = {}) => {
    const frame = { op: "own_state", v: 1, rev: token(), seen: last()?.rev ?? null, ask: true, mark: mine, yours: last()?.mark ?? null, grants: [], routes: [], ...extra };
    line.tell(frame);
    return frame.rev;
  };
  // Said until this service has confirmed exactly that.
  const does = async (extra: object = {}) => {
    const rev = say(extra);
    await until(() => last()?.seen === rev, "the confirmation");
  };
  // The same while the clock runs on. After many frames an answer waits for its turn.
  const inTime = async (extra: object = {}) => {
    const rev = say(extra);
    await meanwhile([f], () => last()?.seen === rev, "the confirmation");
  };
  const texts = () => line.own.filter(frame => frame.op === "own_text") as unknown as { id: string; from: string | null; to: string | null; text: string; replyTo: string | null }[];
  return { ...line, mark: mine, say, does, inTime, texts, heard: last, ownText(to: string | null, text: string, extra: object = {}) {
    const frame = { op: "own_text", v: 1, id: token(), from: null, to, text, ageMs: 0, ack: false, replyTo: null, ...extra };
    line.tell(frame);
    return frame.id;
  }, async agree(before = async () => {}) {
    await before();
    await until(() => last()?.mark, "its mark");
    // That can still be an earlier mark. What confirms this one was sent after the new one was set.
    await does();
    line.state();
    await does();
    await until(() => last()!.grants !== null, "what crosses");
    await does();
    assert.equal(ownOf(f, other.id).counts, true);
  }, async said(id: string) {
    const found = () => line.last("chat_state")?.in.find(item => item.id === id);
    line.state({ out: [{ id, want: "go" }] });
    await until(found, "what became of it");
    return found()!;
  } };
}
