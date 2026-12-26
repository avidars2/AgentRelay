import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { request, type IncomingHttpHeaders } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { WebSocket } from "ws";
import type { Outcome, WorkspaceView } from "../dashboard/src/contracts.js";
import type { ActionProvider, StateProvider } from "../dashboard/src/live/contracts/service.js";
import { diff, eventsProtocol, paths, proofHeader, type Delta, type ServerFrame } from "../dashboard/src/live/contracts/wire.js";
import { createHost, type Host, type HostOptions, type Timers } from "../src/dashboard/host/index.js";
import { applicationData } from "../src/paths.js";
import { disposable } from "./helpers.js";
import { temporaryHome } from "./temp-home.js";

// A clock that only moves when the test says so, with the timers it drives. set() moves
// the clock on the wall alone, as when somebody sets it. steady and the timers do not follow.
export function fakeTime(start = 1_700_000_000_000) {
  let now = 0;
  let last = 0;
  const waiting = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = {
    set(run, ms) {
      // Node would fire it after 1 ms, again and again.
      if (ms > 2_147_483_647) throw RangeError(`A timer cannot wait ${ms} ms`);
      waiting.set(++last, { at: now + ms, run });
      return last;
    },
    clear(handle) { waiting.delete(handle as number); }
  };
  return {
    clock: () => start + now,
    steady: () => now,
    timers,
    get pending() { return waiting.size; },
    set(ms: number) { start += ms; },
    // Moves both clocks and no timer, as when a timer fires late.
    jump(ms: number) { now += ms; },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...waiting].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        waiting.delete(due[0]);
        // A timer that fires late never turns the clock back.
        now = Math.max(now, due[1].at);
        due[1].run();
      }
      now = end;
    }
  };
}

// A broken host must fail a test, not hang it.
export function within<T>(promise: Promise<T>, what: string, ms = 5_000): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error(`Timed out waiting for ${what}`)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

export function stateDouble(clock: () => number) {
  let view: WorkspaceView = {
    id: "w", name: "Studio", version: 1, policyVersion: 1, mode: "live", now: clock(), frozen: false,
    machines: [], clients: [], agents: [], tasks: [], approvals: [], messages: [],
    omitted: { tasks: 0, messages: 0 }, routes: [], capabilities: {}
  };
  const listeners = new Set<(delta: Delta, view: WorkspaceView) => void>();
  const queries: unknown[] = [];
  let fanOuts = 0;
  const provider: StateProvider = {
    snapshot: () => ({ ...view, now: clock() }),
    history(query) {
      queries.push(query);
      return { entries: [], next: null };
    },
    invalidate() {},
    close() {},
    onDelta(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };
  return {
    provider, queries,
    get fanOuts() { return fanOuts; },
    get listeners() { return listeners.size; },
    get version() { return view.version; },
    // One commit: one new version and one delta to whoever listens.
    change(fields: Partial<WorkspaceView>) {
      const next = { ...view, ...fields, version: view.version + 1 };
      const delta = diff(view, next);
      view = next;
      fanOuts++;
      for (const listener of [...listeners]) listener(delta, view);
    }
  };
}

export function actionDouble(state: ReturnType<typeof stateDouble>) {
  const calls: unknown[] = [];
  const double: { calls: unknown[]; answer(input: unknown): Promise<Outcome>; provider: ActionProvider } = {
    calls,
    // Replace to script a refusal, a failure or silence.
    async answer() {
      state.change({ frozen: true });
      return { status: "confirmed", duplicate: false, version: state.version, summary: "Done." };
    },
    provider: {
      capabilities: () => ({}),
      submit(input) {
        calls.push(input);
        return double.answer(input);
      }
    }
  };
  return double;
}

const page = `<!doctype html><html><head><meta charset="UTF-8" />
<meta name="agentrelay-mode" content="preview" /><script type="module" src="/assets/app.js"></script>
</head><body><div id="root"></div></body></html>`;

// A built dashboard and one file beside it that must never be served, reachable from the
// built directory only through a link.
function build(root: string) {
  const assets = join(root, "dist");
  mkdirSync(join(assets, "assets"), { recursive: true });
  writeFileSync(join(assets, "index.html"), page);
  writeFileSync(join(assets, "assets", "app.js"), "console.log('app')");
  writeFileSync(join(assets, "assets", "app.css"), "body{margin:0}");
  writeFileSync(join(root, "outside.txt"), "outside the build");
  symlinkSync(join(root, "outside.txt"), join(assets, "leak.txt"));
  return assets;
}
// One for all tests of this process that only have it served. It goes when the process ends.
let served: string | undefined;

// A built dashboard and a private state directory.
// asHome: where a program looks that gets root as its home directory.
// shared: takes the dashboard that nobody may change, which saves seven files.
export function place(t: Pick<TestContext, "after">, asHome = false, shared = false) {
  const root = disposable(t);
  const assets = shared ? served ??= build(temporaryHome()) : build(root);
  const stateDirectory = asHome ? join(applicationData("darwin", {}, root), "ar3") : join(root, "state");
  mkdirSync(stateDirectory, { mode: 0o700, recursive: asHome });
  return { root, assets, stateDirectory };
}

export async function start(t: TestContext, options: Partial<HostOptions> = {}) {
  const time = fakeTime();
  const where = place(t);
  const state = stateDouble(time.clock);
  const actions = actionDouble(state);
  const host = await createHost({
    state: state.provider, actions: actions.provider, clock: time.clock, steady: time.steady, timers: time.timers,
    assets: where.assets, stateDirectory: where.stateDirectory, ...options
  });
  t.after(async () => {
    const stopped = host.stop();
    // Whatever a test left open is cut off at the end of the grace period.
    time.advance(60_000);
    await within(stopped, "the host to stop");
  });
  return { host, time, state, actions, ...where };
}

export type Reply = { status: number; headers: IncomingHttpHeaders; text: string; json: () => any };
type Call = { method?: string; headers?: Record<string, string>; body?: string | Buffer };

// One request on its own connection, with exactly the headers given.
export function call(host: Host, path: string, options: Call = {}): Promise<Reply> {
  return within(new Promise((resolve, reject) => {
    const req = request({
      host: "127.0.0.1", port: host.port, path, method: options.method ?? "GET", agent: false,
      headers: { host: `127.0.0.1:${host.port}`, ...options.headers }
    }, res => {
      const chunks: Buffer[] = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString();
        resolve({ status: res.statusCode!, headers: res.headers, text, json: () => JSON.parse(text) });
      });
    });
    req.on("error", reject);
    req.end(options.body);
  }), `${options.method ?? "GET"} ${path.slice(0, 40)}`);
}

