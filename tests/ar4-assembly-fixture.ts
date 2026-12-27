// The assembled service as the operator runs it: real store, private socket,
// host and providers in a temporary directory. Only time, the credential store
// and the page are doubles. Loopback only.
import "./no-client.js";
import "./no-store.js";
import "./quick-store.js";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Outcome, WorkspaceView } from "../dashboard/src/contracts.js";
import { applyDelta, paths } from "../dashboard/src/live/contracts/wire.js";
import { assemble, type Assembly, type AssemblyOptions } from "../src/dashboard/assembly.js";
import { failure, type Result } from "../src/protocol.js";
import { Identity, receive, send } from "../src/wire.js";
import { confirmed, evidence, task } from "./ar4-actions-fixture.js";
import { loopback, memoryCredentials, until, type Station } from "./ar4-devices-kit.js";
import { call, fakeTime, json, place, signIn, tab, within, type Tab } from "./ar4-host-support.js";

export const minute = 60_000;
export const hour = 60 * minute;
export type Peer = { fingerprint: string; identity: Identity; socket: Socket; closed: Promise<void>;
  call(command: object): Promise<Result> };

// What one browser tab shows, built only from the frames that it received.
export async function follow(open: Tab) {
  const first = await open.next();
  assert.equal(first.type, "snapshot");
  let view = (first as Extract<typeof first, { type: "snapshot" }>).view;
  return {
    open,
    get view() { return view; },
    async shows(check: (view: WorkspaceView) => unknown, what: string) {
      while (!check(view)) {
        const frame = await open.next().catch(error => { throw Error(`${what}: ${(error as Error).message}`); });
        assert.equal(frame.type, "delta", what);
        const next = applyDelta(view, (frame as Extract<typeof frame, { type: "delta" }>).delta, frame.type === "delta" ? frame.now : 0);
        assert.ok(next, "a delta must follow the view that the tab has");
        view = next;
      }
      return view;
    }
  };
}

// How far a transfer is reaches the view only some times in a second, so of one that runs four fields may be behind: the bytes and
// files that are done, the bytes that moved, and when. Its state and all else, and everything of any other transfer, stays as it is.
export function withoutPace({ version: _, now: __, transfers, ...view }: WorkspaceView) {
  return { ...view, transfers: transfers?.map(item => item.state !== "running" ? item
    : { ...item, bytes: { ...item.bytes, done: null }, files: { ...item.files, done: null }, carried: null, movedAt: null }) };
}

