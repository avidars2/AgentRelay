// @vitest-environment node
// The account of a remote page, with doubles of the channel and of the browser's prompt. The
// last tests join it to the real source, the real channel and the real requests of the service.
import { expect, test } from "vitest";
import { createProofs, challengeOf as ofService, type ProofChannel, type ProofOptions } from "../../../../src/dashboard/remote/proofs";
import { snapshot, tab, twoClocks } from "../../../e2e/support/remote-tab";
import type { Intent } from "../../contracts";
import { byeReasons } from "../contracts/channel";
import { limits } from "../contracts/wire";
import { accountText, accountTiming, openAccount, type AccountState, type Proven, type SignedOut } from "./account";
import { textOf } from "./proof";
import { remoteText, type AccountFrame, type AccountLine } from "./source";

// Made up, for these tests only.
const right = "seven quiet herons at noon";
const browser = "0123456789abcdef0123456789abcdef";
const approve = { operationId: "op-1", expectedVersion: 1, kind: "decide", approvalId: "a", taskId: "t", taskVersion: 3, approve: true, note: "Fine", policyVersion: 1 } as unknown as Intent;
const other = { ...approve, note: "Fine, but only today" } as unknown as Intent;
const refusal = "This action is not allowed from here. This attempt did nothing.";
const refused = (message = refusal) => ({ type: "refused", status: 403, body: { status: "denied", code: "forbidden", message } });
const confirmed = { status: "confirmed", duplicate: false, version: 2, summary: "Approved." };
const part = (...data: number[]) => Uint8Array.from(data).buffer;
const turn = () => new Promise<void>(done => { setImmediate(done); });
const again = (why: keyof typeof accountText) => ({ result: "again", why, message: accountText[why] });
// Web Crypto, and when it has nothing left to do.
let busy = 0;
const subtle: Pick<SubtleCrypto, "digest"> = { async digest(name, data) { busy++; try { return await crypto.subtle.digest(name, data); } finally { busy--; } } };
async function settled() {
  for (let quiet = 0; quiet < 3; quiet++) {
    await turn();
    if (busy) quiet = -1;
  }
}
type Sent = { type: string; body?: string; ref?: string; password?: string; passkey?: { clientData: string; id: string } };

// One connection. held: its texts wait for their place. dead: it takes nothing.
type Wire = { sent: Sent[]; held: boolean; dead: boolean; dropped: number; line: AccountLine; readonly last: Sent };
function wire(fill: number): Wire {
  const made: Wire = { sent: [], held: false, dead: false, dropped: 0,
    line: { hash: new Uint8Array(32).fill(fill), say(text: string) {
      if (made.dead) return null;
      made.sent.push(JSON.parse(text));
      const number = made.held ? null : made.sent.length;
      return { seen: 1, number, drop() {
        if (number !== null) return false;
        made.dropped++;
        return true;
      } };
    } },
    get last() { return made.sent.at(-1)!; }
  };
  return made;
}

