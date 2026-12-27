import assert from "node:assert/strict";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Machine, Outcome } from "../dashboard/src/contracts.js";
import type { DeviceProvider } from "../dashboard/src/live/contracts/service.js";
import { createActionProvider } from "../src/dashboard/actions/index.js";
import type { Result } from "../src/protocol.js";
import { serveTasks } from "../src/task-socket.js";
import { Identity, receive, send } from "../src/wire.js";
import { confirmed, evidence, task } from "./ar4-actions-fixture.js";
import { disposable } from "./helpers.js";

export const minute = 60_000;
export const hour = 60 * minute;
export type Peer = { fingerprint: string; identity: Identity; socket: Socket; closed: Promise<unknown>;
  call(command: object): Promise<Result> };

// The real socket, store, task service and operator actions, as the dashboard
// assembles them. Only the clock and device trust are doubles.
export async function live(t: TestContext) {
  const home = disposable(t);
  let now = 1_000_000;
  const machine = { id: null as string | null, trusted: new Set<string>(),
    // Runs before and after the provider changes trust.
    before: async () => {}, after: async () => {}, refuses: false };
  const devices: Pick<DeviceProvider, "act" | "capability" | "list"> = {
    capability: () => ({ available: true }),
    list: () => [{ id: "host", host: true } as Machine],
    async act(intent): Promise<Outcome> {
      await machine.before();
      if (machine.refuses || intent.machineId === "host") return { status: "denied", code: "forbidden", message: "Not this one." };
      if (intent.action === "revoke") machine.trusted.delete(intent.machineId);
      if (intent.action === "trust") machine.trusted.add(intent.machineId);
      await machine.after();
      return { status: "confirmed", duplicate: false, version: 1, summary: `Did ${intent.action}.` };
    }
  };
  // Waits only end when a test says so, which also stands for a late timer.
  const waits: { run: () => void; ms: number }[] = [];
  const timers = {
    set(run: () => void, ms: number) {
      const wait = { run, ms };
      waits.push(wait);
      return wait;
    },
    clear(wait: unknown) {
      const index = waits.indexOf(wait as typeof waits[number]);
      if (index >= 0) waits.splice(index, 1);
    }
  };
  const open = () => serveTasks(home, { clock: () => now, timers, machine: () => machine.id,
    trusted: id => machine.trusted.has(id) });
  let service = await open();
  const act = () => createActionProvider({ db: service.db, tasks: service.tasks, sessions: service.sessions,
    devices: service.sessions.guardDevices(service.tasks, devices), timeoutMs: 50, viewVersion: () => 1, invalidate: () => service.sessions.dropRevoked() });
  let actions = act();
  t.after(() => service.close());

  let counter = 0;
  const policy = () => service.tasks.batch(tx => tx.policy().version);
  // Fills in the present policy version where the intent has one.
  const governed = ["grant", "pause", "session", "revoke", "role"];
  const device = (action: string, machineId = "laptop") =>
    submit({ kind: "device", machineId, action, fingerprint: null });
  const submit = (body: { kind: string; [field: string]: unknown }) => actions.submit({ operationId: `op-${++counter}`,
    expectedVersion: 1, ...(governed.includes(body.kind) ? { policyVersion: policy() } : {}), ...body });

  // Connects with a new key, or again with one that was used before.
  async function peer(identity = new Identity()): Promise<Peer> {
    const socket = connect(join(home, "tasks.sock"));
    const closed = new Promise<void>(resolve => socket.once("close", () => resolve()));
    const waiting: ((frame: Result) => void)[] = [];
    const next = () => new Promise<Result>((resolve, reject) => {
      waiting.push(resolve);
      closed.then(() => reject(Error("closed")));
    });
    receive(socket, frame => waiting.shift()?.(frame as Result), 32768);
    // One key is one run of its program here, as for a client that only lost its connection. Without
    // the run each connection would count as a restart, which ends tier C.
    send(socket, { ...identity.prove(await next(), "AR3"), run: identity.fingerprint });
    const hello = await next();
    return { fingerprint: String(hello.fingerprint), identity, socket, closed,
      call(command) {
        send(socket, command);
        return next();
      } };
  }
  const intent = (client: string, role: string, extra: object = {}) => ({ kind: "grant", clientId: client,
    name: `The ${role}`, role, tier: "B", confirmed: false, durationMs: 2 * hour, ...extra });
  const rows = (table: string) => service.db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all()
    .map(row => ({ ...row }));
  const grants = () => rows("task_grants") as
    { session: string; fingerprint: string; role: string; tier: string; expires: number }[];
  // Starts a session through the operator action and returns the agent id.
  async function start(client: Peer, role: string, extra: object = {}) {
    confirmed(await submit(intent(client.fingerprint, role, extra)));
    return grants().find(row => row.fingerprint === client.fingerprint)!.session;
  }
  const stored = (id: string) => {
    const rows = service.db.prepare("SELECT snapshot FROM task_history WHERE task_id=? ORDER BY version").all(id);
    const history = rows.map(row => JSON.parse(String(row.snapshot)));
    return { ...history.at(-1), starts: history.filter(item => item.action === "start").length };
  };
  const step = (client: Peer, op: string, id: string, extra: object = {}) =>
    client.call({ op, id, version: stored(id).version, opId: `agent-${++counter}`, ...extra });
  const operate = (kind: string, id: string, extra: object = {}) =>
    submit({ kind, taskId: id, taskVersion: stored(id).version, ...extra });

  // A task that the builder may accept.
  async function delivered(extra: object = {}) {
    confirmed(await submit({ kind: "create", task: task(extra) }));
    const id = String(actions.audit(null, 1)[0]!.target);
    confirmed(await operate("deliver", id));
    return id;
  }
  async function running(builder: Peer, extra: object = {}) {
    const id = await delivered(extra);
    assert.equal((await step(builder, "accept", id)).phase, "accepted");
    assert.equal((await step(builder, "start", id)).execute, true);
    return id;
  }
  async function pair() {
    const lead = await peer();
    const builder = await peer();
    return { lead, builder, leadId: await start(lead, "orchestrator", { durationMs: 24 * hour }),
      builderId: await start(builder, "builder") };
  }

  return {
    home, machine, device, devices, waits,
    // The one timer ends. Real time passed, whatever the clock shows.
    fire() {
      assert.equal(waits.length, 1);
      waits.shift()!.run();
    },
    mark: () => Number(rows("dash_clock")[0]!.seen), evidence, submit, policy, peer, intent, start, stored, step, operate, delivered, running, pair,
    rows, grants,
    grantOf: (agentId: string) => grants().find(row => row.session === agentId),
    facts: (agentId: string) => service.sessions.facts([agentId]).get(agentId)!,
    get service() { return service; },
    get now() { return now; },
    advance(ms: number) { now += ms; },
    async restart(running = true) {
      if (running) await service.close();
      service = await open();
      actions = act();
      return service.recovered;
    }
  };
}