export async function assembled(t: TestContext, options: { pairing?: boolean; name?: string; codex?: AssemblyOptions["codex"]; asHome?: boolean;
  runsFrom?: AssemblyOptions["runsFrom"]; files?: AssemblyOptions["files"] } = {}) {
  // The directory goes last. A service that still stops would write into a
  // store without its files, for example when a text becomes too old meanwhile.
  const removals: (() => unknown)[] = [];
  const where = place({ after: remove => { removals.push(remove as () => unknown); } }, options.asHome);
  let app!: Assembly;
  let begun = false;
  t.after(async () => {
    try { await stop(); } finally { for (const remove of removals) await remove(); }
  });
  const time = fakeTime();
  const vault = memoryCredentials();
  // What the service printed in its own terminal.
  const terminal: string[] = [];
  const setup: AssemblyOptions = {
    stateDirectory: where.stateDirectory, assets: where.assets, name: "Studio",
    machine: { name: options.name ?? "Studio desk", platform: "macOS" }, clock: time.clock, timers: time.timers,
    showLink: link => { terminal.push(link); },
    ...(options.runsFrom ? { runsFrom: options.runsFrom } : {}),
    ...(options.files ? { files: options.files } : {}),
    // Without a stand-in no test can start the real program.
    ...(options.codex === undefined ? {} : { codex: options.codex }),
    ...(options.pairing ? { pairing: { address: loopback, credentials: vault.store } } : {})
  };
  app = await assemble(setup);
  begun = true;
  let session = await signIn(app);
  async function stop() {
    if (!begun) return;
    const stopped = app.stop();
    // Whatever a test left open is cut off at the end of the grace period.
    time.advance(5_000);
    await within(stopped, "the service to stop");
  }

  // Every commit must have reached the view by itself. Asking for a rebuild
  // now may show nothing new, or some commit path forgot to announce itself.
  function settled(what: string) {
    const before = app.state.snapshot();
    app.state.invalidate();
    const after = app.state.snapshot();
    if (after.version === before.version) return;
    assert.ok(before.transfers?.some(({ state }) => state === "running"), `${what} did not reach the view`);
    assert.deepEqual(withoutPace(after), withoutPace(before), `${what} did not reach the view`);
  }

  let counter = 0;
  // Every kind of commit that this test made, to prove that none was left out.
  const committed = new Set<string>();
  const view = () => app.state.snapshot();
  const governed = ["freeze", "decide", "grant", "role", "replace", "tier", "route", "pause", "session", "revoke", "remove", "chain", "chain_resume", "own_restarts", "unattended", "write_limit", "text_wait", "wake", "wake_all", "wake_total", "inbox_hold", "forget_folder", "role_prompt", "role_reminder",
    "folder_add", "folder_users", "folder_secrets", "transfer_allow", "record_clear",
    "receive_from", "received_choose", "received_reserve", "received_name", "received_delete", "transfer_limit"];
  // As the page sends it: over HTTP with the proof, for the view that it shows.
  async function submit(body: { kind: string; [field: string]: unknown }): Promise<Outcome> {
    const { version, policyVersion } = view();
    const reply = await call(app, paths.intents, json({ operationId: `op-${++counter}`, expectedVersion: version,
      ...(governed.includes(body.kind) ? { policyVersion } : {}), ...body }, session.write));
    assert.equal(reply.status, 200, reply.text);
    settled(`the action ${body.kind}`);
    const outcome = reply.json() as Outcome;
    if (outcome.status === "confirmed") committed.add(body.kind);
    return outcome;
  }

  async function peer(identity = new Identity()): Promise<Peer> {
    const socket = connect(join(where.stateDirectory, "tasks.sock"));
    socket.on("error", () => {});
    const closed = new Promise<void>(done => socket.once("close", () => done()));
    const waiting: ((frame: Result) => void)[] = [];
    const next = () => within(new Promise<Result>((done, failed) => {
      waiting.push(done);
      void closed.then(() => failed(Error("closed")));
    }), "an answer on the private socket");
    receive(socket, frame => waiting.shift()?.(frame as Result), 32_768);
    send(socket, identity.prove(await next(), "AR3"));
    const hello = await next();
    settled("a new connection");
    return { fingerprint: String(hello.fingerprint), identity, socket, closed,
      async call(command) {
        send(socket, command);
        const answer = await next();
        const { op } = command as { op: string };
        settled(`the agent command ${op}`);
        if (!answer.error) committed.add(`agent ${op}`);
        return answer;
      } };
  }

  const agent = (name: string) => view().agents.find(item => item.name === name)!;
  // A session through the operator action. Returns the agent id.
  async function start(client: Pick<Peer, "fingerprint">, name: string, role: string, extra: object = {}) {
    confirmed(await submit({ kind: "grant", clientId: client.fingerprint, name, role, tier: "B", confirmed: false,
      durationMs: 2 * hour, ...extra }));
    return agent(name).id;
  }
  async function team() {
    const lead = await peer();
    const builder = await peer();
    return { lead, builder, leadId: await start(lead, "Fable", "orchestrator"), builderId: await start(builder, "Sable", "builder") };
  }
  const row = (id: string) => view().tasks.find(item => item.id === id)!;
  const operate = (kind: string, id: string, extra: object = {}) =>
    submit({ kind, taskId: id, taskVersion: row(id).version, ...extra });
  const step = (from: Pick<Peer, "call">, op: string, id: string, extra: object = {}) =>
    from.call({ op, id, version: row(id).version, opId: `agent-${++counter}`, ...extra });
  async function create(extra: object = {}) {
    const before = new Set(view().tasks.map(item => item.id));
    confirmed(await submit({ kind: "create", task: task(extra) }));
    return view().tasks.find(item => !before.has(item.id))!.id;
  }
  async function delivered(extra: object = {}) {
    const id = await create(extra);
    confirmed(await operate("deliver", id));
    return id;
  }
  async function running(builder: Pick<Peer, "call">, extra: object = {}) {
    const id = await delivered(extra);
    assert.equal((await step(builder, "accept", id)).phase, "accepted");
    assert.equal((await step(builder, "start", id)).execute, true);
    return id;
  }

  const machine = (id: string) => view().machines.find(item => item.id === id);
  // Both operators compare and approve, this one through the dashboard.
  async function pair(other: Station) {
    const self = view().machines.find(item => item.host)!;
    assert.equal(other.devices.dial(loopback, app.devices.port()!), true);
    await until(() => machine(other.id)?.presentedFingerprint && other.row(self.id)?.presentedFingerprint, "both presentations");
    settled("a machine that presents itself");
    confirmed(await submit({ kind: "device", machineId: other.id, action: "trust", fingerprint: other.fingerprint }));
    confirmed(await other.devices.act({ kind: "device", operationId: "back", expectedVersion: 0, machineId: self.id,
      action: "trust", fingerprint: self.fingerprint }));
    await linked(other);
  }
  async function linked(other: Station) {
    const self = view().machines.find(item => item.host)!.id;
    await until(() => machine(other.id)?.connected && other.row(self)?.connected, "the machine link");
    settled("a machine link");
  }
  // An agent on another machine. Its channel hands its commands over in process.
  function remote(machineId: string) {
    const fingerprint = randomBytes(16).toString("hex");
    const seen = { ended: false };
    const disconnect = app.sessions.connect({ fingerprint, machine: machineId, end: () => { seen.ended = true; } });
    settled("a connection over a machine link");
    return { fingerprint, seen, disconnect, call: async (command: object) => {
      let answer: Record<string, unknown>;
      try { answer = app.tasks.request(fingerprint, command); } catch (error) { answer = failure(error); }
      settled("a command over a machine link");
      return answer as Result;
    } };
  }

  return {
    ...where, setup, time, vault, terminal, committed, evidence, view, settled, submit, peer, agent, start, team, row, operate, step,
    create, delivered, running, machine, pair, linked, remote, stop,
    get app() { return app; },
    get session() { return session; },
    tab: async (as = session) => follow(await tab(app, as)),
    history: async (query = "") => (await call(app, paths.history + query, { headers: session.read })).json() as
      { entries: { id: string; summary: string; category: string; action: string; actor: string; important: boolean }[]; next: string | null },
    // A new process would start the same way from the same directory.
    async restart(between = () => {}) {
      await stop();
      between();
      app = await assemble(setup);
      session = await signIn(app);
      settled("the start");
    }
  };
}