function kit(how: { method?: "passkey" | "password"; browser?: string | null } = {}) {
  const time = twoClocks(), method = how.method ?? "passkey";
  const prompts: { options: PublicKeyCredentialRequestOptions; signal: AbortSignal; touch(): void; fail(name: string): void }[] = [];
  const states: AccountState[] = [];
  let forgotten = 0, refs = 0, line = wire(1);
  const account = openAccount({ browser: () => how.browser === undefined ? browser : how.browser, forget: () => { forgotten++; } }, {
    clocks: time.clocks, timers: time.timers, subtle,
    prompt: ({ publicKey, signal }) => new Promise((yes, no) => { prompts.push({ options: publicKey!, signal: signal!,
      // As a browser does it: the client data holds the challenge that was asked for.
      touch: () => yes({ rawId: part(9), response: { authenticatorData: part(1), signature: part(2), userHandle: null,
        clientDataJSON: Uint8Array.from(Buffer.from(JSON.stringify({ challenge: Buffer.from(publicKey!.challenge as Uint8Array).toString("base64url") }))).buffer } }),
      fail: name => no(Object.assign(Error("SECRET cause"), { name })) }); })
  });
  account.watch(state => { states.push(state); });
  const made = {
    time, account, prompts, states,
    get forgotten() { return forgotten; },
    get line() { return line; },
    get now() { return account.current(); },
    get request() { return account.current().request; },
    say(frame: object, on: Wire = line) { account.listener.frame(frame as AccountFrame, on.line); },
    hello(signedIn = true, more: object = {}) {
      made.say({ type: "account", now: 1_000, epoch: 4, needs: method, ...signedIn ? { state: "signed_in", expires: 61_000, why: null }
        : { state: "locked", expires: null, why: "expired" }, ...more });
    },
    // The next connection.
    next(fill: number) { line = wire(fill); return line; },
    // The answer to prove_begin, and the challenge as the service computes it.
    async give(more: object = {}) {
      const nonce = Buffer.alloc(32, ++refs), body = line.last.body ?? null, expires = time.clocks.wall() + 120_000;
      expect(line.last.type).toBe("prove_begin");
      made.say({ type: "prove_with", ref: `ref-${refs}`, nonce: nonce.toString("base64url"), expires, method, credential: method === "passkey" ? "CQ" : null, ...more });
      await settled();
      return ofService({ binding: line.line.hash, browser, nonce, expires, purpose: body === null ? "sign_in" : "action", action: body }).toString("hex");
    },
    // Ready for a tap on this.
    async ready(what: Intent | "sign_in" = approve) {
      made.hello(what !== "sign_in");
      account.prepare(what);
      const challenge = await made.give();
      expect(made.request?.step).toBe("ready");
      return challenge;
    },
    pass(ms: number) {
      const until = time.clocks.steady() + ms;
      for (let run = time.next(until); run; run = time.next(until)) run();
      time.to(until);
    },
    broken() { line.dead = true; account.connection({ state: "reconnecting", reason: remoteText.lost }); }
  };
  return made;
}
function watch<T>(result: Promise<T>) {
  const seen: { is: T | null } = { is: null };
  void result.then(is => { seen.is = is; });
  return seen;
}
const asked = (prompt: { options: PublicKeyCredentialRequestOptions }) => Buffer.from(prompt.options.challenge as Uint8Array).toString("hex");
const signed = (sent: Sent) => Buffer.from(JSON.parse(Buffer.from(sent.passkey!.clientData, "base64url").toString()).challenge, "base64url").toString("hex");

// --- The page signs the action that it shows ---

test("what the passkey signs is the text of the action that the dialog shows, byte for byte", async () => {
  const k = kit(), challenge = await k.ready();
  expect(k.line.sent).toEqual([{ type: "prove_begin", purpose: "action", body: textOf(approve) }]);
  const result = watch(k.account.touch(approve));
  expect(asked(k.prompts[0]!)).toBe(challenge);
  k.prompts[0]!.touch();
  await turn();
  expect(k.line.last).toMatchObject({ type: "prove", ref: "ref-1", passkey: { id: "CQ" } });
  expect(signed(k.line.last)).toBe(challenge);
  k.say({ type: "outcome", ref: "ref-1", status: 200, body: confirmed });
  await turn();
  expect(result.is).toEqual({ result: "outcome", outcome: confirmed });
  expect(k.request).toBeNull();
});

test("a tap on another text than the prepared one opens no prompt, and the old challenge is gone", async () => {
  const k = kit(), old = await k.ready();
  // The dialog shows something new and has not said so before the tap.
  expect(await k.account.touch(other)).toEqual(again("changed"));
  expect([k.prompts.length, k.request]).toEqual([0, { for: "action", step: "asking", method: null, message: accountText.changed }]);
  expect(k.line.last.body).toBe(textOf(other));
  const fresh = await k.give();
  expect(fresh).not.toBe(old);
  // Nothing went on from the first tap.
  expect(k.prompts).toHaveLength(0);
  void k.account.touch(other);
  expect(asked(k.prompts[0]!)).toBe(fresh);
  // One character, one field and another operation are other texts too.
  for (const change of [{ note: "Fine " }, { taskVersion: 4 }, { operationId: "op-2" }, { approve: false }]) {
    const one = kit();
    await one.ready();
    expect(await one.account.touch({ ...approve, ...change } as Intent)).toMatchObject({ why: "changed" });
    expect(one.prompts).toHaveLength(0);
  }
});

