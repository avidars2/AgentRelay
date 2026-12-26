// What the tests of the sign-in share: the real door of the host, the real state and proofs,
// and a line that a test can hold or break. The page is written here from the design.
import "./no-store.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { TestContext } from "node:test";
import type { Outcome, Tier } from "../dashboard/src/contracts.js";
import type { ActionOrigin } from "../dashboard/src/live/contracts/service.js";
import type { Facts } from "../dashboard/src/shared/remote-role.js";
import { stricterSent } from "../dashboard/src/shared/remote-view.js";
import { parseIntent } from "../src/dashboard/actions/schema.js";
import { createAccess, type DoorOptions, type RelayDoor } from "../src/dashboard/host/access.js";
import { defaults } from "../src/dashboard/host/index.js";
import type { Session } from "../src/dashboard/host/sessions.js";
import { createBrowsers, type BrowsersOptions, type Page } from "../src/dashboard/remote/browsers.js";
import type { Line } from "../src/dashboard/remote/wrapper.js";
import { actionDouble, stateDouble } from "./ar4-host-support.js";
import { device, id, keyOf, minute, ready, type World } from "./ar11-remote-kit.js";

export const right = "seven quiet herons at noon", wrong = "seven quiet herons at dusk";
export const [phoneId, laptopId] = [id(1), id(2)];
export const day = 24 * 60 * minute;
export const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest();
export const turn = () => new Promise<void>(go => { setImmediate(go); });
const policy = { policyVersion: 1 };
let operations = 0;
export const action = (body: object) => JSON.stringify({ operationId: `relay:${++operations}`, expectedVersion: 1, ...policy, ...body });
export const thaw = () => action({ kind: "freeze", enabled: false });
export const freeze = () => action({ kind: "freeze", enabled: true });

// The working session of a builder as it is now, also one that has ended.
export type Working = { expires: number; tier: Tier };
// What the rule is told in the tests of the sign-in and of the proofs: these builders, and tasks
// in version 1 without an owner in which nothing is hidden. The stored facts have a test file of their own.
export const factsFrom = (clock: () => number, working: ReadonlyMap<string, Working> = new Map()) => (): Facts => ({
  now: clock(), endOf: agent => working.get(agent)?.expires ?? null,
  agentOf(agent) { const held = working.get(agent); return held ? { role: "builder", tier: held.tier } : null; },
  stoppedOf: () => null, limitOf: () => null, taskOf: () => ({ version: 1, owner: null, hidden: false, work: "edit" }), primaryOf: () => null, readersShown: () => false,
  elsewhere: () => "yes", wakeOf: () => null, numberOf: () => null, restarts: () => undefined
});

export type Frame = { type: string; [field: string]: any };
export type Tab = Awaited<ReturnType<typeof signInKit>>["tab"] extends (...given: any[]) => infer T ? T : never;
export type Kit = Awaited<ReturnType<typeof signInKit>>;

