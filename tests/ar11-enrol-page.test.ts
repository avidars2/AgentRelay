// #49, step 6b. The page's side of an enrolment: the link, the keys, the passkey, the fingerprint and
// the record. First against a service that the test plays, over the real sealed channel, then against
// the real enrolments of the service. Nothing here opens a socket or touches a real passkey.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { inspect } from "node:util";
import { deriveFrom, nameFrom, readBytes, readLink, textOf } from "../dashboard/src/live/remote/enrol-link.js";
import { enrolTiming, type EnrolState } from "../dashboard/src/live/remote/enrol.js";
import { readRecord } from "../dashboard/src/live/remote/keys.js";
import { challengeOf } from "../dashboard/src/live/remote/proof.js";
import { codeOf, enrolPage, lasting, linkFor, made, mostBytes, origin, storage, text43, type Met } from "./ar11-enrol-page-kit.js";
import { hex, shown } from "./ar11-ends-kit.js";
import { computer, enrolKit, publicKeys } from "./ar11-remote-enrol-kit.js";
import { device } from "./ar11-remote-kit.js";

type Page = Awaited<ReturnType<typeof enrolPage>>;
const zeros = "00".repeat(32), isZero = (bytes: string) => /^(00)+$/.test(bytes), otherWorkspace = "ab".repeat(32);
const here = { origin, workspaces: [Buffer.from(hex(made.workspace)).toString("base64url")] };
const real = { set: (run: () => void, ms: number) => setTimeout(run, ms), clear: (handle: unknown) => clearTimeout(handle as number) };

// Nothing of an enrolment that failed is anywhere.
function nothingStays(page: Page, what = "") {
  assert.deepEqual([page.record(), page.store.kept.size, page.reloads], [undefined, 0, 0], what);
  for (const bytes of page.secrets()) assert.ok(isZero(bytes), `${what}: a secret stays`);
  assert.ok(!("groups" in page.page.state), what);
  assert.equal(page.wires.every(wire => wire.closed), true, `${what}: closed`);
}

// --- The link ---

test("the link leaves the address and its history entry before anything else, whatever it is", async () => {
  const right = codeOf(linkFor());
  const cases: [string, string, Partial<Parameters<typeof enrolPage>[0]>?][] = [
    [right, "link"], [`${right.slice(0, -1)}`, "damaged"], ["#enrol=", "damaged"], ["#enrol", "damaged"], [right.replace("#enrol", "#ENROL"), "damaged"],
    [codeOf(linkFor({ workspace: otherWorkspace })), "elsewhere"], [right.replace("=AX", "=An"), "version"],
    [right, "framed", { outside: { framed: () => true } }], [right, "too_old", { outside: { able: () => false } }], [right, "tags", { rooms: "x" }]
  ];
  for (const [hash, result, more] of cases) {
    const page = await enrolPage({ hash, ...more });
    assert.deepEqual([page.address.hash, page.history.entries], ["", [[null, `${origin}/`]]], result);
    // The buffer with the bytes of the link was seen, and it is empty now.
    if (result === "elsewhere" || result === "version") assert.equal(page.links.length, 1, result);
    if (result !== "link") nothingStays(page, result);
    assert.equal(page.page.state.step === "failed" ? page.why : page.step, result);
    await page.begin();
    if (result !== "link") assert.deepEqual([page.wires.length, page.store.log, page.seen.length], [0, [], 0], `${result}: no key and no connection`);
  }
  // Another part of an address is left alone.
  const other = await enrolPage({ hash: "#launch=abc" });
  assert.deepEqual([other.address.hash, other.history.entries, other.step], ["#launch=abc", [], "none"]);
  // A browser that keeps it in the address gets no enrolment.
  for (const replaceState of [() => { throw Error("SecurityError"); }, () => {}]) {
    const kept = await enrolPage({ outside: { history: () => ({ replaceState }) } });
    await kept.begin();
    assert.deepEqual([kept.why, kept.wires.length], ["failed", 0]);
  }
  // A path that would be another server when it stands alone.
  for (const pathname of ["//a", "///", "//other.example.com/x"]) {
    const page = await enrolPage({ hash: "" });
    Object.assign(page.address, { pathname, search: "?a=1" });
    page.open(right);
    assert.deepEqual([page.step, page.address.pathname, page.address.search, page.address.hash], ["link", pathname, "?a=1", ""]);
  }
});

test("only the one right spelling of a link of this version, page and workspace is taken", () => {
  const link = linkFor(), read = (text: string) => readLink(text, here);
  const good = read(link);
  assert.ok(typeof good === "object");
  assert.deepEqual([good.workspace, shown(good.servicePublic), shown(good.secret)], [here.workspaces[0], made.serviceStatic, made.secret]);
  assert.equal(typeof read(` ${link}\n`), "object");
  // The last letter has four bits that must be 0.
  const last = link.at(-1)!, letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  for (let i = 1; i < 16; i++) assert.equal(read(link.slice(0, -1) + letters[letters.indexOf(last) + i]), "damaged");
  for (const bad of ["", codeOf(link), link.slice(0, -4), `${link}AAAA`, `${link}=`, link.replace("/#", "/?a#"), link.replace("/#", "/x#"), link.replace("https", "ftp"),
    `${link} ${link}`, link.replace("enrol=", "enrol=+")]) assert.equal(read(bad), "damaged", bad.slice(0, 40));
  assert.equal(read(linkFor({ workspace: otherWorkspace })), "elsewhere");
  assert.equal(read(link.replace("agents.", "other.")), "elsewhere");
  assert.equal(read(link.replace("https", "http")), "elsewhere");
  // A later version can have another length.
  const bytes = readBytes(link.slice(link.indexOf("=") + 1))!;
  bytes[0] = 2;
  for (const text of [textOf(bytes), textOf(bytes.slice(0, 40)), textOf(new Uint8Array(97))]) assert.equal(read(`${origin}/#enrol=${text}`), "version");
});