test("an action object that is changed in place counts as changed", async () => {
  const k = kit(), shown = { ...approve } as Intent & { note: string };
  await k.ready(shown);
  shown.note = "Something else";
  expect(await k.account.touch(shown)).toMatchObject({ why: "changed" });
  expect(k.prompts).toHaveLength(0);
});

test("a text that changes while its challenge is on the way, or is being computed, never uses that challenge", async () => {
  const k = kit();
  k.hello();
  k.account.prepare(approve);
  k.account.prepare(other);
  // One request at a time. The new text waits for the answer to the old one.
  expect(k.line.sent.map(({ body }) => body)).toEqual([textOf(approve)]);
  await k.give();
  expect([k.line.sent.map(({ body }) => body), k.request?.step]).toEqual([[textOf(approve), textOf(other)], "asking"]);
  // In the turn between the answer and the computed challenge.
  const late = k.give();
  k.account.prepare(approve);
  await late;
  expect([k.request?.step, k.line.sent.length]).toEqual(["asking", 3]);
  const challenge = await k.give();
  void k.account.touch(approve);
  expect([k.prompts.length, asked(k.prompts[0]!)]).toEqual([1, challenge]);
});

test("a text that changes while the prompt is open ends the prompt, and a touch that comes all the same is not sent", async () => {
  const k = kit();
  await k.ready();
  const result = watch(k.account.touch(approve));
  k.account.prepare(other);
  k.prompts[0]!.touch();
  await turn();
  expect([k.prompts[0]!.signal.aborted, result.is]).toEqual([true, again("changed")]);
  expect(k.line.sent.map(({ type }) => type)).toEqual(["prove_begin", "prove_begin"]);
  // The same for a dialog that was closed.
  const closed = kit();
  await closed.ready();
  const gone = watch(closed.account.touch(approve));
  closed.account.release();
  closed.prompts[0]!.touch();
  await turn();
  expect([closed.prompts[0]!.signal.aborted, gone.is, closed.line.sent.length, closed.request]).toEqual([true, again("dismissed"), 1, null]);
});

test("the prompt opens inside the call of the tap, and never without one", async () => {
  const k = kit();
  k.hello(false);
  k.account.prepare("sign_in");
  // Too early. The tap is not kept for later.
  expect(await k.account.touch("sign_in")).toEqual(again("not_ready"));
  await k.give();
  k.pass(accountTiming.renewMs);
  await k.give();
  expect(k.prompts).toHaveLength(0);
  const result = k.account.touch("sign_in");
  // No turn has passed since the call.
  expect(k.prompts).toHaveLength(1);
  expect(k.prompts[0]!.options).toMatchObject({ userVerification: "required", timeout: accountTiming.requestMs, allowCredentials: [{ type: "public-key", id: Uint8Array.of(9) }] });
  expect(await k.account.touch("sign_in")).toEqual(again("busy"));
  expect(k.prompts).toHaveLength(1);
  k.account.release();
  await result;
});

test("a password sends the request of the shown text only, and the field is empty after every try", async () => {
  const k = kit({ method: "password" });
  const field = { value: right };
  const type = (what: Intent | "sign_in") => { field.value = right; const result = watch(k.account.enter(what, field)); expect(field.value).toBe(""); return result; };
  type(approve);
  await k.ready();
  const changed = type(other);
  await turn();
  expect([changed.is, k.line.sent.some(({ type }) => type === "prove")]).toEqual([again("changed"), false]);
  await k.give();
  field.value = "";
  expect(await k.account.enter(other, field)).toEqual(again("empty"));
  const wrong = type(other);
  expect(k.line.last).toEqual({ type: "prove", ref: "ref-2", password: right });
  const busy = type(other);
  k.say(refused());
  await turn();
  expect([wrong.is, busy.is]).toEqual([{ result: "refused", message: refusal }, again("busy")]);
  // It asks for the next request by itself, and sends no password again.
  expect([k.line.last.type, k.request]).toEqual(["prove_begin", { for: "action", step: "asking", method: null, message: refusal }]);
  await k.give();
  field.value = "x".repeat(9_000);
  expect(await k.account.enter(other, field)).toEqual(again("too_long"));
  expect([field.value, k.line.last.type]).toEqual(["", "prove_begin"]);
  // A browser with a passkey sends none.
  const passkey = kit();
  await passkey.ready();
  field.value = right;
  expect(await passkey.account.enter(approve, field)).toEqual(again("not_ready"));
  expect([field.value, passkey.line.sent.length]).toEqual(["", 1]);
  expect(JSON.stringify([k.states, passkey.states])).not.toContain(right);
});

