// #49, step 7b. Enrolments on the link to the relay: the one place, its limits, the list of knocks and
// every way it ends. The relay is in memory. Where it says so the enrolments are the product's own with
// the real state, otherwise a stand-in. The clocks are moved by hand and no program starts.
import "./no-store.js";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { beatMs, beatText, handshakeMs, sizes } from "../dashboard/src/live/contracts/channel.js";
import { createEnrolments, type Enrolments, type EnrolLine, type EnrolPage } from "../src/dashboard/remote/enrol.js";
import { remoteBounds, type Knock, type RemoteOptions, type RemoteSeams } from "../src/dashboard/remote/index.js";
import { newEphemeral } from "../src/dashboard/remote/seal.js";
import { relayLimits } from "../relay/src/wire.js";
import { twoClocks } from "./ar11-ends-kit.js";
import { createRig, exchangeKey, person, publicOf, turn, type Browser, type Rig } from "./ar11-link-kit.js";
import { computer, enrolKit, hkdf, readLink } from "./ar11-remote-enrol-kit.js";
import { made, sha256 } from "./ar11-relay-kit.js";

const second = 1_000;
const password = { type: "enrol_key", method: "password", name: "Firefox on Linux" };
const typesOf = (page: { read(): string[]; texts: string[] }) => {
  page.read();
  return page.texts.map(text => { const { type, reason } = JSON.parse(text); return reason ? `${type} ${reason}` : type as string; });
};
const enrolEntry = (digest: Uint8Array): Knock => ({ purpose: "enrol", digest });
const listed = (rig: Rig) => {
  const last = rig.link.sent.findLast(item => item.kind === "knocks")!;
  return "entries" in last ? last.entries.map(({ digest, purpose }) => `${purpose} ${Buffer.from(digest).toString("hex").slice(0, 8)}`) : [];
};
const named = (purpose: "browser" | "enrol", digest: Uint8Array) => `${purpose} ${Buffer.from(digest).toString("hex").slice(0, 8)}`;
const wiped = (psk: Uint8Array) => psk.every(byte => byte === 0);
// The relay is heard while time passes, and the pages that are given answer.
function pass(rig: Rig, ms: number, pages: { report(): void; over: boolean }[] = []) {
  for (let left = ms; left > 0; left -= 5 * second) {
    rig.time.pass(Math.min(5 * second, left));
    if (!rig.link.at.isCut) rig.link.give({ kind: "beat" });
    for (const page of pages) if (!page.over) page.report();
  }
}

// A stand-in for the enrolments. It lets everybody in and keeps what it was given.
function double(given: { digest?: Uint8Array; enrolling?(line: EnrolLine): unknown; meet?(): unknown } = {}) {
  type Double = { met: number; stops: number; psks: Uint8Array[]; asked: { key: string; handshake: string }[]; heard: string[]; closes: number; lines: EnrolLine[];
    page: EnrolPage; enrolments: Pick<Enrolments, "meet" | "stop"> };
  const it: Double = {
    met: 0, stops: 0, psks: [], asked: [], heard: [], closes: 0, lines: [],
    page: { early: () => true, onText: text => { it.heard.push(text); }, closed: () => { it.closes++; } },
    enrolments: {
      meet(digest) {
        it.met++;
        assert.deepEqual(Buffer.from(digest), Buffer.from(given.digest ?? phone.digest));
        if (given.meet) return given.meet() as never;
        const psk = Uint8Array.from(phone.psk!);
        it.psks.push(psk);
        return { psk, enrolling(line, { key, handshake }) {
          it.asked.push({ key: Buffer.from(key).toString("hex"), handshake: Buffer.from(handshake).toString("hex") });
          it.lines.push(line);
          return (given.enrolling ? given.enrolling(line) : it.page) as EnrolPage;
        } };
      },
      stop() { it.stops++; }
    }
  };
  return it;
}
// Two enrolled browsers, and one that has the link.
const people = [person("phone"), person("laptop")];
const phone: Browser = { ...person("new phone"), psk: made("shared key of the link") };
const known = people.map(item => item.entry);
const rigWith = (it: ReturnType<typeof double>, more: { options?: Partial<RemoteOptions>; seams?: RemoteSeams; held?: boolean } = {}) =>
  createRig({ people, knocks: [...known, enrolEntry(phone.digest)], ...more, options: { enrolments: it.enrolments, ...more.options } });

