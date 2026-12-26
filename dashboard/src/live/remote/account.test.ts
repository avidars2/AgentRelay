// @vitest-environment node
// The account of a remote page, with doubles of the channel and of the browser's prompt. The
// last tests join it to the real source, the real channel and the real requests of the service.
import { expect, test } from "vitest";
import { serviceChallenge, serviceProofs } from "../../../e2e/support/remote-proofs";
import { snapshot, tab, twoClocks } from "../../../e2e/support/remote-tab";
import type { Intent, Outcome } from "../../contracts";
import type { Prover } from "../../shared/proof";
import { byeReasons } from "../contracts/channel";
import { limits } from "../contracts/wire";
import { accountText, accountTiming, openAccount, emptied, type AccountState, type Request, type SignedOut, type Unready, type Untouched } from "./account";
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
const untouched = (why: keyof typeof accountText) => ({ status: "untouched", message: accountText[why] });
type Prepared = Request<Outcome | Untouched>;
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
  const states: AccountState[] = [], opened: unknown[] = [];
  // How far the clock of the service is from that of the page.
  const away = 86_400_000;
  let forgotten = 0, refs = 0, line = wire(1);
  const account = openAccount({ browser: () => how.browser === undefined ? browser : how.browser, forget: () => { forgotten++; }, opened: window => { opened.push(window); } }, {
    clocks: time.clocks, timers: time.timers, subtle,
    prompt: ({ publicKey, signal }) => new Promise((yes, no) => { prompts.push({ options: publicKey!, signal: signal!,
      // As a browser does it: the client data holds the challenge that was asked for.
      touch: () => yes({ rawId: part(9), response: { authenticatorData: part(1), signature: part(2), userHandle: null,
        clientDataJSON: Uint8Array.from(Buffer.from(JSON.stringify({ challenge: Buffer.from(publicKey!.challenge as Uint8Array).toString("base64url") }))).buffer } }),
      fail: name => no(Object.assign(Error("SECRET cause"), { name })) }); })
  });
  account.watch(state => { states.push(state); });
  const made = {
    time, account, prompts, states, opened,
    get forgotten() { return forgotten; },
    get line() { return line; },
    get now() { return account.current(); },
    get signIn() { return account.current().signIn; },
    say(frame: object, on: Wire = line) { account.listener.frame(frame as AccountFrame, on.line); },
    hello(signedIn = true, more: object = {}) {
      made.say({ type: "account", now: 1_000, epoch: 4, window: null, needs: method, ...signedIn ? { state: "signed_in", expires: 61_000, why: null }
        : { state: "locked", expires: null, why: "expired" }, ...more });
    },
    // The next connection.
    next(fill: number) { line = wire(fill); return line; },
    // The answer to prove_begin, and the challenge as the service computes it.
    async give(more: object = {}) {
      const nonce = Buffer.alloc(32, ++refs), body = line.last.body ?? null, expires = time.clocks.wall() + 120_000 + away;
      expect(line.last.type).toBe("prove_begin");
      made.say({ type: "prove_with", ref: `ref-${refs}`, nonce: nonce.toString("base64url"), expires, method, credential: method === "passkey" ? "CQ" : null, minutes: 5, ...more });
      await settled();
      return serviceChallenge({ hash: line.line.hash, browser, nonce, expires, text: body });
    },
    // A request that is ready for a tap, and its challenge.
    async ready(what: Intent = approve) {
      if (made.now.at !== "signed_in") made.hello();
      const asked = watch(account.proof.prepare(what)), challenge = await made.give();
      return { challenge, use: asked.is as Prepared };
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
const why = (seen: { is: Prepared | Unready | null }) => seen.is && "refused" in seen.is ? seen.is.refused : null;
const asked = (prompt: { options: PublicKeyCredentialRequestOptions }) => Buffer.from(prompt.options.challenge as Uint8Array).toString("hex");
const signed = (sent: Sent) => Buffer.from(JSON.parse(Buffer.from(sent.passkey!.clientData, "base64url").toString()).challenge, "base64url").toString("hex");

// --- The page signs the action that it shows ---

test("what the passkey signs is the text of the action that was asked for, byte for byte", async () => {
  const k = kit(), { challenge, use } = await k.ready();
  expect(k.line.sent).toEqual([{ type: "prove_begin", purpose: "action", body: textOf(approve) }]);
  expect([use.method, use.minutes, use.stands()]).toEqual(["passkey", 5, true]);
  const result = watch(use.touch());
  expect(asked(k.prompts[0]!)).toBe(challenge);
  k.prompts[0]!.touch();
  await turn();
  expect(k.line.last).toMatchObject({ type: "prove", ref: "ref-1", passkey: { id: "CQ" } });
  expect(signed(k.line.last)).toBe(challenge);
  // It has left, so nothing takes it back and its answer still comes.
  use.drop();
  k.say({ type: "outcome", ref: "ref-1", status: 200, body: confirmed });
  await turn();
  expect(result.is).toEqual(confirmed);
});

test("once another text is asked for, a tap on the old request opens no prompt, and each text has its own challenge", async () => {
  const challenges = new Set<string>();
  for (const change of [{}, { note: "Fine " }, { taskVersion: 4 }, { operationId: "op-2" }, { approve: false }]) {
    const k = kit(), old = await k.ready(), changed = { ...approve, ...change } as Intent;
    const next = watch(k.account.proof.prepare(changed));
    // At once, and not only when the new challenge is there.
    expect(old.use.stands()).toBe(false);
    expect(await old.use.touch()).toEqual(untouched("changed"));
    expect([k.prompts.length, k.line.last.body]).toEqual([0, textOf(changed)]);
    const challenge = await k.give();
    expect(challenge).not.toBe(old.challenge);
    expect(await old.use.touch()).toEqual(untouched("changed"));
    // Nothing went on from the taps on the old one.
    expect(k.prompts).toHaveLength(0);
    void (next.is as Prepared).touch();
    expect(asked(k.prompts[0]!)).toBe(challenge);
    challenges.add(challenge);
  }
  expect(challenges.size).toBe(5);
});

test("an action object that is changed in place changes nothing of what is asked for and signed", async () => {
  const k = kit(), shown = { ...approve } as Intent & { note: string }, text = textOf(approve);
  k.hello();
  const wanted = watch(k.account.proof.prepare(shown));
  shown.note = "Something else";
  const challenge = await k.give();
  expect(k.line.last.body).toBe(text);
  void (wanted.is as Prepared).touch();
  expect(asked(k.prompts[0]!)).toBe(challenge);
});

test("a text that changes while its challenge is on the way, or is being computed, never uses that challenge", async () => {
  const k = kit();
  k.hello();
  const first = watch(k.account.proof.prepare(approve)), second = watch(k.account.proof.prepare(other));
  // One request at a time. The new text waits for the answer to the old one.
  expect(k.line.sent.map(({ body }) => body)).toEqual([textOf(approve)]);
  await k.give();
  expect([k.line.sent.map(({ body }) => body), why(first), second.is]).toEqual([[textOf(approve), textOf(other)], accountText.changed, null]);
  // In the turn between the answer and the computed challenge.
  const late = k.give(), third = watch(k.account.proof.prepare(approve));
  await late;
  expect([why(second), third.is, k.line.sent.length]).toEqual([accountText.changed, null, 3]);
  const challenge = await k.give();
  void (third.is as Prepared).touch();
  expect([k.prompts.length, asked(k.prompts[0]!)]).toEqual([1, challenge]);
});

test("another text or a closed dialog ends the open prompt, and a touch that comes all the same is not sent", async () => {
  for (const end of ["changed", "dismissed"] as const) {
    const k = kit(), { use } = await k.ready();
    const result = watch(use.touch());
    expect(k.prompts[0]!.signal.aborted).toBe(false);
    if (end === "changed") void k.account.proof.prepare(other);
    else use.drop();
    // In the same turn, before the prompt says anything.
    expect(k.prompts[0]!.signal.aborted).toBe(true);
    k.prompts[0]!.touch();
    await settled();
    expect(result.is).toEqual(untouched(end));
    expect(k.line.sent.some(({ type }) => type === "prove")).toBe(false);
  }
});

test("the prompt opens inside the call of the tap, once, and never without one", async () => {
  const k = kit(), { use } = await k.ready();
  k.time.sleep(30_000);
  expect(k.prompts).toHaveLength(0);
  const first = use.touch();
  // No turn has passed since the call.
  expect(k.prompts).toHaveLength(1);
  // The time is what is left of the two minutes.
  expect(k.prompts[0]!.options).toMatchObject({ userVerification: "required", timeout: 90_000, allowCredentials: [{ type: "public-key", id: Uint8Array.of(9) }] });
  expect(await use.touch()).toEqual(untouched("changed"));
  expect(k.prompts).toHaveLength(1);
  for (const [name, message] of [["NotAllowedError", "dismissed"], ["SecurityError", "failed"]] as const) {
    const again = await k.ready(), result = watch(again.use.touch());
    k.prompts.at(-1)!.fail(name);
    await turn();
    expect([result.is, again.use.stands()]).toEqual([untouched(message), false]);
  }
  expect(await first).toEqual(untouched("changed"));
});

test("a password goes with the request of its text only, and its field is empty after every try", async () => {
  const k = kit({ method: "password" }), field = { value: right };
  const { use } = await k.ready();
  expect([use.method, k.account.proof.method()]).toEqual(["password", "password"]);
  const next = watch(k.account.proof.prepare(other));
  expect(await use.touch(emptied(field))).toEqual(untouched("changed"));
  expect([field.value, k.line.sent.length]).toEqual(["", 2]);
  await k.give();
  const wrong = watch((next.is as Prepared).touch(right));
  expect(k.line.last).toEqual({ type: "prove", ref: "ref-2", password: right });
  k.say(refused());
  await turn();
  expect(wrong.is).toEqual({ status: "denied", code: "forbidden", message: refusal });
  // It would cost one of the five tries, or the connection.
  for (const [typed, message] of [["", "empty"], [undefined, "empty"], ["x".repeat(9_000), "too_long"]] as const) {
    expect(await (await k.ready()).use.touch(typed)).toEqual(untouched(message));
    expect(k.line.last.type).toBe("prove_begin");
  }
  // A browser with a passkey sends none.
  const passkey = kit();
  void (await passkey.ready()).use.touch(right);
  passkey.prompts[0]!.touch();
  await turn();
  expect(JSON.stringify([passkey.line.sent, k.states, passkey.states])).not.toContain(right);
});

test("the state never holds a password, a challenge, a nonce, a reference, the value of a window or the text of an action", async () => {
  const k = kit(), { challenge, use } = await k.ready(), value = Buffer.alloc(32, 77).toString("base64url");
  void use.touch();
  k.prompts[0]!.touch();
  await turn();
  k.say({ type: "window", value, until: 2_000 });
  k.say({ type: "outcome", ref: "ref-1", status: 500, body: { error: "SECRET" } });
  expect(k.opened).toEqual([{ type: "window", value, until: 2_000 }]);
  const locked = kit({ method: "password" });
  locked.hello(false);
  locked.account.signIn.open();
  await locked.give();
  void locked.account.signIn.touch(right);
  locked.say(refused());
  await settled();
  const seen = JSON.stringify([k.states, locked.states]);
  for (const secret of [right, challenge, Buffer.from(challenge, "hex").toString("base64url"), Buffer.alloc(32, 1).toString("base64url"), value, "ref-1", "Fine", "SECRET"]) expect(seen).not.toContain(secret);
});

test("an action above 16,384 bytes is told before anything is sent", async () => {
  const sized = (bytes: number) => {
    const empty = { ...approve, note: "" } as unknown as Intent;
    return { ...empty, note: "é" + "x".repeat(bytes - Buffer.byteLength(textOf(empty)) - 2) } as unknown as Intent;
  };
  const k = kit();
  k.hello();
  expect(await k.account.proof.prepare(sized(limits.intentBytes + 1))).toEqual({ refused: remoteText.tooLarge });
  expect(k.line.sent).toHaveLength(0);
  void k.account.proof.prepare(sized(limits.intentBytes));
  expect(Buffer.byteLength(k.line.last.body!)).toBe(16_384);
});

// --- Time, and one request at a time ---

test("a request older than two minutes opens no prompt, by either clock", async () => {
  for (const [wall, steady] of [[accountTiming.requestMs, 0], [0, accountTiming.requestMs]] as const) {
    const k = kit(), { use } = await k.ready();
    k.time.sleep(wall - Math.sign(wall), steady - Math.sign(steady));
    expect(use.stands()).toBe(true);
    k.time.sleep(Math.sign(wall), Math.sign(steady));
    expect(use.stands()).toBe(false);
    expect(await use.touch()).toEqual(untouched("old"));
    expect(k.prompts).toHaveLength(0);
  }
});

test("a prompt that is answered after the two minutes sends nothing and says that it took too long", async () => {
  for (const [wall, steady] of [[accountTiming.requestMs, 0], [0, accountTiming.requestMs]] as const) {
    for (const late of [false, true]) {
      const k = kit(), { use } = await k.ready(), result = watch(use.touch());
      k.time.sleep(wall - (late ? 0 : Math.sign(wall)), steady - (late ? 0 : Math.sign(steady)));
      k.prompts[0]!.touch();
      await turn();
      expect([k.line.last.type, result.is]).toEqual(late ? ["prove_begin", untouched("old")] : ["prove", null]);
    }
  }
  const k = kit();
  k.hello(false);
  k.account.signIn.open();
  await k.give();
  const result = watch(k.account.signIn.touch());
  k.time.sleep(accountTiming.requestMs, accountTiming.requestMs);
  k.prompts[0]!.touch();
  await turn();
  expect([result.is, k.signIn?.message]).toEqual([untouched("old"), accountText.old]);
  expect(k.line.sent.map(({ type }) => type)).toEqual(["prove_begin", "prove_begin"]);
});

test("how long a request holds is counted by the clocks of this page, whatever the clock of the service says", async () => {
  for (const expires of [1, 9_000_000_000_000]) {
    const k = kit();
    k.hello();
    const wanted = watch(k.account.proof.prepare(approve));
    // From the question on, so never too long.
    k.time.sleep(7_000);
    await k.give({ expires });
    expect(wanted.is).toMatchObject({ forMs: 113_000 });
    expect((wanted.is as Prepared).stands()).toBe(true);
  }
});

test("while one request has no answer, no second one is sent", async () => {
  const k = kit({ method: "password" }), { use } = await k.ready();
  const first = watch(use.touch(right));
  expect(k.line.sent).toHaveLength(2);
  expect(await k.account.signOut()).toEqual(untouched("busy"));
  const next = { ...other, operationId: "op-2" } as Intent;
  const waits = watch(k.account.proof.prepare(next));
  k.pass(accountTiming.answerMs);
  await turn();
  // It is answered all the same, and nothing was sent for it.
  expect([why(waits), first.is?.status, k.line.sent.length]).toEqual([accountText.no_answer, "unknown", 2]);
  const second = watch(k.account.proof.prepare(next));
  // This refusal belongs to the password and not to the text that waits.
  k.say(refused());
  await turn();
  expect([k.line.sent.length, k.line.last.body, second.is]).toEqual([3, textOf(next), null]);
  k.say(refused("Changed."));
  await turn();
  expect(why(second)).toBe("Changed.");
  // Only somebody who asks for it again gets another try.
  k.pass(600_000);
  expect(k.line.sent).toHaveLength(3);
});

test("while a sign-out waits for its answer no tap counts, and under an open prompt no sign-out goes", async () => {
  const k = kit(), { use } = await k.ready();
  const out = watch<SignedOut>(k.account.signOut());
  expect(use.stands()).toBe(false);
  expect(await use.touch()).toEqual(untouched("busy"));
  expect([k.prompts.length, k.line.sent.map(({ type }) => type)]).toEqual([0, ["prove_begin", "sign_out"]]);
  k.say({ type: "signed_out", saved: true });
  await turn();
  expect(out.is).toEqual({ status: "signed_out", saved: true });

  const open = kit(), result = watch((await open.ready()).use.touch());
  expect(await open.account.signOut()).toEqual(untouched("busy"));
  expect(open.line.sent.map(({ type }) => type)).toEqual(["prove_begin"]);
  open.prompts[0]!.touch();
  await turn();
  open.say({ type: "outcome", ref: "ref-1", status: 200, body: confirmed });
  await turn();
  expect(result.is).toEqual(confirmed);
});

test("a text that never got its place is taken back, and the next request may go", async () => {
  const k = kit({ method: "password" }), { use } = await k.ready();
  k.line.held = true;
  const result = watch(use.touch(right));
  k.pass(accountTiming.answerMs);
  await turn();
  expect([k.line.dropped, result.is]).toEqual([1, untouched("not_sent")]);
  k.line.held = false;
  await k.ready();
  // A line that takes nothing now is asked again after a while.
  const full = kit();
  full.hello();
  full.line.dead = true;
  void full.account.proof.prepare(approve);
  full.line.dead = false;
  full.pass(accountTiming.retryMs);
  expect(full.line.sent).toHaveLength(1);
});

test("an answer to nothing that was asked, or with a wrong form, ends the connection and changes nothing", async () => {
  const good = { type: "prove_with", ref: "r", nonce: Buffer.alloc(32).toString("base64url"), expires: 5, method: "passkey", credential: "CQ", minutes: 0 };
  const opening = { type: "window", value: Buffer.alloc(32).toString("base64url"), until: 5 };
  const idle = kit();
  idle.hello();
  const before = JSON.stringify(idle.now);
  for (const frame of [good, opening, refused(), { type: "proved", ref: "r" }, { type: "outcome", ref: "r", status: 200, body: confirmed }, { type: "signed_out", saved: true },
    { type: "account" }, { type: "word" }]) expect(() => idle.say(frame), JSON.stringify(frame)).toThrow();
  expect(JSON.stringify(idle.now)).toBe(before);
  for (const wrong of [{ ref: "" }, { nonce: "A" }, { expires: 1.5 }, { expires: null }, { method: "word" }, { credential: null }, { credential: "=" }, { method: "password", credential: null },
    { minutes: undefined }, { minutes: -1 }, { minutes: 0.5 }]) {
    const k = kit();
    k.hello();
    const wanted = watch(k.account.proof.prepare(approve));
    expect(() => k.say({ ...good, ...wrong }), JSON.stringify(wrong)).toThrow();
    await settled();
    expect(wanted.is).toBeNull();
  }
  const k = kit({ method: "password" });
  void (await k.ready()).use.touch(right);
  for (const frame of [{ type: "outcome", ref: "ref-0", status: 200, body: confirmed }, { type: "proved", ref: "ref-1" }, { type: "outcome", ref: "ref-1", body: confirmed }, { type: "refused" },
    { ...opening, value: "A" }, { ...opening, until: null }]) expect(() => k.say(frame), JSON.stringify(frame)).toThrow();
  // A frame of another connection than the one whose account was told.
  expect(() => k.say({ type: "outcome", ref: "ref-1", status: 200, body: confirmed }, wire(2))).toThrow();
  for (const wrong of [{ epoch: 0 }, { epoch: "4" }, { state: "enrolment" }, { expires: null }, { why: "expired" }, { needs: "word" }, { now: null }, { window: undefined }, { window: {} },
    { window: { until: 5, count: -1 } }]) expect(() => kit().hello(true, wrong), JSON.stringify(wrong)).toThrow();
  for (const wrong of [{ why: null }, { why: "word" }, { expires: 5 }]) expect(() => kit().hello(false, wrong), JSON.stringify(wrong)).toThrow();
});

// --- The account ---

test("nothing counts as signed in or covered before the account of this very connection", async () => {
  const k = kit({ method: "password" });
  k.account.connection({ state: "online" });
  expect([k.now, k.account.proof.method()]).toEqual([{ at: "waiting", epoch: null, signOutUnsaved: false, signIn: null }, null]);
  expect(await k.account.signOut()).toEqual(untouched("lost"));
  expect(k.account.endWindow()).toBe(false);
  expect(() => k.say({ type: "proved", ref: "r" })).toThrow();
  expect(k.now.at).toBe("waiting");
  k.hello(true, { window: { until: 11_000, count: 2 } });
  // The ends are told in the time of the service, and this browser has its own clock.
  const now = k.time.clocks.wall();
  expect(k.now).toMatchObject({ at: "signed_in", until: now + 60_000, needs: "password", epoch: 4, window: { until: now + 10_000, count: 2 } });
  expect([k.account.endWindow(), k.line.last]).toEqual([true, { type: "end_window" }]);
  k.hello();
  expect(k.now).toMatchObject({ at: "signed_in", window: null });
  k.hello(true, { window: { until: 11_000, count: 2 } });
  k.broken();
  expect(k.now).toEqual({ at: "waiting", epoch: 4, signOutUnsaved: false, signIn: null });
  // The next connection has the word, and not what was so before.
  k.next(2);
  k.hello(false);
  expect([k.now, k.forgotten]).toEqual([{ at: "locked", why: "expired", needs: "password", epoch: 4, signOutUnsaved: false, signIn: null }, 1]);
});

test("the sign-in asks when its screen opens it, is taken with the answer, and shown with the account", async () => {
  const k = kit({ method: "password" });
  k.hello(false);
  k.pass(600_000);
  // Nothing by itself.
  expect(k.line.sent).toHaveLength(0);
  k.account.signIn.open();
  k.account.signIn.open();
  expect([k.line.sent, k.signIn]).toEqual([[{ type: "prove_begin", purpose: "sign_in" }], { step: "asking", message: null }]);
  expect(await k.account.signIn.touch(right)).toEqual(untouched("not_ready"));
  await k.give();
  expect(k.signIn).toEqual({ step: "ready", message: null });
  const wrong = watch(k.account.signIn.touch(right));
  expect(k.signIn?.step).toBe("proving");
  k.say(refused());
  await settled();
  expect([wrong.is, k.signIn, k.line.sent.length]).toEqual([{ status: "refused", message: refusal }, { step: "asking", message: refusal }, 3]);
  await k.give();
  const result = watch(k.account.signIn.touch(right));
  k.say({ type: "proved", ref: "ref-2" });
  await settled();
  expect([result.is, k.now.at]).toEqual([{ status: "proved" }, "locked"]);
  k.hello();
  expect(k.now).toMatchObject({ at: "signed_in", signIn: null });
  expect(k.line.sent).toHaveLength(4);
});

test("an open sign-in gets a new request before the old one ends and on each new connection, and never opens a prompt by itself", async () => {
  const k = kit();
  k.hello(false);
  k.account.signIn.open();
  await k.give();
  k.pass(accountTiming.requestMs - accountTiming.earlyMs - 1);
  expect(k.line.sent).toHaveLength(1);
  k.pass(1);
  expect([k.line.sent.length, k.signIn?.step]).toEqual([2, "asking"]);
  const challenge = await k.give();
  expect(k.prompts).toHaveLength(0);
  const lost = watch(k.account.signIn.touch());
  expect(asked(k.prompts[0]!)).toBe(challenge);
  // Not under an open prompt.
  k.pass(accountTiming.requestMs);
  expect(k.line.sent).toHaveLength(2);
  k.broken();
  await settled();
  expect([lost.is, k.signIn]).toEqual([untouched("lost"), { step: "asking", message: accountText.lost }]);
  k.pass(accountTiming.answerMs);
  await settled();
  expect(k.signIn).toEqual({ step: "refused", message: remoteText.notConnected });
  k.next(2);
  k.hello(false);
  await k.give();
  expect([k.signIn?.step, k.prompts.length]).toEqual(["ready", 1]);
  // One that was ready is asked for anew too.
  k.next(3);
  k.hello(false);
  await k.give();
  expect(k.signIn?.step).toBe("ready");
  k.account.signIn.close();
  k.pass(600_000);
  expect([k.signIn, k.line.sent.length]).toEqual([null, 1]);
  // Closed under an open prompt.
  k.account.signIn.open();
  await k.give();
  const closed = watch(k.account.signIn.touch());
  k.account.signIn.close();
  k.prompts.at(-1)!.touch();
  await settled();
  expect([closed.is, k.prompts.at(-1)!.signal.aborted, k.line.last.type]).toEqual([untouched("dismissed"), true, "prove_begin"]);
});

test("a locked page asks for no proof of an action, and a page that is signed in for no sign-in", async () => {
  const k = kit();
  k.hello(false);
  expect(await k.account.proof.prepare(approve)).toEqual({ refused: accountText.not_signed_in });
  // One that was ready, and one that waited while the sign-in ended.
  const open = kit(), { use } = await open.ready();
  open.hello(false);
  expect([use.stands(), (await use.touch()).status, open.prompts.length]).toEqual([false, "untouched", 0]);
  open.hello();
  const waits = watch(open.account.proof.prepare(approve));
  open.account.listener.goodbye("expired");
  open.next(2);
  open.hello(false);
  await turn();
  expect([k.line.sent.length, why(waits), open.line.sent.length]).toEqual([0, accountText.not_signed_in, 0]);
  const signed = kit();
  signed.hello();
  signed.account.signIn.open();
  await settled();
  expect([signed.signIn, signed.line.sent.length]).toEqual([{ step: "refused", message: accountText.signed_in }, 0]);
});

test("each goodbye is a state of its own, and says whether the page connects again by itself", async () => {
  const stay = ["locked", "revoked", "removed", "off", "idle"], keep = ["shutdown", "slow", "tabs", "busy"];
  for (const reason of byeReasons) {
    const k = kit();
    k.hello();
    expect(k.account.listener.goodbye(reason)).toBe(stay.includes(reason) ? "stay" : "again");
    // What the source reports after it takes nothing back.
    k.broken();
    expect([k.now, k.forgotten], reason).toEqual([{ at: "ended", reason, stays: stay.includes(reason), epoch: 4, signOutUnsaved: false, signIn: null }, keep.includes(reason) ? 0 : 1]);
    if (stay.includes(reason)) expect(await k.account.proof.prepare(approve)).toEqual({ refused: remoteText.notConnected });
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
    expect(result.is).toEqual({ status: "signed_out", saved });
    k.next(2);
    k.hello(false);
    expect(k.now).toMatchObject({ at: "locked", signOutUnsaved: !saved });
    expect(await k.account.signOut()).toEqual(untouched("not_signed_in"));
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
    expect(result.is).toEqual({ status: "not_confirmed", message: accountText.sign_out });
  }
});

// --- A connection that breaks ---

test("a connection that breaks during the prompt asks for one more touch, and nothing opens by itself", async () => {
  const breaks: [string, (k: ReturnType<typeof kit>) => void, string?][] = [
    ["told by the source", k => k.broken()], ["a goodbye", k => { k.account.listener.goodbye("shutdown"); }], ["found at the send", k => { k.line.dead = true; k.prompts[0]!.touch(); }, accountText.not_sent],
    ["the next connection", k => { k.next(2); k.hello(); }]
  ];
  for (const [what, end, message = "The connection was lost. Please touch once more."] of breaks) {
    const k = kit(), old = await k.ready(), first = k.line;
    const result = watch(old.use.touch());
    end(k);
    await turn();
    expect(result.is, what).toEqual({ status: "untouched", message });
    expect(first.sent.map(({ type }) => type), what).toEqual(["prove_begin"]);
    // The dialog asks at once, and the request goes as soon as there is a connection.
    if (k.line === first) k.broken();
    const again = watch(k.account.proof.prepare(approve));
    if (k.line === first) {
      expect(first.sent).toHaveLength(1);
      k.next(2);
      k.hello();
    }
    const fresh = await k.give();
    expect(fresh).not.toBe(old.challenge);
    expect(k.prompts, what).toHaveLength(1);
    void (again.is as Prepared).touch();
    expect(asked(k.prompts[1]!)).toBe(fresh);
  }
});

test("prepare() always answers, also without a connection, and a tap without one opens no prompt", async () => {
  const k = kit(), { use } = await k.ready();
  k.broken();
  expect([use.stands(), await use.touch(), k.prompts.length]).toEqual([false, untouched("lost"), 0]);
  const none = watch(k.account.proof.prepare(approve));
  k.pass(accountTiming.answerMs - 1);
  await turn();
  expect(none.is).toBeNull();
  k.pass(1);
  await turn();
  expect([none.is, k.time.pending]).toEqual([{ refused: remoteText.notConnected }, 0]);
  // The connection breaks while the question is out, or while the challenge is computed.
  for (const computing of [false, true]) {
    const one = kit();
    one.hello();
    const wanted = watch(one.account.proof.prepare(approve));
    const given = computing ? one.give() : null;
    one.broken();
    await given;
    expect(wanted.is).toBeNull();
    one.next(2);
    one.hello();
    const challenge = await one.give();
    void (wanted.is as Prepared).touch();
    expect(asked(one.prompts[0]!)).toBe(challenge);
  }
});

test("an action whose proof has left is never said not to have happened, also after a refusal of the retry", async () => {
  for (const end of ["broken", "shutdown", "late"] as const) {
    const k = kit({ method: "password" });
    const result = watch((await k.ready()).use.touch(right));
    if (end === "broken") k.broken();
    else if (end === "shutdown") k.account.listener.goodbye("shutdown");
    else k.pass(accountTiming.answerMs);
    await turn();
    expect(result.is, end).toMatchObject({ status: "unknown", message: expect.stringContaining("It can still start until") });
    if (end !== "late") {
      k.next(2);
      k.hello();
      const none = watch(k.account.proof.prepare(approve));
      k.say(refused());
      await turn();
      expect(why(none)).toBe(remoteText.uncertain);
    // The late answer takes the place away, and the retry of the same action goes.
    } else k.say({ type: "outcome", ref: "ref-1", status: 500, body: { error: "internal" } });
    for (const answer of [refused(), { type: "outcome", status: 403, body: { status: "denied", code: "forbidden", message: refusal } }]) {
      const second = watch((await k.ready()).use.touch(right));
      k.say({ ...answer, ref: k.line.last.ref });
      await turn();
      expect(second.is).toEqual({ status: "unknown", message: remoteText.uncertain });
    }
    // The answer of the service to the operation itself ends the doubt.
    const third = watch((await k.ready()).use.touch(right));
    k.say({ type: "outcome", ref: k.line.last.ref, status: 200, body: confirmed });
    await turn();
    expect(third.is).toEqual(confirmed);
  }
  // The service itself may not know, and nothing else has marked the action before.
  for (const body of [{ error: "internal" }, { status: "unknown", message: "Nobody knows." }]) {
    const k = kit({ method: "password" }), first = watch((await k.ready()).use.touch(right));
    k.say({ type: "outcome", ref: "ref-1", status: 500, body });
    await turn();
    expect(first.is?.status).toBe("unknown");
    const second = watch((await k.ready()).use.touch(right));
    k.say(refused());
    await turn();
    expect(second.is).toEqual({ status: "unknown", message: remoteText.uncertain });
  }
  // A proof that never left can be told as such.
  const k = kit({ method: "password" }), { use } = await k.ready();
  k.line.held = true;
  const result = watch(use.touch(right));
  k.broken();
  await turn();
  expect(result.is).toEqual(untouched("lost"));
});

test("each answer to a proven action is read as the source reads that of a plain one", async () => {
  const denied = { status: "denied", code: "stale", message: "Too late." }, unknown = { status: "unknown", message: remoteText.noResult };
  const cases = [[200, denied, denied], [409, denied, denied], [500, denied, unknown], [401, { error: "x" }, { status: "denied", code: "expired", message: remoteText.session }],
    [403, { error: "x" }, { status: "denied", code: "failed", message: remoteText.refused }], [500, { error: "internal" }, unknown], [200, {}, unknown]] as const;
  for (const [status, body, outcome] of cases) {
    const k = kit({ method: "password" }), result = watch((await k.ready()).use.touch(right));
    k.say({ type: "outcome", ref: "ref-1", status, body });
    await turn();
    expect(result.is).toEqual(outcome);
  }
});

test("without the id of this browser no prompt opens, a screen that throws stops nothing, and nothing stays after the end", async () => {
  const k = kit({ browser: null });
  k.account.watch(() => { throw Error("a screen"); });
  k.hello();
  const wanted = watch(k.account.proof.prepare(approve));
  await k.give();
  expect(wanted.is).toEqual({ refused: accountText.failed });
  const waits = watch(k.account.proof.prepare(approve));
  k.account.close();
  await turn();
  expect([k.time.pending, why(waits)]).toEqual([0, accountText.ended]);
});

// --- With the real parts ---

test("through the real source and channel the real service finds its own challenge in the answer, and keeps the shown action", async () => {
  const prompts: (() => void)[] = [];
  let page!: Awaited<ReturnType<typeof tab>>;
  const clocks = { wall: () => page.time.clocks.wall(), steady: () => page.time.clocks.steady() };
  const account = openAccount({ browser: () => browser, forget: () => page.store.clear() }, { clocks,
    timers: { set: (run, ms) => page.time.timers.set(run, ms), clear: handle => page.time.timers.clear(handle) }, subtle,
    prompt: ({ publicKey }) => new Promise(yes => { prompts.push(() => yes({ rawId: part(9), response: { authenticatorData: part(1), signature: part(2), userHandle: null,
      clientDataJSON: Uint8Array.from(Buffer.from(JSON.stringify({ challenge: Buffer.from(publicKey!.challenge as Uint8Array).toString("base64url") }))).buffer } })); })
  });
  let hash = new Uint8Array(32);
  page = await tab({ listener: { ...account.listener, frame(frame, line) { hash = line.hash; account.listener.frame(frame, line); } } });
  page.source.watchConnection(account.connection);
  await page.online();
  const thaw = { operationId: "op-9", expectedVersion: 1, kind: "freeze", enabled: false, policyVersion: 1 } as Intent;
  const hello = { type: "account", now: 1, epoch: 1, state: "signed_in", expires: 9, why: null, needs: "passkey", window: null };
  page.wire.say(hello);
  await page.idle();
  const service = serviceProofs(browser, clocks, () => hash);
  // As the dialogs see it. The type is the check.
  const seam: Prover = account.proof;
  const wanted = watch(seam.prepare(thaw));
  await page.idle();
  page.wire.say(service.begin(page.wire.texts.at(-1)));
  await page.idle();
  // The tab does not count the challenge of the account.
  await settled();
  const result = watch((wanted.is as Prepared).touch());
  prompts[0]!();
  await page.idle();
  const taken = await service.prove(page.wire.texts.at(-1));
  expect([service.proven, taken]).toMatchObject([[true], { ok: true, purpose: "action", action: { ...thaw, operationId: "relay:op-9" } }]);
  page.wire.say({ type: "outcome", ref: page.wire.texts.at(-1)!.ref, status: 200, body: confirmed });
  await page.idle();
  expect(result.is).toEqual(confirmed);

  // A retry of the same action, with a proof and without one, is the same text under the same name.
  const texts = () => page.wire.texts.flatMap(({ body }) => typeof body === "string" ? [body] : []);
  const retry = watch(account.proof.prepare(thaw)), plain = watch(page.source.submit(thaw));
  await page.idle();
  expect(texts()).toEqual([textOf(thaw), textOf(thaw), textOf(thaw)]);
  expect(texts().map(text => JSON.parse(text).operationId)).toEqual(["relay:op-9", "relay:op-9", "relay:op-9"]);
  page.wire.say(service.begin(page.wire.texts.find(({ type }, at) => type === "prove_begin" && at > 0)));
  await page.idle();
  await settled();
  expect([(retry.is as Prepared).stands(), plain.is]).toEqual([true, null]);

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

// --- One memory for both ways ---

// The real source with this account and a password, signed in.
async function joined() {
  let page!: Awaited<ReturnType<typeof tab>>;
  const account = openAccount({ browser: () => null, forget: () => page.store.clear() }, {
    clocks: { wall: () => page.time.clocks.wall(), steady: () => page.time.clocks.steady() },
    timers: { set: (run, ms) => page.time.timers.set(run, ms), clear: handle => page.time.timers.clear(handle) } });
  page = await tab({ listener: account.listener });
  page.source.watchConnection(account.connection);
  const say = async (frame: object) => { page.wire.say(frame); await page.idle(); };
  let refs = 0;
  const kit = {
    page, account, say,
    async hello() {
      await page.online();
      await say({ type: "account", now: 1, epoch: 1, state: "signed_in", expires: 9, why: null, needs: "password", window: null });
    },
    // The connection breaks and the next one is there.
    async again() {
      await page.cut();
      await page.pass(2_000);
      await kit.hello();
    },
    async plain() {
      const result = watch(page.source.submit(approve));
      await page.idle();
      return result;
    },
    async proven() {
      const wanted = watch(account.proof.prepare(approve));
      await page.idle();
      await say({ type: "prove_with", ref: `r-${++refs}`, nonce: Buffer.alloc(32).toString("base64url"), expires: 9, method: "password", credential: null, minutes: 0 });
      const result = watch((wanted.is as Prepared).touch(right));
      await page.idle();
      return result;
    },
    outcome: (status: number, body: unknown) => say({ type: "outcome", ref: `r-${refs}`, status, body })
  };
  await kit.hello();
  return kit;
}
const uncertain = { status: "unknown", message: remoteText.uncertain }, denied = { status: "denied", code: "forbidden", message: refusal };

test("an action that left without an answer is not told as not done by the other way either, and its retry has the same name", async () => {
  const k = await joined();
  // Without a proof first.
  const first = await k.plain();
  await k.again();
  expect(first.is?.status).toBe("unknown");
  const second = await k.proven();
  await k.say(refused());
  expect(second.is).toEqual(uncertain);
  const none = watch(k.account.proof.prepare(approve));
  await k.page.idle();
  await k.say(refused());
  expect(none.is).toEqual({ refused: remoteText.uncertain });
  const third = await k.plain();
  await k.page.answer(403, denied);
  expect(third.is).toEqual(uncertain);
  k.page.source.close();

  // With a proof first.
  const other = await joined(), lost = await other.proven();
  const texts = [other.page.wire.texts.find(({ type }) => type === "prove_begin")!.body];
  await other.again();
  expect(lost.is?.status).toBe("unknown");
  // Nothing goes again by itself.
  expect(other.page.wire.texts).toEqual([]);
  const retry = await other.plain();
  await other.page.answer(403, denied);
  expect(retry.is).toEqual(uncertain);
  texts.push(other.page.wire.last("intent")!.body);
  const proven = await other.proven();
  texts.push(other.page.wire.texts.findLast(({ type }) => type === "prove_begin")!.body);
  await other.outcome(409, denied);
  expect(proven.is).toEqual(uncertain);
  expect(texts).toEqual([textOf(approve), textOf(approve), textOf(approve)]);
  // The answer to the action itself ends the doubt for both.
  const done = await other.proven();
  await other.outcome(200, confirmed);
  expect([done.is, other.account.listener.attempts!.size]).toEqual([confirmed, 0]);
  const fresh = await other.plain();
  await other.page.answer(403, denied);
  expect(fresh.is).toEqual(denied);
  other.page.source.close();
});

test("two attempts at once, one with a proof, are both in doubt until the service answers one of them", async () => {
  for (const refusedFirst of ["plain", "proven"] as const) {
    const k = await joined(), plain = await k.plain(), proven = await k.proven();
    if (refusedFirst === "plain") await k.page.answer(403, denied);
    else await k.say(refused());
    expect((refusedFirst === "plain" ? plain : proven).is).toEqual(uncertain);
    if (refusedFirst === "plain") await k.outcome(200, confirmed);
    else await k.page.answer(200, confirmed);
    expect((refusedFirst === "plain" ? proven : plain).is).toEqual(confirmed);
    expect(k.account.listener.attempts!.size).toBe(0);
    k.page.source.close();
  }
});

test("a retry that never left does not end the doubt about the first attempt", async () => {
  for (const end of ["late", "broken"] as const) {
    const k = kit({ method: "password" }), first = watch((await k.ready()).use.touch(right));
    k.broken();
    await turn();
    expect(first.is?.status).toBe("unknown");
    k.next(2);
    k.hello();
    const { use } = await k.ready();
    k.line.held = true;
    const unsent = watch(use.touch(right));
    if (end === "late") k.pass(accountTiming.answerMs);
    else k.broken();
    await turn();
    expect(unsent.is?.status).toBe("untouched");
    k.next(3);
    k.hello();
    const third = watch((await k.ready()).use.touch(right));
    k.say(refused());
    await turn();
    expect(third.is).toEqual(uncertain);
  }
  // The same when the source began an attempt beside it, which marks the action.
  const k = kit({ method: "password" }), { use } = await k.ready();
  k.line.held = true;
  void use.touch(right);
  for (const attempt of k.account.listener.attempts!.values()) attempt.marked = true;
  k.pass(accountTiming.answerMs);
  expect(k.account.listener.attempts!.size).toBe(1);
});

test("a proof that never left puts nothing in doubt, and an answer that comes too late takes nothing out", async () => {
  const k = kit({ method: "password" }), { use } = await k.ready();
  k.line.held = true;
  void use.touch(right);
  expect(k.account.listener.attempts!.size).toBe(1);
  k.pass(accountTiming.answerMs);
  expect(k.account.listener.attempts!.size).toBe(0);

  const late = kit({ method: "password" }), told = watch((await late.ready()).use.touch(right));
  late.pass(accountTiming.answerMs);
  await turn();
  expect(told.is?.status).toBe("unknown");
  expect([...late.account.listener.attempts!.values()]).toEqual([{ marked: true }]);
  // It was done, and the operator still reads that nobody knows.
  late.say({ type: "outcome", ref: "ref-1", status: 200, body: confirmed });
  const retry = watch((await late.ready()).use.touch(right));
  late.say(refused());
  await turn();
  expect(retry.is).toEqual(uncertain);
});