test("the state never holds a challenge, a nonce, a reference or the text of an action", async () => {
  const k = kit(), challenge = await k.ready();
  void k.account.touch(approve);
  k.prompts[0]!.touch();
  await turn();
  k.say({ type: "outcome", ref: "ref-1", status: 500, body: { error: "SECRET" } });
  const seen = JSON.stringify(k.states);
  for (const secret of [challenge, Buffer.from(challenge, "hex").toString("base64url"), Buffer.alloc(32, 1).toString("base64url"), "ref-1", "Fine", "SECRET"]) expect(seen).not.toContain(secret);
});

test("an action above 16,384 bytes is told before anything is sent", async () => {
  const sized = (bytes: number) => {
    const empty = { ...approve, note: "" } as unknown as Intent;
    return { ...empty, note: "é" + "x".repeat(bytes - Buffer.byteLength(textOf(empty)!) - 2) } as unknown as Intent;
  };
  const k = kit();
  k.hello();
  const large = sized(limits.intentBytes + 1);
  k.account.prepare(large);
  expect([k.request, k.line.sent.length]).toEqual([{ for: "action", step: "too_large", method: null, message: remoteText.tooLarge }, 0]);
  expect(await k.account.touch(large)).toEqual(again("not_ready"));
  k.broken();
  k.next(2);
  k.hello();
  expect([k.request?.step, k.line.sent.length, k.prompts.length]).toEqual(["too_large", 0, 0]);
  const most = sized(limits.intentBytes);
  k.account.prepare(most);
  expect(Buffer.byteLength(k.line.last.body!)).toBe(16_384);
});

// --- Time ---

test("a request that gets old is asked for again, never under an open prompt, and an old one opens none", async () => {
  const k = kit();
  await k.ready();
  k.pass(accountTiming.renewMs - 1);
  expect(k.line.sent).toHaveLength(1);
  k.pass(1);
  expect([k.line.sent.length, k.request?.step]).toEqual([2, "asking"]);
  await k.give();
  k.time.sleep(30_000);
  const result = watch(k.account.touch(approve));
  // What is left of the two minutes.
  expect(k.prompts[0]!.options.timeout).toBe(90_000);
  k.pass(accountTiming.renewMs);
  expect(k.line.sent).toHaveLength(2);
  k.prompts[0]!.fail("NotAllowedError");
  await turn();
  expect([result.is, k.line.sent.length]).toEqual([again("dismissed"), 3]);
  await k.give();
  // Each clock alone, as after a sleep in which no timer ran.
  for (const [wall, steady] of [[accountTiming.requestMs, 0], [0, accountTiming.requestMs]] as const) {
    k.time.sleep(wall, steady);
    expect(await k.account.touch(approve)).toEqual(again("old"));
    expect([k.prompts.length, k.line.last.type]).toEqual([1, "prove_begin"]);
    await k.give();
  }
});

test("a prompt that was dismissed can be opened again with the same request, and an error names no cause", async () => {
  const k = kit(), challenge = await k.ready();
  for (const [name, why] of [["NotAllowedError", "dismissed"], ["SecurityError", "failed"]] as const) {
    const result = watch(k.account.touch(approve));
    k.prompts.at(-1)!.fail(name);
    await turn();
    expect([result.is, k.request]).toEqual([again(why), { for: "action", step: "ready", method: "passkey", message: accountText[why] }]);
  }
  void k.account.touch(approve);
  expect([asked(k.prompts.at(-1)!), k.line.sent.length, k.request?.message]).toEqual([challenge, 1, null]);
});

// --- One request at a time ---

