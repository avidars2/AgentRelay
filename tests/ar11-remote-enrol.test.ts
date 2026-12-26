// #49, step 4a. The enrolment of a remote browser: the link, the messages in their order, the
// fingerprint, the confirmation at the computer, and who meets which enrolment.
import { right, sha256, signInKit, thaw, turn } from "./ar11-remote-sign-in-kit.js";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { defaults } from "../src/dashboard/host/index.js";
import { alike, fingerprintOf, freeName, nameOf, typedRight } from "../src/dashboard/remote/enrol-link.js";
import { mostTyped } from "../src/dashboard/remote/enrol.js";
import { pinSealHolds, sealHolds } from "../src/dashboard/remote/secrets.js";
import { signInMs } from "../src/dashboard/remote/standing.js";
import { mostBrowsers } from "../src/dashboard/remote/state.js";
import { linkMs, unwatchedMs } from "../src/dashboard/remote/waiting.js";
import { service, shake } from "./ar11-ends-kit.js";
import { computer, enrolKit, hkdf, publicKeys, readLink, type Kit, type Phone } from "./ar11-remote-enrol-kit.js";
import { addresses, b64, device, id, keyOf, minute, names } from "./ar11-remote-kit.js";

const sized = (frame: object, bytes: number) => {
  const bare = Buffer.byteLength(JSON.stringify({ ...frame, pad: "" }));
  return JSON.stringify({ ...frame, pad: "x".repeat(bytes - bare) });
};

test("a link has the workspace, the public key of the service and a new secret, and stands nowhere else", async t => {
  const kit = await enrolKit(t), { of } = kit, keys = of.state.serviceKeys()!;
  const { service, workspace } = publicKeys(keys.key, keys.room);
  const secrets = new Set<string>();
  for (let i = 0; i < 3; i++) {
    const made = kit.start(), read = readLink(made.link);
    assert.deepEqual([read.page, read.version, read.workspace, read.service], [addresses.page, 1, workspace, service]);
    secrets.add(read.secret.toString("hex"));
    const shown = JSON.stringify([kit.show(made.id), kit.enrolments]);
    const files = [of.dump(), ...of.vault.values(), ...fs.readdirSync(of.home).map(file => fs.readFileSync(join(of.home, file), "latin1"))].join("\n");
    for (const secret of [read.secret, read.psk, hkdf(read.secret, "enrol knock")]) for (const form of ["hex", "base64url", "latin1"] as const) {
      assert.ok(!shown.includes(secret.toString(form)) && !files.includes(secret.toString(form)));
    }
    assert.deepEqual(kit.enrolments.digests().map(item => Buffer.from(item)), [read.digest]);
  }
  assert.equal(secrets.size, 3);
  assert.notDeepEqual(hkdf(Buffer.alloc(32), "enrol psk"), hkdf(Buffer.alloc(32), "enrol knock"));
});

test("a browser with a passkey: every message in its order, one row with both seals, and it is signed in when it connects", async t => {
  const kit = await enrolKit(t), { of } = kit, before = of.dump();
  const link = kit.start();
  assert.deepEqual(kit.show(link.id), { id: link.id, replaces: null, step: "link", expires: of.clock.now + linkMs });
  kit.pass(minute);
  const phone = kit.phone(link.link), on = phone.connect();
  const ready = on.frames[0]!;
  assert.deepEqual(Object.keys(ready).sort(), ["expires", "id", "nonce", "password", "type", "user"]);
  assert.deepEqual([ready.password, ready.expires, Buffer.from(ready.user, "base64url").length, /^[a-f0-9]{32}$/.test(ready.id)], [true, of.clock.now + 120_000, 32, true]);
  assert.deepEqual(kit.show(link.id), { id: link.id, replaces: null, step: "browser", expires: of.clock.now + linkMs, connected: true });
  on.send(phone.creation(on));
  assert.deepEqual(Object.keys(on.frames[1]!).sort(), ["credential", "expires", "nonce", "type"]);
  assert.equal(on.frames[1]!.credential, phone.passkey.id);
  assert.equal(kit.show(link.id)!.step, "browser");
  const provenAt = of.clock.now;
  on.send(phone.firstUse(on));
  assert.deepEqual(on.types(), ["enrol_ready", "enrol_check", "enrol_wait"]);
  const groups = phone.groups(), knock = on.frames[2]!.knock as string;
  assert.deepEqual(kit.show(link.id), { id: link.id, replaces: null, step: "confirm", expires: provenAt + linkMs, connected: true, groups: groups.slice(0, 3), toType: 2,
    left: 3, name: "Safari on iPhone", method: "passkey", synchronised: true });
  // Nothing of it is written before the operator confirms, and its knock opens nothing.
  assert.equal(of.dump(), before);
  assert.equal(of.state.knock(phone.id), null);
  kit.pass(minute);
  kit.seenBy.length = 0;
  assert.deepEqual(await kit.enrolments.confirm(link.id, groups.slice(3).join("-"), "My phone"), { ok: true, browser: phone.id });
  assert.deepEqual([on.frames.at(-1), on.ends], [{ type: "enrol_done", name: computer }, ["finish"]]);
  // The new knock was known before the last message, and that of the link went after it.
  assert.deepEqual(kit.seenBy, [{ digests: 1, browsers: 3 }, { digests: 0, browsers: 3 }]);
  assert.deepEqual(kit.show(link.id), { id: link.id, replaces: null, step: "ended", why: "added", browser: phone.id, failed: null });
  const row = of.state.browser(phone.id)!, pin = of.vault.get(names.pin(phone.id))!, access = of.vault.get(names.access(of.state.epoch))!;
  assert.deepEqual({ ...row, seal: "", pinSeal: "" }, { id: phone.id, name: "My phone", key: phone.key.toString("hex"), method: "passkey",
    passkey: { id: phone.passkey.id, user: ready.user, key: phone.passkey.key, algorithm: -7, counter: 8, eligible: true, backedUp: false },
    enrolledAt: of.clock.now, connectedAt: null, usedAt: provenAt, provenAt, tries: 0, epoch: of.state.epoch, seal: "", pinSeal: "", state: "active", removedAt: null });
  assert.ok(sealHolds(pin, access, addresses.page, row, null) && pinSealHolds(pin, addresses.page, 1, row));
  assert.equal(Buffer.from(of.state.knock(phone.id)!, "hex").toString("base64url"), knock);
  assert.deepEqual(of.state.log().at(-1), { at: of.clock.now, event: "enrolled", browser: phone.id });
  assert.equal(of.self().leftovers, "");
  // The enrolment gave no session, no view and no action. The normal connection does.
  assert.deepEqual([kit.begun, kit.acts.calls, kit.view.queries], [[], [], []]);
  const page = kit.arrive(phone);
  assert.deepEqual([page.frames[0]!.type, page.frames[0]!.state, page.frames[0]!.expires, kit.begun.length], ["account", "signed_in", provenAt + signInMs, 1]);
  assert.deepEqual(await kit.restart(), { ok: true });
  assert.equal(kit.arrive(phone).frames[0]!.state, "signed_in");
});

