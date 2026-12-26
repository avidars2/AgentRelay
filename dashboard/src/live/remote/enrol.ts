// The enrolment of this browser, without screens. It takes the one-time link, connects through the
// relay, makes this browser's key and its passkey, and shows the fingerprint that the operator
// compares at the machine. docs/ar11/channel.md has the handshake. It has one connection and never
// takes a second one: every end but a sealed "enrol_done" is a failure and leaves nothing behind.
import { earlyTexts, handshakeMs, subprotocols } from "../contracts/channel.js";
import type { Clocks, Timers } from "../contracts/ends.js";
import { openEnrolEnd, type EnrolEnd } from "./channel.js";
import {
  challengeOf, deriveFrom, fingerprintOf, nameFrom, readLink, takeFromAddress, textOf, type BadLink, type Bytes, type EnrolLink, type Question
} from "./enrol-link.js";
import { tryStorage, writeRecord, type EnrolledRecord } from "./enrol-store.js";
import { bytesOf, readRecord, type BrowserRecord, type Found } from "./keys.js";
import { readPlace, type Place } from "./source.js";

export const enrolTiming = {
  // From the call to the open WebSocket.
  openMs: handshakeMs,
  // A new link can take four seconds to open, and the relay refuses its knock until then. So a refused one is
  // tried again each againMs, and never later than refusedMs after the first refusal. That is six times at most.
  againMs: 1_000,
  refusedMs: 6_000,
  // The life of a question of the service. The service decides, this only keeps a prompt from outliving it.
  questionMs: 120_000,
  // The clocks are looked at so often. A computer can sleep and wake without any event here.
  lookMs: 5_000,
  // For the last message of this page.
  lastMs: 2_000
} as const;

// What the service says in a sealed enrol_refused.
const refusals = ["cancelled", "over", "used_twice", "refused", "not_added", "ended"] as const;
export type EnrolFailure = BadLink | (typeof refusals)[number]
  // This page or this browser cannot do it. Nothing was sent.
  | "framed" | "too_old" | "tags" | "no_storage"
  // The relay did not let it in, also not at the tries of the six seconds after. The link may be old, or the computer is off.
  | "unreachable"
  // The connection ended without a word of the service that counts.
  | "lost"
  // The question for the passkey was older than two minutes.
  | "late"
  // This browser cannot make a passkey that can be used here, and there is no password to choose.
  | "no_passkey"
  // The operator stopped it in this browser.
  | "left"
  // The computer has added this browser, and this browser could not keep its record.
  | "not_saved"
  // The service said something that does not belong here, or something in this page threw.
  | "mismatch" | "failed";

export type EnrolState =
  // There is no link. Whether this browser is enrolled is for its record to say, see readRecord().
  | { step: "none" }
  // A right link was taken, and nothing was sent. begin() goes on. replaces: this browser has a
  // record already, so the operator is asked first, and only begin(true) goes on.
  | { step: "link"; replaces: boolean }
  // Until the service has said over the sealed channel that this browser owns the link.
  | { step: "connecting" }
  // For a tap: makePasskey() or usePassword(). again: the last prompt gave no passkey.
  | { step: "make"; passkey: boolean; password: boolean; again: boolean }
  // For a tap: usePasskey().
  | { step: "use"; again: boolean }
  // The prompt of the browser is open.
  | { step: "prompt" }
  // The service looks at what it got.
  | { step: "checking" }
  // Key and passkey are fixed. The operator compares this at the machine. groups are nowhere else.
  | { step: "confirm"; groups: readonly string[]; method: "passkey" | "password" }
  // The machine has added this browser, and the record is being written.
  | { step: "saving" }
  // The record is written, and the page is loading itself again.
  | { step: "done"; computer: string }
  // maybeAdded: the list at the machine can have this browser, which cannot use that. Look there and remove it.
  | { step: "failed"; why: EnrolFailure; maybeAdded: boolean };