test("the shared key and the knock are those of the vectors, and the secret is overwritten", async () => {
  const secret = hex(made.secret), { psk, knock } = await deriveFrom(crypto.subtle, secret);
  assert.deepEqual([shown(psk), shown(knock), shown(secret)], [made.psk, made.knock, zeros]);
  assert.equal(createHash("sha256").update(knock).digest("hex"), made.knockDigest);
  // Also when Web Crypto fails, at the first step or at the last.
  for (const at of [0, 1, 2]) {
    let calls = 0;
    const results: ArrayBuffer[] = [], again = hex(made.secret);
    const subtle = new Proxy(crypto.subtle, { get: (target, name) => async (...args: unknown[]) => {
      if (calls++ === at) throw Error("Web Crypto is gone");
      const result = await (Reflect.get(target, name) as (...given: unknown[]) => Promise<unknown>).apply(target, args);
      if (result instanceof ArrayBuffer) results.push(result);
      return result;
    } });
    await assert.rejects(deriveFrom(subtle, again));
    assert.equal(shown(again), zeros);
    for (const result of results) assert.equal(shown(new Uint8Array(result)), zeros);
  }
});

test("a link that is opened or pasted later is taken, and one that comes while another is in use is dropped", async () => {
  const page = await enrolPage({ hash: "" });
  assert.equal(page.step, "none");
  assert.equal(page.page.take("nonsense"), true);
  assert.equal(page.why, "damaged");
  assert.equal(page.page.take(linkFor()), true);
  assert.equal(page.step, "link");
  page.page.cancel();
  assert.equal(page.step, "none");
  const open = () => page.open(codeOf(linkFor()));
  open();
  assert.deepEqual([page.step, page.address.hash], ["link", ""]);
  await page.begin();
  await page.say(page.ready());
  open();
  assert.deepEqual([page.step, page.address.hash, page.wires.length, page.page.take(linkFor())], ["make", "", 1, false]);
  page.page.close();
  await page.idle();
  assert.deepEqual([page.listeners.address.size, page.listeners.wake.size, page.page.take(linkFor())], [0, 0, false]);
});

test("the secret of a link is overwritten wherever it ends, also when nothing was derived from it", async () => {
  const link = linkFor(), gone = (page: Page, buffers: number, what: string) => {
    assert.equal(page.links.length, buffers, `${what}: the buffers were seen`);
    nothingStays(page, what);
  };
  // All bytes of the link are gone at once. The secret stays until its use, or until the link is dropped.
  const drops: [string, (page: Page) => void, number][] = [
    ["cancel", page => page.page.cancel(), 2], ["close", page => page.page.close(), 2], ["another link", page => { page.page.take("nonsense"); }, 2],
    ["a link with the last letter wrong", page => { page.page.take(`${link.slice(0, -1)}${link.endsWith("B") ? "C" : "B"}`); }, 3],
    ["an address that cannot change", page => {
      page.history.replaceState = () => { throw Error("SecurityError"); };
      page.open(codeOf(link));
    }, 2]
  ];
  for (const [what, drop, buffers] of drops) {
    const page = await enrolPage();
    assert.deepEqual(page.links.map(bytes => [bytes.length, shown(bytes)]), [[97, "00".repeat(97)], [32, made.secret]]);
    drop(page);
    gone(page, buffers, what);
  }
  // While the page prepares, at each step of it. After the end it asks for nothing more and leaves the storage alone.
  for (const how of ["cancel", "close"] as const) for (const [step, times, trial] of [["generateKey", 1, 0], ["exportKey", 1, 0], ["importKey", 1, 3], ["deriveBits", 1, 3], ["deriveBits", 2, 3]] as const) {
    let left = times as number, ended: string[] = [];
    const page: Page = await enrolPage({ answer({ name }) {
      if (name !== step || --left) return;
      page.page[how]();
      ended = page.seen.map(operation => operation.name);
    } });
    await page.begin();
    const what = `${how} at ${step} ${times}`;
    assert.deepEqual([page.why, page.wires.length, page.store.log.length], ["left", 0, trial], what);
    if (!trial) assert.deepEqual(page.seen.map(operation => operation.name), ended, what);
    gone(page, 2, what);
  }
});

// --- The good way ---

