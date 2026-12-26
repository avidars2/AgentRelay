import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Intent } from "../../../dashboard/src/contracts.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import { changedMeanwhile, remoteProofNeeded, remoteRefusalOf, ruleOf, type Facts, type Move, type Need } from "../../../dashboard/src/shared/remote-role.js";
import type { ProofNote } from "../../../dashboard/src/live/contracts/service.js";
import type { Covering, Proof } from "../host/requests.js";
import type { Session } from "../host/sessions.js";
import { wholeTime } from "./records.js";
import type { Proven, RemoteState } from "./state.js";
import { createWindows, type CoveringTime, type Opened, type Window } from "./window.js";

// The requests for a proof, what each one is bound to, the objects that let one kept action
// through the door, and which actions need none. The frames are prove_begin, prove and covered, see
// channel.md. What an action needs is decided in dashboard/src/shared/remote-role.ts.

// A request lives this long. At exactly this age it still counts.
export const requestMs = 120_000;
export const purposes = { sign_in: 1, action: 2, creation: 3, first_use: 4 } as const;
export type Purpose = keyof typeof purposes;

// One connection of an enrolled browser. session is asked anew each time, because a locked
// page has none and gets one later. Its id is the id of the browser.
export type ProofChannel = {
  readonly browser: string;
  // The handshake hash, 32 bytes. It names this one connection.
  readonly handshake: Uint8Array;
  readonly session: Session | null;
  isOpen(): boolean;
};

export type ProofOptions = {
  state: RemoteState;
  // Reads what a page wants to be done, as strictly as the layer that will do it.
  read(input: unknown): { intent: Intent } | { problem: string };
  // What is stored now. Both are asked anew for each question, see role.ts.
  facts(): Facts;
  policy(): number;
  // For how long a proof covers other actions, see minutes.ts, and the freezes of the task service. Each
  // ends that time and the open requests for a proof of an action. The service has room for one listener, so
  // give this to one caller. Missing: a proof covers no other action, and nobody here hears of a freeze.
  covering?: CoveringTime;
  clock: () => number;
  // Milliseconds since some moment. Nobody can set it.
  steady: () => number;
};

// The general sentence of the host. A page that is not signed in learns nothing else. A signed-in
// one can get a fixed sentence of remote-role.ts in its place.
export type RefusedFrame = { type: "refused"; status: 403; body: { status: "denied"; code: "forbidden"; message: string } };
export const refusedFrame: RefusedFrame = Object.freeze({ type: "refused", status: 403,
  body: Object.freeze({ status: "denied", code: "forbidden", message: "This action is not allowed from here. This attempt did nothing." }) });
export type ProveWith = {
  type: "prove_with"; ref: string; nonce: string; expires: number; method: "passkey" | "password";
  // The only passkey that counts. Null for a password.
  credential: string | null;
  // For up to how many minutes this proof also covers other actions in this browser. 0: only this one.
  minutes: number;
};
const refusedWith = (message: string | null): RefusedFrame => message === null ? refusedFrame
  : { type: "refused", status: 403, body: { status: "denied", code: "forbidden", message } };
// why stays in the service. send is what the page gets.
type Refused = { ok: false; why: Extract<Proven, { ok: false }>["why"] | "form" | "over" | "too_large" | "not_signed_in" | "kind" | "stale" | "unconfirmed"; send: RefusedFrame };
export type Begun = { ok: true; send: ProveWith } | Refused;
export type ProofResult = Refused
  // at is stored already. Whoever begins the session asks holds() in the same turn. It says
  // no as well once the time of the request is up.
  | { ok: true; purpose: "sign_in"; at: number; holds(): boolean; send: { type: "proved"; ref: string } }
  // For the door, exactly these three objects. The page gets the door's answer. holds() is
  // for the end of the sign-in, which this proof moves too.
  | { ok: true; purpose: "action"; at: number; holds(): boolean; action: object; session: Session; given: Proof; send: null;
    // The time that it opened, for the page that gave it and nobody else.
    window: Opened | null };