test("a browser with the password proves nothing at the enrolment and starts on the locked page", async t => {
  const kit = await enrolKit(t), { of } = kit, { id: link, browser, on, typed } = kit.prepared(null, "password");
  assert.deepEqual(on.types(), ["enrol_ready", "enrol_wait"]);
  const shown = kit.show(link)!;
  assert.ok(shown.step === "confirm");
  assert.deepEqual([shown.method, shown.synchronised, shown.groups], ["password", false, browser.groups(false).slice(0, 3)]);
  assert.deepEqual(await kit.enrolments.confirm(link, typed, shown.name), { ok: true, browser: browser.id });
  assert.equal(of.hashes.count, 0);
  const row = of.state.browser(browser.id)!;
  assert.deepEqual([row.provenAt, row.usedAt, row.passkey, row.method], [0, null, null, "password"]);
  const page = kit.arrive(browser);
  assert.deepEqual([page.last("account")!.state, page.last("account")!.needs, kit.begun], ["locked", "password", []]);
  kit.ask(page);
  page.send({ type: "prove", ref: page.last("prove_with")!.ref, password: right });
  await of.idle();
  assert.equal(page.last("account")!.state, "signed_in");
  assert.deepEqual(await kit.restart(), { ok: true });
  assert.equal(kit.arrive(browser).last("account")!.state, "signed_in");
});

test("the fingerprint covers all three keys, and the machine asks for the part that it does not show", async t => {
  const [a, b, c] = [randomBytes(32), randomBytes(32), randomBytes(91)];
  const text = (...keys: [Buffer, Buffer, Buffer | null]) => fingerprintOf(...keys).join("");
  assert.deepEqual(fingerprintOf(a, b, c), sha256(Buffer.concat([Buffer.from("AgentRelay fingerprint 1\0"), a, b, c])).toString("hex").slice(0, 20).match(/.{4}/g));
  assert.equal(new Set([text(a, b, c), text(b, a, c), text(a, b, null), text(a, a, c), text(b, b, c), text(a, b, randomBytes(91))]).size, 6);
  for (const bad of [31, 33]) assert.throws(() => fingerprintOf(randomBytes(bad), b, c));
  const groups = ["aaaa", "bbbb", "cccc", "12ab", "34cd"];
  for (const good of ["12ab34cd", "12ab-34cd", " 12AB 34CD "]) assert.equal(typedRight(groups, good), true, good);
  for (const bad of ["", "12ab", "34cd12ab", "12ab34ce", "12ab34cd0", "cccc12ab34cd", "aaaabbbb", null, undefined, 1, "-".repeat(60) + "12ab34cd"]) assert.equal(typedRight(groups, bad), false, String(bad));

  const kit = await enrolKit(t), wrong = "0000-0000";
  const first = kit.prepared();
  // Not a search in the whole text, because the random id can have the same four characters.
  assert.deepEqual((kit.show(first.id) as { groups: string[] }).groups, first.browser.groups().slice(0, 3));
  assert.deepEqual(await kit.enrolments.confirm(first.id, wrong, "Phone"), { ok: false, why: "fingerprint", left: 2 });
  assert.deepEqual(await kit.enrolments.confirm(first.id, first.browser.groups().slice(0, 2).join("-"), "Phone"), { ok: false, why: "fingerprint", left: 1 });
  assert.equal((kit.show(first.id) as { left: number }).left, 1);
  assert.equal((await kit.enrolments.confirm(first.id, first.typed, "Phone")).ok, true);
  const second = kit.prepared();
  for (let i = 1; i <= mostTyped; i++) assert.deepEqual(await kit.enrolments.confirm(second.id, wrong, "Tablet"), { ok: false, why: "fingerprint", left: mostTyped - i });
  assert.deepEqual([kit.why(second.id), second.on.types().at(-1)], ["wrong_fingerprint", "enrol_refused cancelled"]);
  assert.deepEqual(await kit.enrolments.confirm(second.id, second.typed, "Tablet"), { ok: false, why: "not_now" });
  kit.nothing(3);
});

test("before everything is fixed the machine shows no fingerprint and confirms nothing", async t => {
  const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link);
  const tries = async (step: string) => {
    assert.equal(kit.show(link.id)!.step, step);
    assert.equal("groups" in kit.show(link.id)!, false);
    for (const groups of [phone.groups(), phone.groups(false)]) {
      assert.deepEqual(await kit.enrolments.confirm(link.id, groups.slice(3).join("-"), "Phone"), { ok: false, why: "not_now" });
    }
  };
  await tries("link");
  const on = phone.connect();
  await tries("browser");
  on.send(phone.creation(on));
  await tries("browser");
  assert.equal(on.types().includes("enrol_wait"), false);
  on.send(phone.firstUse(on));
  assert.equal(kit.show(link.id)!.step, "confirm");
  kit.nothing(2);
});

// What a browser can send, at each step. "line": its connection ends and the enrolment stands.
test("nothing that a browser sends confirms, and everything out of its turn ends", async t => {
  const steps = ["key", "use", "confirm"] as const;
  const frames = (phone: Phone, on: ReturnType<Phone["connect"]>): [string, object | string, string][] => [
    ...["intent", "history", "resync", "revoke_all", "sign_out", "prove_begin", "prove", "enrol_done", "enrol_confirm", "enrol_ready", "enrol_wait", "enrol_refused", "account", "toString"]
      .map(type => [type, { type, purpose: "sign_in", body: thaw() }, "line"] as [string, object, string]),
    ["rubbish", "rubbish", "line"], ["empty", "", "line"], ["null", "null", "line"], ["too large", sized(phone.password, 8_193), "line"],
    ["cancel", { type: "enrol_cancel" }, "left"], ["cancel with more", { type: "enrol_cancel", ok: true }, "refused"],
    ["key without a method", { type: "enrol_key", name: "x" }, "refused"], ["password with more", { ...phone.password, confirmed: true }, "refused"],
    ["proof of nothing", { type: "enrol_proof" }, "refused"], ["another passkey", { ...phone.creation(on), passkey: device().create({ challenge: randomBytes(32) }) }, "refused"]
  ];
  for (const step of steps) for (let i = 0; ; i++) {
    const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link), on = phone.connect();
    if (step !== "key") on.send(phone.creation(on));
    if (step === "confirm") on.send(phone.firstUse(on));
    const [what, frame, expected] = frames(phone, on)[i] ?? [];
    if (!what) break;
    const before = on.types();
    on.send(frame!);
    const label = `${step}: ${what}`;
    if (expected === "line") {
      assert.deepEqual([on.ends, kit.why(link.id)], [["early"], step === "confirm" ? "confirm" : "browser"], label);
      // Also when the owner of the line did not ask early().
      const again = phone.connect();
      again.page!.onText(typeof frame === "string" ? frame : JSON.stringify(frame));
      assert.deepEqual([again.ends, again.frames.length], [["cut"], 1], label);
    } else {
      // A browser that gives up is told nothing.
      assert.deepEqual([kit.why(link.id), on.ends, on.types()], [expected, ["finish"], expected === "left" ? before : [...before, "enrol_refused refused"]], label);
      assert.equal(phone.connect().met, false, label);
    }
    await turn();
    kit.nothing(2);
  }
  // After the confirmation is fixed, neither the password nor the same passkey once more.
  for (const second of ["password", "creation", "firstUse"] as const) {
    const kit = await enrolKit(t), { id: link, browser, on } = kit.prepared();
    on.send(second === "password" ? browser.password : browser[second](on));
    assert.equal(kit.why(link), "refused");
    kit.nothing(2);
  }
});

