// The account of a remote page, without a screen: whether this browser is signed in, why a
// connection ended, the sign-in, the sign-out and the proof for one action. It is the listener
// that source.ts has a place for. Nothing here is stored or logged, and what a screen reads
// holds no password, no challenge and no text of an action.
import type { Connection, Intent, Outcome } from "../../contracts.js";
import { ageMs, earlyTexts, type WindowFrame } from "../contracts/channel.js";
import type { ByeReason, Clocks, Timers } from "../contracts/ends.js";
import { limits } from "../contracts/wire.js";
import type { Cover } from "../../shared/cover.js";
import type { RemotePage } from "../../shared/remote-page.js";
import { openEnrol, type EnrolOutside } from "./enrol.js";
import { bytesOf, readRecord } from "./keys.js";
import { joinMinutes, type MinutesOutside } from "./minutes.js";
import { fromBrowser as fromTab, joinPage } from "./page.js";
import { answerOf, challengeOf, credentialBytes, isBrowserId, promptFor, textOf, type Attempts } from "./proof.js";
import { openRevoke, type RevokeOutside } from "./revoke.js";
import { openMark } from "./sign-out.js";
import { openRemote, remoteText, remoteTiming, type AccountFrame, type AccountLine, type AccountListener, type Outside, type RemoteSource, type RemoteStore } from "./source.js";

export const accountTiming = {
  // The service lets a request live so long. It is counted from the moment in which the page asked, which is
  // before the service made it, and only by the clocks of this page. "expires" is a time of another
  // clock and goes into the challenge alone.
  requestMs: 120_000,
  // The sign-in of a locked page gets a new request so long before the end of the old one. The
  // dialog of an action does the same by itself.
  earlyMs: 15_000,
  // How long a text may wait here for its place and its answer, and a request for a connection.
  answerMs: remoteTiming.requestMs,
  // After the source did not take a request for a proof.
  retryMs: 2_000
} as const;

export const accountText = {
  lost: "The connection was lost. Please touch once more.",
  changed: "Something else was asked for meanwhile. Look at it again, then confirm it once more.",
  old: "This took too long. Please confirm once more.",
  not_ready: "This is not ready yet. Please try again in a moment.",
  no_answer: "No answer has come. Please confirm once more.",
  dismissed: "Nothing was confirmed. You can try again.",
  not_sent: "This could not be sent in time. Nothing was sent. Please confirm once more.",
  empty: "Type your password first. Nothing was sent.",
  too_long: "This is too long to be sent. Nothing was sent.",
  failed: "This browser could not use its passkey. Nothing was sent.",
  ended: "The connection to the computer has ended. Nothing was confirmed.",
  busy: "Another request still waits for its answer. Nothing was sent.",
  signed_in: "This browser is signed in already.",
  not_signed_in: "This browser is not signed in. Sign in first. Nothing was sent.",
  sign_out: "The sign-out is not confirmed. Look whether this page is still signed in, then try again."
} as const;
type Why = keyof typeof accountText;

export type Method = "passkey" | "password";
// The sign-in of the locked page, while its screen holds it.
export type SignInState = {
  // asking: no tap counts yet. ready: the next one may touch or send. proving: the prompt is open
  // or the proof is on its way. refused: a new connection or open() asks again.
  step: "asking" | "ready" | "proving" | "refused";
  // What became of the last try, or why none is possible.
  message: string | null;
};
type LockedWhy = "no_proof" | "expired" | "clock";
export type Standing =
  // This connection has told nothing about the account yet. Nothing may be shown as signed in,
  // proven or covered.
  | { at: "waiting" }
  | { at: "locked"; why: LockedWhy; needs: Method }
  // Both ends by the clock of this browser. window: until when at the latest one proof covers
  // other actions, and how many it has covered. It goes with the connection that told it.
  | { at: "signed_in"; until: number; needs: Method; window: { until: number; count: number } | null }
  // A sealed goodbye. It stays until the next connection tells its account. stays: the page
  // connects only when the operator asks for it.
  | { at: "ended"; reason: ByeReason; stays: boolean };
