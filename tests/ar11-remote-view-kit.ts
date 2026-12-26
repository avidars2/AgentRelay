// What the tests of a remote browser before the assembled service share (#50): two doors to it, a
// page at a door, and made-up secrets and paths to look for.
import "./no-store.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import type { WorkspaceView } from "../dashboard/src/contracts.js";
import { applyDelta, type ReplyFrame, type ServerFrame } from "../dashboard/src/live/contracts/wire.js";
import { factsOfView } from "../dashboard/src/shared/remote-role.js";
import { stricterSent } from "../dashboard/src/shared/remote-view.js";
import { parseIntent } from "../src/dashboard/actions/schema.js";
import { createAccess, type DoorOptions } from "../src/dashboard/host/access.js";
import { defaults } from "../src/dashboard/host/index.js";
import type { Proof } from "../src/dashboard/host/requests.js";
import type { Session } from "../src/dashboard/host/sessions.js";
import { challengeOf, createProofs, type ProofChannel } from "../src/dashboard/remote/proofs.js";
import { createRoleFacts } from "../src/dashboard/remote/role.js";
import { hour } from "./ar4-assembly-fixture.js";
import { turn } from "./ar4-host-support.js";
import { device, id, ready } from "./ar11-remote-kit.js";
import type { Service } from "./ar12-text-kit.js";

export const slow = { timeout: 180_000 };
export const general = "This action is not allowed from here. This attempt did nothing.";
export const refusal = (message = general) => ({ status: 403, body: { status: "denied", code: "forbidden", message } });
// The shapes of the test for redact(), in ar4-messages-history.test.ts. All are made up.
export const letters = "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcd";
export const samples = [
  `sk-${letters}`, `rk-${letters}`, `ghp_${letters}`, `github_pat_${letters}`, `xoxb-${letters}`,
  `AKIA${"ABCDEFGHIJKLMNOP"}`, `ASIA${"ABCDEFGHIJKLMNOP"}`, `AIza${letters.slice(0, 35)}`, `Bearer ${letters}`,
  `eyJ${letters.slice(0, 12)}.${letters.slice(0, 12)}.${letters.slice(0, 12)}`,
  "pass" + `word = "${letters}"`, "api_" + `key: '${letters}'`,
  `-----BEGIN ${"RSA PRIVATE"} KEY-----\n${letters}\n-----END ${"RSA PRIVATE"} KEY-----`
];
export const secret = samples[2]!, hiddenName = secret.slice(0, 30), hiddenKey = "sk-" + letters.toLowerCase().slice(0, 24);
// The beginning that all three share with nothing else.
export const traces = [secret.slice(0, 10), hiddenKey.slice(0, 10)];
export const home = "/Volumes/marked-home/of-somebody";

type Frame = ServerFrame | ReplyFrame;
// A page at a door. raw is every text that left, as the relay's side would carry it.
export function follow(door: { open: ReturnType<ReturnType<typeof createAccess>["relay"]>["open"] }, session: Session, begin = true) {
  const raw: string[] = [], frames: Frame[] = [], ended: string[] = [];
  let view: WorkspaceView | null = null, gaps = 0, number = 0;
  const line = door.open({ waiting: 0, close(why) { ended.push(why); }, cut() { ended.push("cut"); }, send(text) {
    raw.push(text);
    const frame = JSON.parse(text) as Frame;
    frames.push(frame);
    if (frame.type === "snapshot") ({ view } = frame);
    if (frame.type === "delta") {
      const next: WorkspaceView | null = view && applyDelta(view, frame.delta, frame.now);
      if (next) view = next; else gaps++;
    }
  } }, session)!;
  assert.ok(line);
  if (begin) line.start();
  async function ask(frame: object) {
    line.receive(JSON.stringify({ ...frame, id: ++number }));
    const mine = () => frames.find(item => item.type === "reply" && item.id === number) as ReplyFrame | undefined;
    for (let i = 0; i < 50 && !mine(); i++) await turn();
    const { status, body } = mine()!;
    return { status, body };
  }
  return { raw, frames, ended, line, get view() { return view!; }, get gaps() { return gaps; },
    act: (body: string) => ask({ type: "intent", body }), history: (query: string) => ask({ type: "history", query }) };
}