test("a passkey that is not right ends the enrolment, at its creation and at its first use", async t => {
  const wrongs: [string, object][] = [["another challenge", { challenge: randomBytes(32) }], ["another origin", { origin: "https://evil.example.com" }],
    ["a port", { origin: "https://agents.example.com:8443" }], ["another party", { party: "example.com" }], ["no verification", { flags: 0x09 }],
    ["a frame", { client: { crossOrigin: true } }], ["the wrong type", { client: { type: "webauthn.other" } }]];
  for (const at of ["creation", "firstUse"] as const) for (const [what, more] of [...wrongs, ...at === "firstUse" ? [["another user", { user: b64(randomBytes(32)) }], ["a counter that went back", { counter: 7 }]] as [string, object][] : []]) {
    const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link), on = phone.connect();
    if (at === "firstUse") on.send(phone.creation(on));
    const flags = "flags" in more && at === "creation" ? { flags: 0x49 } : {};
    on.send(phone[at](on, { ...more, ...flags }));
    assert.deepEqual([kit.why(link.id), on.types().at(-1)], ["refused", "enrol_refused refused"], `${at}: ${what}`);
    assert.equal(phone.connect().met, false);
    kit.nothing(2);
  }
  // The answer may leave out the user, as some authenticators do, but not name another passkey.
  for (const [more, why] of [[{ userHandle: undefined }, "confirm"], [{ id: device().id }, "refused"]] as const) {
    const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link), on = phone.connect();
    on.send(phone.creation(on));
    const answer = phone.firstUse(on);
    on.send({ ...answer, passkey: { ...answer.passkey, ...more } });
    assert.equal(kit.why(link.id), why);
  }
  // A key that nobody has: it passes at the creation and cannot answer.
  const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link), on = phone.connect();
  on.send(phone.creation(on));
  const answer = phone.firstUse(on);
  on.send({ ...answer, passkey: { ...answer.passkey, signature: b64(randomBytes(70)) } });
  assert.equal(kit.why(link.id), "refused");
});

test("a question lives 120 seconds by each clock, belongs to its connection and counts once", async t => {
  for (const clock of ["clock", "steady"] as const) for (const at of ["creation", "firstUse"] as const) for (const [ms, passes] of [[120_000, true], [120_001, false]] as const) {
    const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link), on = phone.connect();
    if (at === "firstUse") on.send(phone.creation(on));
    const answer = phone[at](on);
    kit.show(link.id);
    // Somebody looks at the dialog meanwhile.
    kit.of[clock].now += 60_000;
    kit.show(link.id);
    kit.of[clock].now += ms - 60_000;
    on.send(answer);
    assert.equal(kit.why(link.id), passes ? at === "creation" ? "browser" : "confirm" : "refused", `${clock} ${at} ${ms}`);
  }
  // The choice of the password answers no question.
  const late = await enrolKit(t), link = late.start(), phone = late.phone(link.link), on = phone.connect();
  late.pass(60_000);
  late.show(link.id);
  late.pass(70_000);
  on.send(phone.password);
  assert.equal(late.why(link.id), "confirm");
  // An answer made on one connection is worth nothing on the next.
  for (const at of ["creation", "firstUse"] as const) {
    const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link), on = phone.connect();
    if (at === "firstUse") on.send(phone.creation(on));
    const answer = phone[at](on);
    phone.connect().send(answer);
    assert.equal(kit.why(link.id), "refused", at);
  }
});

test("the same browser may connect again at each step and goes on where it was, and the old connection ends", async t => {
  const kit = await enrolKit(t), { of } = kit, link = kit.start(), phone = kit.phone(link.link);
  const first = phone.connect(), user = first.frames[0]!.user;
  const second = phone.connect();
  assert.deepEqual([first.ends, second.types(), second.frames[0]!.user, second.frames[0]!.id], [["cut"], ["enrol_ready"], user, first.frames[0]!.id]);
  assert.notEqual(second.frames[0]!.nonce, first.frames[0]!.nonce);
  // The old one says nothing any more.
  first.page!.onText(JSON.stringify(phone.password));
  assert.equal(first.page!.early(JSON.stringify(phone.password)), false);
  assert.equal(kit.why(link.id), "browser");
  second.send(phone.creation(second));
  const third = phone.connect();
  assert.deepEqual(third.types(), ["enrol_check"]);
  // It cannot bring a second passkey.
  third.send(phone.firstUse(third));
  third.over();
  assert.equal((kit.show(link.id) as { connected: boolean }).connected, false);
  // Without its connection the operator cannot confirm, and nothing is lost.
  assert.deepEqual(await kit.enrolments.confirm(link.id, phone.groups().slice(3).join(""), "Phone"), { ok: false, why: "not_connected" });
  const fourth = phone.connect();
  assert.deepEqual(fourth.types(), ["enrol_wait"]);
  assert.equal(fourth.frames[0]!.knock, third.last("enrol_wait")!.knock);
  // Time does not begin anew with a connection.
  const { expires } = kit.show(link.id) as { expires: number };
  assert.equal(expires, of.clock.now + linkMs);
  assert.equal((await kit.enrolments.confirm(link.id, phone.groups().slice(3).join(""), "Phone")).ok, true);

  const other = await enrolKit(t), again = other.start(), browser = other.phone(again.link), on = browser.connect();
  on.send(browser.creation(on));
  const next = browser.connect();
  next.send({ type: "enrol_key", method: "passkey", name: "x", passkey: device().create({ challenge: randomBytes(32) }) });
  assert.equal(other.why(again.id), "refused");
});