// The product's enrolments on the real state, joined to the link as step 7c will do it.
async function joined(t: TestContext, more: { seams?: RemoteSeams } = {}) {
  const kit = await enrolKit(t), { state } = kit.of;
  const psks: Uint8Array[] = [], lines: EnrolLine[] = [];
  let rig!: Rig, lists = 0, failed = 0;
  const digestOf = (id: string) => sha256(Buffer.from(state.knock(id)!, "hex"));
  // Those of the kit are in the list too.
  const list = (): Knock[] => [...known,
    ...kit.of.inside().map((id): Knock => ({ purpose: "browser", digest: digestOf(id), key: Buffer.from(state.browser(id)!.key, "hex"), browser: id })),
    ...enrolments.digests().map(enrolEntry)];
  const enrolments = createEnrolments({ state, clock: () => kit.of.clock.now, steady: () => kit.of.steady.now, computer,
    timers: { set: (run, ms) => rig.time.timers.set(run, ms), clear: handle => rig.time.timers.clear(handle) },
    changed() {
      lists++;
      try { rig.remote.knocks(list()); } catch { failed++; }
    } });
  rig = createRig({ people, knocks: list(), ...more, options: { enrolments: {
    meet(digest) {
      const met = enrolments.meet(digest);
      if (!met) return null;
      psks.push(met.psk);
      return { psk: met.psk, enrolling(line, of) { lines.push(line); return met.enrolling(line, of); } };
    },
    stop: () => enrolments.stop()
  } } });
  function start() {
    const it = enrolments.start();
    assert.ok(it.ok);
    const read = readLink(it.link);
    // The link names the service of the state. The one of the rig has another key, and nothing here needs both.
    const visitor = (name: string): Browser => {
      const key = exchangeKey(made(`enrols ${name}`));
      return { name, knock: hkdf(read.secret, "enrol knock"), digest: read.digest, psk: read.psk, key, entry: { ...person(name).entry, key: publicOf(key) } };
    };
    return { ...it, ...read, visitor };
  }
  const why = (id: string) => { const shown = enrolments.show(id); return shown?.step === "ended" ? shown.why : shown?.step ?? null; };
  // The list without a link, as the relay has it.
  const base = listed(rig);
  return { kit, rig, base, enrolments, psks, start, why, digestOf, get lists() { return lists; }, get failed() { return failed; },
    // Fills the window of the last enrolment, whose browser reports nothing. What comes after it waits.
    fill() { lines.at(-1)!.send("x".repeat(sizes.messageBytes)); },
    pass(ms: number) { kit.pass(ms); rig.time.pass(ms); } };
}

test("a browser with the link gets a place, is confirmed, hears it after the relay has its new knock, and comes back as itself", async t => {
  const it = await joined(t), { rig, enrolments } = it, link = it.start();
  assert.deepEqual(listed(rig).at(-1), named("enrol", link.digest));
  rig.link.news();
  const who = link.visitor("tablet"), page = rig.enter(who);
  assert.deepEqual(rig.link.news(), ["data 1", "admit 1", "data 1", "data 1"]);
  assert.ok(page.welcome);
  assert.deepEqual(typesOf(page), ["enrol_ready"]);
  // Nobody of the channels was asked, and the copy of the shared key is gone.
  assert.deepEqual([rig.owners.length, it.psks.length, it.psks.every(wiped)], [0, 1, true]);
  page.say(password);
  assert.deepEqual(typesOf(page).at(-1), "enrol_wait");
  const knock = Buffer.from(JSON.parse(page.texts.at(-1)!).knock, "base64url");
  const groups = it.kit.phone(link.link, { key: publicOf(who.key) }).groups(false);
  rig.link.news();
  const done = await enrolments.confirm(link.id, groups.slice(3).join("-"), "Tablet");
  assert.ok(done.ok, JSON.stringify(done));
  // The list with the new browser and still with the link, the last word, the end, the list without the link.
  assert.deepEqual(rig.link.news(), ["knocks", "data 1", "close 1", "knocks"]);
  assert.equal(typesOf(page).at(-1), "enrol_done");
  assert.deepEqual([listed(rig), it.failed], [[...it.base, named("browser", sha256(knock))], 0]);
  // The link is worth nothing, and the browser is an enrolled one with its lasting knock.
  assert.equal(rig.open(who).over, true);
  const back = rig.enter({ ...who, psk: undefined, knock, digest: sha256(knock) });
  assert.deepEqual([back.admitted, rig.owners[0]!.arrival.browser], [true, done.browser]);
});