// Two doors before the assembled service, the one of the page at this computer and the one of a
// browser that has a passkey, wired as browsers.ts wires them.
export async function doors(t: TestContext, f: Service, more: Partial<DoorOptions> = {}) {
  const phone = device(), of = await ready(t, 1, true, { passkeyOf: () => phone.row() });
  Object.defineProperty(of.clock, "now", { get: f.time.clock });
  Object.defineProperty(of.steady, "now", { get: f.time.steady });
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  const { clock } = f.app.sessions, page = () => factsOfView(f.view(), clock());
  const role = createRoleFacts({ db, clock, view: f.view, shown: { sent: more.sent ?? stricterSent }, trusted: machine => f.machine(machine)?.host === true, frozenAt: machine => f.machine(machine)?.host ? false : null,
    wakeOf: agent => page().wakeOf(agent), numberOf: name => page().numberOf(name), restarts: () => page().restarts() });
  const proofs = createProofs({ state: of.state, read: parseIntent, ...role, clock: f.time.clock, steady: f.time.steady });
  // Here the allowance for free actions never runs out. See ar11-door-limit.test.ts.
  const free = { browser: { atOnce: 1e6, everyMs: 1 }, together: { atOnce: 1e6, everyMs: 1 } };
  const access = createAccess({ free, state: f.app.state, actions: f.app.actions, clock: f.time.clock, steady: f.time.steady, timers: f.time.timers,
    bounds: { ...defaults, queueBytes: 1e9, maxHistory: 1e6 } });
  t.after(() => access.stop());
  const local = access.local(() => true);
  const door = access.relay({ mayAct: proofs.allows, why: proofs.why, sent: stricterSent, history: true, ...more });
  const session = door.begin({ id: id(1), expires: f.time.clock() + 30 * 24 * hour })!;
  const home = access.exchange(access.mint())!.session;
  let operations = 0;
  const text = (body: { kind: string; [field: string]: unknown }) => {
    const { version, policyVersion } = f.view();
    const bare = ["message", "create", "correct", "cancel", "handoff", "deliver", "device", "verify", "resolve"].includes(body.kind);
    return JSON.stringify({ operationId: `relay:v${++operations}`, expectedVersion: version, ...!bare && { policyVersion }, ...body });
  };
  const tab: ProofChannel = { browser: id(1), handshake: createHash("sha256").update("line").digest(), session, isOpen: () => true };
  const begin = (body: string, on = tab) => proofs.begin(on, { type: "prove_begin", purpose: "action", body });
  const touch = (begun: ReturnType<typeof begin>, body: string, spoil = false) => {
    assert.ok(begun.ok);
    const { ref, nonce, expires } = begun.send;
    const challenge = challengeOf({ binding: tab.handshake, browser: tab.browser, nonce: Buffer.from(nonce, "base64url"), expires, purpose: "action", action: spoil ? body + " " : body });
    return proofs.prove(tab, { type: "prove", ref, passkey: phone.get({ challenge }) });
  };
  const proven = async (body: string) => {
    const result = await touch(begin(body), body);
    assert.ok(result.ok && result.purpose === "action");
    return result;
  };
  const act = (action: object, given: Proof | null) => door.submit(session, { value: action }, () => {}, given);
  return { of, access, local, door, session, home, proofs, role, clock, text, tab, begin, touch, proven, act };
}
// Nothing of a secret, and no path.
export const clean = (texts: readonly string[], what: string) => {
  for (const text of texts) for (const trace of [...traces, home, "of-somebody", "marked-home"]) assert.ok(!text.includes(trace), `${what}: ${trace} in ${text.slice(Math.max(0, text.indexOf(trace) - 200), text.indexOf(trace) + 60)}`);
};