test("a browser enrols with a passkey: what is asked, what is shown and when, and the record", async () => {
  const page = await enrolPage();
  assert.equal(page.wires.length, 0, "nothing is sent before the tap");
  await page.begin();
  assert.deepEqual([page.wire.to, page.wire.names, page.wire.binaryType],
    ["wss://agents.example.com", ["agentrelay.enrol.1", here.workspaces[0], Buffer.from(hex(made.knock)).toString("base64url")], "arraybuffer"]);
  // The handshake is over and the welcome is here. Still nothing is shown as proven.
  assert.deepEqual([page.wire.sent.length, page.step], [2, "connecting"]);
  await page.say(page.ready());
  assert.deepEqual(page.page.state, { step: "make", passkey: true, password: true, again: false });
  // The prompt opens in the tap itself.
  page.page.makePasskey();
  assert.deepEqual([page.keys.asked.length, page.step], [1, "prompt"]);
  await page.idle();
  const { options: create } = page.keys.asked[0]!;
  assert.deepEqual({ ...create, challenge: null, user: { ...create.user, id: shown(create.user.id) } }, {
    rp: { id: "agents.example.com", name: "AgentRelay" }, user: { id: "05".repeat(32), name: "AgentRelay", displayName: "AgentRelay" }, challenge: null,
    timeout: 120_000, attestation: "none", pubKeyCredParams: [-7, -8, -257].map(alg => ({ type: "public-key", alg })),
    authenticatorSelection: { userVerification: "required", residentKey: "discouraged" } });
  assert.deepEqual([page.step, page.frames().map(({ type, method, name }) => [type, method, name])], ["checking", [["enrol_key", "passkey", "Safari on iPhone"]]]);
  await page.say(page.check());
  assert.deepEqual(page.page.state, { step: "use", again: false });
  page.page.usePasskey();
  assert.equal(page.keys.asked.length, 2);
  await page.idle();
  const { options: get } = page.keys.asked[1]!;
  assert.deepEqual([get.rpId, get.userVerification, get.allowCredentials.map(({ id }: { id: Uint8Array }) => Buffer.from(id).toString("base64url"))],
    ["agents.example.com", "required", [page.keys.own.id]]);
  assert.notDeepEqual(get.challenge, create.challenge);
  assert.deepEqual([page.step, page.frames()[1].type], ["checking", "enrol_proof"]);
  assert.ok(page.states.every(state => !("groups" in state)), "no fingerprint before enrol_wait");
  await page.say(page.wait());
  const groups = createHash("sha256").update(Buffer.concat([Buffer.from("AgentRelay fingerprint 1\0"), hex(made.serviceStatic), hex(page.wire.key),
    Buffer.from(page.keys.own.key, "base64url")])).digest("hex").slice(0, 20).match(/.{4}/g);
  assert.deepEqual(page.page.state, { step: "confirm", groups, method: "passkey" });
  // Nothing is written yet but the trial, which left nothing.
  assert.deepEqual([page.store.kept.size, page.store.log], [0, ["readwrite strict", "put trial", "delete trial"]]);
  await page.say(page.done);
  assert.deepEqual([page.page.state, page.reloads], [{ step: "done", computer: "Studio desk" }, 1]);
  assert.deepEqual(page.states.map(({ step }) => step), ["link", "connecting", "make", "prompt", "checking", "use", "prompt", "checking", "confirm", "saving", "done"]);
  const { privateKey, publicKey, servicePublic, ...rest } = page.record()! as { privateKey: CryptoKey; publicKey: Uint8Array; servicePublic: Uint8Array };
  assert.deepEqual([privateKey.extractable, shown(publicKey), shown(servicePublic)], [false, page.wire.key, made.serviceStatic]);
  assert.deepEqual(rest, { workspace: here.workspaces[0], knock: lasting, browser: page.ready().id, method: "passkey", credential: page.keys.own.id });
  const found = await readRecord(page.store.factory, real);
  assert.ok(typeof found === "object" && found.knock === lasting);
  // The link and its secret, then the secret, the shared key and both derived values as Web Crypto and the channel saw them.
  assert.equal(page.secrets().length, 6);
  for (const bytes of page.secrets()) assert.ok(isZero(bytes));
  assert.equal(page.wire.closed, true);
  // Nothing goes on, and the page does nothing more.
  await page.pass(120_000);
  assert.deepEqual([page.wires.length, page.reloads, page.page.take(linkFor())], [1, 1, false]);
  // Also when a link is opened now, in a browser that does not let the address change.
  page.history.replaceState = () => { throw Error("SecurityError"); };
  page.open(codeOf(linkFor()));
  assert.deepEqual([page.page.state, page.reloads], [{ step: "done", computer: "Studio desk" }, 1]);
});

test("a browser enrols with the password, only when the service offers it", async () => {
  const page = await enrolPage();
  await page.upTo("confirm", "password");
  assert.deepEqual(page.frames(), [{ type: "enrol_key", method: "password", name: "Safari on iPhone" }]);
  assert.equal(page.page.state.step === "confirm" && page.page.state.method, "password");
  await page.say(page.done);
  assert.deepEqual([page.record()!.method, page.record()!.credential, page.keys.asked.length], ["password", null, 0]);
  const without = await enrolPage();
  await without.begin();
  await without.say(without.ready({ password: false }));
  await without.tap("usePassword");
  assert.deepEqual([without.step, without.texts], ["make", []]);
});

