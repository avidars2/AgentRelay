// The account of a remote page, without a screen: whether this browser is signed in, why a
// connection ended, the sign-in, the sign-out and the proof for one action. It is the listener
// that source.ts has a place for. Nothing here is stored or logged, and what a screen reads
// holds no password, no challenge and no text of an action.
import type { Connection, Outcome } from "../../contracts.js";
import { ageMs, byeReasons, earlyTexts } from "../contracts/channel.js";
import type { ByeReason, Clocks, Timers } from "../contracts/ends.js";
import { limits } from "../contracts/wire.js";
import type { Said } from "./channel.js";
import { bytesOf } from "./keys.js";
import { answerOf, challengeOf, credentialBytes, isBrowserId, promptFor, textOf, type Wanted } from "./proof.js";
import { remoteText, remoteTiming, type AccountFrame, type AccountLine, type AccountListener } from "./source.js";
import type { Bytes } from "./seal.js";

export const accountTiming = {
  // The service lets a request live so long. It is counted here from the moment in which the page
  // asked, so this page never thinks that it has more time than there is.
  requestMs: 120_000,
  // An open dialog gets a new request after this time, so that every touch has 20 seconds.
  renewMs: 100_000,
  // How long a text may wait here for its place and its answer.
  answerMs: remoteTiming.requestMs,
  // After the source did not take a request for a proof.
  retryMs: 2_000
} as const;

export const accountText = {
  lost: "The connection was lost. Please touch once more.",
  no_answer: "No answer has come yet. Please confirm once more.",
  changed: "What you are asked to confirm has changed. Look at it again, then confirm it once more.",
  old: "This took too long. Please confirm once more.",
  not_ready: "This is not ready yet. Please try again in a moment.",
  busy: "Another request still waits for its answer. Nothing was sent.",
  dismissed: "Nothing was confirmed. You can try again.",
  not_sent: "This could not be sent in time. Nothing was sent. Please confirm once more.",
  empty: "Type your password first. Nothing was sent.",
  too_long: "This is too long to be sent. Nothing was sent.",
  failed: "This browser could not use its passkey. Nothing was sent.",
  ended: "The connection to the computer has ended. Nothing was confirmed.",
  sign_out: "The sign-out is not confirmed. Look whether this page is still signed in, then try again."
} as const;

type Method = "passkey" | "password";
// What the open dialog, or the sign-in of the locked page, waits for.
export type RequestState = {
  for: "sign_in" | "action";
  // asking: no tap counts yet. ready: the next tap may touch or send. proving: the prompt is open
  // or the proof is on its way. refused: the service takes no proof for this, and nothing asks
  // again by itself. too_large: nothing was sent.
  step: "asking" | "ready" | "proving" | "refused" | "too_large";
  // Null until the service has said it for this request.
  // STEP A: prove_with.minutes belongs beside it, the minutes that this proof would open.
  method: Method | null;
  // Why it was refused, or what became of the last try.
  message: string | null;
};
export type Standing =
  // This connection has told nothing about the account yet. Nothing may be shown as signed in,
  // proven or covered.
  | { at: "waiting" }
  | { at: "locked"; why: "no_proof" | "expired" | "clock"; needs: Method }
  // until: the end of the sign-in by the clock of this browser.
  // STEP A: account.window { until, count } belongs here and nowhere else, so that it goes with the
  // connection. end_window after a reload is part 5's page slice 5.
  | { at: "signed_in"; until: number; needs: Method }
  // A sealed goodbye. It stays until the next connection tells its account. stays: the page
  // connects only when the operator asks for it.
  | { at: "ended"; reason: ByeReason; stays: boolean };
export type AccountState = Standing & {
  // The last one that the service told, also after the connection ended. "Revoke all" names it.
  epoch: number | null;
  // The last sign-out holds only until the service starts again.
  signOutUnsaved: boolean;
  request: RequestState | null;
};

type Again = "lost" | "no_answer" | "changed" | "old" | "not_ready" | "busy" | "dismissed" | "not_sent" | "empty" | "too_long" | "failed" | "ended";
// Nothing was proven and nothing was done. It takes a new tap, and never happens by itself.
export type NotProven = { result: "again"; why: Again; message: string };
export type Proven =
  // The sign-in was taken. The state says "signed_in" once the service has told the account.
  | { result: "proved" }
  // What came of the action.
  | { result: "outcome"; outcome: Outcome }
  // The service did not take this proof, such as a wrong password. It does not say which.
  | { result: "refused"; message: string }
  | NotProven;