test("only the handshake of its own kind works for a knock", () => {
  const it = double(), rig = rigWith(it);
  // A channel with the knock of the link, and an enrolment with the knock of a browser.
  rig.link.news();
  const channel = rig.open({ ...phone, psk: undefined });
  channel.first();
  const enrolment = rig.open({ ...people[0]!, psk: phone.psk });
  enrolment.first();
  assert.deepEqual([rig.link.news(), it.met, it.asked, rig.owners.length], [["close 1", "close 2"], 1, [], 0]);
  // Another shared key gets a message 2 and nobody is asked.
  const guess = rig.enter({ ...phone, psk: made("a guess") });
  assert.deepEqual([rig.link.news(), guess.over, it.asked], [["data 3", "close 3"], true, []]);
  const right = rig.enter(phone);
  assert.deepEqual([right.admitted, it.asked], [true, [{ key: publicOf(phone.key).toString("hex"), handshake: right.hash.toString("hex") }]]);
  assert.ok(it.psks.length === 3 && it.psks.every(wiped));
});

test("the same browser comes again: its old connection is closed before the new one has the place", async t => {
  const it = await joined(t), { rig } = it, link = it.start(), who = link.visitor("tablet");
  const first = rig.enter(who);
  first.say(password);
  // The old one takes nothing any more, as one whose phone sleeps.
  rig.link.news();
  const again = rig.enter(who);
  assert.deepEqual(rig.link.news(), ["data 2", "close 1", "admit 2", "data 2", "data 2"]);
  assert.deepEqual([typesOf(again), first.over, it.why(link.id)], [["enrol_wait"], true, "confirm"]);
  first.read();
  assert.ok(!first.texts.some(text => text.includes("bye")));
  assert.ok(it.psks.every(wiped));
});

test("two connections of an owner that ends none of them: the older one goes, so there is one place", () => {
  const it = double(), rig = rigWith(it), first = rig.enter(phone);
  rig.link.news();
  const again = rig.enter(phone);
  assert.deepEqual([rig.link.news(), first.over, again.over, it.closes], [["data 2", "close 1", "admit 2", "data 2"], true, false, 1]);
  // Those of enrolled browsers are left alone.
  const other = rig.enter(people[0]);
  rig.enter(phone);
  assert.deepEqual([again.over, other.over, it.closes], [true, false, 2]);
});

test("a second browser with the link ends the enrolment for both, and neither hears a bye", async t => {
  const it = await joined(t), { rig } = it, link = it.start();
  const mine = rig.enter(link.visitor("tablet"));
  rig.link.news();
  const thief = rig.enter(link.visitor("thief"));
  assert.deepEqual([thief.admitted, thief.over, mine.over, it.why(link.id)], [false, true, true, "used_twice"]);
  assert.deepEqual(typesOf(mine), ["enrol_ready", "enrol_refused used_twice"]);
  assert.deepEqual([listed(rig), it.enrolments.meet(link.digest)], [it.base, null]);
  assert.equal(rig.open(link.visitor("tablet")).over, true);
});

test("a key that is enrolled already is refused with the link, and the link stays", async t => {
  const it = await joined(t), { rig } = it, link = it.start(), who = link.visitor("tablet");
  rig.enter(who).say(password);
  const groups = it.kit.phone(link.link, { key: publicOf(who.key) }).groups(false);
  assert.equal((await it.enrolments.confirm(link.id, groups.slice(3).join("-"), "Tablet")).ok, true);
  const next = it.start(), page = rig.enter(next.visitor("tablet"));
  assert.deepEqual([page.admitted, page.over, it.why(next.id)], [false, true, "link"]);
  assert.equal(rig.enter(next.visitor("another")).admitted, true);
});

test("unfinished handshakes with a link keep to their own limits, take no place and hold up nobody", () => {
  const it = double(), rig = rigWith(it);
  // One that has the place stays while others only begin.
  const inside = rig.enter(phone);
  const waits = Array.from({ length: relayLimits.waitingForAdmit }, () => rig.open(phone));
  for (const page of waits) page.first();
  assert.deepEqual([waits.map(page => page.over), inside.over, it.asked.length], [[false, false, false, false], false, 1]);
  // A fifth gets nothing, and nobody is asked about it.
  const { met } = it;
  assert.equal(rig.open(phone).over, true);
  assert.equal(it.met, met);
  // Browsers that are enrolled come in as ever.
  assert.ok(people.every(who => rig.enter(who).admitted));
  // Finished is another matter. That one gets the place.
  waits[0]!.third();
  assert.deepEqual([waits[0]!.admitted, inside.over], [true, true]);
  // It takes nothing from those that are not done. They end after ten seconds, and then the browser gets in again.
  assert.ok(waits.slice(1).every(page => !page.over));
  rig.time.pass(handshakeMs + 1);
  assert.ok(waits.slice(1).every(page => page.over));
  assert.equal(rig.enter(phone).admitted, true);
});