export type AccountState = Standing & {
  // The last one that the service told, also after the connection ended. "Revoke all" names it.
  epoch: number | null;
  // The last sign-out holds only until the service starts again.
  signOutUnsaved: boolean;
  signIn: SignInState | null;
};

// Nothing was proven and nothing was done. It takes a new request and a new tap.
export type Untouched = { status: "untouched"; message: string };
// Fits Prepared in shared/proof.ts, and a test holds the two together.
export type Request<Answer> = {
  readonly method: Method;
  readonly forMs: number;
  // For up to how many minutes this proof also covers other actions. 0: only this one.
  readonly minutes: number;
  stands(): boolean;
  // Directly in the tap. The prompt opens inside this call. Good for one call.
  touch(password?: string): Promise<Answer>;
  // Also after touch(): an open prompt closes and nothing is sent. A proof that has left goes on.
  drop(): void;
};
export type Unready = { readonly refused: string };
export type SignedIn =
  // The state says "signed_in" once the service has told the account.
  | { status: "proved" }
  // The service did not take this proof, such as a wrong password. It does not say which.
  | { status: "refused"; message: string }
  | Untouched;
export type SignedOut = { status: "signed_out"; saved: boolean } | { status: "not_confirmed"; message: string } | Untouched;

export type AccountOptions = {
  // The id of this browser from its enrolment, 32 characters of hex. Null while nobody knows it.
  browser(): string | null;
  // The view may not be shown any more. Called before the state says so.
  forget(): void;
  // The value with which one proof covers other actions. It is no part of the state. Part 5's page
  // slice 5 keeps it, and it also sends the end after a reload.
  opened?(window: WindowFrame): void;
};
// What it takes from the browser. Only tests give another one.
export type AccountOutside = {
  clocks: Clocks;
  timers: Timers;
  subtle: Pick<SubtleCrypto, "digest">;
  // Opens the prompt of the browser.
  prompt(options: CredentialRequestOptions): Promise<unknown>;
};
const fromBrowser = (): AccountOutside => ({
  clocks: { wall: () => Date.now(), steady: () => performance.now() },
  timers: { set: (run, ms) => setTimeout(run, ms), clear: handle => clearTimeout(handle as number) },
  subtle: crypto.subtle,
  prompt: options => navigator.credentials.get(options)
});

export type Account = {
  readonly listener: AccountListener;
  // Every report of the source's watchConnection. A connection that breaks says no goodbye.
  connection(next: Connection): void;
  current(): AccountState;
  watch(call: (state: AccountState) => void): () => void;
  // The way of a dialog to the proof for its action. What is proven is the text that the action has
  // when prepare() is called, and a newer call ends an older request. It answers in every case,
  // after 20 seconds at the latest.
  readonly proof: {
    method(): Method | null;
    prepare(intent: Intent): Promise<Request<Outcome | Untouched> | Unready>;
  };
  // For the locked page. open() asks for the request and never opens a prompt. Until close() a new one
  // follows after each try, on a new connection and before the old one ends. The operator taps each time.
  readonly signIn: { open(): void; touch(password?: string): Promise<SignedIn>; close(): void };
  signOut(): Promise<SignedOut>;
  // "End now", for all pages of this browser. The account answers it. False: it was not sent.
  endWindow(): boolean;
  close(): void;
};

// Takes the password out of its field, so that nothing of it stays there, whatever comes of the try.
export function emptied(field: { value: string }): string {
  const { value } = field;
  field.value = "";
  return value;
}

// After these the page connects again only when the operator asks for it.
const stays: readonly ByeReason[] = ["removed", "revoked", "locked", "off", "idle"];
// The sign-in goes on after these, so what is on the screen may stay.
const keepsView: readonly ByeReason[] = ["shutdown", "slow", "tabs", "busy"];