// The answer to a covered action finds its place by the name that the page chose.
export type OutcomeFrame = { type: "outcome"; ref: string; status: number; body: unknown };
export type Covered = { ok: false; send: OutcomeFrame | RefusedFrame }
  // For the door, exactly these three objects.
  | { ok: true; ref: string; action: object; session: Session; given: Covering };

// The one place that says what a proof is bound to: 32 bytes, whose request it is, and what
// has to go on for it. Should connections break while the operator looks at the prompt of a
// phone, only this changes. An enrolment asks it too.
export function bindingOf(channel: ProofChannel): { bytes: Uint8Array; owner: object; still: () => boolean } {
  return { bytes: channel.handshake, owner: channel, still: () => channel.isOpen() };
}

const label = Buffer.from("AgentRelay proof 1\0");
const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest();

// What a passkey signs. Every field has a fixed length. action is the text as it was sent.
export function challengeOf(of: { binding: Uint8Array; browser: string; nonce: Uint8Array; expires: number; purpose: Purpose; action: string | null }): Buffer {
  const browser = Buffer.from(of.browser, "hex"), expires = Buffer.alloc(8);
  if (of.binding.length !== 32 || browser.length !== 16 || of.nonce.length !== 32 || (of.action !== null) !== (of.purpose === "action")) {
    throw RangeError("Not the fields of a challenge");
  }
  expires.writeBigUInt64BE(BigInt(of.expires));
  return sha256(Buffer.concat([label, of.binding, browser, of.nonce, expires, Buffer.from([purposes[of.purpose]]),
    of.action === null ? Buffer.alloc(32) : sha256(of.action)]));
}

// Whether something that begins now is still young enough, by the clock that says more. A
// clock that gives no number says no.
export function lifeFrom({ clock, steady }: Pick<ProofOptions, "clock" | "steady">, ms = requestMs) {
  const [wall, even] = [clock(), steady()];
  return { expires: wall + ms, fresh: () => Math.max(clock() - wall, steady() - even) <= ms };
}

// Half a character would be hashed as another one than the action has.
const half = (text: string) => /\p{Surrogate}/u.test(text);

function freezeDeep<T>(value: T): T {
  if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(freezeDeep);
  return value;
}

const beginFrame = z.discriminatedUnion("purpose", [
  z.strictObject({ type: z.literal("prove_begin"), purpose: z.literal("sign_in") }),
  z.strictObject({ type: z.literal("prove_begin"), purpose: z.literal("action"), body: z.string() })
]);
// The lengths are looked at where the fields are read.
const proveFrame = z.union([
  z.strictObject({ type: z.literal("prove"), ref: z.string(), password: z.string() }),
  z.strictObject({ type: z.literal("prove"), ref: z.string(), passkey: z.strictObject({
    clientData: z.string(), authenticatorData: z.string(), signature: z.string(), id: z.string(), userHandle: z.string().optional() }) })
]);

// ref is no secret and decides nothing.
const coveredFrame = z.strictObject({ type: z.literal("covered"), ref: z.string().regex(/^[\w-]{1,64}$/), value: z.string(), policyVersion: z.int(), body: z.string() });

type Wanted = { action: object; session: Session;
  // The policy version that the request was made under.
  policy: number };
type Request = {
  ref: string; challenge: Buffer;
  // stands: nothing has changed, and the connection and its session are the same. still: that,
  // and there is time left.
  stands: () => boolean; still: () => boolean;
  // All of that is so, but for a rule or the task, which is another one now.
  moved: () => boolean;
  wanted: Wanted | null;
  // The choice of the minutes that the page was told of. Null: this proof covers nothing else.
  change: number | null;
};

export type Proofs = ReturnType<typeof createProofs>;