test("a link has 8 connections at once and then one a second, and the ninth does not even meet", () => {
  const it = double(), rig = rigWith(it);
  for (let i = 0; i < relayLimits.opensAtOnce; i++) {
    const page = rig.open(phone);
    assert.equal(page.over, false);
    page.gone();
  }
  assert.equal(rig.open(phone).over, true);
  assert.equal(it.met, relayLimits.opensAtOnce);
  assert.equal(rig.enter(people[0]).admitted, true);
  rig.time.pass(second);
  assert.deepEqual([rig.enter(phone).admitted, rig.open(phone).over], [true, true]);
});

test("without a link that can be used nothing is computed, and the link to the relay stays", () => {
  const short = new Uint8Array(31).fill(7), zero = new Uint8Array(32), answers: [string, () => unknown, Uint8Array?][] = [
    ["null", () => null], ["nothing", () => undefined], ["an error", () => { throw Error("SECRET"); }], ["a promise", () => Promise.reject(Error("SECRET"))],
    ["no shared key", () => ({ enrolling: () => null })], ["a text", () => ({ psk: "x".repeat(32), enrolling: () => null })],
    ["a short one", () => ({ psk: short, enrolling: () => null }), short], ["zeros", () => ({ psk: zero, enrolling: () => null }), zero]
  ];
  for (const [name, meet, psk] of answers) {
    let keys = 0;
    const it = double({ meet }), rig = rigWith(it, { seams: { ephemeral: () => { keys++; return newEphemeral(); } } });
    rig.link.news();
    const page = rig.open(phone);
    page.first();
    assert.deepEqual([rig.link.news(), page.over, it.met, keys, rig.link.at.isCut], [["close 1"], true, 1, 0, false], name);
    if (psk) assert.ok(wiped(psk), name);
    assert.equal(rig.enter(people[0]).admitted, true, name);
    // Nothing of it is counted among those that are there.
    rig.owners[0]!.line.send("still here");
    rig.remote.knocks(known);
    assert.equal(rig.link.at.isCut, false, name);
  }
});

test("everything but a page refuses an enrolment without a word", async () => {
  const answers: [string, (line: EnrolLine) => unknown][] = [
    ["null", () => null], ["true", () => true], ["the word accept", () => "accept"], ["half a page", () => ({ early() {}, onText() {} })],
    ["a promise", () => Promise.reject(Error("SECRET"))], ["an error", () => { throw Error("SECRET"); }]
  ];
  for (const [name, enrolling] of answers) {
    const it = double({ enrolling: line => { line.send("hidden"); return enrolling(line); } }), rig = rigWith(it);
    rig.link.news();
    const page = rig.enter(phone);
    assert.deepEqual([rig.link.news(), page.over], [["data 1", "close 1"], true], name);
    pass(rig, remoteBounds.logMs);
    assert.deepEqual(rig.log.filter(item => item.event === "refused"), [{ event: "refused", counts: { arrival: 1 } }], name);
  }
  await turn();
  // One that ends its line and still gives a page hears of the end once.
  const it: ReturnType<typeof double> = double({ enrolling: line => { line.cut(); return it.page; } }), rig = rigWith(it);
  const page = rig.enter(phone);
  assert.deepEqual([page.admitted, page.over, it.closes], [false, true, 1]);
  // One that says a last word there needs no place for it.
  const short: ReturnType<typeof double> = double({ enrolling: line => { line.send("no"); line.finish(); return short.page; } }), quick = rigWith(short);
  quick.link.news();
  const told = quick.enter(phone);
  assert.deepEqual([quick.link.news(), told.read(), short.closes], [["data 1", "data 1", "data 1", "close 1"], ["no"], 1]);
});

// The very buffer that enrol.ts holds. meet() copies from it, and that copy is watched.
function heldKey(enrolments: Enrolments, link: { digest: Uint8Array; psk: Uint8Array }): Uint8Array {
  const { from } = Uint8Array, sources: Uint8Array[] = [];
  Uint8Array.from = ((source: Uint8Array) => { sources.push(source); return from.call(Uint8Array, source); }) as typeof Uint8Array.from;
  try { enrolments.meet(link.digest)?.psk.fill(0); } finally { Uint8Array.from = from; }
  const [held] = sources.filter(source => source instanceof Uint8Array && Buffer.compare(source, link.psk) === 0);
  assert.ok(held, "the key is held while the link is open");
  return held;
}