type Moment = readonly [wall: number, steady: number];
type Here = { key: string; line: AccountLine; signedIn: boolean };
type Told = Outcome | SignedIn;
// One request for a proof, for exactly one text. Another text is another one of these.
type Ask = {
  readonly text: string | null;
  // waiting: for a connection or its turn. used: its one try has begun.
  step: "waiting" | "asked" | "ready" | "used";
  // Answers prepare(), once.
  answer(result: Request<Told> | Unready): void;
  timer: unknown;
  // Ends the open prompt.
  prompt: ((why: Why) => void) | null;
};
type Bytes = AccountLine["hash"];
// What the service gave for one Ask, and the connection that it is bound to.
type Given = { ref: string; key: string; line: AccountLine; at: Moment; challenge: Bytes | null; credential: Bytes | null };
// The one text of this account that has no answer yet. A refusal names no request.
type Open = { said: NonNullable<ReturnType<AccountLine["say"]>>; timer: unknown } & (
  | { kind: "begin"; ask: Ask; at: Moment }
  // attempt: its action in the memory. first: it was not in there before. late: the operator has been told
  // that nobody knows, so an answer that comes now does not reach him.
  | { kind: "prove"; text: string | null; attempt: { marked: boolean }; first: boolean; late: boolean; ref: string; pressed: number; tell(result: Told): void }
  | { kind: "sign_out"; tell(result: SignedOut): void }
);