export function createProofs({ state, read, facts, policy, covering, clock, steady }: ProofOptions) {
  // How many freezes there were. A request for a proof of an action ends with each of them, also with one
  // that changed nothing and raised no version. Whoever freezes may trust that no older touch lifts it.
  let freezes = 0;
  const windows = createWindows({ state, clock, steady, covering: covering && {
    minutes: () => covering.minutes(), onFreeze: end => covering.onFreeze(() => { freezes++; end(); }) } });
  // One for each owner. A new one replaces it.
  const open = new WeakMap<object, Request>();
  // Those whose password waits or is being hashed. They can ask for nothing new meanwhile.
  const busy = new WeakSet<object>();
  // What each object stands for that was made here. Nothing else can get in, so a copy or
  // one that was made by hand stands for nothing.
  const made = new WeakMap<object, { action: object; session: Session; still: () => boolean; moved: () => boolean }>();
  // The same for a covered action. An object is in one of the two at most, so none can pass as
  // the other kind.
  const covers = new WeakMap<object, { action: object; session: Session; policy: number; window: Window; here: () => boolean }>();
  // What the page may hear of one that the door has just refused. why() takes it out.
  const said = new WeakMap<object, string>();

  const refuse = (why: Refused["why"], message: string | null = null): Refused => ({ ok: false, why, send: refusedWith(message) });

  // What this action is and needs now. Whatever is not known or throws is only for the machine.
  function judge(intent: Intent): { move: Move | null; need: Need; covered: boolean } {
    try { return ruleOf(intent, facts()); } catch { return { move: null, need: "machine", covered: false }; }
  }
  // Whether an approval names a task that is not there. It is only for the machine, but nothing
  // of it is hidden, so that reason would be wrong.
  const noTask = (intent: Intent) => { try { return "taskId" in intent && intent.taskId !== null && facts().taskOf(intent.taskId) === null; } catch { return true; } };
  const isCut = (intent: Intent) => { try { return "taskId" in intent && intent.taskId !== null && facts().taskOf(intent.taskId)?.cut === true; } catch { return false; } };
  const needOf = (intent: Intent) => judge(intent).need;
  // What a signed-in page hears of it. It decides nothing.
  function told(intent: Intent): string | null {
    const { move } = judge(intent);
    if (!move || !intent.operationId.startsWith("relay:")) return null;
    const part = ["approve_hidden", "verify_hidden", "resolve_hidden"].includes(move);
    return part && noTask(intent) ? null : remoteRefusalOf(move, part && isCut(intent));
  }
  // Whether a rule or the task is another one than in the moment of prove_begin.
  function isOther(intent: Intent, kept: number): boolean {
    try { return policy() !== kept || ("taskVersion" in intent && facts().taskOf(intent.taskId)?.version !== intent.taskVersion); } catch { return false; }
  }

  // Why a proof does not help this action. One that is free needs none, so none is taken.
  function flaw(intent: Intent): "kind" | "stale" | "unconfirmed" | null {
    if (!intent.operationId.startsWith("relay:") || needOf(intent) !== "proof") return "kind";
    // Another version than the one that was judged. One to come would let the action run on a text
    // that nobody has seen.
    if ("taskVersion" in intent && facts().taskOf(intent.taskId)?.version !== intent.taskVersion) return "stale";
    if (intent.kind !== "session" || intent.confirmed) return null;
    // Tier C comes back after its end only when the operator says so.
    const { now, endOf, agentOf } = facts();
    return agentOf(intent.agentId)?.tier === "C" && (endOf(intent.agentId) ?? 0) <= now ? "unconfirmed" : null;
  }

  // Everything that can be refused without a proof is refused here, or the operator would
  // touch in vain.
  function wantedFrom(body: string, session: Session | null, browser: string): Wanted | Refused {
    if (!session || session.id !== browser || !(session.expires > clock())) return refuse("not_signed_in");
    // Before anything is parsed.
    if (Buffer.byteLength(body) > limits.intentBytes) return refuse("too_large");
    let intent: Intent, kept: number;
    // Outside code is asked in here. What it throws is a no.
    try {
      if (half(body)) return refuse("form");
      // It can also be written as an escape, in a value or in the name of a field.
      const parsed = read(JSON.parse(body, (name, value: unknown) => {
        if (half(name) || (typeof value === "string" && half(value))) throw Error("Half a character");
        return value;
      }));
      if (!("intent" in parsed)) return refuse("form");
      ({ intent } = parsed);
      // A handoff names none, and one that is named could be a version to come. So the one of
      // now is always kept. Read before the rule is asked.
      kept = policy();
      const why = flaw(intent) ?? ("policyVersion" in intent && intent.policyVersion !== kept ? "stale" : null);
      if (why) return refuse(why, why === "stale" ? changedMeanwhile : why === "kind" ? told(intent) : null);
    } catch {
      return refuse("form");
    }
    return { action: freezeDeep(intent), session, policy: kept };
  }

  return {
    windows,
    // prove_begin. frame is what JSON.parse made of the text.
    begin(channel: ProofChannel, frame: unknown): Begun {
      const { bytes, owner, still } = bindingOf(channel);
      if (busy.has(owner)) return refuse("busy");
      open.delete(owner);
      const asked = beginFrame.safeParse(frame);
      if (!asked.success) return refuse("form");
      const row = state.browser(channel.browser);
      if (!state.open || row?.state !== "active" || still() !== true) return refuse("not_now");
      const { data } = asked, { session } = channel;
      const wanted = data.purpose === "action" ? wantedFrom(data.body, session, row.id) : null;
      if (wanted && "ok" in wanted) return wanted;

      const nonce = randomBytes(32), ref = randomBytes(16).toString("base64url");
      // A locked page has no session, and then it must not have got one meanwhile.
      // What throws in here is a no.
      const here = () => still() === true && channel.session === session;
      const before = freezes;
      const ticket = state.guard.ticket([row.id], () => here() && (!wanted || (freezes === before && policy() === wanted.policy)));
      // The same without the rules, only to tell the page why.
      const place = state.guard.ticket([row.id], here);
      const stands = () => ticket.holds();
      const { expires, fresh } = lifeFrom({ clock, steady });
      const inTime = () => fresh() && (session === null || session.expires > clock());
      if (!wholeTime(expires - requestMs)) return refuse("not_now");
      const set = wanted && judge(wanted.action as Intent).covered ? windows.now() : null;
      const covered = set && set.change !== null && set.minutes > 0 ? set : null;
      const challenge = challengeOf({ binding: bytes, browser: row.id, nonce, expires, purpose: data.purpose,
        action: data.purpose === "action" ? data.body : null });
      open.set(owner, { ref, challenge, wanted, stands, change: covered?.change ?? null,
        still: () => inTime() && stands(),
        moved: () => wanted !== null && inTime() && place.holds() && (freezes !== before || isOther(wanted.action as Intent, wanted.policy)) });
      return { ok: true, send: { type: "prove_with", ref, nonce: nonce.toString("base64url"), expires, method: row.method,
        credential: row.passkey?.id ?? null, minutes: covered?.minutes ?? 0 } };
    },

    // prove. The request is taken out before anything is looked at, so a try that fails
    // uses it up.
    async prove(channel: ProofChannel, frame: unknown): Promise<ProofResult> {
      const { owner } = bindingOf(channel);
      const request = open.get(owner);
      open.delete(owner);
      const sent = proveFrame.safeParse(frame);
      if (!request || !sent.success) return refuse("form");
      const { data } = sent, { stands, still, moved, wanted, ref, change } = request;
      // For whoever is signed in and names the open request. It is asked before the proof is checked,
      // so a wrong one hears it too. It tells only what the view shows.
      const other = () => moved() ? changedMeanwhile : null;
      if (data.ref !== ref) return refuse("form");
      if (!still()) return refuse("over", other());
      let result;
      if ("passkey" in data) result = state.provePasskey(channel.browser, data.passkey, request.challenge, still);
      else {
        busy.add(owner);
        try { result = await state.provePassword(channel.browser, data.password, still); } finally { busy.delete(owner); }
      }
      if (!result.ok) {
        // A wrong password, a wrong signature or a counter that went back. Whoever cannot prove who he
        // is does not go on by an earlier proof. A request that ended for another reason ends nothing.
        if (result.why === "refused") windows.end(channel.browser);
        return refuse(result.why);
      }
      // The answer took some turns of its own, and a revoke can fall into them. The time was
      // looked at before the proof was stored, so it is not asked again.
      if (!stands()) return refuse("changed", other());
      const { at } = result;
      if (!wanted) return { ok: true, purpose: "sign_in", at, holds: still, send: { type: "proved", ref } };
      const note: ProofNote = { method: "passkey" in data ? "passkey" : "password", at };
      const given = Object.freeze({ ...note }) as Proof;
      made.set(given, { action: wanted.action, session: wanted.session, still, moved });
      // Only for a proof that the page was told would cover more, and only while its own action is still
      // good and covered. A sign-in opens none. A one-time key must never open one either, so whoever
      // adds that way of proving asks for the method here.
      const intent = wanted.action as Intent;
      const good = () => { try { return flaw(intent) === null && judge(intent).covered; } catch { return false; } };
      const window = change !== null && still() && good() ? windows.open({ browser: channel.browser, session: wanted.session, note, change }) : null;
      return { ok: true, purpose: "action", at, holds: still, action: wanted.action, session: wanted.session, given, send: null, window };
    },

    // covered: an action for which an earlier proof in this browser is enough. It gives an object that
    // counts as a proof does for one question of the door, and is never one.
    cover(channel: ProofChannel, frame: unknown): Covered {
      const asked = coveredFrame.safeParse(frame);
      if (!asked.success) return { ok: false, send: refusedFrame };
      const { ref, value, policyVersion, body } = asked.data, { browser, session } = channel;
      const no = (message: string | null): Covered => {
        const { status, body } = refusedWith(message);
        return { ok: false, send: { type: "outcome", ref, status, body } };
      };
      const window = session && windows.find(browser, session, value);
      if (!window) {
        windows.look();
        return no(session && remoteProofNeeded);
      }
      const wanted = wantedFrom(body, session, browser);
      if ("ok" in wanted) return no(wanted.send.body.message);
      // The version that the page showed. Not every action names it by itself.
      if (wanted.policy !== policyVersion) return no(changedMeanwhile);
      if (!judge(wanted.action as Intent).covered) return no(told(wanted.action as Intent));
      const given = Object.freeze({ covering: true, ...window.note }) as Covering;
      covers.set(given, { ...wanted, window, here: () => channel.isOpen() });
      return { ok: true, ref, action: wanted.action, session, given };
    },

    // The rule for the door of the relay. The door asks it directly before the action runs.
    // Each object is good for one question, whatever the answer is. Whatever throws is a no.
    allows(input: object, session: Session, given: Proof | Covering | null): boolean {
      try {
        const cover = given !== null && covers.get(given);
        if (given !== null && cover) {
          covers.delete(given);
          const intent = input as Intent;
          if (cover.action !== input || cover.session !== session || !cover.here()) return false;
          // Everything once more, because a freeze or another end can fall in between.
          if (!windows.holds(cover.window)) {
            said.set(given, remoteProofNeeded);
            windows.look();
            return false;
          }
          if (policy() === cover.policy && flaw(intent) === null && judge(intent).covered) {
            cover.window.count++;
            return true;
          }
          const why = isOther(intent, cover.policy) ? changedMeanwhile : told(intent);
          if (why) said.set(given, why);
          return false;
        }
        if (given !== null) {
          const stands = made.get(given);
          if (!stands) return false;
          made.delete(given);
          // Only what was parsed and frozen in begin() is ever kept.
          if (stands.action !== input || stands.session !== session) return false;
          if (flaw(input as Intent) === null && stands.still()) return true;
          if (stands.moved()) said.set(given, changedMeanwhile);
          return false;
        }
        // Without a proof only what is free. The action layer reads the same object in this turn.
        if (!state.open || state.browser(session.id)?.state !== "active") return false;
        const parsed = read(input);
        return "intent" in parsed && parsed.intent.operationId.startsWith("relay:") && needOf(parsed.intent) === "nothing";
      } catch { return false; }
    },

    // What the door may tell the page after a no of allows(), in the same turn. Null: nothing
    // but the general sentence. With a proof that is so for everything but one that was
    // checked and that a change has overtaken, because the page has to know that asking again helps.
    // A covered action can also hear that it needs a proof of its own now.
    why(input: object, session: Session, given: Proof | Covering | null): string | null {
      try {
        const late = given === null ? null : said.get(given) ?? null;
        if (given !== null) said.delete(given);
        if (!state.open || state.browser(session.id)?.state !== "active") return null;
        if (given !== null) return late;
        const parsed = read(input);
        return "intent" in parsed ? told(parsed.intent) : null;
      } catch { return null; }
    }
  };
}