test("while one request has no answer, no second one is sent", async () => {
  const k = kit({ method: "password" });
  await k.ready();
  void k.account.enter(approve, { value: right });
  expect(k.line.sent).toHaveLength(2);
  expect(await k.account.signOut()).toEqual(again("busy"));
  const second = { ...other, operationId: "op-2" } as Intent;
  k.account.prepare(second);
  k.account.release();
  k.account.prepare(second);
  k.pass(3 * accountTiming.answerMs);
  expect(k.line.sent).toHaveLength(2);
  // This refusal belongs to the password and not to the text that waits.
  k.say(refused());
  expect([k.line.sent.length, k.line.last.body, k.request?.step]).toEqual([3, textOf(second), "asking"]);
  k.say(refused("Changed."));
  expect(k.request).toEqual({ for: "action", step: "refused", method: null, message: "Changed." });
  expect(await k.account.enter(second, { value: right })).toEqual(again("not_ready"));
  // Only somebody who asks for it again gets another try.
  k.pass(600_000);
  expect(k.line.sent).toHaveLength(3);
  k.account.prepare(second);
  expect(k.line.sent).toHaveLength(4);
});

test("a text that never got its place is taken back, and the next request may go", async () => {
  const k = kit({ method: "password" });
  await k.ready();
  k.line.held = true;
  const result = watch(k.account.enter(approve, { value: right }));
  k.pass(accountTiming.answerMs);
  await turn();
  expect([k.line.dropped, result.is, k.line.last.type]).toEqual([1, again("not_sent"), "prove_begin"]);
  // A line that takes nothing now is asked again after a while.
  const full = kit();
  full.hello();
  full.line.dead = true;
  full.account.prepare(approve);
  full.line.dead = false;
  full.pass(accountTiming.retryMs);
  expect(full.line.sent).toHaveLength(1);
});

test("an answer to nothing that was asked, or with a wrong form, ends the connection and changes nothing", async () => {
  const with_ = { type: "prove_with", ref: "r", nonce: Buffer.alloc(32).toString("base64url"), expires: 5, method: "passkey", credential: "CQ" };
  const idle = kit();
  idle.hello();
  const before = JSON.stringify(idle.now);
  for (const frame of [with_, refused(), { type: "proved", ref: "r" }, { type: "outcome", ref: "r", status: 200, body: confirmed }, { type: "signed_out", saved: true },
    { type: "account" }]) expect(() => idle.say(frame), JSON.stringify(frame)).toThrow();
  expect(JSON.stringify(idle.now)).toBe(before);
  for (const wrong of [{ ref: "" }, { nonce: "A" }, { expires: 1.5 }, { expires: null }, { method: "word" }, { credential: null }, { credential: "=" }, { method: "password", credential: null }]) {
    const k = kit();
    k.hello();
    k.account.prepare(approve);
    expect(() => k.say({ ...with_, ...wrong }), JSON.stringify(wrong)).toThrow();
    expect(k.request?.step).toBe("asking");
  }
  const k = kit({ method: "password" });
  await k.ready();
  void k.account.enter(approve, { value: right });
  for (const frame of [{ type: "outcome", ref: "ref-0", status: 200, body: confirmed }, { type: "proved", ref: "ref-1" }, { type: "outcome", ref: "ref-1", body: confirmed }, { type: "refused" }]) {
    expect(() => k.say(frame), JSON.stringify(frame)).toThrow();
  }
  for (const wrong of [{ epoch: 0 }, { epoch: "4" }, { state: "enrolment" }, { expires: null }, { why: "expired" }, { needs: "word" }, { now: null }]) expect(() => kit().hello(true, wrong), JSON.stringify(wrong)).toThrow();
  for (const wrong of [{ why: null }, { why: "word" }, { expires: 5 }]) expect(() => kit().hello(false, wrong), JSON.stringify(wrong)).toThrow();
});

// --- The account ---

test("nothing counts as signed in before the account of this very connection", async () => {
  const k = kit({ method: "password" });
  k.account.connection({ state: "online" });
  expect(k.now).toEqual({ at: "waiting", epoch: null, signOutUnsaved: false, request: null });
  expect(await k.account.signOut()).toEqual(again("lost"));
  k.account.prepare(approve);
  expect([k.request?.step, k.line.sent.length]).toEqual(["asking", 0]);
  expect(() => k.say({ type: "proved", ref: "r" })).toThrow();
  expect(k.now.at).toBe("waiting");
  k.hello();
  // The end is told in the time of the service, and this browser has its own clock.
  expect(k.now).toMatchObject({ at: "signed_in", until: k.time.clocks.wall() + 60_000, needs: "password", epoch: 4 });
  k.broken();
  expect(k.now).toMatchObject({ at: "waiting", epoch: 4 });
  // The next connection has the word, and not what was so before.
  k.next(2);
  k.hello(false);
  expect([k.now, k.forgotten]).toEqual([{ at: "locked", why: "expired", needs: "password", epoch: 4, signOutUnsaved: false, request: null }, 1]);
});