test("the service that is trusted is the one of the link, whatever a relay or a frame says", async () => {
  // A relay that leads to a service with another key: this browser's key never leaves.
  const other = await enrolPage({ keys: { service: new Uint8Array(32).fill(0x51), workspace: hex(made.workspace) } });
  await other.begin();
  assert.deepEqual([other.why, other.wire.sent.map(bytes => bytes.length), other.wire.key], ["lost", [48], ""]);
  nothingStays(other);
  // One without the secret of the link gets no further than the welcome.
  const stranger: Met = { psk: new Uint8Array(32).fill(0x5a), enrolling: () => ({ onText() {} }) };
  const page = await enrolPage({ meet: () => stranger });
  await page.begin();
  assert.deepEqual([page.why, page.states.some(({ step }) => step === "make")], ["lost", false]);
  // No frame can name another key.
  const told = await enrolPage(), more = { service: text43(8), servicePublic: Array(32).fill(8), key: text43(8), workspace: text43(8) };
  await told.begin();
  await told.say(told.ready(more));
  await told.tap("usePassword");
  await told.say(told.wait(more));
  const groups = createHash("sha256").update(Buffer.concat([Buffer.from("AgentRelay fingerprint 1\0"), hex(made.serviceStatic), hex(told.wire.key)])).digest("hex").slice(0, 20);
  assert.equal(told.page.state.step === "confirm" && told.page.state.groups.join(""), groups);
  await told.say({ ...told.done, ...more });
  assert.deepEqual([shown(told.record()!.servicePublic as Uint8Array), told.record()!.workspace], [made.serviceStatic, here.workspaces[0]]);
});

// --- The ends ---

const steps = ["connecting", "make", "prompt", "use", "confirm"] as const;
async function at(step: typeof steps[number]) {
  const page = await enrolPage();
  if (step === "connecting") await page.begin();
  else if (step === "prompt") {
    await page.upTo("make");
    page.keys.holds = true;
    await page.tap("makePasskey");
  } else await page.upTo(step);
  assert.equal(page.step, step);
  return page;
}

test("only a sealed enrol_done is a good end: after every other one nothing of the enrolment stays", async () => {
  const reasons = ["cancelled", "over", "used_twice", "refused", "not_added", "ended"];
  const ends: [string, (page: Page) => Promise<void>, string][] = [
    ["a bye", page => page.say({ type: "bye", reason: "shutdown" }), "lost"], ["a closed socket", async page => { page.wire.drop(); await page.idle(); }, "lost"],
    ["silence", page => page.pass(70_000), "lost"], ["the end of the service without a word", async page => { page.wire.service!.finish(); await page.idle(); }, "lost"],
    ["a reason that nobody knows", page => page.say({ type: "enrol_refused", reason: "why" }), "mismatch"], ["a type of null", page => page.say({ type: null }), "mismatch"], ["no JSON", page => page.say("enrol_done"), "mismatch"],
    ["a frame of a view", page => page.say({ type: "snapshot" }), "mismatch"], ["the first frame once more", async page => { if (page.step === "connecting") await page.say(page.ready()); await page.say(page.ready()); }, "mismatch"],
    ...reasons.map((reason): [string, (page: Page) => Promise<void>, string] => [`refused ${reason}`, page => page.say({ type: "enrol_refused", reason }), reason])
  ];
  for (const step of steps) for (const [what, end, why] of ends) {
    const page = await at(step);
    await end(page);
    const name = `${what} at ${step}`;
    // Once the machine could have confirmed, only a sealed refusal says that it did not.
    assert.deepEqual(page.page.state, { step: "failed", why, maybeAdded: step === "confirm" && !reasons.includes(why) }, name);
    await page.pass(3_000);
    nothingStays(page, name);
    for (const { signal } of page.keys.asked) assert.equal(signal.aborted, true, `${name}: the prompt is closed`);
    assert.equal(page.wires.length, 1, `${name}: no second connection`);
  }
});

test("a done that comes before the fingerprint is no good end", async () => {
  for (const step of steps.slice(0, -1)) {
    const page = await at(step);
    await page.say(page.done);
    assert.equal(page.why, "mismatch", step);
    await page.pass(3_000);
    nothingStays(page, step);
  }
});

test("a fingerprint is never shown when the connection ends while it is worked out", async () => {
  const page = await enrolPage();
  await page.upTo("make");
  await page.tap("usePassword");
  page.wire.say(page.wait());
  page.wire.drop();
  await page.idle();
  assert.deepEqual([page.why, page.states.some(state => "groups" in state)], ["lost", false]);
  nothingStays(page);
});

test("a phone that slept shows no old fingerprint when it wakes", async () => {
  const page = await enrolPage();
  await page.upTo("confirm");
  (page.time as unknown as { sleep(wall: number, steady: number): void }).sleep(61_000, 0);
  for (const call of page.listeners.wake) call();
  await page.idle();
  assert.equal(page.why, "lost");
  nothingStays(page);
  // Also without an event, at the next look.
  const quiet = await enrolPage();
  await quiet.upTo("confirm");
  (quiet.time as unknown as { sleep(wall: number, steady: number): void }).sleep(61_000, 0);
  await quiet.pass(enrolTiming.lookMs);
  assert.equal(quiet.why, "lost");
});

test("a done right before the close still counts", async () => {
  const page = await enrolPage();
  await page.upTo("confirm");
  page.wire.say(page.done);
  page.wire.drop();
  await page.idle();
  assert.deepEqual([page.step, page.reloads, page.record()!.knock], ["done", 1, lasting]);
});