type SocketLike = Pick<WebSocket, "protocol" | "extensions" | "binaryType" | "send" | "close"> & {
  onopen: ((event: never) => void) | null;
  onmessage: ((event: never) => void) | null;
  onclose: ((event: never) => void) | null;
};
type Passkeys = Pick<CredentialsContainer, "create" | "get">;
// What this takes from the browser. Only tests give another one.
export type EnrolOutside = {
  framed(): boolean;
  // Web Crypto and a storage are there.
  able(): boolean;
  subtle: SubtleCrypto;
  page(): Pick<Document, "querySelectorAll">;
  address(): Pick<Location, "origin" | "hostname" | "hash" | "pathname" | "search">;
  history(): Pick<History, "replaceState">;
  // Null when this browser has none that can be used here.
  passkeys(): Passkeys | null;
  agent(): string;
  record(timers: Timers): Promise<Found>;
  tryStorage(timers: Timers, key: CryptoKey): Promise<boolean>;
  write(timers: Timers, record: EnrolledRecord, replace: boolean): Promise<boolean>;
  socket(address: string, names: string[]): SocketLike;
  open: typeof openEnrolEnd;
  clocks: Clocks;
  timers: Timers;
  // Both give back how to stop it. The first may have slept, the second has another address.
  onWake(call: () => void): () => void;
  onAddress(call: () => void): () => void;
  reload(): void;
};
function listen(call: () => void, ...events: [EventTarget, string][]) {
  for (const [target, name] of events) target.addEventListener(name, call);
  return () => { for (const [target, name] of events) target.removeEventListener(name, call); };
}
const browser = (): EnrolOutside => ({
  // A browser that does not say counts as a frame.
  framed: () => { try { return window.top !== window.self; } catch { return true; } },
  able: () => Boolean(globalThis.crypto?.subtle && globalThis.indexedDB),
  subtle: globalThis.crypto?.subtle,
  page: () => document,
  address: () => location,
  history: () => history,
  // Without this method only a reader of CBOR would find the key.
  passkeys: () => typeof AuthenticatorAttestationResponse === "function" && "getPublicKey" in AuthenticatorAttestationResponse.prototype
    ? navigator.credentials ?? null : null,
  agent: () => navigator.userAgent,
  record: timers => readRecord(indexedDB, timers),
  tryStorage: (timers, key) => tryStorage(indexedDB, timers, key),
  write: (timers, record, replace) => writeRecord(indexedDB, timers, record, replace),
  socket: (address, names) => new WebSocket(address, names),
  open: openEnrolEnd,
  clocks: { wall: () => Date.now(), steady: () => performance.now() },
  timers: { set: (run, ms) => setTimeout(run, ms), clear: handle => clearTimeout(handle as number) },
  onWake: call => listen(call, [document, "visibilitychange"], [document, "resume"], [window, "pageshow"], [window, "focus"], [window, "online"]),
  onAddress: call => listen(call, [window, "hashchange"]),
  reload: () => location.reload()
});

export type Enrol = {
  readonly state: EnrolState;
  // Calls it after each change. Gives back how to stop that.
  watch(call: () => void): () => void;
  // A link that was typed or pasted. False while another one is in use, and then it is dropped.
  take(text: string): boolean;
  // The tap on "Link this browser".
  begin(replace?: boolean): void;
  // Each only in the tap itself: the prompt opens in this turn.
  makePasskey(): void;
  usePasskey(): void;
  usePassword(): void;
  // Stops, and takes the link away. Too late once the machine has added this browser.
  cancel(): void;
  // The same, and nothing is heard of it any more.
  close(): void;
};