export type SignedOut = { result: "signed_out"; saved: boolean } | { result: "not_confirmed"; message: string } | NotProven;

export type AccountOptions = {
  // The id of this browser from its enrolment, 32 characters of hex. Null while nobody knows it.
  browser(): string | null;
  // The view may not be shown any more. Called before the state says so.
  forget(): void;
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
  // For a dialog when it opens and whenever its action changes, and for the locked page. It asks
  // for the challenge and opens no prompt. While it is held, a new request follows by itself after
  // a lost connection and when the old one gets too old. The same action again changes nothing.
  prepare(what: Wanted): void;
  // Directly in the tap, with what the dialog shows at that moment. The prompt opens in this call.
  touch(what: Wanted): Promise<Proven>;
  // The same with a password. The field is empty when this returns, whatever comes of it.
  enter(what: Wanted, field: { value: string }): Promise<Proven>;
  // The dialog has closed. An open prompt goes away.
  release(): void;
  signOut(): Promise<SignedOut>;
  close(): void;
};

// After these the page connects again only when the operator asks for it.
const stays: readonly ByeReason[] = ["removed", "revoked", "locked", "off", "idle"];
// The sign-in goes on after these, so what is on the screen may stay.
const keepsView: readonly ByeReason[] = ["shutdown", "slow", "tabs", "busy"];

type Moment = readonly [wall: number, steady: number];
type Here = { key: string; line: AccountLine; signedIn: boolean; needs: Method };
// What the service gave for the text of the desk. ref is used up by one try.
type Given = { ref: string; method: Method; line: AccountLine; at: Moment; challenge: Bytes | null; credential: Bytes | null };
// What a dialog holds. Another text is another desk, so nothing of the old one can be used for it.
type Desk = {
  readonly text: string | null;
  step: RequestState["step"];
  given: Given | null;
  message: string | null;
  // Ends the open prompt.
  prompt: ((result: NotProven) => void) | null;
};
// The one text of this account that has no answer yet.
type Open = { said: Said; timer: unknown; at: Moment } & (
  | { kind: "begin"; desk: Desk }
  | { kind: "prove"; desk: Desk; ref: string; pressed: number; tell(result: Proven): void }
  | { kind: "sign_out"; tell(result: SignedOut): void }
);

