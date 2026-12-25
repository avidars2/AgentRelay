// Two machines as two processes on loopback. Covers what an in-process
// restart cannot: a peer that dies without any cleanup and starts again.
import "./no-store.js";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { rmSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test, type TestContext } from "node:test";
import type { Machine, Outcome } from "../dashboard/src/contracts.js";
import { confirmed, device, gone, loopback, station, until } from "./ar4-devices-kit.js";
import { cleanupChild, noStore } from "./helpers.js";
import { temporaryHome } from "./temp-home.js";

type Report = {
  event: string; machines: Machine[]; port: number | null; vault: Record<string, string>;
  outcome?: Outcome; from?: string; body?: unknown;
};

function launch(t: TestContext, path: string, vault: Record<string, string>) {
  const child = spawn(process.execPath, [...noStore(), "dist/tests/ar4-devices-peer.js", path, "Build laptop"], {
    stdio: ["pipe", "pipe", "inherit"]
  });
  cleanupChild(t, child);
  const reports: Report[] = [];
  createInterface({ input: child.stdout }).on("line", line => { reports.push(JSON.parse(line)); });
  const tell = (command: object) => child.stdin.write(JSON.stringify(command) + "\n");
  tell(vault);
  return {
    child, reports, tell,
    get last() { return reports.at(-1); },
    get self() { return reports.at(-1)!.machines[0]!; },
    row: (id: string) => reports.at(-1)?.machines.find(machine => machine.id === id),
    async ready() {
      await until(() => reports.some(report => report.event === "ready"), "the child to start");
    }
  };
}

test("a paired machine in another process reconnects after it is killed and after the host restarts",
  { timeout: 30_000 }, async t => {
    const home = temporaryHome();
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const path = join(home, "laptop.sqlite");
    const a = await station(t, "Studio Mac").open();

    let laptop = launch(t, path, {});
    await laptop.ready();
    const id = laptop.self.id;
    const fingerprint = laptop.self.fingerprint!;
    laptop.tell({ dial: a.devices.port() });
    await until(() => a.row(id)?.presentedFingerprint && laptop.row(a.id)?.presentedFingerprint, "both presentations");
    assert.equal(a.row(id)!.presentedFingerprint, fingerprint);
    assert.equal(laptop.row(a.id)!.presentedFingerprint, a.fingerprint);
    confirmed(await a.devices.act(device(id, "trust", fingerprint)));
    laptop.tell({ act: device(a.id, "trust", a.fingerprint) });
    await until(() => a.row(id)!.connected && laptop.row(a.id)?.connected, "the first link");
    confirmed(laptop.reports.find(report => report.outcome)!.outcome!);

    // No goodbye and no cleanup. Only the database file and the store entries remain.
    const kept = laptop.last!.vault;
    assert.deepEqual(Object.keys(kept).sort(), ["identity." + id, `peer.${id}.${a.id}`]);
    laptop.child.kill("SIGKILL");
    await once(laptop.child, "close");
    await until(() => a.row(id)!.connected === false, "the host noticed");
    const approvals = a.events().filter(event => event === "trusted").length;

    laptop = launch(t, path, kept);
    await laptop.ready();
    await until(() => a.row(id)!.connected && laptop.row(a.id)?.connected, "the link after the kill");
    assert.deepEqual([laptop.self.id, laptop.self.fingerprint, laptop.row(a.id)!.trust], [id, fingerprint, "paired"]);
    assert.equal(laptop.reports.some(report => report.outcome), false);

    await a.reopen();
    await until(() => a.row(id)!.connected && laptop.row(a.id)?.connected, "the link after the host restart");
    assert.equal(a.events().filter(event => event === "trusted").length, approvals);
    assert.equal(a.devices.send(id, { text: "after both restarts" }), true);
    laptop.tell({ send: a.id, body: "from the laptop" });
    await until(() => a.messages.length === 1 && laptop.reports.some(report => report.event === "message"), "messages");
    assert.deepEqual(a.messages, [{ from: id, body: "from the laptop" }]);
    assert.deepEqual(laptop.reports.find(report => report.event === "message")!.body, { text: "after both restarts" });

    // Without its stored secrets the same database is a stranger again.
    laptop.tell({ stop: true });
    assert.deepEqual(await once(laptop.child, "close"), [0, null]);
    await until(() => a.row(id)!.connected === false, "the host noticed the stop");
    laptop = launch(t, path, {});
    await laptop.ready();
    assert.notEqual(laptop.self.fingerprint, fingerprint);
    assert.equal(laptop.row(a.id)!.trust, "changed");
    laptop.tell({ dial: a.devices.port() });
    await until(() => a.row(id)!.trust === "changed", "the host saw another key");
    assert.deepEqual([a.row(id)!.connected, a.row(id)!.presentedFingerprint], [false, laptop.self.fingerprint]);
    laptop.tell({ stop: true });
    await once(laptop.child, "close");
  });

test("a process stops while silent connections are still held open from outside", { timeout: 30_000 }, async t => {
  const home = temporaryHome();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const laptop = launch(t, join(home, "laptop.sqlite"), {});
  await laptop.ready();
  const silent = [1, 2, 3].map(() => connect(laptop.last!.port!, loopback));
  t.after(() => { for (const socket of silent) socket.destroy(); });
  const ended = silent.map(gone);
  await Promise.all(silent.map(socket => once(socket, "connect")));
  const started = Date.now();
  laptop.tell({ stop: true });
  assert.deepEqual(await once(laptop.child, "close"), [0, null]);
  assert.ok(Date.now() - started < 3000);
  await Promise.all(ended);
});