// For requests no well-behaved client would send. Returns the status line,
// or everything that came first.
export function raw(host: Host, text: string, all = false): Promise<string> {
  return within(new Promise((resolve, reject) => {
    const socket = connect(host.port, "127.0.0.1", () => socket.write(text));
    socket.once("data", chunk => {
      socket.destroy();
      resolve(all ? String(chunk) : String(chunk).split("\r\n")[0]!);
    });
    socket.on("error", reject);
  }), "a raw reply");
}

export const json = (body: unknown, headers: Record<string, string>, method = "POST"): Call =>
  ({ method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
export const tokenOf = (link: string) => link.split("#launch=")[1]!;

// What the browser does with the launch link.
export async function signIn(host: Host) {
  const reply = await call(host, paths.session, json({ token: tokenOf(host.launch()) }, { origin: host.origin }));
  assert.equal(reply.status, 200);
  const { proof, expires } = reply.json() as { proof: string; expires: number };
  return {
    proof, expires,
    // A same-origin write, read and upgrade, as a browser sends them.
    write: { origin: host.origin, [proofHeader]: proof },
    read: { "sec-fetch-site": "same-origin", [proofHeader]: proof },
    upgrade: { origin: host.origin, "sec-websocket-protocol": `${eventsProtocol}, ${proof}` }
  };
}

export type Tab = {
  socket: WebSocket;
  frames: ServerFrame[];
  // How the socket closed.
  end(): Promise<{ code: number; reason: string }>;
  // The next frame not yet read. Rejects when the socket closes first.
  next(): Promise<ServerFrame>;
};

// Resolves to the refusal status when the upgrade is not accepted.
export function openTab(host: Host, headers: Record<string, string>, path: string = paths.events): Promise<Tab | number> {
  return new Promise((resolve, reject) => {
    // ws only accepts an echoed protocol that it was given as an option.
    const { "sec-websocket-protocol": offered, ...rest } = headers;
    const socket = new WebSocket(`ws://127.0.0.1:${host.port}${path}`, offered?.split(", ") ?? [], { headers: rest });
    const frames: ServerFrame[] = [];
    let read = 0;
    let wake = () => {};
    let over = false;
    socket.on("message", data => {
      frames.push(JSON.parse(data.toString()));
      wake();
    });
    const closed = new Promise<{ code: number; reason: string }>(done => socket.on("close", (code, reason) => {
      over = true;
      done({ code, reason: reason.toString() });
      wake();
    }));
    socket.on("unexpected-response", (_req, res) => {
      res.resume();
      resolve(res.statusCode!);
    });
    socket.on("error", error => { if (socket.readyState === WebSocket.CONNECTING) reject(error); });
    socket.on("open", () => resolve({
      socket, frames,
      end: () => within(closed, "the socket to close"),
      next: () => within((async () => {
        while (frames.length <= read) {
          if (over) throw Error("The socket closed before another frame arrived");
          await new Promise<void>(done => { wake = done; });
        }
        return frames[read++]!;
      })(), "the next frame")
    }));
  });
}

export async function tab(host: Host, session: { upgrade: Record<string, string> }): Promise<Tab> {
  const opened = await openTab(host, session.upgrade);
  assert.equal(typeof opened, "object", `upgrade refused with ${opened}`);
  return opened as Tab;
}

// A request whose last byte waits until finish() sends it.
export function parked(host: Host, path: string, call: Call) {
  const body = String(call.body);
  let finish = () => {};
  const reply = within(new Promise<{ status: number; body: any }>((resolve, reject) => {
    const req = request({
      host: "127.0.0.1", port: host.port, path, method: "POST", agent: false,
      headers: { ...call.headers, host: `127.0.0.1:${host.port}`, "content-length": String(Buffer.byteLength(body)) }
    }, res => {
      let text = "";
      res.on("data", chunk => { text += chunk; });
      res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(text) }));
    });
    req.on("error", reject);
    req.write(body.slice(0, -1));
    finish = () => req.end(body.slice(-1));
  }), "a parked reply");
  return { reply, finish: () => finish() };
}

// Lets queued socket work run without waiting on a real timer.
export const turn = () => new Promise<void>(done => setImmediate(done));

// For effects that follow a socket closing on the other side.
export async function until(done: () => boolean) {
  for (let waited = 0; waited < 400 && !done(); waited++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(done(), "the expected state was never reached");
}

// Opens a tab as soon as the host has room for one.
export async function tabWhenFree(host: Host, session: { upgrade: Record<string, string> }): Promise<Tab> {
  for (;;) {
    const opened = await openTab(host, session.upgrade);
    if (typeof opened !== "number") return opened;
    assert.equal(opened, 503);
    await turn();
  }
}