const encoder = new TextEncoder();
const sizeOf = (text: string) => encoder.encode(text).length;
const again = (why: Again): NotProven => ({ result: "again", why, message: accountText[why] });
const hexOf = (data: Uint8Array) => Array.from(data, byte => byte.toString(16).padStart(2, "0")).join("");
const timeOf = (wall: number) => new Date(Math.ceil(wall / 1_000) * 1_000).toLocaleTimeString("en-GB");
const fields = (value: unknown) => (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
const isMethod = (value: unknown): value is Method => value === "passkey" || value === "password";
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
  let signOutUnsaved = false;
  let here: Here | null = null;
  let desk: Desk | null = null;
  let open: Open | null = null;
  // For the next request of the desk.
  let timer: unknown;
  // Actions of which an attempt may have happened. Only the service's own answer takes one out.
  const doubtful = new Set<string>();

  const now = (): Moment => [clocks.wall(), clocks.steady()];
  // The larger of both clocks, and one without a number has gone too far.
  function since(then: Moment) {
    const at = now();
    const passed = Math.max(0, at[0] - then[0], at[1] - then[1]);
    return Number.isFinite(passed) ? passed : Infinity;
  }
  function current(): AccountState {
    const request: RequestState | null = desk && { for: desk.text === null ? "sign_in" : "action", step: desk.step,
      method: desk.given?.method ?? null, message: desk.message };
    return { ...standing, epoch, signOutUnsaved, request };
  }
  function tell() {
    const state = current();
    for (const call of [...watchers]) safely(() => call(state));
  }

  // --- The request for a proof ---

  // Takes the desk away. A proof that has left goes on, and its answer still reaches whoever gave it.
  function drop(why: Again) {
    const old = desk;
    desk = null;
    timers.clear(timer);
    old?.prompt?.(again(why));
  }
  // Asks for the challenge of the desk, if nothing else is open. Whatever ends that calls this again.
  function ask() {
    const mine = desk;
    if (!mine || mine.step !== "asking" || open || !here) return;
    timers.clear(timer);
    mine.given = null;
    const frame = mine.text === null ? { type: "prove_begin", purpose: "sign_in" } : { type: "prove_begin", purpose: "action", body: mine.text };
    const at = now(), said = here.line.say(JSON.stringify(frame));
    if (!said) timer = timers.set(ask, accountTiming.retryMs);
    else begin({ kind: "begin", desk: mine, said, at, timer: undefined });
  }
  function begin(next: Open) {
    open = next;
    next.timer = timers.set(() => late(next), accountTiming.answerMs);
  }
  function answered() {
    const request = open;
    if (request) timers.clear(request.timer);
    open = null;
    return request;
  }
  // The time for an answer is over. A text that never left is taken back. One that did keeps its
  // place, because its answer names no request and would be taken for that of the next one.
  function late(request: Open) {
    if (open !== request) return;
    if (!request.said.drop() && request.said.number !== null) {
      if (request.kind === "prove") unanswered(request, "no_answer", remoteText.noAnswer);
      if (request.kind === "sign_out") request.tell({ result: "not_confirmed", message: accountText.sign_out });
      return tell();
    }
    answered();
    if (request.kind === "prove") retry(request.desk, "not_sent", request.tell);
    if (request.kind === "sign_out") request.tell(again("not_sent"));
    ask();
    tell();
  }
  // A proof left, and nobody knows what came of it.
  function unanswered(request: Open & { kind: "prove" }, why: Again, start: string) {
    const { text } = request.desk;
    if (text === null) return retry(request.desk, why, request.tell);
    doubtful.add(operationOf(text));
    request.tell({ result: "outcome", outcome: { status: "unknown", message: `${start} ${remoteText.until(timeOf(request.pressed + ageMs))}` } });
    if (desk === request.desk) drop("ended");
  }
  // Nothing was proven, and the dialog is still there. It gets a new request and says why.
  function retry(mine: Desk, why: Again, say: (result: NotProven) => void) {
    if (desk === mine) Object.assign(mine, { step: "asking", given: null, message: accountText[why] } satisfies Partial<Desk>);
    say(again(why));
  }

  function prepare(what: Wanted) {
    const text = textOf(what);
    if (desk && desk.text === text && desk.step !== "refused") return;
    drop("changed");
    const allowed = !here || here.signedIn === (text !== null);
    // Already signed in.
    if (!allowed && text === null) return tell();
    const large = text !== null && sizeOf(text) > limits.intentBytes;
    desk = { text, given: null, prompt: null, step: !allowed ? "refused" : large ? "too_large" : "asking",
      message: !allowed ? remoteText.session : large ? remoteText.tooLarge : null };
    ask();
    tell();
  }

  function onChallenge(frame: AccountFrame) {
    if (open?.kind !== "begin") return wrong();
    const { ref, nonce: text, expires, method, credential: id } = frame;
    const nonce = bytesOf(text), credential = method === "passkey" ? credentialBytes(id) : null;
    // A passkey browser takes no password, so a service that asks it for one is not believed.
    if (typeof ref !== "string" || !ref || !nonce || !Number.isSafeInteger(expires) || (expires as number) <= 0 || !isMethod(method) ||
      method !== here!.needs || (method === "passkey" ? !credential : id !== null)) return wrong();
    const { desk: mine, at } = answered() as Open & { kind: "begin" };
    // The dialog shows something else by now. This challenge is for the old text and is not kept.
    if (desk !== mine) return ask();
    const { line } = here!, fresh: Given = { ref, method, line, at, challenge: null, credential };
    mine.given = fresh;
    const ready = () => {
      mine.step = "ready";
      timers.clear(timer);
      timer = timers.set(() => renew(mine), Math.max(1, accountTiming.renewMs - since(at)));
    };
    if (method === "password") return ready();
    const browser = options.browser();
    const failed = () => { mine.step = "refused"; mine.message = accountText.failed; };
    if (!isBrowserId(browser)) return failed();
    // Here and not in the tap, where nothing may be waited for.
    challengeOf({ hash: line.hash, browser, nonce, expires: expires as number, text: mine.text }, outside.subtle).then(challenge => {
      if (desk !== mine || mine.given !== fresh) return;
      fresh.challenge = challenge;
      ready();
    }, () => { if (desk === mine && mine.given === fresh) failed(); }).then(tell);
  }
  function renew(mine: Desk) {
    if (desk !== mine || mine.step !== "ready" || since(mine.given!.at) < accountTiming.renewMs) return;
    mine.step = "asking";
    ask();
    tell();
  }

  // --- The proof ---

  // What a tap may use now, by what the dialog shows in this moment, or why it may use nothing.
  function usable(what: Wanted, method: Method): { mine: Desk; use: Given } | NotProven {
    const text = textOf(what);
    if (!desk || desk.text !== text) {
      const why = desk ? "changed" : "not_ready";
      prepare(what);
      // Said on the new desk too. The tap itself is over, and nothing goes on from it.
      const made = desk as Desk | null;
      if (made?.step === "asking" && why === "changed") made.message = accountText.changed;
      return again(why);
    }
    const mine = desk, use = mine.given;
    if (!here) return again("lost");
    if (mine.step === "proving") return again("busy");
    if (mine.step !== "ready" || !use || use.method !== method) return again("not_ready");
    if (open) return again("busy");
    if (since(use.at) >= accountTiming.requestMs) {
      mine.step = "asking";
      ask();
      return again("old");
    }
    return { mine, use };
  }
  // seen is read in here, when the proof is there. So it is a new message and not as old as the tap
  // that opened the prompt.
  function send(mine: Desk, { ref, line }: Given, proof: object, say: (result: Proven) => void) {
    const text = JSON.stringify({ type: "prove", ref, ...proof });
    // A larger one would end the connection, also after the first view.
    if (sizeOf(text) > earlyTexts.bodyBytes) {
      mine.step = "ready";
      return say(again("too_long"));
    }
    const at = now(), said = line.say(text);
    if (!said) {
      retry(mine, "lost", say);
      return ask();
    }
    mine.step = "proving";
    mine.given = { ...mine.given!, challenge: null };
    begin({ kind: "prove", desk: mine, ref, pressed: at[0], said, at, timer: undefined, tell: say });
  }

  function touch(what: Wanted): Promise<Proven> {
    const found = usable(what, "passkey");
    if ("result" in found) {
      tell();
      return Promise.resolve(found);
    }
    const { mine, use } = found, stop = new AbortController();
    const left = Math.max(1, Math.floor(accountTiming.requestMs - since(use.at)));
    let asked: Promise<unknown>;
    // The first thing that happens in a tap that counts. An await before it would lose the tap.
    try { asked = outside.prompt({ publicKey: promptFor(use.challenge!, use.credential!, left), signal: stop.signal }); }
    catch { return Promise.resolve(again("failed")); }
    return new Promise(resolve => {
      const end = (result: NotProven) => {
        if (mine.prompt !== end) return;
        mine.prompt = null;
        stop.abort();
        resolve(result);
      };
      const back = (why: Again) => {
        if (mine.prompt !== end) return;
        mine.step = "ready";
        mine.message = accountText[why];
        end(again(why));
        // It may have become too old while the prompt was open.
        renew(mine);
        tell();
      };
      mine.prompt = end;
      mine.step = "proving";
      mine.message = null;
      asked.then(credential => {
        // The dialog, its text or the connection is another one. That has been told already.
        if (mine.prompt !== end) return;
        const passkey = answerOf(credential);
        if (!passkey) return back("failed");
        mine.prompt = null;
        send(mine, use, { passkey }, resolve);
        tell();
      }, (error: unknown) => back(fields(error).name === "NotAllowedError" ? "dismissed" : "failed"));
      tell();
    });
  }
  function enter(what: Wanted, field: { value: string }): Promise<Proven> {
    const password = field.value;
    field.value = "";
    const found = usable(what, "password");
    return new Promise(resolve => {
      if ("result" in found) resolve(found);
      // It would cost one of the five tries.
      else if (!password) resolve(again("empty"));
      else {
        found.mine.message = null;
        send(found.mine, found.use, { password }, resolve);
      }
      tell();
    });
  }

  function signOut(): Promise<SignedOut> {
    if (!here) return Promise.resolve(again("lost"));
    // On a locked page it would end the connection.
    if (!here.signedIn) return Promise.resolve(again("not_ready"));
    if (open || desk?.prompt) return Promise.resolve(again("busy"));
    const at = now(), said = here.line.say('{"type":"sign_out"}');
    if (!said) return Promise.resolve(again("not_sent"));
    return new Promise(resolve => begin({ kind: "sign_out", said, at, timer: undefined, tell: resolve }));
  }

  // --- What the service says ---

  function onAccount(frame: AccountFrame, line: AccountLine) {
    const { now: sent, epoch: told, state, expires, why, needs } = frame;
    if (!Number.isFinite(sent) || !Number.isSafeInteger(told) || (told as number) <= 0 || !isMethod(needs)) return wrong();
    const signedIn = state === "signed_in";
    if (signedIn ? !Number.isFinite(expires) || why !== null
      : state !== "locked" || expires !== null || !["no_proof", "expired", "clock"].includes(why as string)) return wrong();
    const key = hexOf(line.hash);
    // The old connection has ended without a word.
    if (here && here.key !== key) lose(null);
    here = { key, line, signedIn, needs };
    epoch = told as number;
    if (signedIn) {
      signOutUnsaved = false;
      standing = { at: "signed_in", until: clocks.wall() + (expires as number) - (sent as number), needs };
    } else {
      safely(options.forget);
      standing = { at: "locked", why: why as "no_proof" | "expired" | "clock", needs };
    }
    // A sign-in that is not needed any more, or an action that needs one first.
    if (desk && signedIn !== (desk.text !== null)) drop("ended");
    ask();
  }
  function onRefused({ body }: AccountFrame) {
    const { message } = fields(body);
    if (typeof message !== "string" || !open || open.kind === "sign_out") return wrong();
    const request = answered() as Exclude<Open, { kind: "sign_out" }>, { desk: mine } = request;
    const doubt = mine.text !== null && doubtful.has(operationOf(mine.text));
    const text = doubt ? remoteText.uncertain : message;
    if (request.kind === "begin") {
      if (desk === mine) Object.assign(mine, { step: "refused", message: text } satisfies Partial<Desk>);
    } else {
      // The request is used up. The next try needs another one, and a tap of its own.
      if (desk === mine) Object.assign(mine, { step: "asking", given: null, message: text } satisfies Partial<Desk>);
      request.tell(doubt ? { result: "outcome", outcome: { status: "unknown", message: text } } : { result: "refused", message });
    }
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
    if (open?.kind !== "prove" || frame.ref !== open.ref || (frame.type === "proved") !== (open.desk.text === null)) return wrong();
    if (frame.type === "outcome" && !Number.isInteger(frame.status)) return wrong();
    const { desk: mine, tell: say } = answered() as Open & { kind: "prove" };
    if (desk === mine) drop("ended");
    if (mine.text === null) say({ result: "proved" });
    else {
      const operation = operationOf(mine.text);
      const outcome = outcomeOf(frame.status as number, frame.body, doubtful.has(operation));
      if (outcome.status === "unknown") doubtful.add(operation);
      else doubtful.delete(operation);
      say({ result: "outcome", outcome });
    }
    ask();
  }

  // The connection is over, with a goodbye or without one.
  function lose(reason: ByeReason | null) {
    here = null;
    const why = reason && stays.includes(reason) ? "ended" : "lost";
    const request = answered();
    if (request?.kind === "sign_out") request.tell(reason ? again("ended") : { result: "not_confirmed", message: accountText.sign_out });
    if (request?.kind === "prove") {
      if (request.said.number === null) retry(request.desk, why, request.tell);
      else unanswered(request, why, remoteText.cut);
    }
    if (why === "ended") drop(why);
    if (desk && desk.step !== "too_large") {
      timers.clear(timer);
      const touched = desk.prompt;
      Object.assign(desk, { step: "asking", given: null, ...touched && { message: accountText.lost } } satisfies Partial<Desk>);
      touched?.(again("lost"));
    }
    standing = reason ? { at: "ended", reason, stays: stays.includes(reason) } : { at: "waiting" };
  }

  return {
    listener: {
      frame(frame, line) {
        // Nothing counts before the account of its own connection.
        if (frame.type !== "account" && here?.key !== hexOf(line.hash)) return wrong();
        switch (frame.type) {
          case "account": onAccount(frame, line); break;
          case "prove_with": onChallenge(frame); break;
          case "refused": onRefused(frame); break;
          case "proved": case "outcome": onProven(frame); break;
          case "signed_out": {
            if (open?.kind !== "sign_out" || typeof frame.saved !== "boolean") return wrong();
            const request = answered() as Open & { kind: "sign_out" };
            signOutUnsaved = !frame.saved;
            request.tell({ result: "signed_out", saved: frame.saved });
          }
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
    current,
    watch(call) {
      watchers.add(call);
      safely(() => call(current()));
      return () => { watchers.delete(call); };
    },
    prepare, touch, enter,
    release() {
      drop("dismissed");
      tell();
    },
    signOut,
    close() {
      watchers.clear();
      lose("shutdown");
      drop("ended");
    }
  };
}