test("a second key with the right secret ends the enrolment for both, at every step", async t => {
  for (const step of ["key", "use", "confirm", "away"] as const) {
    const kit = await enrolKit(t), { of } = kit, link = kit.start(), phone = kit.phone(link.link), on = phone.connect();
    if (step === "use" || step === "confirm") on.send(phone.creation(on));
    if (step === "confirm") on.send(phone.firstUse(on));
    if (step === "away") on.over();
    const stranger = kit.phone(link.link), his = stranger.connect();
    assert.deepEqual([his.page, his.frames, kit.why(link.id)], [null, [], "used_twice"], step);
    if (step !== "away") assert.deepEqual([on.types().at(-1), on.ends], ["enrol_refused used_twice", ["finish"]]);
    for (const browser of [phone, stranger]) assert.equal(browser.connect().met, false);
    assert.deepEqual(of.state.log().at(-1), { at: of.clock.now, event: "link_used_twice", browser: null });
    assert.equal(kit.enrolments.usedTwice, 1);
    kit.nothing(2);
  }
});

test("a key that is in the list already is a second key too, once somebody has the link", async t => {
  const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link);
  phone.connect();
  assert.equal(kit.phone(link.link, { key: Buffer.from(keyOf(1), "hex") }).connect().page, null);
  assert.equal(kit.why(link.id), "used_twice");
});

test("neither the time nor the tries begin anew when the browser connects again", async t => {
  for (const clock of ["clock", "steady"] as const) for (const step of ["key", "use", "confirm"] as const) {
    const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link), first = phone.connect();
    const { expires } = kit.show(link.id) as { expires: number };
    if (step !== "key") first.send(phone.creation(first));
    if (step === "confirm") first.send(phone.firstUse(first));
    for (let i = 0; i < 5; i++) {
      kit.of[clock].now += minute;
      assert.equal((kit.show(link.id) as { expires: number }).expires, expires);
      assert.equal(phone.connect().types().length, 1);
    }
    kit.of[clock].now += 1;
    assert.deepEqual([phone.connect().met, kit.why(link.id)], [false, "over"], `${clock} ${step}`);
  }
  const kit = await enrolKit(t), made = kit.prepared();
  for (let left = mostTyped - 1; left >= 0; left--) {
    assert.deepEqual(await kit.enrolments.confirm(made.id, "0000-0000", "Phone"), { ok: false, why: "fingerprint", left });
    if (!left) break;
    made.browser.connect();
    assert.equal((kit.show(made.id) as { left: number }).left, left);
  }
  assert.equal(kit.why(made.id), "wrong_fingerprint");
});

test("an enrolment that ends during the first message of a new connection tells the older one and cuts the new one", async t => {
  const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link), on = phone.connect({ stuck: true });
  const ends: string[] = [];
  const page = kit.enrolments.meet(readLink(link.link).digest)!.enrolling({ waiting: 0, send() { kit.enrolments.cancel(link.id); }, finish() { ends.push("finish"); }, cut() { ends.push("cut"); } },
    { key: phone.key, handshake: randomBytes(32) });
  assert.deepEqual([page, ends, on.types().at(-1), on.ends], [null, ["cut"], "enrol_refused cancelled", ["finish"]]);
  kit.pass(2_000);
  assert.deepEqual([on.ends, kit.enrolments.digests(), kit.waiting.size], [["finish", "cut"], [], 0]);
});

test("links that two browsers used are counted, and the log keeps five of them and everything else", async t => {
  const kit = await enrolKit(t), { of } = kit;
  await of.state.remove(id(2));
  const before = of.state.log();
  for (let i = 1; i <= 12; i++) {
    of.clock.now += 1_000;
    const { link } = kit.start(), phone = kit.phone(link), stranger = kit.phone(link);
    phone.connect();
    for (let again = 0; again < 20; again++) stranger.connect();
    assert.equal(kit.enrolments.usedTwice, i);
  }
  const log = of.state.log();
  assert.deepEqual(log.slice(0, before.length), before);
  assert.deepEqual(log.slice(before.length).map(({ event, at }) => [event, of.clock.now - at]), [4, 3, 2, 1, 0].map(i => ["link_used_twice", i * 1_000]));
});

test("without the right link nobody meets an enrolment, and nothing happens", async t => {
  const kit = await enrolKit(t), { of } = kit, old = kit.start(), link = kit.start(), phone = kit.phone(link.link);
  const read = readLink(link.link), dump = of.dump(), timers = kit.waiting.size, calls = of.calls.length, { changes } = kit;
  const oneOff = Buffer.from(read.digest);
  oneOff[31]! ^= 1;
  for (const wrong of [oneOff, readLink(old.link).digest, randomBytes(32), Buffer.alloc(0), read.digest.subarray(0, 31), Buffer.concat([read.digest, Buffer.alloc(1)]),
    hkdf(read.secret, "enrol knock"), Buffer.from(of.state.knock(id(1))!, "hex"), sha256(Buffer.from(of.state.knock(id(1))!, "hex"))]) {
    for (let i = 0; i < 50; i++) assert.equal(kit.enrolments.meet(wrong), null);
  }
  assert.deepEqual([of.dump(), kit.waiting.size, of.calls.length, kit.changes, kit.why(link.id)], [dump, timers, calls, changes, "link"]);
  // A handshake that began with a link which has ended since.
  const meeting = kit.enrolments.meet(read.digest)!, touched: string[] = [];
  const line = { waiting: 0, send() { touched.push("send"); }, finish() { touched.push("finish"); }, cut() { touched.push("cut"); } };
  const newer = kit.start();
  assert.equal(meeting.enrolling(line, { key: phone.key, handshake: randomBytes(32) }), null);
  assert.equal(kit.why(newer.id), "link");
  // A key or a hash of another length, and a key that is in the list in any state.
  const now = kit.enrolments.meet(readLink(newer.link).digest)!;
  await of.state.remove(id(2));
  for (const [key, handshake] of [[randomBytes(31), randomBytes(32)], [randomBytes(33), randomBytes(32)], [randomBytes(32), randomBytes(31)],
    [Buffer.from(keyOf(1), "hex"), randomBytes(32)], [Buffer.from(keyOf(2), "hex"), randomBytes(32)]] as const) assert.equal(now.enrolling(line, { key, handshake }), null);
  assert.deepEqual([kit.why(newer.id), touched], ["link", []]);
  assert.equal(kit.phone(newer.link).connect().types()[0], "enrol_ready");
});

