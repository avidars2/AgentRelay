// The guest of a managed text session: a program of its own that somebody
// starts with an explicit provider binary. The service never starts it. It
// joins the private socket of the service on this computer as a normal client
// and has no authority until the operator grants it a working session.
import { connect, type Socket } from "node:net";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { clientArguments, clientKey, isTaken, keyRefused, nameUsage, newRun, wrongService, type Named } from "../../connector/client-key.js";
import type { Key } from "../../connector/key.js";
import { Problem } from "../../connector/problem.js";
import { Correspondent } from "../../coordination.js";
import { model, startNeon } from "../../neon.js";
import { taskDirectory } from "../../task-socket.js";
import { receive, send } from "../../wire.js";
import { platformCredentialStore } from "../devices/credentials.js";
import { taskEndpoint, type Endpoint } from "../sessions/ipc.js";
import { serviceFrame, type Pinned } from "./frames.js";

// Event names, counts and fixed reasons only. Never text of either side.
export type Show = (event: { event: string; [field: string]: unknown }) => void;
export type GuestOptions = {
  directory: string;
  binary: string;
  // A paired machine, by name or id. Absent: the workspace of this computer.
  machine?: string;
  // The name that the operator chose for the key, and the store that keeps it.
  // Absent: the key is in memory, and nothing asks for a store.
  kept?: Named;
  show: Show;
  // Waits before each try to come back to the service.
  retryAfter?: number[];
  lifetimeMs?: number;
  endpoint?: Endpoint;
  // Whether somebody ended the guest while it was still starting.
  left?: () => boolean;
};

const defaultRetries = [1_000, 2_000, 5_000, 10_000, 30_000, 60_000, 60_000, 60_000];
// As for an AR6 pairing: two hours from startup.
const defaultLifetime = 7_200_000;
// How long the command waits for the provider process to end.
const providerEndMs = 5_000;
// Off until the service counts the turns and the time of a guest across its restarts. With a kept
// key each start has a fresh two hours and 20 turns, and nobody is asked. Nothing but a change
// of this line turns it on for the command.
// Turn it on only together with two things: that count in the service, and the run of a guest (see
// newRun) crossing the link to a paired machine. Until then the service there cannot see that a
// guest was started again and would leave it at tier C.
export const guestsKeepKeys = false;
const usage = (names: boolean) => `Usage: node dist/src/coordinate.js join PROVIDER_BINARY [MACHINE]${names ? " [--name NAME]" : ""}\n` +
  "PROVIDER_BINARY is the full path of the signed-in provider CLI. MACHINE is the name or id of a paired machine.\n" +
  "A machine name that begins with - has to follow --, as in: join PROVIDER_BINARY -- -name\n" +
  "Its operator then decides what the guest is asked. While AgentRelay is frozen here, the guest is asked nothing." +
  (names ? "\n" + nameUsage : "");

