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

// Sable, a builder on Studio, and Iris, a reviewer on Laptop. Each has one
// session, at home. Only Studio has routes between their roles.
export async function own(t: TestContext, codex?: Parameters<typeof twoMachines>[1]) {
  const pair = await twoMachines(t, codex);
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
