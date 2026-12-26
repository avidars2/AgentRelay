import { randomBytes } from "node:crypto";
import { z } from "zod";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import type { Timers } from "../host/requests.js";
import { alike, fingerprintOf, freeName, fromSecret, linkOf, nameOf, publicOf, same, typedGroups, typedRight } from "./enrol-link.js";
import type { Ticket } from "./guard.js";
import { bindingOf, challengeOf, lifeFrom, type Purpose } from "./proofs.js";
import { wholeTime, type Passkey } from "./records.js";
import type { NewBrowser, RemoteState, Result, Why } from "./state.js";
import { enrolFrame, linkMs, mayWait, unwatchedMs } from "./waiting.js";
import { checkCreation, checkProof, type Asserted, type Created } from "./webauthn.js";
import type { Line } from "./wrapper.js";

// How a remote browser is enrolled. The computer shows a link, a browser proves that it has
// the link and makes its passkey, both show the same fingerprint, and the operator confirms at
// the computer. Only confirm() makes a row, and nothing that a browser sends leads to it. A
// connection of this kind has no session and no door, so it reaches no view and no action.

// How often everything that ends by itself is looked at.
const lookMs = 1_000;
// For the last message, which the browser can keep waiting. After it the line is cut.
const lastMs = 2_000;
const queueBytes = 2 * limits.frameBytes;
// At so many wrong groups the enrolment ends.
export const mostTyped = 3;

export type EnrolLine = Pick<Line, "waiting" | "send" | "finish" | "cut">;
// What the owner of the line calls. closed() once, whoever ended it.
export type EnrolPage = { early(text: string): boolean; onText(text: string): void; closed(): void };
// One link, as the network needs it. psk is the shared key of its handshake.
export type Meeting = {
  psk: Uint8Array;
  // A handshake with that key is done. key and handshake as in browsers.ts. Null refuses, and
  // the browser is told nothing.
  enrolling(line: EnrolLine, of: { key: Uint8Array; handshake: Uint8Array }): EnrolPage | null;
};

export type EnrolmentsOptions = {
  state: RemoteState;
  clock: () => number;
  steady: () => number;
  timers: Timers;
  // The name of this computer. A browser hears it once it is enrolled, and not before.
  computer: string;
  // digests() gives something else now, or a browser was added. It comes before the last
  // message to that browser, so that the relay can know the new knock first.
  changed(): void;
};

// Why an enrolment is over.
export type Ended = "added"
  // At the computer: it was closed, another link was made, or nobody looked at it any more.
  | "cancelled" | "another" | "unwatched"
  | "over"
  // The browser gave up.
  | "left"
  | "used_twice"
  // A passkey that is wrong, a second one, or a message at the wrong time.
  | "refused"
  | "wrong_fingerprint"
  // The operator confirmed, and nothing was added.
  | "not_added"
  | "revoked" | "locked" | "off" | "changed" | "stopped";
// What the browser hears of it.
type Told = "cancelled" | "over" | "used_twice" | "refused" | "not_added" | "ended";
const told: Record<Exclude<Ended, "added" | "left">, Told> = {
  cancelled: "cancelled", another: "cancelled", unwatched: "cancelled", wrong_fingerprint: "cancelled", over: "over", used_twice: "used_twice",
  refused: "refused", not_added: "not_added", revoked: "ended", locked: "ended", off: "ended", changed: "ended", stopped: "ended"
};

// What the page of this computer shows. It never has the link, and of the fingerprint only
// the groups that the operator does not type.
export type Shown = { id: string; replaces: string | null } & (
  | { step: "link"; expires: number }
  | { step: "browser"; expires: number; connected: boolean }
  | { step: "confirm"; expires: number; connected: boolean; groups: string[]; toType: number; left: number; name: string;
    method: "passkey" | "password"; synchronised: boolean }
  | { step: "adding" }
  | { step: "ended"; why: Ended; browser: string | null; failed: Why | null });
// permit: a browser was replaced and its removal is not sure to last. "destroyed": the next
// start suspends everyone. See Enrolled in state.ts.
export type Confirmed = { ok: true; browser: string; permit?: "destroyed" | "failed" } | { ok: false; why: Why | "fingerprint" | "not_connected"; left?: number };

type Life = ReturnType<typeof lifeFrom>;
type Request = { challenge: Buffer; fresh: () => boolean };
type Tab = { line: EnrolLine; handshake: Uint8Array; over: boolean; timer: unknown;
  // One open question for each connection, because its challenge names the connection.
  request: Request | null };