export async function joinService({ directory, binary, machine, kept, show, retryAfter = defaultRetries,
  lifetimeMs = defaultLifetime, endpoint = taskEndpoint(directory), left = () => false }: GuestOptions) {
  if (!isAbsolute(binary)) throw Error("Give the full path of the provider binary.");
  let neon: Awaited<ReturnType<typeof startNeon>> | undefined;
  let worker: Correspondent | undefined;
  let socket: Socket | undefined;
  // What was typed, until the service has named the one machine that it is.
  // From then on this guest is for that machine and key, or for nobody.
  let target: string | Pinned | undefined = machine;
  // The same for each connection of this process.
  const run = newRun();
  let ready = false;
  let stopped = false;
  let tries = 0;
  let turns = 0;
  let retry: NodeJS.Timeout | undefined;
  let finish = () => {};
  let fail = (_: unknown) => {};
  // Rejects when the key could not be kept, which is known only after the start.
  const done = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
  done.catch(() => {});
  // A new name is kept once the service registered or carried this guest. Until then
  // the guest does not say that it is, because another key may take the place of this one.
  let key: Key;
  let keeping = false;
  const withheld: Parameters<Show>[0][] = [];

  function say(packet: { kind?: string } | null) {
    if (!ready || !socket || socket.destroyed) return false;
    send(socket, { op: "text", packet, ...(target !== undefined && packet?.kind === "online" ? { machine: target } : {}) });
    return true;
  }

  function hear(input: unknown) {
    if (input && typeof input === "object" && "error" in input) {
      show({ event: "refused", reason: "The program that runs there is not the AgentRelay dashboard service, or an older one." });
      return stop();
    }
    const frame = serviceFrame.parse(input);
    if ("packet" in frame) {
      // A repeat of a request gives no second turn. See Correspondent.
      try { worker?.receive(frame.packet); } catch { show({ event: "denied" }); }
      return;
    }
    if (frame.state === "registered") tries = 0;
    if (frame.state === "carried") target = frame.machine;
    const { op: _, state, ...rest } = frame;
    const event = { event: state, ...rest };
    if (state === "refused") {
      show(event);
      return stop();
    }
    if (!key.keep) return show(event);
    withheld.push(event);
    if (!keeping && (state === "registered" || state === "carried")) void keep(key.keep);
  }

  const tellKey = () => show({ event: "key", kept: key.kept, reason: key.note });
  async function keep(store: NonNullable<Key["keep"]>) {
    keeping = true;
    try {
      const now = await store();
      const same = now.identity === key.identity;
      key = now;
      if (stopped) return;
      tellKey();
      if (same) return withheld.splice(0).forEach(event => show(event));
      // Another process was faster with this name. Its key counts.
      withheld.length = 0;
      const before = socket;
      const back = open();
      before?.destroy();
      await back;
    } catch (error) {
      if (stopped) return;
      fail(error);
      stop();
    }
  }

  const nobody = () => Error("No AgentRelay service answers on this computer. Start it first.");
  // Resolves once the service knows this guest. A guest that was connected
  // before comes back by itself, always with the same key and worker.
  async function open() {
    clearTimeout(retry);
    ready = false;
    const { identity } = key;
    // Another user could have taken the place while the service was away.
    try {
      endpoint.directory(false);
      endpoint.channel("client");
    } catch (error) {
      throw (error as NodeJS.ErrnoException).code === "ENOENT" ? nobody() : error;
    }
    return new Promise<void>((resolve, reject) => {
      const next = socket = connect(endpoint.address);
      let step = 0;
      receive(next, input => {
        if (step++ === 0) return send(next, { ...identity.prove(input, "AR3"), run });
        if (step > 2) return hear(input);
        if (kept && !isTaken(input, identity)) {
          reject(wrongService());
          return next.destroy();
        }
        ready = true;
        resolve();
        worker?.online();
      }, 32_768);
      next.once("close", () => {
        // With a name another process can have the same key. A new key cannot be in use.
        reject(kept && step > 0 ? keyRefused() : nobody());
        // Another connection has taken its place. See keep().
        if (next !== socket) return;
        const was = ready;
        ready = false;
        if (stopped || !was) return;
        show({ event: "disconnected" });
        // Before the provider is ready there is nothing to come back with.
        if (worker) later();
      });
    });
  }

  function later() {
    // keep() was faster and opened one with the key that counts.
    if (socket && !socket.destroyed) return;
    const wait = retryAfter[tries++];
    if (wait === undefined) return show({ event: "waiting", reason: "The service did not come back. Enter reconnect to try again." });
    retry = setTimeout(() => { open().catch(() => { if (!stopped) later(); }); }, wait);
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(retry);
    clearTimeout(end);
    // Its text session cannot go on without this process.
    say(null);
    socket?.end();
    neon?.close();
    finish();
  }

  function over() {
    if (left()) stop();
    return stopped;
  }

  const running = {
    done,
    stop,
    status: () => ({ connected: ready, turns }),
    reconnect() {
      if (stopped || (socket && !socket.destroyed)) return;
      tries = 0;
      open().catch(() => { if (!stopped) later(); });
    }
  };
  const end = setTimeout(() => { show({ event: "time_over" }); stop(); }, lifetimeMs);
  try {
    // Before the provider starts, so without a service or a usable key there is no process.
    key = await clientKey("guest", kept, endpoint);
    // The store can take its time, and the guest may have ended meanwhile.
    if (over()) return running;
    if (kept && !key.keep) tellKey();
    await open();
    if (over()) return running;
    neon = await startNeon(binary, () => { show({ event: "provider_exit" }); stop(); })
      .catch(() => { throw Error("The provider did not start as required. Check its path, version, model and sign-in."); });
  } catch (error) {
    stop();
    throw error;
  }
  if (over()) {
    // It was not there yet when the guest stopped.
    neon.close();
    return running;
  }
  const { owner, version, ask } = neon;
  worker = new Correspondent({ owner, async ask(text) {
    const turn = ++turns;
    show({ event: "turn", turn });
    try {
      const answer = await ask(text);
      show({ event: "answered", turn });
      return answer;
    } catch (error) {
      show({ event: "turn_failed", turn });
      throw error;
    }
  } }, say);
  show({ event: "ready", model, version });
  if (ready) worker.online();
  else if (!stopped) later();
  return running;
}

// The command. Its input stays open while it runs, as for an AR6 guest.
// names: only tests give it.
export async function runGuest(args: string[], { names = guestsKeepKeys }: { names?: boolean } = {}) {
  const chosen = clientArguments(args, 2);
  const [binary, machine] = chosen?.others ?? [];
  const show: Show = event => console.log(JSON.stringify(event));
  if (!chosen || !binary || machine === "") {
    console.error(usage(names));
    process.exitCode = 1;
    return;
  }
  if (chosen.name !== undefined && !names) {
    console.error("The option --name is not available for guests yet. Start the guest without it.");
    process.exitCode = 1;
    return;
  }
  const input = createInterface({ input: process.stdin, terminal: false });
  let guest: Awaited<ReturnType<typeof joinService>> | undefined;
  let left = false;
  const leave = () => {
    left = true;
    guest?.stop();
  };
  process.on("SIGINT", leave);
  process.on("SIGTERM", leave);
  input.once("close", leave);
  input.on("line", line => {
    const command = line.trim();
    if (command === "stop" || command === "revoke") leave();
    else if (command === "status") show({ event: "status", ...guest?.status() ?? { connected: false, turns: 0 } });
    else if (command === "reconnect") guest?.reconnect();
    else show({ event: "invalid" });
  });
  try {
    guest = await joinService({ directory: taskDirectory, binary, ...(machine === undefined ? {} : { machine }),
      ...(chosen.name === undefined ? {} : { kept: { name: chosen.name, store: platformCredentialStore } }), show, left: () => left });
    // Somebody stopped it while it was starting.
    if (left) guest.stop();
    await guest.done;
  } catch (error) {
    show({ event: "setup_failed", reason: error instanceof Problem ? error.reason : error instanceof Error ? error.message : "The guest could not start." });
    process.exitCode = 1;
  } finally {
    input.close();
    // Windows writes to a pipe later than the call returns.
    await new Promise<void>(resolve => { process.stdout.write("", () => resolve()); });
    process.stdin.destroy();
    // Nothing is left to do once the provider is gone and its directory removed.
    await new Promise<void>(resolve => {
      process.once("beforeExit", () => resolve());
      setTimeout(() => { show({ event: "provider_still_running" }); resolve(); }, providerEndMs).unref();
    });
  }
}
