// The assembled service with remote access joined, for tests: the real state, enrolments, sign-in,
// link and page at the machine. The relay is in memory, the credential store a stand-in and the
// phone is written here from the design. Loopback only, and no program starts.
import "./no-client.js";
import "./no-store.js";
import "./quick-store.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import type { RemoteAccess, RemoteAnswer, RemoteAsk, RemoteDo } from "../dashboard/src/live/contracts/remote.js";
import { assemble, type Assembly, type AssemblyOptions } from "../src/dashboard/assembly.js";
import type { JoinEvent, JoinSeams } from "../src/dashboard/remote/index.js";
import { memoryCredentials } from "./ar4-devices-kit.js";
import { call, fakeTime, json, place, signIn } from "./ar4-host-support.js";
import { createDial, exchangeKey, openPage, publicOf, turn, type Browser, type Link } from "./ar11-link-kit.js";
import { device, type Device } from "./ar11-remote-kit.js";
import { hkdf, readLink } from "./ar11-remote-enrol-kit.js";
import { made } from "./ar11-relay-kit.js";

export { turn };
export const addresses = { page: "https://agents.example.com", relayAddress: "wss://agents.example.com", way: "alone" } as const;
export const second = 1_000;
// Beside the service, for what a test does to its files.
export const openDatabase = (stateDirectory: string) => new DatabaseSync(join(stateDirectory, "tasks.sqlite"));
const sha256 = (...data: (Uint8Array | string)[]) => data.reduce((hash, part) => hash.update(part), createHash("sha256")).digest();
export type Frame = { type: string; [field: string]: any };

// What a phone that is enrolled keeps.
// user: what the service named it at its enrolment. Its passkey says that each time.
export type Phone = Browser & { passkey: Device; id: string; user: string };
export type Line = ReturnType<typeof over>;
let operations = 0;
export const action = (body: object) => JSON.stringify({ operationId: `relay:join-${++operations}`, expectedVersion: 1, policyVersion: 1, ...body });

// A page of a phone on a link of the relay.
function over(link: Link, n: number, phone: Phone) {
  const page = openPage(link, n, phone);
  const frames = () => { page.read(); return page.texts.map(text => JSON.parse(text) as Frame); };
  const last = (type: string) => frames().findLast(frame => frame.type === type);
  function challenge(asked: Frame, purpose: 1 | 2 | 3 | 4, body: string | null) {
    const expires = Buffer.alloc(8);
    expires.writeBigUInt64BE(BigInt(asked.expires));
    return sha256("AgentRelay proof 1\0", page.hash, Buffer.from(phone.id, "hex"), Buffer.from(asked.nonce, "base64url"), expires, Buffer.of(purpose), body === null ? Buffer.alloc(32) : sha256(body));
  }
  const it = {
    n, page, phone, frames, last, challenge, say: page.say,
    get over() { return page.over; },
    get admitted() { return page.admitted; },
    types: () => frames().map(({ type, reason }) => reason ? `${type} ${reason}` : type),
    bye: () => last("bye")?.reason as string | undefined,
    enter() { page.first(); page.third(); return it; },
    // The whole way of a proof: ask, touch, and wait for what comes of it. Null: for the sign-in.
    async prove(body: string | null) {
      page.say(body === null ? { type: "prove_begin", purpose: "sign_in" } : { type: "prove_begin", purpose: "action", body });
      const asked = last("prove_with");
      assert.ok(asked, it.types().join());
      const before = frames().length;
      page.say({ type: "prove", ref: asked.ref, passkey: phone.passkey.get({ challenge: challenge(asked, body === null ? 1 : 2, body), user: phone.user }) });
      for (let i = 0; i < 50 && !frames().slice(before).some(({ type }) => type === (body === null ? "proved" : "outcome")); i++) await turn();
      return frames().slice(before);
    },
    async covered(value: string, body: string, policyVersion: number) {
      const ref = `c${++operations}`;
      page.say({ type: "covered", ref, value, policyVersion, body });
      for (let i = 0; i < 50 && !frames().some(frame => frame.ref === ref); i++) await turn();
      return frames().find(frame => frame.ref === ref)!;
    },
    async revoke(more: { freeze?: boolean; epoch: number }) {
      const request = sha256(`request ${++operations}`).toString("hex").slice(0, 32);
      page.say({ type: "revoke_all", request, freeze: false, ...more });
      for (let i = 0; i < 50 && !last("revoke_result") && !page.over; i++) await turn();
      return last("revoke_result");
    }
  };
  return it;
}

