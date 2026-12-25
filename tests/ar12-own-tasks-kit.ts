// Tasks of Studio for a chat that joined on Laptop, two computers of one operator
// (#64). Two assembled services on loopback, simulated chats. No client, no model.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { confirmed } from "./ar4-actions-fixture.js";
import { twoMachines } from "./ar4-assembly-text-kit.js";
import { until } from "./ar4-devices-kit.js";
import { joins } from "./ar12-machines-kit.js";
import { appears, markBoth, ownOf } from "./ar12-own-kit.js";
import { opId, type Chat, type Service } from "./ar12-text-kit.js";

export type Told = Record<string, unknown> & { error?: string; reason?: string; execute?: boolean; duplicate?: boolean; phase?: string; version?: number };
export type Listed = { id: string; name: string; ready: boolean; why?: string; tasks?: number; running?: number; primary?: boolean };

// One task command of a chat for another computer, as its connector sends it.
export async function asks(chat: Pick<Chat, "call">, computer: string, command: object): Promise<Told> {
  const { op: _, id: __, task, ...rest } = await chat.call("task", { computer, command }) as unknown as { op: string; id: number; task?: Told };
  return task ?? rest;
}
export const computers = async (chat: Pick<Chat, "call">) =>
  (await chat.call("computers") as unknown as { computers: Listed[] }).computers;
// The same with the version that the board has now.
export const does = (board: Service, chat: Pick<Chat, "call">, computer: string, op: string, id: string, extra: object = {}) =>
  asks(chat, computer, { op, id, version: board.row(id).version, opId: opId().replace("op.", "op-"), ...extra });

type Frame = { op?: string; [field: string]: unknown };
// Everything that one service puts on its link. drop: a frame for which it is true is
// lost on the way, and the sender does not notice.
export function wire(f: Service) {
  const devices = f.app.devices as unknown as { send(machine: string, body: unknown): boolean };
  const send = devices.send.bind(devices);
  const state = { sent: [] as Frame[], drop: (_frame: Frame) => false };
  devices.send = (machine, body) => {
    state.sent.push(body as Frame);
    return state.drop(body as Frame) || send(machine, body);
  };
  return state;
}

// Studio has an orchestrator and a builder, Laptop has Heron, a builder.
export async function boards(t: TestContext, extra: object = {}) {
  const pair = await twoMachines(t);
  const { host, away } = pair;
  const fable = await joins(host, "Fable", "orchestrator");
  const sable = await joins(host, "Sable", "builder");
  const heron = await joins(away, "Heron", "builder", extra);
  await markBoth(pair);
  const heronThere = (await appears(host, "Heron")).id;
  await until(() => ownOf(host, pair.awayId).tasks && ownOf(away, pair.hostId).tasks, "both to take tasks");
  await ready(pair, heron);
  return { ...pair, fable, sable, heron, heronThere };
}
// Asks again until it holds. Not too often: each call of a chat counts in its minute.
export async function eventually(check: () => Promise<unknown>, what: string) {
  for (let turns = 0; !await check(); turns++) {
    assert.ok(turns < 50, `Timed out waiting for ${what}`);
    await new Promise(done => setTimeout(done, 40));
  }
}
export const ready = ({ hostId }: { hostId: string }, chat: Pick<Chat, "call">) =>
  eventually(async () => (await computers(chat)).find(item => item.id === hostId)?.ready, "the chat to be ready");
export const makePrimary = async (f: Service, agentId: string) =>
  confirmed(await f.submit({ kind: "role", agentId, role: "builder", primary: true }));