test("a sign-in is taken with the answer, and shown with the account", async () => {
  const k = kit({ method: "password" });
  await k.ready("sign_in");
  expect(k.line.last).toEqual({ type: "prove_begin", purpose: "sign_in" });
  const result = watch(k.account.enter("sign_in", { value: right }));
  k.say({ type: "proved", ref: "ref-1" });
  await turn();
  expect([result.is, k.now.at]).toEqual([{ result: "proved" }, "locked"]);
  k.hello();
  expect([k.now.at, k.request]).toEqual(["signed_in", null]);
  k.account.prepare("sign_in");
  expect([k.request, k.line.sent.length]).toEqual([null, 2]);
});

test("a locked page asks for no proof of an action", () => {
  const k = kit();
  k.hello(false);
  k.account.prepare(approve);
  expect([k.request, k.line.sent.length]).toEqual([{ for: "action", step: "refused", method: null, message: remoteText.session }, 0]);
  // A dialog that was open when the sign-in ended.
  const open = kit();
  open.hello();
  open.account.prepare(approve);
  open.account.listener.goodbye("expired");
  open.next(2);
  open.hello(false);
  expect([open.request, open.line.sent.length]).toEqual([null, 0]);
});

test("each goodbye is a state of its own, and says whether the page connects again by itself", () => {
  const stay = ["locked", "revoked", "removed", "off", "idle"], keep = ["shutdown", "slow", "tabs", "busy"];
  for (const reason of byeReasons) {
    const k = kit();
    k.hello();
    expect(k.account.listener.goodbye(reason)).toBe(stay.includes(reason) ? "stay" : "again");
    // What the source reports after it takes nothing back.
    k.broken();
    expect([k.now, k.forgotten], reason).toEqual([{ at: "ended", reason, stays: stay.includes(reason), epoch: 4, signOutUnsaved: false, request: null }, keep.includes(reason) ? 0 : 1]);
    k.next(2);
    k.hello();
    expect(k.now.at).toBe("signed_in");
  }
});

test("a sign-out tells whether it is saved, and an unsaved one stays in the state until the next sign-in", async () => {
  for (const saved of [true, false]) {
    const k = kit();
    k.hello();
    const result = watch<SignedOut>(k.account.signOut());
    expect(k.line.sent).toEqual([{ type: "sign_out" }]);
    k.say({ type: "signed_out", saved });
    k.account.listener.goodbye("signed_out");
    await turn();
    expect(result.is).toEqual({ result: "signed_out", saved });
    k.next(2);
    k.hello(false);
    expect(k.now).toMatchObject({ at: "locked", signOutUnsaved: !saved });
    expect(await k.account.signOut()).toEqual(again("not_ready"));
    k.hello();
    expect(k.now.signOutUnsaved).toBe(false);
  }
  for (const end of ["late", "broken"] as const) {
    const k = kit();
    k.hello();
    const result = watch(k.account.signOut());
    if (end === "late") k.pass(accountTiming.answerMs);
    else k.broken();
    await turn();
    expect(result.is).toEqual({ result: "not_confirmed", message: accountText.sign_out });
  }
});

// --- A connection that breaks ---

test("a connection that breaks during the prompt asks for one more touch, with a new request on the next one", async () => {
  const breaks: [string, (k: ReturnType<typeof kit>) => void][] = [
    ["told by the source", k => k.broken()], ["a goodbye", k => { k.account.listener.goodbye("shutdown"); }], ["found at the send", k => { k.line.dead = true; k.prompts[0]!.touch(); }],
    ["the next connection", k => { k.next(2); k.hello(); }]
  ];
  for (const [what, end] of breaks) {
    const k = kit(), old = await k.ready(), first = k.line;
    const result = watch<Proven>(k.account.touch(approve));
    end(k);
    await turn();
    expect(result.is, what).toEqual({ result: "again", why: "lost", message: "The connection was lost. Please touch once more." });
    expect(first.sent.map(({ type }) => type), what).toEqual(["prove_begin"]);
    if (k.line === first) {
      k.broken();
      k.next(2);
      k.hello();
    }
    expect(k.request, what).toEqual({ for: "action", step: "asking", method: null, message: accountText.lost });
    const fresh = await k.give();
    expect(fresh).not.toBe(old);
    // Nothing opened by itself.
    expect(k.prompts, what).toHaveLength(1);
    void k.account.touch(approve);
    expect(asked(k.prompts[1]!)).toBe(fresh);
  }
});