test("frames with a wrong field end it", async () => {
  const cases: [string, (page: Page) => Promise<void>][] = [
    ...[{ id: "x" }, { id: 7 }, { id: "AB".repeat(16) }, { user: "x" }, { password: 1 }, { nonce: text43(6).slice(1) }, { expires: "1" }, { expires: 1.5 }, { expires: -1 }]
      .map((more): [string, (page: Page) => Promise<void>] => [`ready ${inspect(more)}`, async page => { await page.begin(); await page.say(page.ready(more)); }]),
    ...[{ credential: text43(1) }, { credential: null }, { nonce: null }, { expires: null }]
      .map((more): [string, (page: Page) => Promise<void>] => [`check ${inspect(more)}`, async page => { await page.upTo("make"); await page.tap("makePasskey"); await page.say(page.check(more)); }]),
    ...[{ knock: null }, { knock: `${lasting}A` }, { knock: here.workspaces[0] }]
      .map((more): [string, (page: Page) => Promise<void>] => [`wait ${inspect(more)}`, async page => { await page.upTo("make"); await page.tap("usePassword"); await page.say(page.wait(more)); }]),
    ["done without a name", async page => { await page.upTo("confirm"); await page.say({ type: "enrol_done" }); }]
  ];
  for (const [what, run] of cases) {
    const page = await enrolPage();
    await run(page);
    assert.equal(page.why, "mismatch", what);
    await page.pass(3_000);
    nothingStays(page, what);
  }
});

// --- The relay ---

test("a knock that is refused is tried again each second for six seconds, and never after that", async () => {
  const page = await enrolPage({ meet: () => null });
  await page.begin();
  for (let tries = 1; tries <= 6; tries++) {
    assert.deepEqual([page.wires.length, page.step], [tries, "connecting"]);
    await page.pass(enrolTiming.againMs - 1);
    assert.equal(page.wires.length, tries, "not faster than once a second");
    await page.pass(1);
    assert.equal(page.wires.length, tries + 1);
  }
  assert.equal(page.why, "unreachable");
  for (const { names } of page.wires) assert.deepEqual(names, page.wires[0]!.names);
  await page.pass(300_000);
  assert.equal(page.wires.length, 7);
  nothingStays(page);
  // The six seconds count, and not only the number: on a slow line there are fewer tries.
  const slow = await enrolPage({ meet: () => null, delay: 1_500 });
  await slow.begin();
  await slow.pass(1_500);
  for (let i = 0; i < 4; i++) await slow.pass(2_500);
  assert.deepEqual([slow.wires.length, slow.why], [4, "unreachable"]);
  // A tab that slept past them does not go on.
  const slept = await enrolPage({ meet: () => null });
  await slept.begin();
  (slept.time as unknown as { sleep(wall: number, steady: number): void }).sleep(6_001, 0);
  await slept.pass(enrolTiming.againMs);
  assert.deepEqual([slept.wires.length, slept.why], [1, "unreachable"]);
  nothingStays(slept);
  // The link opened four seconds later.
  let asked = 0;
  const later = await enrolPage({ meet: () => asked++ >= 4 ? { psk: hex(made.psk), enrolling: () => ({ onText() {} }) } : null });
  await later.begin();
  for (let i = 0; i < 4; i++) await later.pass(enrolTiming.againMs);
  await later.say(later.ready());
  assert.deepEqual([later.step, later.wires.length], ["make", 5]);
  // Not after an end of a connection that was open, not after one that never answered, and not after a cancel.
  later.wire.drop();
  await later.pass(300_000);
  assert.equal(later.wires.length, 5);
  const silent = await enrolPage({ silent: true });
  await silent.begin();
  await silent.pass(enrolTiming.openMs);
  assert.equal(silent.why, "unreachable");
  await silent.pass(300_000);
  assert.equal(silent.wires.length, 1);
  nothingStays(silent);
  const left = await enrolPage({ meet: () => null });
  await left.begin();
  left.page.cancel();
  await left.pass(300_000);
  assert.deepEqual([left.why, left.wires.length], ["left", 1]);
  nothingStays(left);
});

test("another name or an extension in the answer of the relay ends it", async () => {
  for (const more of [{ protocol: "agentrelay.channel.1" }, { protocol: "" }, { extensions: "permessage-deflate" }]) {
    const page = await enrolPage(more);
    await page.begin();
    assert.deepEqual([page.why, page.wire.sent.length], ["lost", 0]);
    nothingStays(page);
  }
});

// --- The passkey ---

test("a text of 8,192 bytes leaves, and one of 8,193 is never sealed", async () => {
  // The length of the text depends on that of the client data and on the digits of the algorithm.
  const wanted = async (bytes: number) => {
    for (let pad = 1; ; pad++) {
      assert.ok(pad < 6_000);
      const own = device(), create = own.create;
      const answer = create({ challenge: new Uint8Array(32), client: { pad: "x".repeat(pad) } });
      const length = JSON.stringify({ type: "enrol_key", method: "passkey", name: "Safari on iPhone", passkey: answer }).length;
      const digits = bytes - length + String(answer.algorithm).length;
      if (digits > 4) { pad += Math.max(0, Math.floor((bytes - length) * 3 / 4) - 8); continue; }
      assert.ok(digits >= 1);
      own.create = of => ({ ...create({ ...of, client: { pad: "x".repeat(pad) } }), algorithm: Number("1".repeat(digits)) });
      return own;
    }
  };
  for (const [bytes, leaves] of [[mostBytes, true], [mostBytes + 1, false]] as const) {
    const page = await enrolPage(), own = await wanted(bytes);
    page.keys.own.create = own.create;
    await page.upTo("make");
    const sent = page.wire.sent.length;
    await page.tap("makePasskey");
    if (leaves) assert.deepEqual([page.step, page.texts.map(text => Buffer.byteLength(text)), page.wire.closed], ["checking", [bytes], false]);
    else {
      // Only the word that this browser gives up has left.
      assert.deepEqual([page.why, page.frames(), page.wire.sent.length], ["failed", [{ type: "enrol_cancel" }], sent + 1]);
      await page.pass(3_000);
      nothingStays(page);
    }
  }
});