export async function joinedKit(t: TestContext, more: { seams?: JoinSeams; options?: Partial<AssemblyOptions>; entries?: [string, string][] } = {}) {
  const removals: (() => unknown)[] = [];
  const where = place({ after: remove => { removals.push(remove as () => unknown); } }, false, true);
  const time = fakeTime(), vault = memoryCredentials(Object.fromEntries(more.entries ?? [])), relay = createDial(), log: JoinEvent[] = [];
  const calls: string[] = [];
  const watched = Object.fromEntries((["get", "set", "delete"] as const).map(what => [what, (name: string, secret: string) => {
    calls.push(`${what} ${name.split(".").slice(0, 2).join(".")}`);
    return (vault.store[what] as (name: string, secret: string) => Promise<unknown>)(name, secret);
  }]));
  const setup: AssemblyOptions = { stateDirectory: where.stateDirectory, assets: where.assets, name: "Studio", machine: { name: "Studio desk", platform: "macOS" },
    clock: time.clock, timers: time.timers, remoteAccess: { credentials: { ...vault.store, ...watched }, log: event => { log.push(event); } }, ...more.options };
  let app!: Assembly, session!: Awaited<ReturnType<typeof signIn>>, running = false;
  let link: Link | null = null, numbers = 0, begun: { enrolment: string } | null = null;
  // The permit can be neither emptied nor deleted while failing is true.
  const files = { failing: false };
  const failing = (name: "openSync" | "unlinkSync") => (...given: unknown[]) => {
    if (files.failing) throw Error("Simulated failure of the disk");
    return (fs[name] as (...given: unknown[]) => unknown)(...given);
  };
  const seams: JoinSeams = { dial: relay.dial, random: () => 0, files: { ...fs, openSync: failing("openSync"), unlinkSync: failing("unlinkSync") } as never, ...more.seams };
  async function start() {
    app = await assemble(setup, { remote: seams });
    running = true;
    await app.remoteAccess?.back;
    await turn();
    session = await signIn(app);
  }
  // Time passes until it is over. The relay goes on talking.
  async function stop() {
    if (!running) return;
    running = false;
    let done = false;
    const stopped = app.stop().finally(() => { done = true; });
    for (let i = 0; i < 400 && !done; i++) {
      await turn();
      if (i % 20 === 19) time.advance(second);
    }
    assert.ok(done, "the service stopped");
    await stopped;
  }
  t.after(async () => {
    try { await stop(); } finally { for (const remove of removals) await remove(); }
  });
  await start();

  async function ask<K extends RemoteDo>(body: RemoteAsk<K>): Promise<RemoteAnswer<K>> {
    const reply = await call(app, paths.remote, json(body, session.write));
    assert.equal(reply.status, 200, reply.text);
    return (reply.json() as { answer: RemoteAnswer<K> }).answer;
  }
  async function read(): Promise<RemoteAccess> {
    const reply = await call(app, paths.remote, { headers: session.read });
    assert.equal(reply.status, 200, reply.text);
    return reply.json() as RemoteAccess;
  }
  async function local(body: object) {
    const reply = await call(app, paths.intents, json({ operationId: `op-${++operations}`, expectedVersion: app.state.snapshot().version, policyVersion: app.state.snapshot().policyVersion, ...body }, session.write));
    assert.equal(reply.status, 200, reply.text);
    return reply.json() as { status: string; summary?: string };
  }
  // The relay takes the last try.
  function accept(held = false) {
    link = relay.accept(held);
    numbers = 0;
    const mine = link;
    mine.carrier.finish = () => {
      mine.at.finished = true;
      setImmediate(() => mine.closed(1000));
    };
    return link;
  }
  // The relay is heard while time passes, and the pages that are given answer.
  async function pass(ms: number, pages: Line[] = []) {
    for (let left = ms; left > 0; left -= 5 * second) {
      time.advance(Math.min(5 * second, left));
      if (link && !link.at.isCut && !link.at.finished) link.give({ kind: "beat" });
      for (const { page } of pages) if (!page.over) page.report();
      await turn();
    }
    await turn();
  }
  async function on() {
    assert.deepEqual(await ask({ do: "set_up", addresses }), { ok: true });
    assert.deepEqual(await ask({ do: "on" }), { ok: true });
    return accept();
  }
  // Through the dialog at the machine and the handshake of a link.
  async function beginEnrolment(name: string, replaces: string | null = null) {
    const begun = await ask({ do: "enrol", replaces });
    assert.ok(begun.ok, JSON.stringify(begun));
    const read = readLink(begun.link), key = exchangeKey(made(`joined ${name}`));
    const phone: Phone = { name, knock: hkdf(read.secret, "enrol knock"), digest: read.digest, psk: Buffer.from(read.psk), key, passkey: device(), id: "", user: "",
      at: { workspace: Buffer.from(read.workspace), service: Buffer.from(read.service) }, entry: { purpose: "browser", digest: read.digest, key: publicOf(key), browser: name } };
    const line = over(link!, ++numbers, phone).enter();
    return { ...begun, read, phone, line };
  }
  // confirming: takes the last step over, and then nobody waits for it here.
  async function enrol(name: string, replaces: string | null = null, confirming?: (confirm: () => Promise<unknown>) => void, method: "passkey" | "password" = "passkey"): Promise<Phone> {
    const { enrolment, read, phone, line } = await beginEnrolment(name, replaces);
    begun = { enrolment };
    const ready = line.last("enrol_ready");
    assert.ok(ready, line.types().join());
    phone.id = ready.id;
    if (method === "password") line.say({ type: "enrol_key", method, name });
    else line.say({ type: "enrol_key", method, name, passkey: phone.passkey.create({ challenge: line.challenge(ready, 3, null) }) });
    if (method === "passkey") line.say({ type: "enrol_proof", passkey: phone.passkey.get({ challenge: line.challenge(line.last("enrol_check")!, 4, null), user: ready.user }) });
    const knock = Buffer.from(line.last("enrol_wait")!.knock, "base64url");
    const groups = sha256("AgentRelay fingerprint 1\0", read.service, publicOf(phone.key), method === "passkey" ? Buffer.from(phone.passkey.key, "base64url") : "").toString("hex").slice(0, 20).match(/.{4}/g)!;
    const confirm = () => ask({ do: "enrol_confirm", enrolment, typed: groups.slice(3).join("-"), name });
    if (confirming) {
      confirming(confirm);
      return phone;
    }
    const answer = await confirm();
    assert.deepEqual(answer, { ok: true, browser: phone.id });
    assert.equal(line.types().at(-1), "enrol_done");
    const { psk: _, ...rest } = phone;
    return { ...rest, user: ready.user as string, knock, digest: sha256(knock) };
  }
  const open = (phone: Phone) => over(link!, ++numbers, phone);
  const enter = (phone: Phone) => open(phone).enter();
  // Up to the first view.
  async function visit(phone: Phone) {
    const line = enter(phone);
    for (let i = 0; i < 50 && !line.last("snapshot"); i++) await turn();
    assert.ok(line.last("snapshot"), line.types().join());
    return line;
  }
  // The digests that the relay was given last, by the first eight characters.
  const listed = (at = link!) => {
    const last = at.sent.findLast(item => item.kind === "knocks");
    return last && "entries" in last ? last.entries.map(({ digest, purpose }) => `${purpose} ${Buffer.from(digest).toString("hex").slice(0, 8)}`) : null;
  };
  const named = (phone: Phone) => `browser ${phone.digest.toString("hex").slice(0, 8)}`;
  return { ...where, stateDirectory: setup.stateDirectory, files, time, vault, relay, log, calls, setup, seams, start, stop, ask, read, local, accept, pass, on, beginEnrolment, enrol, open, enter, visit, listed, named,
    get app() { return app; }, get link() { return link!; }, get session() { return session; }, get numbers() { return numbers; }, get begun() { return begun; } };
}
export type JoinedKit = Awaited<ReturnType<typeof joinedKit>>;