test("a link lives five minutes, and the enrolment five more from its use, by each clock", async t => {
  for (const clock of ["clock", "steady"] as const) {
    const wait = (kit: Kit, link: string, ms: number) => {
      for (let left = ms; left > 0; left -= minute) { kit.show(link); kit.of[clock].now += Math.min(minute, left); }
    };
    for (const [ms, lives] of [[linkMs, true], [linkMs + 1, false]] as const) {
      const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link);
      wait(kit, link.id, ms);
      const on = phone.connect();
      assert.deepEqual([on.met, kit.why(link.id)], lives ? [true, "browser"] : [false, "over"], `${clock} ${ms}`);
      if (!lives) continue;
      on.send(phone.password);
      wait(kit, link.id, ms);
      assert.equal(kit.why(link.id), "confirm");
      kit.of[clock].now += 1;
      assert.deepEqual(await kit.enrolments.confirm(link.id, phone.groups(false).slice(3).join(""), "Phone"), { ok: false, why: "not_now" });
      assert.deepEqual([kit.why(link.id), on.types().at(-1)], ["over", "enrol_refused over"]);
      kit.nothing(2);
    }
  }
  assert.deepEqual([linkMs, unwatchedMs], [300_000, 90_000]);
  // Also when nothing has looked at the time yet: a text, and a handshake that took too long.
  const late = await enrolKit(t), link = late.start(), phone = late.phone(link.link), on = phone.connect();
  late.of.steady.now += linkMs + 1;
  on.send(phone.password);
  assert.deepEqual(on.types(), ["enrol_ready", "enrol_refused over"]);
  const next = late.start(), meeting = late.enrolments.meet(readLink(next.link).digest)!, sent: string[] = [];
  late.of.clock.now += linkMs + 1;
  assert.equal(meeting.enrolling({ waiting: 0, send: text => { sent.push(text); }, finish() {}, cut() {} }, { key: randomBytes(32), handshake: randomBytes(32) }), null);
  assert.deepEqual(sent, []);
});

test("a link ends when nobody looks at it for 90 seconds, and by itself", async t => {
  for (const used of [false, true]) for (const clock of ["clock", "steady"] as const) for (const [ms, lives] of [[unwatchedMs, true], [unwatchedMs + 1, false]] as const) {
    const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link);
    if (used) phone.connect();
    kit.of[clock].now += ms;
    // Only the page that made this link keeps it alive.
    assert.equal(kit.show("0".repeat(32)), null);
    assert.equal(phone.connect().met, lives, `${used} ${clock} ${ms}`);
  }
  const kit = await enrolKit(t), link = kit.start(), on = kit.phone(link.link).connect(), dump = kit.of.dump();
  kit.pass(unwatchedMs);
  assert.deepEqual(on.ends, []);
  kit.pass(1_000);
  assert.deepEqual([on.types().at(-1), on.ends, kit.why(link.id), kit.waiting.size, kit.of.dump()], ["enrol_refused cancelled", ["finish"], "unwatched", 0, dump]);
});

test("closing the dialog, a new link and a restart end what was there, and an old dialog confirms nothing", async t => {
  const kit = await enrolKit(t), first = kit.prepared();
  assert.equal(kit.enrolments.cancel(first.id), true);
  assert.equal(kit.enrolments.cancel(first.id), false);
  assert.deepEqual([kit.why(first.id), first.on.types().at(-1), first.browser.connect().met], ["cancelled", "enrol_refused cancelled", false]);
  const second = kit.prepared(), third = kit.prepared();
  assert.deepEqual([kit.why(second.id), second.on.types().at(-1), second.browser.connect().met], ["another", "enrol_refused cancelled", false]);
  // Both dialogs are open. Neither the old id nor its groups count for the new one.
  assert.deepEqual(await kit.enrolments.confirm(second.id, second.typed, "Phone"), { ok: false, why: "not_now" });
  assert.deepEqual(await kit.enrolments.confirm(second.id, third.typed, "Phone"), { ok: false, why: "not_now" });
  assert.equal(kit.enrolments.cancel(second.id), false);
  assert.equal((await kit.enrolments.confirm(third.id, second.typed, "Phone")).ok, false);
  assert.equal(kit.why(third.id), "confirm");
  await kit.restart();
  assert.deepEqual([kit.show(third.id), third.browser.connect().met], [null, false]);
  kit.nothing(2);
});

test("at most eight browsers, and the ninth is refused before there is a link", async t => {
  assert.equal(mostBrowsers, defaults.relaySessions);
  const kit = await enrolKit(t, { count: 7 }), { of } = kit;
  const last = kit.prepared();
  assert.equal((await kit.enrolments.confirm(last.id, last.typed, "Eighth")).ok, true);
  assert.deepEqual(kit.enrolments.start(), { ok: false, why: "full" });
  assert.deepEqual(kit.enrolments.digests(), []);
  // A suspended one can come back, so it keeps its place.
  of.state.removePassword();
  assert.equal(of.state.browser(id(2))!.state, "suspended");
  assert.deepEqual(kit.enrolments.start(), { ok: false, why: "full" });
  // One can still be replaced, also a suspended one.
  const swap = kit.prepared(id(2));
  assert.equal((await kit.enrolments.confirm(swap.id, swap.typed, "Instead")).ok, true);
  assert.deepEqual([of.state.browser(id(2))!.state, kit.enrolments.start()], ["removed", { ok: false, why: "full" }]);
  await of.state.remove(id(3));
  const free = kit.prepared();
  assert.equal((await kit.enrolments.confirm(free.id, free.typed, "Again eight")).ok, true);
  assert.equal(of.state.browsers().filter(({ state }) => state !== "removed").length, 8);
});

test("no browser is enrolled with the password while none can be used", async t => {
  for (const how of ["none", "missing", "damaged"] as const) {
    const kit = await enrolKit(t), { of } = kit;
    if (how === "none") of.state.removePassword();
    else {
      const pass = of.entries("remote.pass")[0]!;
      if (how === "missing") of.vault.delete(pass); else of.damaged.add(pass);
      assert.deepEqual(await kit.restart(), { ok: true });
    }
    assert.equal(of.state.passwordWorks, false);
    const link = kit.start(), phone = kit.phone(link.link), on = phone.connect();
    assert.equal(on.frames[0]!.password, false);
    on.send(phone.password);
    assert.equal(kit.why(link.id), "refused", how);
    // Nor by the function that stores one.
    const made = of.state.newBrowser();
    assert.deepEqual(await of.state.enrol(made, { name: "x", key: keyOf(77), passkey: null, provenAt: 0, replaces: null }, () => true), { ok: false, why: "no_password" });
    await of.idle();
    kit.nothing(2);
  }
});