test("the shared key that the enrolments hold is overwritten in every way in which one ends", async t => {
  type Joined = Awaited<ReturnType<typeof joined>>;
  type At = { it: Joined; link: ReturnType<Joined["start"]>; page: ReturnType<Rig["enter"]>; confirm(typed?: string): Promise<unknown>; repeat(): void };
  const ways: Record<string, (at: At) => unknown> = {
    added: ({ confirm }) => confirm(),
    cancelled: ({ it, link }) => it.enrolments.cancel(link.id),
    another: ({ it }) => { it.start(); },
    unwatched: ({ it, page }) => { for (let i = 0; i < 10; i++) { it.pass(10 * second); if (!page.over) page.report(); } },
    over: ({ it, link, page }) => { for (let i = 0; i < 31; i++) { it.enrolments.show(link.id); it.pass(10 * second); if (!page.over) page.report(); } },
    left: ({ page }) => page.say({ type: "enrol_cancel" }),
    used_twice: ({ it, link }) => { it.rig.enter(link.visitor("thief")); },
    refused: ({ page }) => page.say({ type: "enrol_proof" }),
    wrong_fingerprint: async ({ confirm }) => { for (let i = 0; i < 3; i++) await confirm("0000-0000"); },
    not_added: ({ it, confirm }) => { it.kit.of.failing.add("store"); return confirm(); },
    revoked: ({ it }) => { it.kit.of.state.revoke(); },
    locked: ({ it }) => { it.kit.of.state.lock(); },
    off: ({ it }) => { it.kit.of.state.turnOff(); },
    changed: ({ it }) => it.kit.of.state.removePassword(),
    stopped: ({ it }) => it.enrolments.stop(),
    "stopped by a repeated key": ({ repeat }) => repeat(),
    "stopped by the end of the link": ({ it }) => { it.enrolments.stop(); void it.rig.remote.stop(); }
  };
  for (const [name, end] of Object.entries(ways)) {
    let key = newEphemeral(), fixed = false;
    const it = await joined(t, { seams: { ephemeral: () => fixed ? key : key = newEphemeral() } }), link = it.start(), who = link.visitor("tablet");
    const held = heldKey(it.enrolments, link), page = it.rig.enter(who);
    page.say(password);
    const groups = it.kit.phone(link.link, { key: publicOf(who.key) }).groups(false);
    assert.deepEqual([it.why(link.id), Buffer.compare(held, link.psk)], ["confirm", 0], name);
    await end({ it, link, page, confirm: (typed = groups.slice(3).join("-")) => it.enrolments.confirm(link.id, typed, "Tablet"),
      repeat() { fixed = true; it.rig.open(people[0]).first(); } });
    await turn();
    assert.deepEqual([it.why(link.id), wiped(held)], [name.split(" ")[0], true], name);
  }
  // Without a browser too: a lost link and an unfinished handshake end no enrolment, so the key stays until one does.
  const it = await joined(t), link = it.start(), held = heldKey(it.enrolments, link);
  it.rig.open(link.visitor("tablet")).first();
  it.rig.link.closed();
  assert.equal(wiped(held), false);
  it.enrolments.cancel(link.id);
  assert.equal(wiped(held), true);
});

test("a repeated key of the generator ends the enrolment too, whichever kind of handshake had it", async t => {
  for (const kind of ["browser", "link"] as const) {
    let made = newEphemeral(), fixed = false;
    const it = await joined(t, { seams: { ephemeral: () => fixed ? made : made = newEphemeral() } }), { rig } = it, link = it.start();
    const page = rig.enter(link.visitor("tablet"));
    fixed = true;
    rig.open(kind === "browser" ? people[0]! : link.visitor("tablet")).first();
    assert.deepEqual([rig.remote.state, rig.link.at.isCut, typesOf(page)], ["broken", true, ["enrol_ready"]], kind);
    // Its shared key is gone, the page at the machine hears it, and no link can be made that would not work.
    assert.deepEqual([it.why(link.id), it.enrolments.meet(link.digest), it.enrolments.digests(), it.enrolments.start(), it.failed],
      ["stopped", null, [], { ok: false, why: "stopped" }, 0], kind);
    assert.ok(it.psks.every(wiped), kind);
    assert.equal(rig.time.pending, 0, kind);
  }
  // Enrolments that throw at it change nothing about that.
  const key = newEphemeral(), it = double(), rig = rigWith({ ...it, enrolments: { ...it.enrolments, stop() { it.stops++; throw Error("SECRET"); } } }, { seams: { ephemeral: () => key } });
  rig.open(phone).first();
  rig.open(people[0]).first();
  assert.deepEqual([rig.remote.state, rig.link.at.isCut, it.stops], ["broken", true, 1]);
});