type Enrolment = {
  // Names this enrolment at the computer. A confirmation for another one is refused.
  id: string; replaces: string | null;
  psk: Buffer; digest: Buffer; service: Buffer;
  browser: NewBrowser; user: string;
  // Everything of the state that has to stay as it is.
  ticket: Ticket;
  life: Life; watched: Life;
  // The key that used the link, as 64 hex characters.
  owner: string | null;
  // link: nobody used it. key: the browser has to send its passkey or choose the password.
  // use: the passkey has to answer once. confirm: all is fixed. adding: it is being stored.
  step: "link" | "key" | "use" | "confirm" | "adding";
  passkey: Passkey | null; name: string; provenAt: number; groups: string[]; wrong: number;
  tab: Tab | null;
};

const text = z.string();
const keyFrame = z.discriminatedUnion("method", [
  z.strictObject({ type: z.literal("enrol_key"), method: z.literal("password"), name: text }),
  z.strictObject({ type: z.literal("enrol_key"), method: z.literal("passkey"), name: text,
    passkey: z.strictObject({ clientData: text, authenticatorData: text, key: text, algorithm: z.number(), id: text }) })
]);
const proofFrame = z.strictObject({ type: z.literal("enrol_proof"), passkey: z.strictObject({
  clientData: text, authenticatorData: text, signature: text, id: text, userHandle: text.optional() }) });

export type Enrolments = ReturnType<typeof createEnrolments>;