test("names: what may be stored, what the machine proposes, and no two alike", async t => {
  for (const [given, stored] of [[" My \t phone ", null], ["  My   phone ", "My phone"], ["x".repeat(40), "x".repeat(40)], ["x".repeat(41), null], ["\u{1f600}".repeat(40), "\u{1f600}".repeat(40)],
    ["", null], ["   ", null], ["a\nb", null], ["a\u202eb", null], ["a\u200bb", null], ["\u3164", null], ["a\u2028b", null], ["\ud800", null], ["e\u0301", "\u00e9"], ["<b>", "<b>"], [null, null], [7, null],
    // Nothing to see, alone and behind a name.
    ...["\u2800", "\u303f", "\u2d7f", "\u{13441}", "\u{13442}", "\u{16fe4}", "\u{1d159}", "\u00ad", "\u200d", "\ufe0f", "\u034f", "\u061c", "\u2066", "\u007f"].flatMap(sign => [[sign, null], ["Phone" + sign, null], ["Phone " + sign, null]] as const),
    ["\u00a0", null], ["\u3000", null], ["\u1680", null], ["Phone\u00a0", "Phone"],
    // Signs alone name nothing. A picture does.
    ["...", null], ["-", null], ["\u{1f4f1}", "\u{1f4f1}"], ["7", "7"],
    // Marks: three in a row at most, and never without a letter.
    ["\u0301", null], ["\u0301Phone", null], ["Phone \u0301", null], ["q" + "\u0323".repeat(3), "q" + "\u0323".repeat(3)], ["q" + "\u0323".repeat(4), null],
    ["\u0e17\u0e35\u0e48", "\u0e17\u0e35\u0e48"], ["\u05e9\u05c1\u05bc\u05b8", "\u05e9\u05c1\u05bc\u05b8".normalize("NFC")]] as [unknown, string | null][]) {
    assert.equal(nameOf(given), stored, JSON.stringify(given));
  }
  assert.deepEqual([alike("My Phone", "my phone"), alike("\uff30hone", "Phone"), alike("Phone", "Phone 2")], [true, true, false]);
  // The dot of an i or a j is there already, so one more is not seen. Other marks are.
  for (const [one, other] of [["i\u0307Phone", "iPhone"], ["\u0131\u0307Phone", "iPhone"], ["\u0130phone", "iPhone"], ["Ben\u0307j\u0307i", "Ben\u0307ji"], ["\u0237\u0307", "j"]] as const) assert.equal(alike(one, other), true, one);
  for (const [one, other] of [["i\u0301Phone", "iPhone"], ["\u0131Phone", "iPhone"], ["e\u0307", "e"]] as const) assert.equal(alike(one, other), false, one);
  assert.equal(freeName("i\u0307Phone", ["iPhone"]), "i\u0307Phone 2");
  // What the machine proposes is always a name that it would take.
  for (const given of ["Phone\u2800", "q" + "\u0323".repeat(9), "x".repeat(36) + "\u0301y", "\u{1f4f1}".repeat(40), "..."]) {
    const first = freeName(given, []), second = freeName(given, [first]);
    assert.deepEqual([nameOf(first), nameOf(second), alike(first, second)], [first, second, false]);
  }
  assert.deepEqual([freeName("Phone", []), freeName("Phone", ["phone", "Phone 2"]), freeName("\n", []), freeName("x".repeat(40), ["x".repeat(40)])], ["Phone", "Phone 3", "Browser", "x".repeat(36) + " 2"]);
  const kit = await enrolKit(t), { of } = kit, made = kit.prepared();
  for (const [name, why] of [["", "name"], ["a\u0000", "name"], ["browser 1", "name_taken"], [undefined, "name"]] as const) {
    assert.deepEqual(await kit.enrolments.confirm(made.id, made.typed, name as string), { ok: false, why });
  }
  // A wrong name costs no try of the fingerprint.
  assert.equal((kit.show(made.id) as { left: number }).left, 3);
  assert.equal((await kit.enrolments.confirm(made.id, made.typed, "Phone")).ok, true);
  assert.equal((kit.show(kit.prepared().id) as { name: string }).name, "Safari on iPhone");
  // Later, at the machine.
  assert.deepEqual([await of.state.rename(id(1), "phone"), await of.state.rename(id(1), "\n"), await of.state.rename(id(9), "x"), await of.state.rename(id(1), "BROWSER 1")],
    [{ ok: false, why: "name_taken" }, { ok: false, why: "name" }, { ok: false, why: "not_now", browser: id(9) }, { ok: true }]);
  assert.deepEqual(await kit.restart(), { ok: true });
  assert.deepEqual([of.state.browser(id(1))!.name, of.inside().length], ["BROWSER 1", 3]);
  assert.deepEqual(await of.state.rename(id(1), "BROWSER 1\u2800"), { ok: false, why: "name" });
  await of.state.remove(id(2));
  assert.deepEqual(await of.state.rename(id(2), "Gone"), { ok: false, why: "not_now", browser: id(2) });
  of.failing.add("database");
  assert.deepEqual(await of.state.rename(id(1), "Other"), { ok: false, why: "database" });
  assert.equal(of.state.browser(id(1))!.name, "BROWSER 1");
});

test("a passkey that another browser has is not enrolled again", async t => {
  const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link, { device: kit.known }), on = phone.connect();
  on.send(phone.creation(on));
  on.send(phone.firstUse(on));
  assert.deepEqual(await kit.enrolments.confirm(link.id, phone.groups().slice(3).join(""), "Copy"), { ok: false, why: "known" });
  assert.deepEqual([kit.why(link.id), on.types().at(-1)], ["not_added", "enrol_refused not_added"]);
  kit.nothing(2);
});

test("the steady 30 days of a new browser and of every later proof begin in the turn of the write", async t => {
  const day = 24 * 60 * minute;
  for (const by of ["enrolment", "passkey", "password"] as const) {
    const kit = await enrolKit(t), { of } = kit;
    let page: () => ReturnType<Kit["tab"]>;
    if (by === "enrolment") {
      const made = kit.prepared();
      assert.equal((await kit.enrolments.confirm(made.id, made.typed, "Phone")).ok, true);
      page = () => kit.arrive(made.browser);
    } else {
      const number = by === "passkey" ? 1 : 2;
      of.state.signOut(id(number));
      const tab = kit.tab(number);
      kit.ask(tab);
      const answer = kit.answer(tab, null);
      // The page is gone before anybody goes on with its proof.
      tab.send(answer);
      for (let i = 0; i < 1_000 && !of.state.browser(id(number))!.provenAt; i++) await null;
      tab.over();
      await of.idle();
      assert.ok(of.state.browser(id(number))!.provenAt > 0);
      page = () => kit.tab(number);
    }
    // Nobody connects for ten days, and then the clock is ten days back.
    of.steady.now += 10 * day;
    assert.equal(page().last("account")!.expires, of.clock.now + 20 * day, by);
  }
});

