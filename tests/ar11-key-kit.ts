// What the tests of both clients with a kept key share. The service is the real one of
// ar4-assembly-fixture, and each client can run as the built program with the stand-in store.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { once } from "node:events";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { receive, send } from "../src/wire.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { within } from "./ar4-host-support.js";
import { cleanupChild, disposable, noStore } from "./helpers.js";
import { vault, withVault, type Vault } from "./ar11-key-store.js";

// Made up, and long enough to be found again wherever it does not belong.
export const madeUpSecret = "5e".repeat(32);
export const keyName = "zq7.kept.name";
export type Service = Awaited<ReturnType<typeof assembled>>;

// The service where the built programs look for it, below a home folder of its own.
export async function home(t: TestContext) {
  const f = await assembled(t, { asHome: true });
  return { f, box: vault(f.root) };
}

export type Frame = Record<string, unknown>;
export function program(t: TestContext, root: string, box: Vault, args: string[]) {
  const child = spawn(process.execPath, [...noStore(), ...withVault(box), ...args],
    { env: { HOME: root, PATH: "", TMPDIR: root }, stdio: ["pipe", "pipe", "pipe"] });
  cleanupChild(t, child);
  const seen = { out: "", err: "" };
  child.stdout.on("data", chunk => { seen.out += chunk; });
  child.stderr.on("data", chunk => { seen.err += chunk; });
  const closed = once(child, "close") as Promise<[number | null, string | null]>;
  const frames = () => seen.out.split("\n").slice(0, -1).map(line => JSON.parse(line) as Frame);
  return { child, seen, frames,
    exit: async () => (await within(closed, "the end of the client", 20_000))[0],
    frame: async (index: number) => {
      await until(() => frames().length > index || child.exitCode !== null, `line ${index + 1} of the client`, 20_000);
      assert.ok(frames()[index], `The client ended early: ${seen.err}`);
      return frames()[index]!;
    } };
}

// Something else in the place of the service. It answers a proof as the test says.
export async function impostor(t: TestContext, answer: (socket: Socket) => void) {
  const root = disposable(t);
  const directory = join(root, "Library/Application Support/AgentRelay/ar3");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    sockets.add(socket);
    send(socket, "0".repeat(64));
    receive(socket, () => answer(socket));
  });
  server.listen(join(directory, "tasks.sock"));
  await once(server, "listening");
  t.after(() => { server.close(); for (const socket of sockets) socket.destroy(); });
  return { root, directory, box: vault(root) };
}

// Every file of the workspace, the journal of the database too.
export function stored(f: Service) {
  return readdirSync(f.stateDirectory, { withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => readFileSync(join(f.stateDirectory, entry.name), "latin1")).join("\n");
}
export function holdsNothing(text: string, box: Vault, what: string) {
  for (const name of box.names()) assert.equal(text.includes(box.secret(name)), false, `a secret in ${what}`);
  assert.equal(text.includes(keyName), false, `the name in ${what}`);
}
// Without a primary orchestrator nobody gets a task.
export const lead = async (f: Service) => f.start(await f.peer(), "Fable", "orchestrator");
