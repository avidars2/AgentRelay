// Two computers of one operator (#64): the services of ar12-machines-kit.ts, each
// marked on the other one's page. No client, no model.
import type { TestContext } from "node:test";
import { confirmed } from "./ar4-actions-fixture.js";
import { twoMachines } from "./ar4-assembly-text-kit.js";
import { until } from "./ar4-devices-kit.js";
import { both, joins, openRoutes } from "./ar12-machines-kit.js";
import { route, type Service } from "./ar12-text-kit.js";

export const mark = (f: Service, machineId: string) =>
  f.submit({ kind: "device", machineId, action: "own", fingerprint: f.machine(machineId)!.fingerprint });
export const unmark = (f: Service, machineId: string) =>
  f.submit({ kind: "device", machineId, action: "disown", fingerprint: null });
export const ownOf = (f: Service, machineId: string) => f.machine(machineId)!.own!;

export async function markBoth({ host, away, hostId, awayId }: { host: Service; away: Service; hostId: string; awayId: string }) {
  confirmed(await mark(host, awayId));
  confirmed(await mark(away, hostId));
  await until(() => ownOf(host, awayId).counts && ownOf(away, hostId).counts, "both marks");
}
// The session that a chat has on the other computer, once it is there.
export async function appears(f: Service, name: string) {
  await until(() => f.agent(name), `${name} on the other computer`);
  return f.agent(name);
}

// Call it before the two computers speak. What it gives says whether each has confirmed the
// last state of the other one, so that none is on its way or is sent again later.
export function inStep(pair: Service[]) {
  const said = new Map<Service, { rev?: string; seen?: string | null }>(pair.map(f => [f, {}]));
  for (const [f, last] of said) {
    const { devices } = f.app;
    const { send } = devices;
    devices.send = (machine, body) => {
      const { op, rev } = body as { op: string; rev: string };
      if (op === "own_state") last.rev = rev;
      return send.call(devices, machine, body);
    };
    devices.onMessage((_, body) => {
      const { op, seen } = body as { op?: string; seen: string | null };
      if (op === "own_state") last.seen = seen;
    });
  }
  return () => [...said.values()].every(({ rev, seen }) => rev !== undefined && rev === seen);
}

// Sable, a builder on Studio, and Iris, a reviewer on Laptop. Each has one
// session, at home. Only Studio has routes between their roles.
export async function own(t: TestContext, codex?: Parameters<typeof twoMachines>[1], files?: Parameters<typeof twoMachines>[3]) {
  const pair = await twoMachines(t, codex, false, files);
  const { host, away } = pair;
  const sable = await joins(host, "Sable", "builder");
  const iris = await joins(away, "Iris", "reviewer");
  await openRoutes(host);
  await markBoth(pair);
  const irisThere = (await appears(host, "Iris")).id;
  const sableThere = (await appears(away, "Sable")).id;
  await until(() => host.agent("Iris").state === "waiting" && away.agent("Sable").state === "waiting", "both connected");
  await until(() => away.view().own!.routes.length === 2, "the routes of Studio");
  return { ...pair, sable, iris, irisThere, sableThere };
}
export async function closeRoutes(f: Service) {
  for (const [from, to] of both) await route(f, from, to, null);
}