// Browser 1 has a passkey and browser 2 the password. Both proved themselves just now.
export async function signInKit(t: TestContext, options: { count?: number; doorHas?: (door: RelayDoor) => RelayDoor; more?: Partial<BrowsersOptions>; key?: (number: number) => string } = {}) {
  const phone = device();
  const of = await ready(t, options.count ?? 2, true, { password: right, tries: 0, ...options.key && { key: options.key }, passkeyOf: number => number === 1 ? phone.row() : device().row() });
  // Timers follow the steady clock, as those of Node do.
  const waiting = new Map<number, { run: () => void; due: number }>();
  let last = 0;
  const timers = {
    set(run: () => void, ms: number) {
      assert.ok(ms <= 2_147_483_647, `A timer cannot wait ${ms} ms`);
      waiting.set(++last, { run, due: of.steady.now + ms });
      return last;
    },
    clear(handle: unknown) { waiting.delete(handle as number); }
  };
  const move = (ms: number) => { of.clock.now += ms; of.steady.now += ms; };
  function pass(ms: number) {
    const end = of.steady.now + ms;
    for (;;) {
      const next = [...waiting].filter(([, item]) => item.due <= end).sort((a, b) => a[1].due - b[1].due)[0];
      if (!next) break;
      waiting.delete(next[0]);
      move(Math.max(0, next[1].due - of.steady.now));
      next[1].run();
    }
    move(end - of.steady.now);
  }
  const times = { clock: () => of.clock.now, steady: () => of.steady.now };
  const view = stateDouble(times.clock);
  const acts = actionDouble(view), origins: ActionOrigin[] = [];
  const { submit } = acts.provider;
  acts.provider.submit = (input, origin): Promise<Outcome> => { origins.push(origin); return submit(input, origin); };
  const working = new Map<string, Working>([["builder", { expires: of.clock.now + 60 * minute, tier: "B" }]]);
  const revokes: Parameters<BrowsersOptions["revokeAll"]>[0][] = [];
  const begun: Session[] = [], ended: Session[] = [];
  let door!: RelayDoor, asked!: DoorOptions, access!: ReturnType<typeof createAccess>, browsers!: ReturnType<typeof createBrowsers>;
  // Everything of one run of the service that is not stored.
  function build() {
    // Here the allowance for free actions never runs out. See ar11-door-limit.test.ts.
    const free = { browser: { atOnce: 1e6, everyMs: 1 }, together: { atOnce: 1e6, everyMs: 1 } };
    access = createAccess({ free, state: view.provider, actions: acts.provider, ...times, timers, bounds: defaults });
    browsers = createBrowsers({
      state: of.state, read: parseIntent, facts: factsFrom(times.clock, working), policy: () => 1, ...times, timers, shown: { sent: stricterSent, onChange() {} }, revokeAll: asked => { revokes.push(asked); },
      takeDoor(options_: DoorOptions) {
        asked = options_;
        const real = access.relay(options_);
        door = { ...real,
          begin(wanted) { const session = real.begin(wanted); if (session) begun.push(session); return session; },
          end(session) { ended.push(session); real.end(session); } };
        return options.doorHas?.(door) ?? door;
      }, ...options.more
    });
    of.onLost = browsers.lost;
    of.onProven = browsers.proven;
  }
  build();
  // The next start after a crash. The steady clock begins anew, and no timer is left.
  async function restart() {
    of.abandon();
    waiting.clear();
    of.failing.clear();
    Object.assign(of.steps, { count: 0, crashAt: Infinity });
    of.steady.now = 5;
    of.open();
    build();
    const result = await of.state.start();
    await of.idle();
    return result;
  }

  let lines = 0;
  // stuck: a goodbye stays behind a full window, so the line does not end by itself.
  function tab(number = 1, how: { stuck?: boolean; key?: Uint8Array; handshake?: Uint8Array; browser?: string;
    // From before the arrival on: send() throws, goodbye() throws, cut() throws, firstView() throws, and what waits.
    breaks?: boolean; noBye?: boolean; uncut?: boolean; noView?: boolean; waiting?: number } = {}) {
    const handshake = how.handshake ?? sha256("line " + ++lines);
    const made = {
      frames: [] as Frame[], ends: [] as string[], handshake, browser: id(number), stuck: how.stuck === true, waiting: how.waiting ?? 0, breaks: how.breaks === true,
      // Texts that came after the end.
      late: 0,
      page: null as Page | null, open: true, start: null as (() => void) | null,
      over() {
        if (!made.open) return;
        made.open = false;
        made.page?.closed();
      },
      // As the channel does it: early() before the first view, and what passed goes on.
      send(frame: object | string) {
        const text = typeof frame === "string" ? frame : JSON.stringify(frame);
        if (!made.open || made.ends.length) return;
        if (!made.viewed && !made.page!.early(text)) { made.ends.push("early"); return made.over(); }
        made.page!.onText(text);
      },
      viewed: false,
      // Before the first view the channel takes the beats, so this is one from after it.
      beat() { made.page!.onText('{"type":"beat"}'); },
      view() { made.viewed = true; made.start!(); },
      types: () => made.frames.map(({ type }) => type),
      last: (type: string) => made.frames.findLast(frame => frame.type === type)
    };
    const line: Line = {
      get waiting() { return made.waiting; },
      send(text) {
        if (made.breaks) throw Error("SECRET broken line");
        if (!made.open || made.ends.length) made.late++;
        assert.deepEqual([made.open, made.ends], [true, []], "sent after the end");
        made.frames.push(JSON.parse(text) as Frame);
      },
      goodbye(reason) { made.ends.push(reason); if (made.breaks || how.noBye) throw Error("broken"); if (!made.stuck) made.over(); },
      finish() { made.ends.push("finish"); if (!made.stuck) made.over(); },
      cut() { made.ends.push("cut"); if (how.uncut) throw Error("SECRET cut"); made.over(); },
      firstView(start) { if (how.noView) throw Error("SECRET view"); made.start = start; }
    };
    made.page = browsers.arrived(line, { browser: how.browser ?? id(number), key: how.key ?? Buffer.from(keyOf(number), "hex"), handshake });
    // The owner of a line that ended in there tells it now.
    if (!made.open) made.page?.closed();
    return Object.assign(made, { line });
  }
  type Made = ReturnType<typeof tab>;

  // What the page does with an answer to prove_begin. The challenge is computed as the page does it.
  function answer(on: Made, body: string | null, text = right): Frame {
    const asked = on.last("prove_with");
    assert.ok(asked);
    if (on.browser !== phoneId) return { type: "prove", ref: asked.ref, password: text };
    const expires = Buffer.alloc(8);
    expires.writeBigUInt64BE(BigInt(asked.expires));
    const challenge = sha256(Buffer.concat([Buffer.from("AgentRelay proof 1\0"), on.handshake, Buffer.from(on.browser, "hex"), Buffer.from(asked.nonce, "base64url"),
      expires, Buffer.from([body === null ? 1 : 2]), body === null ? Buffer.alloc(32) : sha256(body)]));
    return { type: "prove", ref: asked.ref, passkey: phone.get({ challenge }) };
  }
  const ask = (on: Made, body: string | null = null) =>
    on.send(body === null ? { type: "prove_begin", purpose: "sign_in" } : { type: "prove_begin", purpose: "action", body });
  // The whole way: ask, touch or type, and wait for what comes of it.
  async function prove(on: Made, body: string | null = null, text = right) {
    ask(on, body);
    const before = on.frames.length;
    on.send(answer(on, body, text));
    for (let i = 0; i < 20 && on.frames.length === before && on.open; i++) await turn();
    await turn();
    return on.frames.slice(before);
  }
  const row = (number: number) => of.state.browser(id(number))!;
  // Whether the host has a running session for this browser. It gives none for an id in use.
  const running = (number: number) => {
    const made = door.begin({ id: id(number), expires: of.clock.now + 1_000 });
    if (!made) return true;
    begun.pop();
    door.end(made);
    ended.pop();
    return false;
  };
  return { of, phone, get browsers() { return browsers; }, get access() { return access; }, restart, get door() { return door; }, get asked() { return asked; }, view, acts, origins, working, revokes, begun, ended,
    waiting, move, pass, tab, ask, answer, prove, row, running };
}
export const lockAll = async ({ of }: { of: World }) => { for (const { id } of of.state.browsers()) of.state.signOut(id); };