test("an end that is over before it is there, and one that is never there, leave nothing", async () => {
  // The clock runs out in the moment in which the end sets its timer.
  let late = false;
  const time = twoClocks(), it = double(), rig = rigWith(it, { options: { clocks: time.clocks, timers: {
    set(run, ms) {
      if (late && ms > handshakeMs) {
        late = false;
        time.sleep(ms, ms);
        run();
      }
      return time.timers.set(run, ms);
    },
    clear: time.timers.clear
  } } });
  rig.link.news();
  late = true;
  const page = rig.open(phone);
  assert.deepEqual([rig.link.news(), page.over, late], [["close 1"], true, false]);
  assert.ok(wiped(it.psks[0]!));
  page.first();
  assert.deepEqual([rig.link.news(), it.asked], [[], []]);
  assert.equal(rig.enter(phone).admitted, true);

  // A stop inside meet(). Then there is no end for it at all.
  const psk = made("shared"), other: Rig = rigWith(double({ meet: () => { void other.remote.stop(); return { psk, enrolling: () => assert.fail("not asked") }; } }));
  other.link.news();
  const none = other.open(phone);
  assert.deepEqual([other.link.news(), none.over, wiped(psk)], [[], false, true]);
  none.first();
  await turn();
  other.link.closed(1000);
  await turn();
  assert.equal(other.time.pending, 0);
});

test("a finished handshake that comes to nothing takes the place from nobody", async () => {
  const ways: Record<string, (line: EnrolLine) => boolean> = {
    "nobody is let in": () => false, "an error": () => { throw Error("SECRET"); },
    "cut, with a page": line => { line.cut(); return true; },
    "too much waits, with a page": line => { for (let i = 0; i < 10; i++) line.send("x".repeat(sizes.messageBytes)); return true; }
  };
  for (const [name, enrolling] of Object.entries(ways)) {
    const it: ReturnType<typeof double> = double({ enrolling: line => it.lines.length === 1 || enrolling(line) ? it.page : null }), rig = rigWith(it);
    const holder = rig.enter(phone), next = rig.enter(phone);
    assert.deepEqual([it.asked.length, next.admitted, next.over, holder.over], [2, false, true, false], name);
    // It still has its place and is heard.
    holder.say("a text");
    assert.deepEqual([it.heard, holder.over], [["a text"], false], name);
    assert.ok(it.psks.every(wiped), name);
    // One that comes in and stays takes it.
    it.lines.length = 0;
    assert.deepEqual([rig.enter(phone).admitted, holder.over], [true, true], name);
  }
});

test("a stop inside meet() leaves no connection behind, also while another one holds the stop up", async () => {
  const psks = [made("one"), made("two")], asked: string[] = [];
  let met = 0, rig!: Rig, stopped: Promise<void> | undefined;
  const it = double({ meet() {
    const psk = psks[met]!;
    if (met++) stopped = rig.remote.stop();
    return { psk, enrolling: () => { asked.push("asked"); return it.page; } };
  } });
  rig = rigWith(it, { held: false });
  // A browser that reports nothing and whose window is full.
  const slow = rig.enter(people[0]);
  rig.owners[0]!.line.send("x".repeat(sizes.messageBytes));
  const first = rig.open(phone);
  first.gone();
  rig.link.news();
  const none = rig.open(phone);
  none.first();
  assert.deepEqual([met, none.over, none.admitted, slow.over, asked, psks.every(wiped)], [2, true, false, false, [], true]);
  assert.ok(!rig.link.news().some(item => item.startsWith("data 3") || item.startsWith("admit")));
  // The browser takes what waits and goes. Nothing of the new one keeps the stop for its two seconds.
  for (let i = 0; i < 20 && !slow.over; i++) slow.report();
  assert.equal(slow.over, true);
  await turn();
  rig.link.closed(1000);
  await stopped;
  assert.equal(rig.time.pending, 0);
});

