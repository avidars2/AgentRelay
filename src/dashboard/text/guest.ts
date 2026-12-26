// The guest of a managed text session: a program of its own that somebody
// starts with an explicit provider binary. The service never starts it. It
// joins the private socket of the service on this computer as a normal client
// and has no authority until the operator grants it a working session.
import { connect, type Socket } from "node:net";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { Correspondent } from "../../coordination.js";
import { model, startNeon } from "../../neon.js";
import { taskDirectory } from "../../task-socket.js";
import { Identity, receive, send } from "../../wire.js";
import { taskEndpoint, type Endpoint } from "../sessions/ipc.js";
import { serviceFrame, type Pinned } from "./frames.js";

// Event names, counts and fixed reasons only. Never text of either side.
export type Show = (event: { event: string; [field: string]: unknown }) => void;
export type GuestOptions = {
  directory: string;
  binary: string;
  // A paired machine, by name or id. Absent: the workspace of this computer.
  machine?: string;
  show: Show;
  // Waits before each try to come back to the service.
  retryAfter?: number[];
  lifetimeMs?: number;
  endpoint?: Endpoint;
};

const defaultRetries = [1_000, 2_000, 5_000, 10_000, 30_000, 60_000, 60_000, 60_000];
// As for an AR6 pairing: two hours from startup.
const defaultLifetime = 7_200_000;
// How long the command waits for the provider process to end.
const providerEndMs = 5_000;
const usage = "Usage: node dist/src/coordinate.js join PROVIDER_BINARY [MACHINE]\n" +
  "PROVIDER_BINARY is the full path of the signed-in provider CLI. MACHINE is the name or id of a paired machine.\n" +
  "Its operator then decides what the guest is asked. While AgentRelay is frozen here, the guest is asked nothing.";

export async function joinService({ directory, binary, machine, show, retryAfter = defaultRetries,
  lifetimeMs = defaultLifetime, endpoint = taskEndpoint(directory) }: GuestOptions) {
  if (!isAbsolute(binary)) throw Error("Give the full path of the provider binary.");
  const identity = new Identity();
  let neon: Awaited<ReturnType<typeof startNeon>> | undefined;
  let worker: Correspondent | undefined;
  let socket: Socket | undefined;
  // What was typed, until the service has named the one machine that it is.
  // From then on this guest is for that machine and key, or for nobody.
  let target: string | Pinned | undefined = machine;
  let ready = false;
  let stopped = false;
  let tries = 0;
  let turns = 0;
  let retry: NodeJS.Timeout | undefined;
  let finish = () => {};
  const done = new Promise<void>(resolve => { finish = resolve; });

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
    show({ event: state, ...rest });
    if (state === "refused") stop();
  }

  const nobody = () => Error("No AgentRelay service answers on this computer. Start it first.");
  // Resolves once the service knows this guest. A guest that was connected
  // before comes back by itself, always with the same key and worker.
  async function open() {
    clearTimeout(retry);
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
        if (step++ === 0) return send(next, identity.prove(input, "AR3"));
        if (step > 2) return hear(input);
        ready = true;
        resolve();
        worker?.online();
      }, 32_768);
      next.once("close", () => {
        const was = ready;
        ready = false;
        reject(nobody());
        if (stopped || !was) return;
        show({ event: "disconnected" });
        // Before the provider is ready there is nothing to come back with.
        if (worker) later();
      });
    });
  }

  function later() {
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

  const end = setTimeout(() => { show({ event: "time_over" }); stop(); }, lifetimeMs);
  try {
    // Before the provider starts, so without a service there is no process.
    await open();
    neon = await startNeon(binary, () => { show({ event: "provider_exit" }); stop(); })
      .catch(() => { throw Error("The provider did not start as required. Check its path, version, model and sign-in."); });
  } catch (error) {
    stop();
    throw error;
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

  return {
    done,
    stop,
    status: () => ({ connected: ready, turns }),
    reconnect() {
      if (stopped || (socket && !socket.destroyed)) return;
      tries = 0;
      open().catch(() => { if (!stopped) later(); });
    }
  };
}

// The command. Its input stays open while it runs, as for an AR6 guest.
export async function runGuest(args: string[]) {
  const [binary, machine] = args;
  const show: Show = event => console.log(JSON.stringify(event));
  if (!binary || args.length > 2 || machine === "") {
    console.error(usage);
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
    guest = await joinService({ directory: taskDirectory, binary, ...(machine === undefined ? {} : { machine }), show });
    // Somebody stopped it while it was starting.
    if (left) guest.stop();
    await guest.done;
  } catch (error) {
    show({ event: "setup_failed", reason: error instanceof Error ? error.message : "The guest could not start." });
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