export function createEnrolments(options: EnrolmentsOptions) {
  const { state, clock, steady, timers } = options;
  let current: Enrolment | null = null;
  // The last one that ended, for the page that still asks about it.
  let last: Extract<Shown, { step: "ended" }> | null = null;
  // The digest of an ended enrolment whose last message is still on its way. Never more than one,
  // because the next link opens when that message is out.
  const leaving = new Map<Tab, Buffer>();
  let timer: unknown;
  let stopped = false;
  // Links that two browsers used, since the start. The log keeps five of them.
  let usedTwice = 0;

  function changed() { try { options.changed(); } catch { /* the owner's own trouble */ } }

  function rest(tab: Tab) {
    tab.over = true;
    tab.request = null;
    timers.clear(tab.timer);
  }
  // The line has ended. When it was the last of an enrolment that is over, its knock goes.
  function forget(tab: Tab) {
    rest(tab);
    if (current?.tab === tab) current.tab = null;
    if (leaving.delete(tab)) changed();
  }
  function cut(tab: Tab) {
    rest(tab);
    try { tab.line.cut(); } catch { /* it keeps no place here, and no text of it counts */ }
    forget(tab);
  }
  function say(tab: Tab, frame: object) {
    if (tab.over) return;
    try {
      if (tab.line.waiting > queueBytes) return cut(tab);
      tab.line.send(JSON.stringify(frame));
    } catch { cut(tab); }
  }
  // The end after one last message.
  function finish(tab: Tab, frame: object | null) {
    if (tab.over) return;
    if (frame) say(tab, frame);
    if (tab.over) return;
    rest(tab);
    tab.timer = timers.set(() => cut(tab), lastMs);
    try { tab.line.finish(); } catch { cut(tab); }
  }

  // The one end of every enrolment. Nothing of it is kept but why.
  function end(of: Enrolment, why: Ended, failed: Why | null = null) {
    if (current !== of) return;
    current = null;
    timers.clear(timer);
    last = { id: of.id, replaces: of.replaces, step: "ended", why, browser: why === "added" ? of.browser.id : null, failed };
    of.psk.fill(0);
    const { tab } = of;
    of.tab = null;
    if (tab && !tab.over) leaving.set(tab, of.digest);
    // Before the last message, see the option.
    changed();
    if (tab) finish(tab, why === "left" ? null : why === "added" ? { type: "enrol_done", name: options.computer }
      : { type: "enrol_refused", reason: told[why] });
  }
  // Null while this enrolment stands. It ends nothing, so a write can ask it.
  function flaw(of: Enrolment): Ended | null {
    if (!of.ticket.holds()) return state.mode === "on" ? "changed" : state.mode;
    if (!of.life.fresh()) return "over";
    return of.watched.fresh() ? null : "unwatched";
  }
  // The enrolment as it is in this turn. Everything that uses one gets it here.
  function standing(): Enrolment | null {
    const why = current && flaw(current);
    if (why) end(current!, why);
    return current;
  }
  function watch() {
    timer = timers.set(() => { if (standing()) watch(); }, lookMs);
  }
  // A revoke and everything else that changes the state ends it in that turn. The state is not
  // yet as it will be when this is called, so the look comes when the caller is done.
  state.guard.watch(() => queueMicrotask(standing));

  function ask(of: Enrolment, tab: Tab, purpose: Extract<Purpose, "creation" | "first_use">) {
    const nonce = randomBytes(32), { expires, fresh } = lifeFrom({ clock, steady });
    const { bytes } = bindingOf({ browser: of.browser.id, handshake: tab.handshake, session: null, isOpen: () => !tab.over });
    tab.request = { challenge: challengeOf({ binding: bytes, browser: of.browser.id, nonce, expires, purpose, action: null }), fresh };
    return { nonce: nonce.toString("base64url"), expires };
  }
  // What this browser has to do next. Also the first message on each connection.
  function greet(of: Enrolment, tab: Tab) {
    if (of.step === "key") {
      say(tab, { type: "enrol_ready", id: of.browser.id, user: of.user, password: state.passwordWorks, ...ask(of, tab, "creation") });
    } else if (of.step === "use") say(tab, { type: "enrol_check", credential: of.passkey!.id, ...ask(of, tab, "first_use") });
    else say(tab, { type: "enrol_wait", knock: Buffer.from(of.browser.knock, "hex").toString("base64url") });
  }
  // From here on nothing of this browser can change any more.
  function fix(of: Enrolment, tab: Tab) {
    of.groups = fingerprintOf(of.service, Buffer.from(of.owner!, "hex"), of.passkey && Buffer.from(of.passkey.key, "base64url"));
    of.step = "confirm";
    greet(of, tab);
  }

  // Each answer counts once, right or wrong. Everything that is not right ends the enrolment,
  // and so does a second passkey. False says so.
  function take(of: Enrolment, tab: Tab, frame: { type: string }): boolean {
    const { request } = tab, { party } = state;
    tab.request = null;
    // The choice of the password answers no question, so it can also come after the time of one.
    const expected = request?.fresh() && party ? { ...party, challenge: request.challenge } : null;
    if (frame.type === "enrol_key" && of.step === "key") {
      const sent = keyFrame.safeParse(frame);
      if (!sent.success) return false;
      const { data } = sent;
      of.name = freeName(data.name, state.names(of.replaces));
      if (data.method === "password") {
        if (!state.passwordWorks) return false;
        fix(of, tab);
        return true;
      }
      const made = expected && checkCreation(data.passkey satisfies Created, of.user, expected);
      if (!made?.ok) return false;
      of.passkey = made.passkey;
      of.step = "use";
      greet(of, tab);
      return true;
    }
    if (frame.type !== "enrol_proof" || of.step !== "use") return false;
    const sent = proofFrame.safeParse(frame);
    if (!sent.success) return false;
    const used = expected && checkProof(sent.data.passkey satisfies Asserted, of.passkey!, expected);
    if (!used?.ok) return false;
    Object.assign(of.passkey!, { counter: used.counter, backedUp: used.backedUp });
    of.provenAt = clock();
    fix(of, tab);
    return true;
  }

  function onText(of: Enrolment, tab: Tab, sent: string) {
    if (tab.over || standing() !== of || of.tab !== tab) return;
    // The channel asked early() already.
    const frame = enrolFrame(sent);
    if (!frame) return cut(tab);
    if (frame.type === "enrol_cancel") return end(of, Object.keys(frame).length === 1 ? "left" : "refused");
    let right = false;
    try { right = take(of, tab, frame); } catch { /* refused */ }
    if (!right) end(of, "refused");
  }

  // The first key owns the link, and looking and taking are one step. The same key may come
  // again, for example after a phone slept. Its new connection takes the place of the old one.
  function enrolling(of: Enrolment, line: EnrolLine, { key, handshake }: { key: Uint8Array; handshake: Uint8Array }): EnrolPage | null {
    if (standing() !== of || key.length !== 32 || handshake.length !== 32) return null;
    const hex = Buffer.from(key).toString("hex");
    if (of.owner !== null && of.owner !== hex) {
      usedTwice++;
      // Before the log, because a database that is busy can hold that up.
      end(of, "used_twice");
      state.linkUsedTwice();
      return null;
    }
    // In any state. An honest browser makes a new key for each enrolment. Without a whole time
    // no question can be asked, and then the link is not used.
    if (state.knows(hex) || !wholeTime(clock())) return null;
    const tab: Tab = { line, handshake: Uint8Array.from(handshake), over: false, timer: undefined, request: null };
    try {
      // The handshake proved that this key has the secret. So the link is its own from here on,
      // also when its first message does not get out, and it can come again.
      if (of.owner === null) Object.assign(of, { owner: hex, life: lifeFrom({ clock, steady }, linkMs), step: "key" });
      greet(of, tab);
    } catch {
      cut(tab);
    }
    // An older connection stays until the new one has its first message. It also gets the last
    // word when the enrolment ends during that.
    if (!tab.over && current !== of) cut(tab);
    if (tab.over) return null;
    const { tab: old } = of;
    of.tab = tab;
    if (old) cut(old);
    return {
      early: sent => !tab.over && mayWait("enrolment", sent),
      onText: sent => onText(of, tab, sent),
      closed: () => forget(tab)
    };
  }

  const live = (id: string) => { const of = standing(); return of?.id === id ? of : null; };

  return {
    // For the computer's own page, and for nobody else. Makes a link and ends the one before.
    // This answer is the only place where the link stands.
    start(replaces: string | null = null): { ok: true; id: string; link: string; expires: number } | Extract<Result, { ok: false }> {
      if (stopped) return { ok: false, why: "stopped" };
      const may = state.enrolable(replaces), keys = state.serviceKeys(), { party } = state;
      if (!may.ok) return may;
      if (!keys || !party || !wholeTime(clock())) return { ok: false, why: "not_now" };
      if (current) end(current, "another");
      const { service, workspace } = publicOf(keys), secret = randomBytes(32), { psk, digest } = fromSecret(secret);
      const link = linkOf(party.origin, { workspace, service, secret });
      secret.fill(0);
      const of: Enrolment = { id: randomBytes(16).toString("hex"), replaces, psk, digest, service, browser: state.newBrowser(), user: randomBytes(32).toString("base64url"),
        ticket: state.guard.ticket(replaces === null ? [] : [replaces]), life: lifeFrom({ clock, steady }, linkMs), watched: lifeFrom({ clock, steady }, unwatchedMs),
        owner: null, step: "link", passkey: null, name: "", provenAt: 0, groups: [], wrong: 0, tab: null };
      current = of;
      watch();
      changed();
      return { ok: true, id: of.id, link, expires: of.life.expires };
    },

    // What the page shows now. It keeps the link alive, and only the page that made it can ask.
    show(id: string): Shown | null {
      const of = live(id);
      if (!of) return last?.id === id ? { ...last } : null;
      of.watched = lifeFrom({ clock, steady }, unwatchedMs);
      const both = { id, replaces: of.replaces }, { expires } = of.life, connected = of.tab !== null;
      switch (of.step) {
        case "link": return { ...both, step: "link", expires };
        case "adding": return { ...both, step: "adding" };
        case "confirm": return { ...both, step: "confirm", expires, connected, groups: of.groups.slice(0, -typedGroups), toType: typedGroups,
          left: mostTyped - of.wrong, name: of.name, method: of.passkey ? "passkey" : "password", synchronised: of.passkey?.eligible === true };
        default: return { ...both, step: "browser", expires, connected };
      }
    },

    // The operator compared the fingerprint and typed its last groups. The browser has to be
    // connected, so that it hears of it. name is the one that he sees and may have changed.
    async confirm(id: string, typed: string, name: string): Promise<Confirmed> {
      const of = live(id);
      if (!of || of.step !== "confirm") return { ok: false, why: "not_now" };
      const { tab } = of, stored = nameOf(name);
      if (!tab) return { ok: false, why: "not_connected" };
      if (stored === null) return { ok: false, why: "name" };
      if (state.names(of.replaces).some(other => alike(other, stored))) return { ok: false, why: "name_taken" };
      if (!typedRight(of.groups, typed)) {
        const left = mostTyped - ++of.wrong;
        if (!left) end(of, "wrong_fingerprint");
        return { ok: false, why: "fingerprint", left };
      }
      of.step = "adding";
      const { passkey, provenAt, replaces, browser } = of;
      const result = await state.enrol(browser, { name: stored, key: of.owner!, passkey, provenAt, replaces },
        () => current === of && of.tab === tab && !tab.over && flaw(of) === null, () => end(of, "added"));
      if (result.ok) return { ok: true, browser: browser.id, ...result.permit && { permit: result.permit } };
      // Nothing was added, and the link ends with it. What ended it meanwhile is the better reason.
      if (standing() === of) end(of, "not_added", result.why);
      return { ok: false, why: result.why };
    },

    // The dialog was closed. False when there is no such enrolment any more.
    cancel(id: string): boolean {
      const of = live(id);
      if (of) end(of, "cancelled");
      return of !== null;
    },

    get usedTwice() { return usedTwice; },

    // For the network. The digest of the knock that leads to an enrolment, one at most. While the
    // last message of an ended enrolment is on its way it is still that one, for two seconds at
    // most, and then changed() tells of the new link.
    digests(): Uint8Array[] {
      const of = standing(), [old] = leaving.values(), digest = old ?? of?.digest;
      return digest ? [Uint8Array.from(digest)] : [];
    },
    // The link that a new connection belongs to, by the digest that the relay named. Nothing
    // else that is sent decides that. Null: there is none that is open, and nothing has to be computed.
    meet(digest: Uint8Array): Meeting | null {
      const of = standing();
      if (!of || leaving.size || !same(digest, of.digest)) return null;
      return { psk: Uint8Array.from(of.psk), enrolling: (line, from) => enrolling(of, line, from) };
    },

    // Before the state stops. The browser hears that it is over.
    stop() {
      stopped = true;
      if (current) end(current, "stopped");
    }
  };
}