test("a clock that is set back before the confirmation gives no time, and one without whole numbers stores nothing", async t => {
  const kit = await enrolKit(t), { of } = kit, made = kit.prepared();
  of.clock.now -= 60 * minute;
  assert.equal((await kit.enrolments.confirm(made.id, made.typed, "Phone")).ok, true);
  const row = of.state.browser(made.browser.id)!;
  assert.deepEqual([row.provenAt, row.usedAt, row.enrolledAt], [of.clock.now, of.clock.now, of.clock.now]);
  assert.equal(kit.arrive(made.browser).last("account")!.expires, of.clock.now + signInMs);
  for (const odd of [0.5, -1_700_000_000_001, NaN, Infinity, 2 ** 49]) {
    const other = await enrolKit(t), ready = other.prepared(), { now } = other.of.clock;
    other.of.clock.now = Number.isFinite(odd) ? now + odd : odd;
    assert.equal((await other.enrolments.confirm(ready.id, ready.typed, "Phone")).ok, false, String(odd));
    if (Number.isFinite(odd)) assert.deepEqual(other.enrolments.start(), { ok: false, why: "not_now" });
    other.of.clock.now = now;
    assert.deepEqual(await other.restart(), { ok: true });
    other.nothing(2);
  }
  // The question for a passkey needs such a time as well. Then the link stays unused.
  const odd = await enrolKit(t), link = odd.start(), phone = odd.phone(link.link);
  odd.of.clock.now += 0.5;
  assert.deepEqual([phone.connect().page, odd.why(link.id)], [null, "link"]);
});

test("a line that breaks under its first message leaves the link with its key", async t => {
  for (const how of [{ breaks: true }, { breaks: true, uncut: true }, { waiting: 10_000_000 }, { waiting: 10_000_000, uncut: true }]) {
    const kit = await enrolKit(t), { of } = kit, link = kit.start(), timers = kit.waiting.size, dump = of.dump();
    kit.pass(minute);
    const phone = kit.phone(link.link), expires = of.clock.now + linkMs;
    for (let i = 0; i < 5; i++) {
      const broken = phone.connect(how);
      assert.deepEqual([broken.page, broken.frames, broken.ends], [null, [], ["cut"]]);
      kit.pass(1_000);
    }
    // Its five minutes began with its first handshake.
    assert.deepEqual([kit.show(link.id), kit.waiting.size, of.dump(), kit.enrolments.usedTwice], [{ id: link.id, replaces: null, step: "browser", expires, connected: false }, timers, dump, 0]);
    const on = phone.connect();
    assert.equal(on.types()[0], "enrol_ready");
    // When a second connection of it breaks, the first one stays, with its question.
    const bad = phone.connect(how);
    assert.deepEqual([bad.page, on.ends], [null, []]);
    on.send(phone.creation(on));
    on.send(phone.firstUse(on));
    assert.equal((await kit.enrolments.confirm(link.id, phone.groups().slice(3).join(""), "Phone")).ok, true);
  }
  // Another key after such a line is the second one, and is reported.
  const two = await enrolKit(t), shared = two.start();
  two.phone(shared.link).connect({ breaks: true });
  assert.equal(two.phone(shared.link).connect().page, null);
  assert.deepEqual([two.why(shared.id), two.enrolments.usedTwice, two.of.state.log().at(-1)!.event], ["used_twice", 1, "link_used_twice"]);
  // Later the enrolment stands and the browser may come back.
  const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link), on = phone.connect();
  on.breaks = true;
  on.send(phone.password);
  assert.deepEqual([on.ends, kit.show(link.id)!.step, (kit.show(link.id) as { connected: boolean }).connected], [["cut"], "confirm", false]);
  assert.deepEqual(phone.connect().types(), ["enrol_wait"]);
});

test("a last message that nobody reads is cut after two seconds, and the knock of the next link takes the place of its own then", async t => {
  const kit = await enrolKit(t), link = kit.start(), phone = kit.phone(link.link), on = phone.connect({ stuck: true });
  kit.enrolments.cancel(link.id);
  assert.deepEqual([on.ends, kit.enrolments.digests().length, phone.connect().met], [["finish"], 1, false]);
  // One knock at any time. The next link opens when the last word of this one is out.
  const next = kit.start(), listed = () => kit.enrolments.digests().map(item => Buffer.from(item));
  assert.deepEqual([listed(), kit.phone(next.link).connect().met, kit.why(next.id)], [[readLink(link.link).digest], false, "link"]);
  kit.pass(1_999);
  assert.deepEqual(on.ends, ["finish"]);
  const { changes } = kit;
  kit.pass(1);
  assert.deepEqual([on.ends, listed(), kit.changes], [["finish", "cut"], [readLink(next.link).digest], changes + 1]);
  assert.equal(kit.phone(next.link).connect().types().join(), "enrol_ready");
  // A text that comes meanwhile is nothing.
  on.page!.onText(JSON.stringify(phone.password));
  assert.equal(kit.why(next.id), "browser");
});

test("on the real channel: the welcome first, 8,192 bytes, 32 texts, and a refusal without a word", async t => {
  async function sealed() {
    const kit = await enrolKit(t), link = kit.start();
    let page: ReturnType<NonNullable<ReturnType<Kit["enrolments"]["meet"]>>["enrolling"]> = null;
    // The pattern of an enrolment comes with a later step. The rest of the channel is the same.
    const wire = service({ options: {
      arrived(key, handshake) {
        page = kit.enrolments.meet(readLink(link.link).digest)!.enrolling({ get waiting() { return wire.end.waiting; }, send: text => { send(text); },
          finish: () => { finish(); }, cut: () => { wire.end.cut(); } }, { key, handshake });
        return page ? "accept" : "refuse";
      },
      early: text => page!.early(text), onText: text => { page!.onText(text); }, onEnd: () => { page?.closed(); }
    }, upTo: "second" });
    const send = (text: string) => { wire.end.say(text); }, finish = () => { wire.end.finish(); };
    wire.end.receive(Buffer.from(shake.messages[2]!.bytes, "hex"));
    wire.all();
    return { kit, link, wire, say: (frame: object | string) => { wire.say(2, typeof frame === "string" ? frame : JSON.stringify(frame)); wire.all(); },
      texts: () => wire.left().slice(1).map(({ body }) => (JSON.parse(body.toString()) as { type: string }).type) };
  }
  const large = await sealed();
  assert.deepEqual([large.wire.left()[0]!.kind, large.texts()], [2, ["enrol_ready"]]);
  large.say(sized({ type: "enrol_key" }, 8_193));
  assert.deepEqual([large.wire.end.ending!.by, large.kit.why(large.link.id)], ["early", "browser"]);
  const fits = await sealed();
  fits.say(sized({ type: "enrol_key" }, 8_192));
  assert.deepEqual([fits.texts(), fits.wire.end.ending, fits.kit.why(fits.link.id)], [["enrol_ready", "enrol_refused"], { by: "own" }, "refused"]);
  for (const frame of [{ type: "intent", id: 1, body: thaw() }, { type: "history", id: 1, query: "" }, { type: "revoke_all" }]) {
    const other = await sealed();
    other.say(frame);
    assert.deepEqual([other.wire.end.ending!.by, other.texts(), other.kit.acts.calls, other.kit.revokes], ["early", ["enrol_ready"], [], []]);
  }
  const good = await sealed();
  good.say({ type: "enrol_key", method: "password", name: "Phone" });
  assert.deepEqual(good.texts(), ["enrol_ready", "enrol_wait"]);
});

