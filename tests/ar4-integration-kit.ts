// #41. The composed service in a process of its own, seen only from outside:
// HTTP, the event socket, the private agent socket and its own counters. The
// measurements and the browser tests share it. Real time, a temporary
// directory, loopback only, no pairing and so no credential store.
import "./no-client.js";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Outcome, WorkspaceView } from "../dashboard/src/contracts.js";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import type { Result } from "../src/protocol.js";
import { Identity, receive, send } from "../src/wire.js";
import type { Counters } from "./ar4-integration-service.js";
import { call, json, signIn, tab, within } from "./ar4-host-support.js";
import { temporaryHome } from "./temp-home.js";

export const builtDashboard = resolve(fileURLToPath(new URL("../../dashboard/dist", import.meta.url)));

export function workspaceDirectory() {
  const home = temporaryHome();
  const stateDirectory = join(home, "state");
  mkdirSync(stateDirectory, { mode: 0o700 });
  return { home, stateDirectory, remove: () => rmSync(home, { recursive: true, force: true }) };
}

export type Service = Awaited<ReturnType<typeof openService>>;
// The child gets a home of its own, so nothing can reach the operator's state.
export async function openService(options: { home: string; stateDirectory: string; assets?: string; port?: number; codex?: string }) {
  const { home, stateDirectory, assets = builtDashboard, port = 0, codex = "" } = options;
  const child = fork(fileURLToPath(new URL("ar4-integration-service.js", import.meta.url)),
    [stateDirectory, assets, String(port), codex], { env: { HOME: home }, execArgv: ["--expose-gc"] });
  const exited = once(child, "exit");
  // One question at a time, so the next message is always its answer.
  async function answer<T>(): Promise<T> {
    const early = exited.then(() => { throw Error("The service process ended"); });
    const [message] = await within(Promise.race([once(child, "message"), early]), "the service process", 20_000);
    return message as T;
  }
  const ask = <T>(op: string) => {
    child.send(op);
    return answer<T>();
  };
  const ready = await answer<{ port: number }>();
  let link = "";
  const service = {
    pid: child.pid!, origin: `http://127.0.0.1:${ready.port}`, port: ready.port,
    // The last link that was asked for. Host helpers take it synchronously.
    launch: () => link,
    async newLink() { return link = await ask<string>("launch"); },
    counters: () => ask<Counters>("counters"),
    view: () => ask<WorkspaceView>("view"),
    rebuild: () => ask<{ times: number; ms: number; sql: number }>("rebuild"),
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.send("stop");
      try {
        assert.deepEqual(await within(exited, "the service to stop", 10_000), [0, null]);
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      }
    }
  };
  return service;
}

// The operator in a browser of its own, without the page.
export async function operator(service: Service) {
  await service.newLink();
  const session = await signIn(service);
  let counter = 0;
  const name = Math.random().toString(36).slice(2, 10);
  const policed = ["freeze", "decide", "grant", "pause", "tier", "route"];
  // Sends one intent and nothing else. The caller names the versions that it saw.
  const post = async (intent: object): Promise<Outcome> =>
    (await call(service, paths.intents, json(intent, session.write))).json();
  return {
    session, post,
    intent(view: WorkspaceView, body: { kind: string; [field: string]: unknown }) {
      return { operationId: `${name}-${++counter}`, expectedVersion: view.version,
        ...(policed.includes(body.kind) ? { policyVersion: view.policyVersion } : {}), ...body };
    },
    async act(body: { kind: string; [field: string]: unknown }) {
      const outcome = await post(this.intent(await service.view(), body));
      assert.equal(outcome.status, "confirmed", JSON.stringify(outcome));
    },
    tab: () => tab(service, session),
    history: (query: string) => call(service, paths.history + query, { headers: session.read })
  };
}
export type Operator = Awaited<ReturnType<typeof operator>>;

// An agent on the private socket. No model and no provider process.
export async function agent(stateDirectory: string) {
  const socket = connect(join(stateDirectory, "tasks.sock"));
  socket.on("error", () => {});
  const closed = new Promise<never>((_, reject) => socket.once("close", () => reject(Error("The agent socket closed"))));
  closed.catch(() => {});
  const waiting: ((frame: Result) => void)[] = [];
  const next = () => within(Promise.race([new Promise<Result>(done => waiting.push(done)), closed]), "the agent socket");
  receive(socket, frame => waiting.shift()?.(frame as Result), 32_768);
  const identity = new Identity();
  send(socket, identity.prove(await next(), "AR3"));
  const { fingerprint } = await next();
  let counter = 0;
  return {
    fingerprint: String(fingerprint),
    async call(command: object): Promise<Result> {
      send(socket, command);
      return next();
    },
    // A step on a task at the version that the service has now.
    async step(service: Service, op: string, id: string, extra: object = {}) {
      const task = (await service.view()).tasks.find(item => item.id === id);
      const answer = await this.call({ op, id, version: task?.version, opId: `step-${++counter}`, ...extra });
      assert.equal(answer.error, undefined, JSON.stringify(answer));
      return answer;
    },
    close() { socket.destroy(); }
  };
}

// One orchestrator and one builder with a session of two hours each.
export async function team(stateDirectory: string, as: Operator) {
  const lead = await agent(stateDirectory);
  const builder = await agent(stateDirectory);
  for (const [client, name, role] of [[lead, "Fable", "orchestrator"], [builder, "Sable", "builder"]] as const) {
    await as.act({ kind: "grant", clientId: client.fingerprint, name, role, tier: "B", confirmed: false, durationMs: 7_200_000 });
  }
  return { lead, builder };
}