type Moment = readonly [wall: number, steady: number];
type Fields = Record<string, unknown>;
// One use of one link.
type Run = {
  link: EnrolLink; address: string; replace: boolean;
  keys: BrowserRecord["keys"] | null;
  // Both only until the WebSocket is open.
  psk: Bytes | null; knock: Bytes | null;
  socket: SocketLike | null; end: EnrolEnd | null;
  // The connection is over. What came before that is still read.
  ended: boolean;
  timer: unknown;
  // The first refusal of the relay.
  refusedAt: Moment | null;
  hash: Bytes | null;
  // The one kind of frame that may come next.
  expects: "enrol_ready" | "enrol_check" | "enrol_wait" | "enrol_done" | null;
  browser: string; user: Bytes | null; password: boolean;
  question: { challenge: Bytes; at: Moment } | null;
  // The id of the passkey and its public key.
  credential: Bytes | null; publicKey: Bytes | null;
  // From enrol_wait on: the lasting knock, for the record.
  lasting: string | null;
  prompt: AbortController;
};
const encoder = new TextEncoder();
const bytesFrom = (data: ArrayBuffer): Bytes => new Uint8Array(data).slice();

export function openEnrol(given: Partial<EnrolOutside> = {}): Enrol {
  const outside = { ...browser(), ...given };
  const { clocks, timers, subtle } = outside;
  const watchers = new Set<() => void>();
  let state: EnrolState = { step: "none" };
  let held: { link: EnrolLink; address: string } | null = null;
  let current: Run | null = null;
  let closed = false;

  const now = (): Moment => [clocks.wall(), clocks.steady()];
  // As in the channel: the larger of both clocks, and one without a number has gone too far.
  function since(then: Moment) {
    const at = now(), passed = Math.max(0, at[0] - then[0], at[1] - then[1]);
    return Number.isFinite(passed) ? passed : Infinity;
  }
  function report(next: EnrolState) {
    state = next;
    for (const call of [...watchers]) try { call(); } catch { /* its own trouble */ }
  }
  const fail = (why: EnrolFailure, maybeAdded = false) => report({ step: "failed", why, maybeAdded });
  const over = (run: Run) => current !== run || run.ended;

  function wipe(run: Run) {
    run.link.secret.fill(0);
    run.psk?.fill(0);
    run.knock?.fill(0);
    run.hash?.fill(0);
    run.psk = run.knock = run.hash = run.keys = run.question = run.user = run.credential = run.publicKey = run.lasting = null;
  }
  // The one end of a run, good or bad. Nothing of it is used afterwards. word: the service hears that this browser gives up.
  function drop(run: Run, word = false) {
    current = null;
    timers.clear(run.timer);
    wipe(run);
    run.prompt.abort();
    const { end, socket } = run;
    if (end && word && end.say(JSON.stringify({ type: "enrol_cancel" }))) timers.set(() => end.leave(), enrolTiming.lastMs);
    else if (end) end.leave();
    else if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = null;
      try { socket.close(); } catch { /* it is over either way */ }
    }
  }
  function stop(run: Run, why: EnrolFailure, word = false) {
    if (current !== run) return;
    // Only a sealed refusal says for certain that nothing was added.
    const maybeAdded = run.lasting !== null && !(refusals as readonly string[]).includes(why);
    drop(run, word);
    fail(why, maybeAdded);
  }

  // --- The link ---

  function forget() {
    held?.link.secret.fill(0);
    held = null;
  }
  function take(text: string): boolean {
    if (closed || current || state.step === "done") return false;
    forget();
    if (outside.framed()) return fail("framed"), true;
    if (!outside.able()) return fail("too_old"), true;
    const here: Place | null = readPlace(outside.page());
    if (!here) return fail("tags"), true;
    const link = readLink(text, { origin: outside.address().origin, workspaces: here.workspaces });
    if (typeof link === "string") return fail(link), true;
    held = { link, address: here.address };
    report({ step: "link", replaces: false });
    return true;
  }
  // At the start, and when a link is opened in this tab later.
  function look() {
    let text: string | null = null;
    try { text = takeFromAddress(outside.address(), outside.history()); } catch {
      if (current || state.step === "done") return;
      forget();
      return fail("failed");
    }
    if (text) take(text);
  }

  // --- The connection ---

  function begin(replace = false) {
    if (state.step !== "link" || !held || current) return;
    const run: Run = { ...held, replace, keys: null, psk: null, knock: null, socket: null, end: null, ended: false, timer: undefined, refusedAt: null, hash: null,
      expects: "enrol_ready", browser: "", user: null, password: false, question: null, credential: null, publicKey: null, lasting: null,
      prompt: new AbortController() };
    held = null;
    current = run;
    report({ step: "connecting" });
    prepare(run).catch(() => stop(run, "failed"));
  }
  // Everything that can fail in this browser comes before the first byte, so that no link is used up for it.
  async function prepare(run: Run) {
    const found = await outside.record(timers);
    if (over(run)) return;
    if (found !== "none" && !run.replace) {
      held = { link: run.link, address: run.address };
      current = null;
      return report({ step: "link", replaces: true });
    }
    let pair: CryptoKeyPair;
    try { pair = await subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]) as CryptoKeyPair; } catch { return stop(run, "too_old"); }
    if (over(run)) return;
    const publicKey = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
    if (over(run)) return;
    const kept = await outside.tryStorage(timers, pair.privateKey);
    if (over(run)) return;
    if (!kept) return stop(run, "no_storage");
    const derived = await deriveFrom(subtle, run.link.secret);
    if (over(run)) {
      derived.psk.fill(0);
      derived.knock.fill(0);
      return;
    }
    Object.assign(run, derived, { keys: { privateKey: pair.privateKey, publicKey } });
    connect(run);
  }
  // The relay says 403 for an unknown knock and for everything else, and a page sees only that the WebSocket did not open.
  function connect(run: Run) {
    let socket: SocketLike;
    try { socket = outside.socket(run.address, [subprotocols.enrol, run.link.workspace, textOf(run.knock!)]); } catch { return stop(run, "unreachable"); }
    run.socket = socket;
    socket.binaryType = "arraybuffer";
    run.timer = timers.set(() => stop(run, "unreachable"), enrolTiming.openMs);
    socket.onopen = () => {
      timers.clear(run.timer);
      if (socket.protocol !== subprotocols.enrol) return stop(run, "lost");
      try {
        run.end = outside.open({
          keys: run.keys!, servicePublic: run.link.servicePublic, workspace: bytesOf(run.link.workspace)!, psk: run.psk!, clocks, timers,
          extensions: socket.extensions,
          socket: { send: bytes => socket.send(bytes), close: () => socket.close() },
          onOpen(hash) { run.hash = hash; },
          onText(text) { turn = turn.then(() => receive(run, text)).catch(() => stop(run, "failed")); },
          // Behind what came before it. An enrol_done can be the last thing before the close.
          onEnd() {
            run.ended = true;
            turn = turn.then(() => stop(run, "lost"));
          }
        });
      } catch { return stop(run, "failed"); } finally {
        // The channel has a copy of its own and overwrites that one itself.
        run.psk?.fill(0);
        run.knock?.fill(0);
        run.psk = run.knock = null;
      }
      watchClocks(run);
    };
    let turn = Promise.resolve();
    socket.onmessage = ({ data }: MessageEvent) => { run.end?.receive(data); };
    // The code of the close is not looked at. A relay can forge it.
    socket.onclose = () => {
      if (run.end) return run.end.closed();
      timers.clear(run.timer);
      socket.onopen = socket.onmessage = socket.onclose = null;
      const first = run.refusedAt ??= now();
      if (since(first) + enrolTiming.againMs > enrolTiming.refusedMs) return stop(run, "unreachable");
      run.timer = timers.set(() => {
        // The tab can have slept.
        if (since(first) > enrolTiming.refusedMs) return stop(run, "unreachable");
        connect(run);
      }, enrolTiming.againMs);
    };
  }
  function watchClocks(run: Run) {
    run.timer = timers.set(() => {
      run.end?.look();
      if (!over(run)) watchClocks(run);
    }, enrolTiming.lookMs);
  }

  // --- What the service says ---

  async function receive(run: Run, text: string) {
    if (current !== run) return;
    let frame: Fields | null = null;
    try { frame = Object(JSON.parse(text)) as Fields; } catch { /* not a frame */ }
    if (frame?.type === "enrol_refused") return stop(run, refusals.find(reason => reason === frame.reason) ?? "mismatch");
    const wrong = () => stop(run, "mismatch");
    // Nothing may come while the page waits for a tap, also no frame whose type is null.
    if (!frame || !run.expects || frame.type !== run.expects) return wrong();
    run.expects = null;
    switch (frame.type) {
      case "enrol_ready": {
        const user = bytesOf(frame.user);
        if (typeof frame.id !== "string" || !/^[0-9a-f]{32}$/.test(frame.id) || !user || typeof frame.password !== "boolean") return wrong();
        Object.assign(run, { browser: frame.id, user, password: frame.password });
        if (!await ask(run, frame, "creation")) return;
        const passkey = outside.passkeys() !== null;
        if (!passkey && !run.password) return stop(run, "no_passkey", true);
        return report({ step: "make", passkey, password: run.password, again: false });
      }
      case "enrol_check":
        if (frame.credential !== textOf(run.credential!)) return wrong();
        if (await ask(run, frame, "first_use")) report({ step: "use", again: false });
        return;
      case "enrol_wait": {
        if (!bytesOf(frame.knock) || frame.knock === run.link.workspace) return wrong();
        run.lasting = frame.knock as string;
        const groups = await fingerprintOf(subtle, run.link.servicePublic, run.keys!.publicKey, run.publicKey);
        // The connection can have ended meanwhile. Then nobody may see it.
        if (over(run)) return;
        run.expects = "enrol_done";
        return report({ step: "confirm", groups, method: run.publicKey ? "passkey" : "password" });
      }
      case "enrol_done":
        if (typeof frame.name !== "string") return wrong();
        return keep(run, frame.name);
    }
  }
  // Works out what the passkey has to sign, so that nothing has to be waited for in the tap.
  async function ask(run: Run, { nonce: sent, expires }: Fields, purpose: "creation" | "first_use"): Promise<boolean> {
    const nonce = bytesOf(sent), at = now();
    if (!nonce || !Number.isSafeInteger(expires) || (expires as number) < 0) return stop(run, "mismatch"), false;
    const question: Question = { hash: run.hash!, browser: run.browser, nonce, expires: expires as number };
    const challenge = await challengeOf(subtle, question, purpose);
    if (over(run)) return false;
    run.question = { challenge, at };
    return true;
  }
  // The only good end. The record is written now and not before, in one piece, and only then does the page say so.
  async function keep(run: Run, computer: string) {
    report({ step: "saving" });
    const record: EnrolledRecord = { ...run.keys!, servicePublic: run.link.servicePublic, workspace: run.link.workspace, knock: run.lasting!,
      browser: run.browser, method: run.credential ? "passkey" : "password", credential: run.credential && textOf(run.credential) };
    if (!await outside.write(timers, record, run.replace)) return stop(run, "not_saved");
    drop(run);
    report({ step: "done", computer });
    outside.reload();
  }

  // --- What this browser says ---

  function say(run: Run, frame: object, expects: Run["expects"]) {
    const text = JSON.stringify(frame);
    // One byte more would end the connection at the service.
    if (encoder.encode(text).length > earlyTexts.bodyBytes) return stop(run, "failed", true);
    run.expects = expects;
    if (!run.end!.say(text)) return stop(run, "lost");
    report({ step: "checking" });
  }
  // What is left of the time of the question, which is also the longest for the prompt. 0: it is over, and so is the run.
  function left(run: Run) {
    const ms = enrolTiming.questionMs - since(run.question!.at);
    if (ms > 0) return Math.floor(ms);
    stop(run, "late", true);
    return 0;
  }
  // Opens the prompt in this turn. again: what the page shows when the prompt gave nothing.
  function prompt(run: Run, open: () => Promise<Credential | null>, use: (made: PublicKeyCredential) => void, again: EnrolState) {
    let opened: Promise<Credential | null>;
    try { opened = open(); } catch (error) { opened = Promise.reject(error); }
    report({ step: "prompt" });
    opened.then(made => {
      if (over(run)) return;
      if (!made) return report(again);
      try { use(made as PublicKeyCredential); } catch { stop(run, "no_passkey", true); }
    }, () => { if (!over(run)) report(again); });
  }
  function makePasskey() {
    const run = current;
    if (!run || state.step !== "make" || !state.passkey) return;
    const timeout = left(run);
    if (!timeout) return;
    prompt(run, () => outside.passkeys()!.create({ signal: run.prompt.signal, publicKey: {
      rp: { id: outside.address().hostname, name: "AgentRelay" }, user: { id: run.user!, name: "AgentRelay", displayName: "AgentRelay" },
      challenge: run.question!.challenge, timeout, attestation: "none",
      pubKeyCredParams: [-7, -8, -257].map(alg => ({ type: "public-key", alg })),
      authenticatorSelection: { userVerification: "required", residentKey: "discouraged" }
    } }), made => {
      const answer = made.response as AuthenticatorAttestationResponse;
      // Null for a key of a kind that this browser cannot write as SPKI.
      const key = answer.getPublicKey();
      if (!key) throw Error("No key");
      Object.assign(run, { credential: bytesFrom(made.rawId), publicKey: bytesFrom(key) });
      say(run, { type: "enrol_key", method: "passkey", name: nameFrom(outside.agent()), passkey: {
        clientData: textOf(bytesFrom(answer.clientDataJSON)), authenticatorData: textOf(bytesFrom(answer.getAuthenticatorData())),
        key: textOf(run.publicKey!), algorithm: answer.getPublicKeyAlgorithm(), id: textOf(run.credential!)
      } }, "enrol_check");
    }, { ...state, again: true });
  }
  function usePasskey() {
    const run = current;
    if (!run || state.step !== "use") return;
    const timeout = left(run);
    if (!timeout) return;
    prompt(run, () => outside.passkeys()!.get({ signal: run.prompt.signal, publicKey: {
      rpId: outside.address().hostname, challenge: run.question!.challenge, timeout, userVerification: "required",
      allowCredentials: [{ type: "public-key", id: run.credential! }]
    } }), made => {
      const answer = made.response as AuthenticatorAssertionResponse;
      say(run, { type: "enrol_proof", passkey: {
        clientData: textOf(bytesFrom(answer.clientDataJSON)), authenticatorData: textOf(bytesFrom(answer.authenticatorData)),
        signature: textOf(bytesFrom(answer.signature)), id: textOf(bytesFrom(made.rawId)),
        ...(answer.userHandle?.byteLength && { userHandle: textOf(bytesFrom(answer.userHandle)) })
      } }, "enrol_wait");
    }, { step: "use", again: true });
  }

  const awake = outside.onWake(() => { current?.end?.look(); });
  const moved = outside.onAddress(look);
  look();
  const cancel = () => {
    if (current && state.step !== "saving") return stop(current, "left", true);
    if (state.step !== "link") return;
    forget();
    report({ step: "none" });
  };
  return {
    get state() { return state; },
    watch(call) {
      watchers.add(call);
      return () => { watchers.delete(call); };
    },
    take, begin, makePasskey, usePasskey,
    usePassword() {
      if (current && state.step === "make" && state.password) {
        say(current, { type: "enrol_key", method: "password", name: nameFrom(outside.agent()) }, "enrol_wait");
      }
    },
    cancel,
    close() {
      closed = true;
      watchers.clear();
      awake();
      moved();
      cancel();
    }
  };
}