test("the signed-in and the locked page know nothing of the messages of an enrolment", async t => {
  const kit = await signInKit(t);
  for (const type of ["enrol_key", "enrol_proof", "enrol_cancel"]) {
    const page = kit.tab();
    page.view();
    page.send({ type });
    assert.deepEqual([page.ends, kit.revokes], [["finish"], []], type);
    kit.of.state.signOut(id(1));
    const locked = kit.tab();
    locked.page!.onText(JSON.stringify({ type }));
    assert.deepEqual([locked.ends, kit.revokes], [["cut"], []], type);
    const tab = kit.tab();
    await kit.prove(tab);
    tab.over();
  }
});

// Reads the sources, because a program that does not do something looks like one that failed to.
test("only the confirmation leads to a row, and an enrolment knows no session and no door", () => {
  const read = (name: string) => fs.readFileSync(`src/dashboard/remote/${name}.ts`, "utf8").replace(/^\s*\/\/.*$/gm, "");
  const enrol = read("enrol");
  assert.equal(enrol.match(/state\.enrol\(/g)!.length, 1);
  const [, confirm] = /async confirm\(([\s\S]*?)\n    \},/.exec(enrol)!;
  assert.match(confirm!, /await state\.enrol\(/);
  assert.equal(enrol.match(/\bconfirm\(/g)!.length, 1);
  assert.doesNotMatch(enrol, /createBrowsers|createProofs|firstView|takeDoor|\.begin\(|\.renew\(|noteUse/);
  // Rows are only added in one place of the state.
  assert.equal(read("state").match(/browsers\.push\(/g)!.length, 1);
  for (const name of ["browsers", "proofs", "waiting", "wrapper"]) assert.doesNotMatch(read(name), /\.enrol\(|newBrowser/, name);
});

test("the bound, the key and the name are looked at once more in the turn of the write", async t => {
  const wanted = (number: number, more: object = {}) => ({ name: "New " + number, key: keyOf(number), passkey: device().row(), provenAt: 1_700_000_000_000, replaces: null, ...more });
  const shared = device().row();
  for (const [count, first, second, why] of [[7, {}, {}, "full"], [2, {}, { key: keyOf(50) }, "known"], [2, {}, { name: "NEW 50" }, "name_taken"],
    [2, { passkey: shared }, { passkey: shared }, "known"]] as const) {
    const kit = await enrolKit(t, { count }), { of } = kit, { state } = of;
    // Both pass the first look before either is written.
    const both = await Promise.all([state.enrol(state.newBrowser(), wanted(50, first), () => true), state.enrol(state.newBrowser(), wanted(51, second), () => true)]);
    assert.deepEqual(both, [{ ok: true }, { ok: false, why }], why);
    kit.nothing(count + 1);
    // Each identity is good for one try.
    const once = state.newBrowser();
    assert.equal((await state.enrol(once, wanted(52, { name: "New 50" }), () => true)).ok, false);
    if (count < 7) {
      assert.deepEqual(await state.enrol(once, wanted(53), () => true), { ok: true });
      assert.deepEqual(await state.enrol(once, wanted(54), () => true), { ok: false, why: "not_now" });
    }
    // A look that says no from the start costs nothing, and neither does a time that is none or
    // a key in another form.
    const dump = of.dump(), calls = of.calls.length, { now } = of.clock;
    assert.deepEqual(await state.enrol(state.newBrowser(), wanted(56), () => false), { ok: false, why: count < 7 ? "changed" : "full" });
    if (count < 7) {
      for (const provenAt of [0, NaN, 0.5]) assert.deepEqual(await state.enrol(state.newBrowser(), wanted(56, { provenAt }), () => true), { ok: false, why: "not_now" });
      for (const odd of [0.5, NaN]) {
        of.clock.now = odd;
        assert.deepEqual(await state.enrol(state.newBrowser(), wanted(56), () => true), { ok: false, why: "not_now" });
      }
      of.clock.now = now;
      for (const key of [keyOf(171).toUpperCase(), keyOf(56).slice(1), "x".repeat(64), ""]) assert.deepEqual(await state.enrol(state.newBrowser(), wanted(56, { key }), () => true), { ok: false, why: "known" });
    }
    await of.idle();
    assert.deepEqual([of.dump(), of.calls.length], [dump, calls]);
    assert.deepEqual(await state.enrol({ ...state.newBrowser() }, wanted(55), () => true), { ok: false, why: "not_now" });
  }
});

test("the state stores no browser while access is closed, or once the one that it replaces has changed", async t => {
  const kit = await enrolKit(t), { of } = kit, { state } = of;
  const wanted = { name: "New", key: keyOf(50), passkey: device().row(), provenAt: of.clock.now, replaces: id(1) };
  const held = of.hold(), answer = state.enrol(state.newBrowser(), wanted, () => true);
  await held.arrived;
  state.signOut(id(1));
  held.release();
  assert.deepEqual(await answer, { ok: false, why: "changed" });
  // A clock that stops to give whole numbers while the store writes.
  const second = of.hold(), late = state.enrol(state.newBrowser(), { ...wanted, replaces: null }, () => true), { now } = of.clock;
  await second.arrived;
  of.clock.now = 0.5;
  second.release();
  assert.deepEqual(await late, { ok: false, why: "not_now" });
  of.clock.now = now;
  state.turnOff();
  assert.deepEqual([state.enrolable(), await state.enrol(state.newBrowser(), wanted, () => true)], [{ ok: false, why: "not_now" }, { ok: false, why: "not_now" }]);
  await of.idle();
  kit.nothing(2);
});