test("a prompt that gives nothing can be opened again, within the time of its question", async () => {
  const page = await enrolPage();
  await page.upTo("make");
  page.keys.fails = true;
  await page.tap("makePasskey");
  assert.deepEqual([page.page.state, page.texts], [{ step: "make", passkey: true, password: true, again: true }, []]);
  page.keys.fails = false;
  // Beats keep the connection open.
  for (let i = 0; i < 6; i++) { await page.pass(19_000); await page.say('{"type":"beat"}'); }
  await page.tap("makePasskey");
  assert.equal(page.keys.asked[1]!.options.timeout, 6_000);
  await page.say(page.check());
  page.keys.fails = true;
  await page.tap("usePasskey");
  assert.deepEqual(page.page.state, { step: "use", again: true });
  for (let i = 0; i < 6; i++) { await page.pass(20_000); await page.say('{"type":"beat"}'); }
  const asked = page.keys.asked.length;
  await page.tap("usePasskey");
  assert.deepEqual([page.why, page.keys.asked.length], ["late", asked]);
  await page.pass(3_000);
  nothingStays(page);
});

test("a browser without a usable passkey gets the password or a plain end", async () => {
  const only = await enrolPage({ outside: { passkeys: () => null } });
  await only.upTo("make");
  assert.deepEqual(only.page.state, { step: "make", passkey: false, password: true, again: false });
  await only.tap("makePasskey");
  assert.equal(only.step, "make");
  const none = await enrolPage({ outside: { passkeys: () => null } });
  await none.begin();
  await none.say(none.ready({ password: false }));
  assert.deepEqual([none.why, none.frames()], ["no_passkey", [{ type: "enrol_cancel" }]]);
  const keyless = await enrolPage();
  await keyless.upTo("make");
  keyless.keys.keyless = true;
  await keyless.tap("makePasskey");
  assert.deepEqual([keyless.why, keyless.frames()], ["no_passkey", [{ type: "enrol_cancel" }]]);
  await keyless.pass(3_000);
  nothingStays(keyless);
});

test("a browser that knows passkeys and has none to use counts as one without", async t => {
  const names = ["AuthenticatorAttestationResponse", "navigator"] as const, before = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => { names.forEach((name, i) => { delete (globalThis as Record<string, unknown>)[name]; if (before[i]) Object.defineProperty(globalThis, name, before[i]); }); });
  const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, value });
  set("AuthenticatorAttestationResponse", class { getPublicKey() {} });
  for (const [given, passkey] of [[{}, false], [{ credentials: {} }, true]] as const) {
    set("navigator", given);
    const page = await enrolPage({ real: ["passkeys"] });
    await page.upTo("make");
    assert.deepEqual(page.page.state, { step: "make", passkey, password: true, again: false });
    const only = await enrolPage({ real: ["passkeys"] });
    await only.begin();
    await only.say(only.ready({ password: false }));
    assert.equal(passkey ? only.step : only.why, passkey ? "make" : "no_passkey");
  }
});

test("a tap at the wrong time does nothing", async () => {
  const page = await enrolPage();
  for (const what of ["makePasskey", "usePasskey", "usePassword"] as const) await page.tap(what);
  assert.equal(page.step, "link");
  await page.upTo("make");
  await page.tap("usePasskey");
  await page.begin();
  assert.deepEqual([page.step, page.texts, page.wires.length], ["make", [], 1]);
  page.keys.holds = true;
  page.page.makePasskey();
  for (const what of ["makePasskey", "usePasskey", "usePassword"] as const) await page.tap(what);
  assert.deepEqual([page.keys.asked.length, page.texts], [1, []]);
  page.keys.touch();
  await page.idle();
  assert.equal(page.texts.length, 1);
});

// --- The record ---

test("a browser that cannot keep a record uses no link up", async () => {
  for (const how of ["no open", "no clone", "full", "silent"] as const) {
    const store = storage(), page = await enrolPage({ store, outside: { record: async () => "none" } });
    store.how = how;
    await page.begin();
    if (how === "silent") await page.pass(10_000);
    assert.deepEqual([page.why, page.wires.length], ["no_storage", 0], how);
    nothingStays(page, how);
  }
  const old = await enrolPage({ outside: { subtle: new Proxy(crypto.subtle, { get: (target, name) =>
    name === "generateKey" ? async () => { throw Error("NotSupportedError"); } : Reflect.get(target, name) }) } });
  await old.begin();
  assert.deepEqual([old.why, old.wires.length], ["too_old", 0]);
});

test("a record that could not be written after the confirmation is no good end, and the page says where to look", async () => {
  for (const how of ["no open", "no clone", "full", "silent", "no answer"] as const) {
    const page = await enrolPage();
    await page.upTo("confirm");
    page.store.how = how;
    await page.say(page.done);
    // It is too late to stop it here.
    if (how === "silent" || how === "no answer") {
      assert.equal(page.step, "saving");
      page.page.cancel();
      assert.equal(page.step, "saving");
      await page.pass(10_000);
    }
    assert.deepEqual(page.page.state, { step: "failed", why: "not_saved", maybeAdded: true }, how);
    // An answer of the storage that comes later writes nothing.
    page.store.how = "right";
    page.store.late?.();
    await page.idle();
    nothingStays(page, how);
  }
  // A transaction that can no longer be stopped is waited for.
  const page = await enrolPage();
  await page.upTo("confirm");
  Object.assign(page.store, { how: "no answer", stuck: true });
  await page.say(page.done);
  await page.pass(10_000);
  assert.deepEqual([page.step, page.reloads], ["saving", 0]);
  page.store.late!();
  await page.idle();
  assert.deepEqual([page.step, page.reloads, page.record()!.knock], ["done", 1, lasting]);
});