test("without a connection a tap opens no prompt", async () => {
  const k = kit();
  await k.ready();
  k.broken();
  expect(await k.account.touch(approve)).toEqual(again("lost"));
  expect(k.prompts).toHaveLength(0);
});

test("an action whose proof has left is never said not to have happened, also after a later refusal", async () => {
  for (const end of ["broken", "removed", "late"] as const) {
    const k = kit({ method: "password" });
    await k.ready();
    const result = watch(k.account.enter(approve, { value: right }));
    if (end === "broken") k.broken();
    else if (end === "removed") k.account.listener.goodbye("removed");
    else k.pass(accountTiming.answerMs);
    await turn();
    expect(result.is, end).toMatchObject({ result: "outcome", outcome: { status: "unknown", message: expect.stringContaining("It can still start until") } });
    expect(k.request).toBeNull();
    if (end !== "late") {
      k.next(2);
      k.hello();
      k.account.prepare(approve);
      k.say(refused());
      expect(k.request?.message).toBe(remoteText.uncertain);
      k.account.prepare(approve);
    } else {
      // The late answer takes the place away, and the retry of the same action goes.
      k.account.prepare(approve);
      k.say({ type: "outcome", ref: "ref-1", status: 500, body: { error: "internal" } });
    }
    await k.give();
    const second = watch(k.account.enter(approve, { value: right }));
    k.say(refused());
    await turn();
    expect(second.is).toEqual({ result: "outcome", outcome: { status: "unknown", message: remoteText.uncertain } });
    // The answer of the service to the operation itself ends the doubt.
    await k.give();
    const third = watch(k.account.enter(approve, { value: right }));
    k.say({ type: "outcome", ref: k.line.last.ref, status: 200, body: confirmed });
    await turn();
    expect(third.is).toEqual({ result: "outcome", outcome: confirmed });
  }
  // A proof that never left can be told as such.
  const k = kit({ method: "password" });
  await k.ready();
  k.line.held = true;
  const result = watch(k.account.enter(approve, { value: right }));
  k.broken();
  await turn();
  expect(result.is).toEqual(again("lost"));
});

test("each answer to a proven action is read as the source reads that of a plain one", async () => {
  const denied = { status: "denied", code: "stale", message: "Too late." };
  const cases = [[200, denied, denied], [409, denied, denied], [500, denied, { status: "unknown", message: remoteText.noResult }], [401, { error: "x" }, { status: "denied", code: "expired", message: remoteText.session }],
    [403, { error: "x" }, { status: "denied", code: "failed", message: remoteText.refused }], [500, { error: "internal" }, { status: "unknown", message: remoteText.noResult }], [200, {}, { status: "unknown", message: remoteText.noResult }]] as const;
  for (const [status, body, outcome] of cases) {
    const k = kit({ method: "password" });
    await k.ready();
    const result = watch(k.account.enter(approve, { value: right }));
    k.say({ type: "outcome", ref: "ref-1", status, body });
    await turn();
    expect(result.is).toEqual({ result: "outcome", outcome });
  }
});

test("without the id of this browser no prompt opens, and a screen that throws stops nothing", async () => {
  const k = kit({ browser: null });
  k.account.watch(() => { throw Error("a screen"); });
  k.hello();
  k.account.prepare(approve);
  await k.give();
  expect(k.request).toEqual({ for: "action", step: "refused", method: "passkey", message: accountText.failed });
  k.account.close();
  expect([k.time.pending, k.now.request]).toEqual([0, null]);
});

// --- With the real parts ---

