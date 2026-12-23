import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { lstatSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import { createInterface } from "node:readline";
import type { Result } from "../src/protocol.js";

function launch(home: string, mode: "operator" | "client") {
  const child = spawn(process.execPath, ["dist/src/tasks.js", mode], {
    env: { HOME: home }, stdio: ["pipe", "pipe", "inherit"]
  });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const timer = setTimeout(() => child.kill("SIGKILL"), 180_000);
  child.once("close", () => clearTimeout(timer));

  async function read(): Promise<Result> {
    const line = await lines.next();
    assert.ok(!line.done, "unexpected relay exit");
    return JSON.parse(line.value);
  }
  async function call(command: object) {
    child.stdin.write(JSON.stringify(command) + "\n");
    return read();
  }
  async function close() {
    if (child.exitCode === null && child.signalCode === null) {
      child.stdin.end(mode === "operator" ? "stop\n" : "");
    }
    const [code] = await closed;
    assert.equal(code, 0);
  }
  async function crash() {
    assert.equal(mode, "operator");
    assert.ok(child.kill("SIGKILL"));
    const [, signal] = await closed;
    assert.equal(signal, "SIGKILL");
  }
  return { read, call, close, crash };
}

// Fixed fixture only. No received instructions are interpreted as code.
export async function taskExchange(
  home: string, prepareRevision: () => Promise<string>, verifyRevision: (sha: string) => void,
  crashTest = false
) {
  const operator = launch(home, "operator");
  const clients: ReturnType<typeof launch>[] = [];
  async function pair(role: string) {
    const peer = launch(home, "client");
    clients.push(peer);
    const hello = await peer.read();
    assert.equal(hello.workspace, "ar3");
    assert.equal((await peer.call({ op: "freeze", enabled: false })).error, "invalid");
    const grant = await operator.call({ op: "grant", fingerprint: hello.fingerprint, role });
    assert.equal(grant.role, role);
    return peer.call;
  }
  const id = "fixture";
  const instruction = "Acknowledge fixture 001 · ✓";
  const start = { id, op: "start", opId: "start", version: 3 };
  try {
    assert.equal((await operator.read()).recovered, 0);
    const origin = await pair("orchestrator");
    const builder = await pair("builder");
    assert.equal((await origin({
      id, op: "create", opId: "new", work: "edit", instruction, resources: ["sample"]
    })).phase, "created");
    assert.equal((await origin({ id, op: "deliver", opId: "send", version: 1 })).phase, "delivered");
    const delivery = await builder({ op: "read", id });
    assert.equal((delivery.job as Result).instruction, instruction);
    assert.equal((await builder({ id, op: "accept", opId: "claim", version: 2 })).phase, "accepted");
    assert.equal((await builder(start)).execute, true);
    assert.equal((await builder(start)).execute, false);
    const evidence = await prepareRevision();
    assert.equal((await builder({
      id, op: "report", opId: "report", version: 4, evidence
    })).phase, "verification");
    const result = await origin({ op: "read", id });
    assert.equal((result.job as Result).report, evidence);
    verifyRevision(evidence);
    assert.equal((await origin({
      id, op: "verify", opId: "verify", version: 5, evidence: "checked bytes and parent"
    })).phase, "completed");
    assert.deepEqual((await operator.call({ op: "read", id })).held, []);
    const second = { id: "interrupted" };
    await origin({ ...second, op: "create", opId: "new2", work: "build",
      instruction: "Reservation test only", resources: ["sample"] });
    await origin({ ...second, op: "deliver", opId: "send2", version: 1 });
    await builder({ ...second, op: "accept", opId: "claim2", version: 2 });
    assert.equal((await builder({ ...start, ...second, opId: "start2" })).execute, true);
    assert.equal((await operator.call({ op: "freeze", enabled: true })).frozen, true);
  } finally {
    try {
      await Promise.all(clients.map(client => client.close()));
    } finally {
      if (crashTest) {
        await operator.crash();
        // Only the disposable fixture, after observing the child exit.
        const socket = join(home, "Library/Application Support/AgentRelay/ar3/tasks.sock");
        assert.ok(lstatSync(socket).isSocket());
        unlinkSync(socket);
      } else {
        await operator.close();
      }
    }
  }

  const restart = launch(home, "operator");
  try {
    assert.equal((await restart.read()).recovered, 1);
    const current = await restart.call({ op: "read", id: "interrupted" });
    assert.equal(current.frozen, true);
    assert.deepEqual(current.held, ["sample"]);
    assert.equal((current.job as Result).phase, "uncertain");
    if (crashTest) {
      await recoverWithReplacement(home, restart, current.job as Result);
      return { workspace: "ar3", replayDenied: true, recovered: 1, verified: true };
    }
    const result = await restart.call({
      op: "reconcile", opId: "stop", id: "interrupted", version: 5,
      outcome: "stopped", evidence: "simulation never launched a build"
    });
    assert.equal(result.phase, "superseded");
    assert.deepEqual((await restart.call({ op: "read", id: "interrupted" })).held, []);
    return { workspace: "ar3", replayDenied: true, recovered: 1, verified: true };
  } finally {
    await restart.close();
  }
}

async function recoverWithReplacement(
  home: string, operator: ReturnType<typeof launch>, job: Result
) {
  const replacement = launch(home, "client");
  try {
    const { fingerprint } = await replacement.read();
    const id = "interrupted";
    const evidence = "fixture never launched an external build";
    await operator.call({ op: "revoke", session: job.owner });
    const grant = await operator.call({ op: "grant", fingerprint, role: "builder" });
    assert.equal(grant.primary, true);
    const handoff = { id, op: "handoff", target: grant.session, evidence, opId: "move" };
    assert.equal((await operator.call({ ...handoff, version: 5 })).error, "frozen");
    await operator.call({ op: "freeze", enabled: false });
    assert.equal((await operator.call({ ...handoff, version: 5 })).error, "forbidden");
    const result = await operator.call({
      id, op: "reconcile", opId: "inspect", version: 5, outcome: "no_effect", evidence
    });
    assert.equal(result.phase, "accepted");
    const start = { id, op: "start", opId: "replacement" };
    assert.equal((await replacement.call({ ...start, version: 6 })).error, "forbidden");
    assert.equal((await operator.call({ ...handoff, version: 6 })).phase, "correction");
    assert.equal((await replacement.call({ ...start, version: 7 })).error, "invalid_transition");
    const accepted = await replacement.call({
      id, op: "acknowledge", opId: "confirm", version: 7
    });
    assert.equal(accepted.phase, "accepted");
    assert.equal((await replacement.call({ ...start, version: 8 })).execute, true);
    assert.equal((await replacement.call({ ...start, version: 8 })).execute, false);
    assert.deepEqual((await operator.call({ op: "read", id })).held, ["sample"]);
    await operator.call({ id, op: "interrupt", opId: "end", version: 9 });
    const stopped = await operator.call({
      id, op: "reconcile", opId: "retire", version: 10, outcome: "stopped", evidence
    });
    assert.equal(stopped.phase, "superseded");
    assert.deepEqual((await operator.call({ op: "read", id })).held, []);
  } finally {
    await replacement.close();
  }
}