test("an enrolment that is there is replaced only after a question, and stays until the new one is confirmed", async () => {
  const first = await enrolPage();
  await first.upTo("confirm");
  await first.say(first.done);
  const old = first.record()!;
  const again = await enrolPage({ store: first.store });
  await again.begin();
  assert.deepEqual([again.page.state, again.wires.length], [{ step: "link", replaces: true }, 0]);
  await again.begin(true);
  await again.say(again.ready());
  await again.tap("usePassword");
  await again.say(again.wait({ knock: text43(10) }));
  assert.equal(again.record(), old);
  await again.say({ type: "enrol_refused", reason: "cancelled" });
  assert.equal(again.record(), old, "a failure leaves the old one");
  const last = await enrolPage({ store: first.store });
  await last.begin(true);
  await last.say(last.ready());
  await last.tap("usePassword");
  await last.say(last.wait({ knock: text43(10) }), last.done);
  assert.deepEqual([last.step, last.record()!.knock], ["done", text43(10)]);
  // One that another tab wrote meanwhile was not asked about.
  const late = await enrolPage();
  await late.upTo("confirm");
  late.store.kept.set("this", old);
  await late.say(late.done);
  assert.deepEqual([late.page.state, late.record()], [{ step: "failed", why: "not_saved", maybeAdded: true }, old]);
});

// --- Leaving ---

test("the operator can stop it at every step, the service hears it, and nothing stays", async () => {
  for (const step of steps) for (const how of ["cancel", "close"] as const) {
    const page = await at(step);
    page.page[how]();
    assert.deepEqual(page.page.state, { step: "failed", why: "left", maybeAdded: step === "confirm" });
    await page.idle();
    assert.equal(page.frames().at(-1).type, "enrol_cancel");
    // What the service still says is not looked at.
    if (!page.wire.closed) await page.say(page.wait(), page.done);
    await page.pass(3_000);
    nothingStays(page, `${how} at ${step}`);
  }
  // While this browser still prepares.
  const early = await enrolPage();
  early.page.begin();
  early.page.cancel();
  await early.idle();
  assert.deepEqual([early.why, early.wires.length], ["left", 0]);
  nothingStays(early);
});

test("no state holds a secret, a key, a knock or the link", async () => {
  const page = await enrolPage();
  await page.upTo("confirm");
  await page.say(page.done);
  const text = inspect([page.states, page.history.entries], { depth: 9 }), key = page.wire.key;
  for (const bytes of [made.secret, made.psk, made.knock, key, Buffer.from(lasting, "base64url").toString("hex")]) {
    for (const form of [bytes, Buffer.from(bytes, "hex").toString("base64url"), Buffer.from(bytes, "hex").toString("base64")]) assert.ok(!text.includes(form));
  }
  assert.ok(!text.includes("enrol="));
});

test("the proposed name says the browser and the device and nothing else", () => {
  const mozilla = "Mozilla/5.0";
  for (const [agent, name] of [[`${mozilla} (Windows NT 10.0) Chrome/140 Safari/537.36 Edg/140`, "Edge on Windows"], [`${mozilla} (X11; Linux x86_64; rv:140.0) Firefox/140.0`, "Firefox on Linux"],
    [`${mozilla} (Linux; Android 15) Chrome/140 Mobile Safari/537.36`, "Chrome on Android"], [`${mozilla} (Macintosh; Intel Mac OS X 10_15_7) Version/19 Safari/605`, "Safari on Mac"], ["x", "Browser"]]) {
    assert.equal(nameFrom(agent!), name);
  }
});

// --- Against the service's own enrolments ---

async function together(t: TestContext) {
  const kit = await enrolKit(t), { of } = kit;
  const { key, room } = of.state.serviceKeys()!, { workspace } = publicKeys(key, room);
  let last = -1_000_000;
  const time = { clocks: { wall: () => of.clock.now, steady: () => of.steady.now }, pass: (ms: number) => kit.pass(ms),
    timers: { set(run: () => void, ms: number) { kit.waiting.set(--last, { run, due: of.steady.now + ms }); return last; }, clear(handle: unknown) { kit.waiting.delete(handle as number); } } };
  const meet = (digest: Buffer): Met | null => {
    const meeting = kit.enrolments.meet(digest);
    return meeting && { psk: meeting.psk, enrolling: (end, key, handshake) => meeting.enrolling({
      get waiting() { return end().waiting; }, send(text) { end().say(text); }, finish() { end().finish(); }, cut() { end().cut(); }
    }, { key, handshake }) };
  };
  const page = (link: string) => enrolPage({ hash: codeOf(link), time, meet, keys: { service: hex(key), workspace } });
  return { ...kit, page };
}
const groupsOf = (state: EnrolState) => state.step === "confirm" ? state.groups : [];