test("through the real source and channel the real service finds its own challenge in the answer, and keeps the shown action", async () => {
  // The state of the service is a double. It takes any signature and looks only at the challenge.
  const proven: boolean[] = [], session = { id: browser, transport: "relay", expires: Infinity } as const;
  const time = { wall: () => 0, steady: () => 0 };
  const proofs = createProofs({ clock: () => time.wall(), steady: () => time.steady(), policy: () => 1,
    read: (input: unknown) => ({ intent: input as Intent }),
    facts: () => ({ now: 0, endOf: () => null, agentOf: () => null, stoppedOf: () => null, limitOf: () => null, primaryOf: () => null, readersShown: () => false, elsewhere: () => "yes",
      taskOf: () => ({ version: 1, owner: null, hidden: false, work: "edit" }), wakeOf: () => null, numberOf: () => null, restarts: () => undefined }),
    state: { open: true, browser: () => ({ id: browser, state: "active", method: "passkey", passkey: { id: "CQ" } }), guard: { ticket: (_: unknown, still: () => boolean) => ({ holds: still }) },
      provePasskey(_: string, answer: { clientData: string }, challenge: Buffer) {
        proven.push(JSON.parse(Buffer.from(answer.clientData, "base64url").toString()).challenge === challenge.toString("base64url"));
        return { ok: true, at: 1 };
      } }
  } as unknown as ProofOptions);
  const prompts: (() => void)[] = [];
  let page!: Awaited<ReturnType<typeof tab>>;
  const clocks = { wall: () => page.time.clocks.wall(), steady: () => page.time.clocks.steady() };
  const account = openAccount({ browser: () => browser, forget: () => page.store.clear() }, { clocks,
    timers: { set: (run, ms) => page.time.timers.set(run, ms), clear: handle => page.time.timers.clear(handle) }, subtle: crypto.subtle,
    prompt: ({ publicKey }) => new Promise(yes => { prompts.push(() => yes({ rawId: part(9), response: { authenticatorData: part(1), signature: part(2), userHandle: null,
      clientDataJSON: Uint8Array.from(Buffer.from(JSON.stringify({ challenge: Buffer.from(publicKey!.challenge as Uint8Array).toString("base64url") }))).buffer } })); })
  });
  let hash = new Uint8Array(32);
  page = await tab({ listener: { ...account.listener, frame(frame, line) { hash = line.hash; account.listener.frame(frame, line); } } });
  Object.assign(time, clocks);
  page.source.watchConnection(account.connection);
  await page.online();
  const thaw = { operationId: "op-9", expectedVersion: 1, kind: "freeze", enabled: false, policyVersion: 1 } as Intent;
  const hello = { type: "account", now: 1, epoch: 1, state: "signed_in", expires: 9, why: null, needs: "passkey" };
  page.wire.say(hello);
  await page.idle();
  const channel = { browser, handshake: hash, session, isOpen: () => true } as unknown as ProofChannel;
  account.prepare(thaw);
  await page.idle();
  page.wire.say(proofs.begin(channel, page.wire.texts.at(-1)).send);
  await page.idle();
  const result = watch(account.touch(thaw));
  prompts[0]!();
  await page.idle();
  const taken = await proofs.prove(channel, page.wire.texts.at(-1));
  expect([proven, taken]).toMatchObject([[true], { ok: true, purpose: "action", action: { ...thaw, operationId: "relay:op-9" } }]);
  page.wire.say({ type: "outcome", ref: page.wire.texts.at(-1)!.ref, status: 200, body: confirmed });
  await page.idle();
  expect(result.is).toEqual({ result: "outcome", outcome: confirmed });

  // An answer to nothing ends the connection, and the account hears of it from the source.
  page.wire.say({ type: "proved", ref: "r" });
  await page.idle();
  expect([account.current().at, page.wire.closed]).toEqual(["waiting", true]);
  await page.pass(1_000);
  await page.open();
  page.wire.say({ ...hello, state: "locked", expires: null, why: "expired" });
  page.wire.say(snapshot());
  await page.idle();
  // A sealed goodbye after which the page stays away.
  page.wire.say({ type: "bye", reason: "removed" });
  await page.idle();
  await page.pass(600_000);
  expect([account.current(), page.wires.length, page.store.current()]).toMatchObject([{ at: "ended", reason: "removed", stays: true }, 2, null]);
  account.close();
  page.source.close();
});