test("a connection that is over before it began is in nobody's way when the line breaks at that moment", async () => {
  for (const kind of ["link", "browser"] as const) for (const act of ["list", "stop"] as const) {
    let late = false;
    const broke: unknown[] = [];
    const time = twoClocks(), it = double(), rig = rigWith(it, { options: { clocks: time.clocks, timers: {
      set(run, ms) {
        if (late && ms > handshakeMs) {
          late = false;
          time.sleep(ms, ms);
          run();
          // It has fired.
          return 0;
        }
        return time.timers.set(run, ms);
      },
      clear: time.timers.clear
    } } });
    rig.enter(people[1]);
    // Its owner changes the list or stops everything when it hears of the end.
    rig.owners[0]!.page.closed = () => {
      try { if (act === "list") rig.remote.knocks([known[1]!]); else rig.remote.stop().catch(error => broke.push(error)); } catch (error) { broke.push(error); }
    };
    rig.link.hears.item = item => { if (item.kind === "close") rig.link.closed(); };
    late = true;
    rig.open(kind === "link" ? phone : people[0]!);
    await turn();
    assert.deepEqual([late, broke], [false, []], `${kind} ${act}`);
    // Nothing is left that a stop would wait for.
    let ended = false;
    void rig.remote.stop().then(() => { ended = true; });
    await turn();
    assert.deepEqual([ended, time.pending], [true, 0], `${kind} ${act}`);
  }
});

test("the memory of used keys outlives a lost link to the relay", () => {
  for (const kind of ["browser", "link"] as const) {
    const used: ReturnType<typeof newEphemeral>[] = [];
    let again = false;
    const rig = rigWith(double(), { seams: { ephemeral: () => { if (!again) used.push(newEphemeral()); return again ? used[0]! : used.at(-1)!; } } });
    assert.ok(rig.enter(kind === "browser" ? people[0] : phone).admitted);
    rig.link.closed();
    rig.time.pass(2 * second);
    rig.accept();
    // Another key is no trouble on the new link.
    assert.ok(rig.enter(people[1]).admitted);
    assert.deepEqual([used.length, rig.remote.state], [2, "connected"]);
    again = true;
    const page = rig.open(people[0]);
    page.first();
    assert.deepEqual([page.admitted, rig.remote.state, rig.link.at.isCut], [false, "broken", true], kind);
  }
});

test("an enrolment has beats every 20 seconds, and two without an answer end it", () => {
  const it = double(), rig = rigWith(it), page = rig.enter(phone);
  page.say("a text");
  assert.deepEqual(it.heard.splice(0), ["a text"]);
  pass(rig, 3 * beatMs, [page]);
  page.read();
  assert.deepEqual([page.texts, page.over, it.heard], [[beatText, beatText, beatText], false, []]);
  pass(rig, 3 * beatMs);
  page.read();
  assert.deepEqual([page.over, it.closes, page.texts.filter(text => text !== beatText)], [true, 1, []]);
  // What the owner does not let come ends it, and so does everything but a clear yes.
  for (const answer of [false, "yes"]) {
    it.page.early = () => answer as boolean;
    const other = rig.enter(phone);
    other.say("a text");
    assert.deepEqual([other.over, it.heard], [true, []]);
  }
});

test("what waits for an enrolment is bounded, and the end for it is no bye", () => {
  const large = "x".repeat(sizes.messageBytes);
  const it = double(), rig = rigWith(it), page = rig.enter(phone), [line] = it.lines;
  let sent = 0;
  while (!page.over && sent < 10) { line!.send(large); sent++; }
  assert.ok(page.over && sent > 1 && line!.waiting === 0);
  page.read();
  assert.ok(!page.texts.some(text => text.includes("bye")));
  assert.equal(it.closes, 1);
  // Of all that waits the one with most gives way, also when it is an enrolment.
  const two = double(), small = rigWith(two, { seams: { totalBytes: 1_000_000 } }), enrolling = small.enter(phone), browser = small.enter(people[0]);
  small.owners[0]!.line.send("x".repeat(600_000));
  assert.deepEqual([enrolling.over, browser.over], [false, false]);
  two.lines[0]!.send(large);
  assert.deepEqual([enrolling.over, browser.over, two.closes], [true, false, 1]);
});

test("the last word of an ended enrolment gets out while its knock is still in the list, and the next link follows it", async t => {
  const it = await joined(t), { rig } = it, link = it.start(), page = rig.enter(link.visitor("tablet"));
  const other = rig.enter(people[0]);
  rig.link.news();
  const next = it.start();
  assert.deepEqual([rig.link.news(), typesOf(page).at(-1)], [["data 1", "close 1", "knocks", "knocks"], "enrol_refused cancelled"]);
  assert.deepEqual([listed(rig).at(-1), it.why(next.id), it.failed, other.over], [named("enrol", next.digest), "link", 0, false]);
  assert.equal(rig.enter(next.visitor("tablet")).admitted, true);
});