const encoder = new TextEncoder();
const sizeOf = (text: string) => encoder.encode(text).length;
const untouched = (why: Why): Untouched => ({ status: "untouched", message: accountText[why] });
const hexOf = (data: Uint8Array) => Array.from(data, byte => byte.toString(16).padStart(2, "0")).join("");
const timeOf = (wall: number) => new Date(Math.ceil(wall / 1_000) * 1_000).toLocaleTimeString("en-GB");
const fields = (value: unknown) => (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
const isMethod = (value: unknown): value is Method => value === "passkey" || value === "password";
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isTime = (value: unknown): value is number => Number.isFinite(value) && (value as number) > 0;
const operationOf = (text: string) => (JSON.parse(text) as { operationId: string }).operationId;
// It ends the connection, because the source lets it through to the channel. No content is named.
const wrong = (): never => { throw Error("The service sent something that this page does not understand"); };
function safely(call: () => void) {
  try { call(); } catch { /* what a screen throws stops nothing here */ }
}
function isOutcome(body: unknown): body is Outcome {
  const { status, summary, version, duplicate, code, message } = fields(body);
  return status === "confirmed" ? typeof summary === "string" && typeof version === "number" && typeof duplicate === "boolean"
    : status === "denied" ? typeof code === "string" && typeof message === "string"
      : status === "unknown" && typeof message === "string";
}

export function openAccount(options: AccountOptions, given: Partial<AccountOutside> = {}): Account {
  const outside = { ...fromBrowser(), ...given };
  const { clocks, timers } = outside;
  const watchers = new Set<(state: AccountState) => void>();
  let standing: Standing = { at: "waiting" };
  let epoch: number | null = null;
  let method: Method | null = null;
  let signOutUnsaved = false;
  let here: Here | null = null;
  // The only request that counts, and the one text that is on its way.
  let current: Ask | null = null;
  let open: Open | null = null;
  let held: (SignInState & { now: Request<Told> | null; timer: unknown }) | null = null;
  let rounds = 0;
  const attempts: Attempts = new Map();

  const now = (): Moment => [clocks.wall(), clocks.steady()];
  // The larger of both clocks, and one without a number has gone too far.
  function since(then: Moment) {
    const at = now();
    const passed = Math.max(0, at[0] - then[0], at[1] - then[1]);
    return Number.isFinite(passed) ? passed : Infinity;
  }
  const state = (): AccountState => ({ ...standing, epoch, signOutUnsaved, signIn: held && { step: held.step, message: held.message } });
  function tell() {
    const next = state();
    for (const call of [...watchers]) safely(() => call(next));
  }

  // --- The request for a proof ---

  function answer(mine: Ask, result: Request<Told> | Unready) {
    timers.clear(mine.timer);
    if ("refused" in result && current === mine) current = null;
    mine.answer(result);
  }
  // It counts no more. A proof that has left goes on, and its answer still reaches whoever gave it.
  function drop(mine: Ask | null, why: Why) {
    if (!mine || current !== mine) return;
    current = null;
    answer(mine, { refused: accountText[why] });
    mine.prompt?.(why);
  }
  function request(text: string | null): Promise<Request<Told> | Unready> {
    drop(current, "changed");
    // Before anything is sent. The way of a plain action has the same bound.
    if (text !== null && sizeOf(text) > limits.intentBytes) return Promise.resolve({ refused: remoteText.tooLarge });
    if (standing.at === "ended" && standing.stays) return Promise.resolve({ refused: remoteText.notConnected });
    return new Promise(resolve => {
      const mine: Ask = current = { text, step: "waiting", answer: resolve, prompt: null, timer: undefined };
      const until = now();
      // Somebody waits for this answer, so it comes in every case.
      const wait = () => {
        const left = accountTiming.answerMs - since(until);
        if (left <= 0) return answer(mine, { refused: here ? accountText.no_answer : remoteText.notConnected });
        ask();
        // It can have been answered in there.
        if (current === mine) mine.timer = timers.set(wait, Math.min(left, accountTiming.retryMs));
      };
      wait();
    });
  }
  // Asks for the challenge, if nothing else is open. Whatever ends that calls this again.
  function ask() {
    const mine = current;
    if (!mine || mine.step !== "waiting" || open || !here) return;
    // On a locked page a request for an action would end the connection.
    if (here.signedIn !== (mine.text !== null)) return answer(mine, { refused: accountText[here.signedIn ? "signed_in" : "not_signed_in"] });
    const frame = mine.text === null ? { type: "prove_begin", purpose: "sign_in" } : { type: "prove_begin", purpose: "action", body: mine.text };
    const at = now(), said = here.line.say(JSON.stringify(frame));
    // Too much waits just now, or the line is over and nobody has said so yet.
    if (!said) return;
    mine.step = "asked";
    begin({ kind: "begin", ask: mine, said, at, timer: undefined });
  }
  function begin(next: Open) {
    open = next;
    next.timer = timers.set(() => late(next), accountTiming.answerMs);
  }
  function answered() {
    const was = open;
    if (was) timers.clear(was.timer);
    open = null;
    return was;
  }
  // The time for an answer is over. A text that never left is taken back. One that did keeps its
  // place, because its answer names no request and would be taken for that of the next one.
  function late(was: Open) {
    if (open !== was) return;
    if (!was.said.drop() && was.said.number !== null) {
      if (was.kind === "prove") unanswered(was, "no_answer", remoteText.noAnswer);
      if (was.kind === "sign_out") was.tell({ status: "not_confirmed", message: accountText.sign_out });
      return;
    }
    answered();
    if (was.kind === "begin") was.ask.step = "waiting";
    else if (was.kind === "prove") neverLeft(was, "not_sent");
    else was.tell(untouched("not_sent"));
    ask();
  }
  // A proof left, and nobody knows what came of it.
  function unanswered(was: Open & { kind: "prove" }, why: Why, start: string) {
    const { text, pressed, tell: say } = was;
    if (text === null) return say(untouched(why));
    was.late = was.attempt.marked = true;
    say({ status: "unknown", message: `${start} ${remoteText.until(timeOf(pressed + ageMs))}` });
  }

  function neverLeft({ text, attempt, first, tell: say }: Open & { kind: "prove" }, why: Why) {
    if (text !== null && first && !attempt.marked) attempts.delete(operationOf(text));
    say(untouched(why));
  }
  // What the service said about a proven action, and what is known of the action from then on.
  function settle({ text, attempt, late: unheard, tell: say }: Open & { kind: "prove" }, outcome: Outcome) {
    const operation = operationOf(text!);
    if (outcome.status === "unknown") attempt.marked = true;
    else if (!unheard && attempts.get(operation) === attempt) attempts.delete(operation);
    say(outcome);
  }

  function onChallenge(frame: AccountFrame) {
    if (open?.kind !== "begin") return wrong();
    const { ref, nonce: text, expires, method: how, credential: id, minutes } = frame;
    const nonce = bytesOf(text), credential = how === "passkey" ? credentialBytes(id) : null;
    // A passkey browser takes no password, so a service that asks it for one is not believed.
    if (typeof ref !== "string" || !ref || !nonce || !isCount(expires) || !isCount(minutes) || !isMethod(how) || how !== method ||
      (how === "passkey" ? !credential : id !== null)) return wrong();
    const { ask: mine, at } = answered() as Open & { kind: "begin" };
    // Something else is asked for by now. This challenge is for the old text and is not kept.
    if (current !== mine) return ask();
    const { line, key } = here!, use: Given = { ref, key, line, at, challenge: null, credential };
    const ready = () => {
      mine.step = "ready";
      answer(mine, {
        method: how, minutes, forMs: Math.max(0, Math.floor(accountTiming.requestMs - since(at))),
        stands: () => flaw(mine, use) === null, touch: password => touch(mine, use, how, password), drop: () => drop(mine, "dismissed")
      });
    };
    if (how === "password") return ready();
    const browser = options.browser();
    if (!isBrowserId(browser)) return answer(mine, { refused: accountText.failed });
    // Here and not in the tap, where nothing may be waited for.
    challengeOf({ hash: line.hash, browser, nonce, expires, text: mine.text }, outside.subtle).then(challenge => {
      if (current !== mine || here?.key !== key) return;
      use.challenge = challenge;
      ready();
    }, () => { if (current === mine && here?.key === key) answer(mine, { refused: accountText.failed }); });
  }

  // --- The proof ---

  // Why a request does not count any more.
  function flaw(mine: Ask, use: Given): Why | null {
    if (here?.key !== use.key) return "lost";
    if (since(use.at) >= accountTiming.requestMs) return "old";
    return current !== mine || mine.step !== "ready" ? "changed" : open ? "busy" : null;
  }
  function touch(mine: Ask, use: Given, how: Method, password?: string): Promise<Told> {
    const why = flaw(mine, use) ?? (how === "password" && !password ? "empty" : null);
    if (why) {
      if (mine.step === "ready") drop(mine, why);
      return Promise.resolve(untouched(why));
    }
    mine.step = "used";
    if (how === "password") return new Promise(resolve => send(mine, use, { password }, resolve));
    const stop = new AbortController(), left = Math.max(1, Math.floor(accountTiming.requestMs - since(use.at)));
    let asked: Promise<unknown>;
    // Nothing was waited for since the tap, or the browser would open no prompt.
    try { asked = outside.prompt({ publicKey: promptFor(use.challenge!, use.credential!, left), signal: stop.signal }); }
    catch {
      drop(mine, "failed");
      return Promise.resolve(untouched("failed"));
    }
    return new Promise(resolve => {
      mine.prompt = why => {
        mine.prompt = null;
        stop.abort();
        resolve(untouched(why));
      };
      asked.then(credential => {
        // Something else is asked for, or the connection is another one. That has been told already.
        if (!mine.prompt || current !== mine) return;
        const passkey = answerOf(credential);
        if (!passkey) return drop(mine, "failed");
        // The time given to the prompt is only a hint to the browser, and a computer can sleep under it.
        if (since(use.at) >= accountTiming.requestMs) return drop(mine, "old");
        mine.prompt = null;
        send(mine, use, { passkey }, resolve);
      }, (error: unknown) => drop(mine, fields(error).name === "NotAllowedError" ? "dismissed" : "failed"));
    });
  }
  // seen is read in here, when the proof is there. So it is a new message and not as old as the tap
  // that opened the prompt.
  function send(mine: Ask, { ref, line }: Given, proof: object, say: (result: Told) => void) {
    drop(mine, "changed");
    const text = JSON.stringify({ type: "prove", ref, ...proof });
    // A larger one would end the connection, also after the first view.
    if (sizeOf(text) > earlyTexts.bodyBytes) return say(untouched("too_long"));
    const pressed = clocks.wall(), said = line.say(text);
    // Too much waits just now, or the connection is over. The source does not say which.
    if (!said) return say(untouched("not_sent"));
    // From here on it may happen.
    const operation = mine.text === null ? null : operationOf(mine.text), known = operation === null ? undefined : attempts.get(operation);
    const attempt = known ?? { marked: false };
    if (known) known.marked = true;
    else if (operation !== null) attempts.set(operation, attempt);
    begin({ kind: "prove", text: mine.text, attempt, first: !known, late: false, ref, pressed, said, timer: undefined, tell: say });
  }

  // --- The sign-in of the locked page ---

  function renew() {
    const mine = held;
    if (!mine) return;
    timers.clear(mine.timer);
    mine.now = null;
    mine.step = "asking";
    const round = ++rounds;
    void request(null).then(result => {
      if (held !== mine || rounds !== round) return;
      if ("refused" in result) {
        mine.step = "refused";
        mine.message = result.refused;
      } else {
        mine.step = "ready";
        mine.now = result;
        mine.timer = timers.set(() => { if (held === mine && mine.step === "ready") { renew(); tell(); } }, Math.max(1, result.forMs - accountTiming.earlyMs));
      }
      tell();
    });
  }
  function letGo() {
    if (!held) return;
    timers.clear(held.timer);
    held = null;
    if (current?.text === null) drop(current, "dismissed");
  }
  const signIn: Account["signIn"] = {
    open() {
      if (held && held.step !== "refused") return;
      held = { step: "asking", message: null, now: null, timer: undefined };
      renew();
      tell();
    },
    touch(password) {
      const mine = held;
      if (!mine?.now || mine.step !== "ready") return Promise.resolve(untouched("not_ready"));
      const result = mine.now.touch(password) as Promise<SignedIn>;
      mine.step = "proving";
      mine.message = null;
      tell();
      return result.then(told => {
        if (held === mine && told.status !== "proved") {
          mine.message = told.message;
          renew();
          tell();
        }
        return told;
      });
    },
    close() {
      letGo();
      tell();
    }
  };

  function signOut(): Promise<SignedOut> {
    if (!here) return Promise.resolve(untouched("lost"));
    // On a locked page it would end the connection.
    if (!here.signedIn) return Promise.resolve(untouched("not_signed_in"));
    if (open || current?.prompt) return Promise.resolve(untouched("busy"));
    const said = here.line.say('{"type":"sign_out"}');
    if (!said) return Promise.resolve(untouched("not_sent"));
    return new Promise(resolve => begin({ kind: "sign_out", said, timer: undefined, tell: resolve }));
  }

  // --- What the service says ---

  function onAccount(frame: AccountFrame, line: AccountLine) {
    const { now: sent, epoch: told, state: is, expires, why, needs, window } = frame;
    if (!isTime(sent) || !isCount(told) || told === 0 || !isMethod(needs)) return wrong();
    const time = (until: number) => clocks.wall() + until - sent, signedIn = is === "signed_in";
    if (signedIn ? !isTime(expires) || why !== null
      : is !== "locked" || expires !== null || !["no_proof", "expired", "clock"].includes(why as string)) return wrong();
    const { until, count } = fields(window);
    if (window !== null && (!isTime(until) || !isCount(count))) return wrong();
    const key = hexOf(line.hash), fresh = here?.key !== key;
    // The old connection has ended without a word.
    if (here && fresh) lose(null);
    here = { key, line, signedIn };
    epoch = told;
    method = needs;
    if (signedIn) {
      signOutUnsaved = false;
      standing = { at: "signed_in", until: time(expires as number), needs, window: window === null ? null : { until: time(until as number), count: count as number } };
      letGo();
    } else {
      safely(options.forget);
      standing = { at: "locked", why: why as LockedWhy, needs };
      if (current && current.text !== null) drop(current, "not_signed_in");
      if (fresh && held) renew();
    }
    ask();
  }
  function onRefused({ body }: AccountFrame) {
    const { message } = fields(body);
    if (typeof message !== "string" || !open || open.kind === "sign_out") return wrong();
    const was = answered() as Exclude<Open, { kind: "sign_out" }>, text = was.kind === "begin" ? was.ask.text : was.text;
    // It is about this attempt. Another one of the same action may still have happened.
    if (was.kind === "begin") answer(was.ask, { refused: text !== null && attempts.has(operationOf(text)) ? remoteText.uncertain : message });
    else if (text === null) was.tell({ status: "refused", message });
    else settle(was, was.attempt.marked ? { status: "unknown", message: remoteText.uncertain } : { status: "denied", code: "forbidden", message });
    ask();
  }
  // As submit() of the source reads the answer to an action without a proof.
  function outcomeOf(status: number, body: unknown, doubt: boolean): Outcome {
    const no = (code: "expired" | "failed", message: string): Outcome => ({ status: "denied", code, message });
    let outcome: Outcome = { status: "unknown", message: remoteText.noResult };
    if (isOutcome(body)) {
      if (status === 200 || body.status === "unknown") return body;
      if (body.status === "denied" && status < 500) outcome = body;
    } else if (status === 401) outcome = no("expired", remoteText.session);
    else if (status >= 400 && status < 500) outcome = no("failed", remoteText.refused);
    return doubt && outcome.status === "denied" ? { status: "unknown", message: remoteText.uncertain } : outcome;
  }
  function onProven(frame: AccountFrame) {
    if (open?.kind !== "prove" || frame.ref !== open.ref || (frame.type === "proved") !== (open.text === null)) return wrong();
    if (frame.type === "outcome" && !Number.isInteger(frame.status)) return wrong();
    const was = answered() as Open & { kind: "prove" };
    if (was.text === null) was.tell({ status: "proved" });
    else settle(was, outcomeOf(frame.status as number, frame.body, was.attempt.marked));
    ask();
  }

  // The connection is over, with a goodbye or without one.
  function lose(reason: ByeReason | null) {
    here = null;
    const stay = reason !== null && stays.includes(reason), why = stay ? "ended" : "lost";
    standing = reason ? { at: "ended", reason, stays: stay } : { at: "waiting" };
    const was = answered();
    if (was?.kind === "sign_out") was.tell(reason ? untouched("ended") : { status: "not_confirmed", message: accountText.sign_out });
    if (was?.kind === "prove") {
      if (was.said.number === null) neverLeft(was, why);
      else unanswered(was, why, remoteText.cut);
    }
    if (stay) {
      letGo();
      drop(current, "ended");
    // One that has no challenge yet waits for the next connection. The others were bound to this one.
    } else if (current?.step === "asked") current.step = "waiting";
    else if (current?.step !== "waiting") drop(current, "lost");
    if (held?.step === "ready") {
      timers.clear(held.timer);
      renew();
    }
  }

  return {
    listener: {
      attempts,
      frame(frame, line) {
        // Nothing counts before the account of its own connection.
        if (frame.type !== "account" && here?.key !== hexOf(line.hash)) return wrong();
        switch (frame.type) {
          case "account": onAccount(frame, line); break;
          case "prove_with": onChallenge(frame); break;
          case "refused": onRefused(frame); break;
          case "proved": case "outcome": onProven(frame); break;
          // Before the outcome of the proof that opened it. The source has looked at its form.
          case "window": {
            const { value, until } = frame;
            if (open?.kind !== "prove" || open.text === null || !bytesOf(value) || !isTime(until)) return wrong();
            safely(() => options.opened?.({ type: "window", value: value as string, until }));
            break;
          }
          case "signed_out": {
            if (open?.kind !== "sign_out" || typeof frame.saved !== "boolean") return wrong();
            const was = answered() as Open & { kind: "sign_out" };
            signOutUnsaved = !frame.saved;
            was.tell({ status: "signed_out", saved: frame.saved });
            break;
          }
          default: return wrong();
        }
        tell();
      },
      goodbye(reason) {
        if (!keepsView.includes(reason)) safely(options.forget);
        lose(reason);
        tell();
        return stays.includes(reason) ? "stay" : "again";
      }
    },
    connection(next) {
      const up = next.state === "online" || "connected" in next && next.connected === true;
      if (up || !here) return;
      lose(null);
      tell();
    },
    current: state,
    watch(call) {
      watchers.add(call);
      safely(() => call(state()));
      return () => { watchers.delete(call); };
    },
    proof: {
      method: () => method,
      prepare: intent => request(textOf(intent)) as Promise<Request<Outcome | Untouched> | Unready>
    },
    signIn, signOut,
    endWindow: () => here !== null && here.signedIn && here.line.say('{"type":"end_window"}') !== null,
    close() {
      watchers.clear();
      letGo();
      lose(null);
      drop(current, "ended");
    }
  };
}

// The source of a remote page with its account and its screens. A dialog proves through it what it shows.
export function openRemotePage(store: RemoteStore, given: Partial<Outside> = {}, outside: Partial<AccountOutside> = {},
  enrolling: Partial<EnrolOutside> = {}, minding: Partial<MinutesOutside> = {}, revoking: Partial<RevokeOutside> = {}): RemoteSource & Pick<Account, "proof"> & { readonly page: RemotePage; readonly cover: Cover } {
  // Before anything else, because it takes a one-time link out of the address.
  const enrol = openEnrol(enrolling);
  const read = given.record ?? (timers => readRecord(indexedDB, timers));
  let browser: string | null = null;
  const forget = () => { store.clear(); minutes.forget(); };
  const account = openAccount({ browser: () => browser, forget, opened: frame => minutes.opened(frame) }, outside);
  const minutes = joinMinutes({ sendEnd: () => account.endWindow(), send: (...action) => source.covered(...action) }, minding);
  const time = { ...fromTab(), ...outside.clocks && { clocks: outside.clocks }, ...outside.timers && { timers: outside.timers } };
  const mark = openMark(revoking.storage ?? (() => localStorage));
  const revoke = openRevoke(() => account.current().epoch, () => source.renew(), { ...time, storage: () => localStorage, random: bytes => crypto.getRandomValues(bytes), ...revoking });
  let joined: ReturnType<typeof joinPage> | null = null;
  const listener: AccountListener = { ...account.listener, signedIn: () => joined?.signedIn() ?? false, frame(frame, line) {
    if (frame.type === "revoke_result" || frame.type === "revoke_old") {
      // The one place at which the page says that access has ended by its own request. The goodbye after it can be held back.
      if (!revoke.frame(frame, line)) return;
      forget();
      joined?.goodbye("revoked");
      return;
    }
    // First the account, which ends the connection at a wrong one.
    account.listener.frame(frame, line);
    if (frame.type === "account") {
      minutes.account(frame.window as { until: number; count: number } | null);
      joined?.told(frame.state === "signed_in" ? (frame.expires as number) - (frame.now as number) : null);
      revoke.account(line, frame.state === "signed_in");
    }
    // The session is over with this text. The goodbye after it can be held back or get lost.
    if (frame.type === "signed_out") {
      forget();
      joined?.goodbye("signed_out");
    }
  }, goodbye(reason) {
    const next = account.listener.goodbye(reason);
    revoke.goodbye(reason);
    joined?.goodbye(reason);
    return next;
  } };
  // A view that comes after a goodbye, or on a page that is not signed in, is dropped before anybody can read it.
  // The next one after the account of the service is a whole view again.
  const guarded: RemoteStore = { ...store, receive: frame => joined?.isOut() ? "ok" : store.receive(frame) };
  const source = openRemote(guarded, listener, { ...given, async record(timers) {
    const found = await read(timers);
    browser = typeof found === "string" ? null : found.browser;
    if (typeof found !== "string") {
      minutes.start(found.workspace);
      mark.start(found.workspace, browser);
      joined?.start();
      revoke.start(found.workspace);
    }
    return found;
  } });
  // The first watcher, so the account knows of an end before any screen does.
  source.watchConnection(account.connection);
  source.watchConnection(next => {
    const connected = next.state === "online" || "connected" in next && next.connected === true;
    minutes.connection(next.state === "online", connected);
    revoke.connection(connected);
    if (next.state === "online") revoke.viewed();
  });
  joined = joinPage(source, account, enrol, revoke, now => now.state !== "error" ? null
    : now.reason === remoteText.notEnrolled ? "none" : now.reason === remoteText.unreadable ? "unreadable" : now.reason === remoteText.elsewhere ? "elsewhere" : null, { ...time, forget, mark });
  const { page, watchConnection, close } = joined;
  return { ...source, proof: account.proof, cover: minutes.cover, page, watchConnection, signOut: async () => await page.signOut() === null,
    close() {
      close();
      enrol.close();
      revoke.close();
      minutes.close();
      source.close();
      account.close();
    } };
}