test("page and service enrol a browser together, and both show the same fingerprint", async t => {
  for (const method of ["passkey", "password"] as const) {
    const kit = await together(t), before = kit.of.state.browsers().length;
    const { id, link } = kit.start(), page = await kit.page(link);
    await page.begin();
    assert.equal(page.step, "make");
    await page.tap(method === "passkey" ? "makePasskey" : "usePassword");
    if (method === "passkey") {
      assert.equal(page.step, "use");
      await page.tap("usePasskey");
    }
    const groups = groupsOf(page.page.state), shownThere = kit.show(id);
    assert.ok(shownThere?.step === "confirm" && shownThere.method === method && shownThere.name === "Safari on iPhone");
    assert.deepEqual([groups.length, groups.slice(0, 3)], [5, shownThere.groups]);
    assert.equal(page.record(), undefined);
    const result = await kit.enrolments.confirm(id, groups.slice(3).join("-"), "Phone of the test");
    assert.ok(result.ok);
    await page.idle();
    assert.deepEqual([page.page.state, page.reloads], [{ step: "done", computer }, 1]);
    const row = kit.of.state.browser(result.browser)!, record = page.record()!;
    assert.equal(kit.of.state.browsers().length, before + 1);
    assert.deepEqual([record.browser, record.method, record.credential, shown(record.publicKey as Uint8Array)], [row.id, row.method, row.passkey?.id ?? null, row.key]);
    for (const bytes of page.secrets()) assert.ok(isZero(bytes));
  }
});

test("the record that an enrolment wrote gives a passkey sign-in what it needs, the id by which the service knows this browser", async t => {
  const kit = await together(t), { id, link } = kit.start(), page = await kit.page(link);
  await page.begin();
  await page.tap("makePasskey");
  await page.tap("usePasskey");
  const result = await kit.enrolments.confirm(id, groupsOf(page.page.state).slice(3).join(""), "Phone of the test");
  await page.idle();
  // Only what the next page reads.
  const found = await readRecord(page.store.factory, real);
  assert.ok(result.ok && typeof found === "object" && found.browser === result.browser);
  assert.equal(Buffer.from(found.knock, "base64url").toString("hex"), kit.of.state.knock(result.browser));
  const row = kit.of.state.browser(found.browser)!;
  for (const [browser, answer] of [[found.browser, "proved"], ["ab".repeat(16), "refused"]] as const) {
    const on = kit.tab(1, { browser: row.id, key: Buffer.from(found.keys.publicKey) });
    kit.ask(on);
    const asked = on.frames.findLast(frame => frame.type === "prove_with")!, expires = Buffer.alloc(8);
    assert.equal(asked.credential, page.keys.own.id);
    expires.writeBigUInt64BE(BigInt(asked.expires));
    const challenge = createHash("sha256").update(Buffer.concat([Buffer.from("AgentRelay proof 1\0"), on.handshake, Buffer.from(browser, "hex"),
      Buffer.from(asked.nonce, "base64url"), expires, Buffer.from([1]), Buffer.alloc(32)])).digest();
    // The account of the page works out the same from this record.
    assert.deepEqual(Buffer.from(await challengeOf({ hash: Uint8Array.from(on.handshake), browser, nonce: Uint8Array.from(Buffer.from(asked.nonce, "base64url")),
      expires: asked.expires, text: null }, crypto.subtle)), challenge);
    const before = on.frames.length;
    on.send({ type: "prove", ref: asked.ref, passkey: page.keys.own.get({ challenge, user: page.keys.own.user }) });
    await page.idle();
    assert.ok(on.frames.slice(before).some(frame => frame.type === answer), `${answer}: ${on.frames.slice(before).map(frame => frame.type).join()}`);
  }
});

test("what ends the enrolment at the machine ends it in the page, and no browser is added", async t => {
  const ends: [string, (kit: Awaited<ReturnType<typeof together>>, id: string) => unknown][] = [
    ["cancelled", (kit, id) => kit.enrolments.cancel(id)], ["cancelled", kit => kit.start()], ["ended", kit => kit.enrolments.stop()],
    ["cancelled", async (kit, id) => { for (let i = 0; i < 3; i++) await kit.enrolments.confirm(id, "0000-0000", "Phone"); }]
  ];
  for (const [why, end] of ends) {
    const kit = await together(t), { id, link } = kit.start(), page = await kit.page(link), before = kit.of.state.browsers().length;
    await page.begin();
    await page.tap("usePassword");
    assert.equal(page.step, "confirm");
    await end(kit, id);
    await page.idle();
    assert.deepEqual([page.page.state, kit.of.state.browsers().length], [{ step: "failed", why, maybeAdded: false }, before]);
    await page.pass(3_000);
    nothingStays(page, why);
  }
});

test("a second browser with the same link ends both, and a link that was used does not open again", async t => {
  const kit = await together(t), { id, link } = kit.start(), page = await kit.page(link), other = await kit.page(link);
  await page.begin();
  await page.tap("usePassword");
  await other.begin();
  await page.idle();
  assert.deepEqual([page.why, other.why, kit.why(id)], ["used_twice", "lost", "used_twice"]);
  const third = await kit.page(link);
  await third.begin();
  for (let i = 0; i < 6; i++) await third.pass(enrolTiming.againMs);
  assert.equal(third.why, "unreachable");
  for (const one of [page, other, third]) nothingStays(one);
  // The operator stops it in the browser.
  const next = kit.start(), leaves = await kit.page(next.link);
  await leaves.begin();
  leaves.page.cancel();
  await leaves.idle();
  assert.equal(kit.why(next.id), "left");
});