test("a last word that the browser holds back waits two seconds, and until then the next link is not open", async t => {
  const it = await joined(t), { rig } = it, link = it.start(), who = link.visitor("tablet"), page = rig.enter(who);
  page.say(password);
  // Without a report the window of the page stays full, so the last word cannot leave.
  it.fill();
  rig.link.news();
  const { lists } = it, next = it.start();
  assert.ok(it.lists > lists);
  assert.deepEqual([rig.link.news(), page.over, listed(rig).at(-1), it.enrolments.digests().map(item => Buffer.from(item))], [[], false, named("enrol", link.digest), [link.digest]]);
  assert.equal(rig.open(next.visitor("tablet")).over, true);
  rig.link.news();
  it.pass(1_999);
  assert.deepEqual([rig.link.news(), page.over], [[], false]);
  it.pass(1);
  assert.deepEqual([rig.link.news(), page.over, listed(rig).at(-1), it.failed], [["close 1", "knocks"], true, named("enrol", next.digest), 0]);
  assert.equal(rig.enter(next.visitor("tablet")).admitted, true);
});

test("an enrolment that is not in the list any more is cut without a word, finished or not", () => {
  const it = double(), rig = rigWith(it), page = rig.enter(phone), begun = rig.open(phone), browser = rig.enter(people[0]);
  begun.first();
  // Its window is full, so an end that waits for what is before it would take its time.
  it.lines[0]!.send("x".repeat(sizes.messageBytes));
  rig.link.news();
  // The same list again, in another order and as new objects: nothing happens.
  rig.remote.knocks([enrolEntry(Uint8Array.from(phone.digest)), ...known]);
  assert.deepEqual([rig.link.news(), page.over, begun.over], [[], false, false]);
  rig.remote.knocks(known);
  assert.deepEqual([rig.link.news(), browser.over, it.closes], [["close 1", "close 2", "knocks"], false, 1]);
  assert.equal(rig.open(phone).over, true);
});

test("the relay gets a list only when it is another one, and each new link begins with the list", () => {
  const rig = createRig({ people });
  rig.link.news();
  rig.remote.knocks(known);
  rig.remote.knocks([...known].reverse());
  assert.deepEqual(rig.link.news(), []);
  rig.remote.knocks([known[0]!, enrolEntry(known[1]!.digest)]);
  assert.deepEqual([rig.link.news(), listed(rig)], [["knocks"], [named("browser", known[0]!.digest), named("enrol", known[1]!.digest)]]);
  rig.link.closed();
  rig.time.pass(2 * second);
  rig.accept();
  assert.deepEqual(rig.link.news(), ["knocks"]);
});

test("a stop ends an enrolment without a bye, within two seconds, and bears a change of the list afterwards", async t => {
  // The enrolments stop first, as step 7c will do it. The last word leaves.
  const it = await joined(t), { rig } = it, link = it.start(), page = rig.enter(link.visitor("tablet"));
  it.enrolments.stop();
  const stopped = rig.remote.stop();
  assert.deepEqual([typesOf(page).at(-1), page.over], ["enrol_refused ended", true]);
  await turn();
  rig.link.closed(1000);
  await stopped;
  assert.deepEqual([rig.time.pending, it.failed], [0, 0]);

  // The browser holds it back. It is cut after two seconds, and the change that enrol.ts tells of then does nothing.
  const slow = await joined(t), other = slow.start(), stuck = slow.rig.enter(other.visitor("tablet"));
  stuck.say(password);
  slow.fill();
  slow.enrolments.stop();
  const end = slow.rig.remote.stop(), { lists } = slow;
  slow.rig.link.news();
  slow.pass(remoteBounds.stopMs - 1);
  assert.equal(stuck.over, false);
  slow.pass(1);
  await end;
  assert.deepEqual([stuck.over, slow.rig.link.news(), slow.lists > lists, slow.failed, slow.rig.time.pending, slow.rig.relay.tries.length], [true, ["close 1"], true, 0, 0, 1]);

  // One whose enrolments were not stopped first ends all the same.
  const plain = double(), own = rigWith(plain), last = own.enter(phone);
  const gone = own.remote.stop();
  last.read();
  assert.deepEqual([last.over, last.texts, plain.closes], [true, [], 1]);
  await turn();
  own.link.closed(1000);
  await gone;
  assert.equal(own.time.pending, 0);
});
