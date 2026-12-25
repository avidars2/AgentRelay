// #48, step 5. The link to the relay without a network: the address, the claim, the way back
// after a loss, the beat, and every bound against a relay that keeps to no rule.
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { beatMs, sizes } from "../dashboard/src/live/contracts/channel.js";
import { claimOf, honestStrays, linkBounds, readAddress, roomKeyOf, workspaceOf } from "../src/dashboard/remote/link.js";
import { relayLimits, replacedReason } from "../relay/src/wire.js";
import { made } from "./ar11-relay-kit.js";
import { newEphemeral } from "../src/dashboard/remote/seal.js";
import { createRig, person, type Rig } from "./ar11-link-kit.js";

const second = 1_000, minute = 60 * second;
// The wait until the next try, looked for in steps, and nothing before it.
function waited(rig: Rig, most = 70 * minute) {
  const before = rig.relay.tries.length;
  for (let ms = 0; ms <= most; ms += 250) {
    if (rig.relay.tries.length > before) return ms;
    rig.time.pass(250);
  }
  return null;
}

test("only the one spelling of a relay's address is taken, and without TLS only this computer", () => {
  assert.deepEqual(readAddress("wss://agents.example.com"), { secure: true, host: "agents.example.com", port: 443, name: "agents.example.com", certificate: "agents.example.com" });
  assert.equal(readAddress("wss://agents.example.com:443/").name, "agents.example.com");
  assert.equal(readAddress("wss://agents.example.com:8443").name, "agents.example.com:8443");
  assert.deepEqual(readAddress("ws://localhost:8080"), { secure: false, host: "127.0.0.1", port: 8080, name: "localhost:8080", certificate: "localhost" });
  assert.equal(readAddress("ws://127.0.0.1").name, "127.0.0.1:80");
  for (const bad of ["", "agents.example.com", "https://agents.example.com", "ws://agents.example.com", "ws://127.0.0.2", "ws://localhost.example.com", "ws://[::1]", "wss://Agents.example.com",
    "wss://agents.example.com.", "wss://agents..example.com", "wss://a@agents.example.com", "wss://agents.example.com/x", "wss://agents.example.com?a", "wss://agents.example.com/?a", "wss://agents.example.com#a",
    "wss://agents.example.com:0", "wss://agents.example.com:65536", "wss://agents.example.com:0443", "wss://agents.example.com ", " wss://agents.example.com", "wss://agents.example.com\n", "wss://-a.example.com", "wss://0x7f.1", "wss://2130706433"]) {
    assert.throws(() => readAddress(bad), TypeError, JSON.stringify(bad));
  }
});

test("the claim has the bytes of the vectors, and signs nothing but the fixed text", () => {
  const file = JSON.parse(readFileSync("tests/ar11-vectors/claim.json", "utf8")) as {
    relayName: string; roomSeed: string; workspace: string; signedBytes: string; claims: { status: number; headers: string[] }[];
  };
  const room = roomKeyOf(Buffer.from(file.roomSeed, "hex"));
  assert.equal(workspaceOf(room).toString("hex"), file.workspace);
  const signed = Buffer.from(file.signedBytes, "hex"), end = signed.length;
  const header = claimOf(room, file.relayName, signed.subarray(end - 18, end - 2), signed.subarray(end - 74, end - 18), signed[end - 1] === 1);
  assert.ok(file.claims.some(item => item.status === 101 && item.headers.includes(header)), "one of the right claims of the vectors");
  assert.ok(verify(null, signed, createPublicKey(room), Buffer.from(header, "base64url").subarray(88, 152)));
  for (const size of [0, 55, 57]) assert.throws(() => claimOf(room, "a", new Uint8Array(16), new Uint8Array(size), true), TypeError);
});

test("the usual wait is doubled from 1 second to 60, and chance adds up to half", () => {
  for (const [random, times] of [[0, 1], [0.5, 1.25], [1, 1.5], [NaN, 1], [-3, 1], [7, 1.5]] as const) {
    const rig = createRig({ connect: false, seams: { random: () => random } });
    rig.remote.start();
    rig.remote.start();
    assert.equal(rig.relay.tries.length, 1, "started once");
    const waits: (number | null)[] = [];
    // No answer, another status, and a challenge that failed are all the same.
    for (const [status, step] of [[null, "challenge"], [503, "challenge"], [null, "claim"], [301, "claim"], [401, "claim"], [408, "claim"], [503, "claim"], [404, "claim"]] as const) {
      rig.relay.refuse(status, step);
      waits.push(waited(rig));
    }
    assert.deepEqual(waits, [1, 2, 4, 8, 16, 32, 60, 60].map(base => Math.ceil(base * times * 4) * 250), String(random));
  }
});

test("a link that held for 60 seconds starts the wait anew, by the steady clock alone", () => {
  for (const [held, wait] of [[59_999, 4], [60_000, 1]] as const) {
    const rig = createRig({ connect: false });
    rig.remote.start();
    rig.relay.refuse(503);
    waited(rig);
    rig.relay.refuse(503);
    waited(rig);
    const link = rig.accept();
    // The relay is heard all the time.
    for (let ms = 0; ms < held; ms += 1_000) {
      rig.time.pass(Math.min(1_000, held - ms));
      link.give({ kind: "beat" });
    }
    link.closed();
    assert.equal(waited(rig), wait * second, String(held));
  }
  const rig = createRig();
  rig.link.closed();
  waited(rig);
  const link = rig.accept();
  const [wall, steady] = [rig.time.clocks.wall(), rig.time.clocks.steady()];
  rig.time.set([wall + 60 * minute, steady]);
  link.closed();
  assert.equal(waited(rig), 2 * second);
});

test("each refusal of a claim has the wait of the document", () => {
  const rig = createRig({ connect: false });
  rig.remote.start();
  rig.relay.refuse(403);
  assert.equal(rig.remote.state, "refused");
  assert.equal(waited(rig), minute);
  rig.relay.refuse(403);
  assert.equal(waited(rig), minute);
  // Four usual waits below five seconds, then the usual one counts again.
  const waits = [429, 429, 429, 429, 429].map(status => { rig.relay.refuse(status); return waited(rig); });
  assert.deepEqual(waits, [5, 5, 5, 8, 16].map(value => value * second));
  // 429 for a challenge comes from something else than the relay's own rule.
  const other = createRig({ connect: false });
  other.remote.start();
  other.relay.refuse(429, "challenge");
  assert.equal(waited(other), second);
  other.relay.refuse(403, "challenge");
  assert.equal(waited(other), 2 * second);
  other.relay.refuse(409, "challenge");
  assert.deepEqual([other.remote.state, waited(other)], ["waiting", 4 * second]);
  // The room was refused is said once and not at every try.
  assert.deepEqual(rig.log, [{ event: "roomRefused" }, { event: "notConnected", step: "claim", status: 429 }]);
});

test("a service that was replaced takes only an empty room, after 5, 10, 20, 40 and then every 60 minutes", () => {
  const rig = createRig();
  assert.equal(rig.relay.takeover(), 1);
  const by = replacedReason(made("another").subarray(0, 16));
  rig.link.closed(4000, by);
  assert.equal(rig.remote.state, "replaced");
  const waits: (number | null)[] = [];
  for (let i = 0; i < 6; i++) {
    waits.push(waited(rig));
    assert.equal(rig.relay.takeover(), 0);
    assert.equal(rig.remote.state, "replaced");
    rig.relay.refuse(409);
  }
  assert.deepEqual(waits, [5, 10, 20, 40, 60, 60].map(value => value * minute));
  assert.equal(waited(rig), 60 * minute);
  // Other answers have their own wait and do not count as one of these.
  rig.relay.refuse(503);
  assert.equal(waited(rig), second);
  assert.equal(rig.relay.takeover(), 0);
  // The room was empty. Afterwards it begins at 5 minutes, and never takes over again.
  const link = rig.accept();
  link.closed(4000, by);
  assert.equal(waited(rig), 5 * minute);
  rig.accept().closed();
  waited(rig);
  assert.equal(rig.relay.takeover(), 0);
  assert.deepEqual(rig.log.filter(item => item.event === "replaced"),
    [{ event: "replaced", text: "Another copy of this service has taken the remote connection. Starting this one anew brings it back at once." }]);
});

test("replaced by its own older connection, or by nobody that can be read, is a loss like any other", () => {
  const rig = createRig();
  const own = Buffer.from(rig.relay.tries[0]!.claim(new Uint8Array(56)), "base64url").subarray(152, 168);
  for (const [i, reason] of [replacedReason(own), "", "nonsense", `${replacedReason(own)}=`].entries()) {
    rig.link.closed(4000, reason);
    assert.equal(waited(rig), 2 ** i * second);
    assert.equal(rig.relay.takeover(), 1);
    rig.accept();
  }
  // The same reason under another code says nothing.
  rig.link.closed(4001, replacedReason(made("another").subarray(0, 16)));
  assert.equal(rig.remote.state, "waiting");
  // The relay never answers a claim with takeover by 409. It comes from something else, and the
  // service keeps its right to take over.
  waited(rig);
  rig.relay.refuse(409);
  assert.equal(rig.remote.state, "waiting");
  assert.equal(waited(rig), 32 * second);
  assert.equal(rig.relay.takeover(), 1);
  assert.ok(!rig.log.some(item => item.event === "replaced"));
  assert.deepEqual(rig.log.at(-1), { event: "notConnected", step: "claim", status: 409 });
});

test("the list goes out first, a beat every 20 seconds, and 60 seconds without a word end the link", () => {
  const rig = createRig();
  const { link, time } = rig;
  assert.deepEqual(link.sent, [{ kind: "knocks", entries: rig.people.map(({ digest }) => ({ digest: Uint8Array.from(digest), purpose: "browser" })) }]);
  link.news();
  time.pass(beatMs - 1);
  assert.deepEqual(link.news(), []);
  time.pass(1);
  assert.deepEqual(link.news(), ["beat"]);
  time.pass(relayLimits.silenceMs - beatMs - 1);
  assert.deepEqual([link.news(), link.at.isCut], [["beat"], false]);
  time.pass(1);
  assert.equal(link.at.isCut, true);
  assert.deepEqual(rig.log.at(-1), { event: "lost", why: "silent" });
  // Every message counts as a word.
  waited(rig);
  const next = rig.accept();
  for (let i = 0; i < 10; i++) {
    time.pass(59 * second);
    next.give({ kind: "beat" });
  }
  assert.equal(next.at.isCut, false);
  // A clock that gives no number has gone too far.
  const broken = createRig();
  broken.time.set([NaN, broken.time.clocks.steady()]);
  broken.time.pass(beatMs);
  assert.equal(broken.link.at.isCut, true);
});

test("60 seconds in which nothing leaves end the link, and every message that leaves starts them anew", () => {
  const rig = createRig({ held: true });
  const { link, time } = rig;
  const pass = (ms: number) => { for (let i = 0; i < ms; i += second) { time.pass(second); if (!link.at.isCut) link.give({ kind: "beat" }); } };
  pass(59 * second);
  link.drain(1);
  pass(59 * second);
  assert.equal(link.at.isCut, false);
  pass(second);
  assert.deepEqual([link.at.isCut, rig.log.at(-1)], [true, { event: "lost", why: "stalled" }]);
  // One from which everything has left waits for nothing.
  waited(rig);
  const next = rig.accept();
  for (let i = 0; i < 200; i++) { time.pass(second); next.give({ kind: "beat" }); }
  assert.equal(next.at.isCut, false);
});

test("a fault in the envelope ends the link", () => {
  const faults: [string, (rig: Rig) => void, string][] = [
    ["a text message", rig => rig.link.raw(null), "envelope"],
    ["nothing", rig => rig.link.raw(new Uint8Array(0)), "envelope"],
    ["an unknown kind", rig => rig.link.raw(Uint8Array.of(9, 0, 0, 0, 1)), "envelope"],
    ["a kind of the service", rig => rig.link.raw(Uint8Array.of(5, 0, 0, 0, 1)), "envelope"],
    ["a wrong length", rig => rig.link.raw(Uint8Array.of(3, 0, 0, 1)), "envelope"],
    ["a number twice", rig => { rig.open(); rig.link.give({ kind: "open", n: 1, digest: rig.people[0]!.digest }); }, "number"],
    ["a number left out", rig => rig.link.give({ kind: "open", n: 2, digest: rig.people[0]!.digest }), "number"],
    ["a number below", rig => { rig.open(); rig.open(); rig.link.give({ kind: "open", n: 1, digest: rig.people[0]!.digest }); }, "number"],
    ["data for a number that never was", rig => rig.link.give({ kind: "data", n: 1, bytes: Uint8Array.of(1) }), "number"],
    ["the end of one", rig => rig.link.give({ kind: "closed", n: 1 }), "number"]
  ];
  for (const [what, act, why] of faults) {
    const rig = createRig();
    act(rig);
    assert.equal(rig.link.at.isCut, true, what);
    assert.deepEqual(rig.log.at(-1), { event: "lost", why }, what);
    // What still comes from it is not read.
    rig.link.raw(null);
    rig.link.closed(4000, replacedReason(made("another").subarray(0, 16)));
    assert.equal(waited(rig), second, what);
    assert.equal(rig.relay.tries.length, 2, what);
  }
});

test("an unknown digest is closed before anything is computed, and 200 of them in 10 seconds are the most", () => {
  let keys = 0;
  const rig = createRig({ seams: { ephemeral: () => { keys++; return newEphemeral(); } } });
  const stranger = person("stranger");
  rig.link.news();
  for (let i = 1; i <= 100; i++) rig.open(stranger);
  assert.deepEqual(rig.link.news(), Array.from({ length: 100 }, (_, i) => `close ${i + 1}`));
  rig.time.pass(5 * second);
  for (let i = 0; i < 100; i++) rig.open(stranger);
  rig.time.pass(5 * second - 1);
  assert.equal(rig.link.at.isCut, false);
  // The first hundred leave the ten seconds now, and one can come for each.
  rig.time.pass(1);
  for (let i = 0; i < 100; i++) rig.open(stranger);
  assert.deepEqual([rig.link.at.isCut, keys], [false, 0]);
  rig.open(stranger);
  assert.deepEqual([rig.link.at.isCut, rig.log.at(-1)], [true, { event: "lost", why: "opens" }]);
});

test("messages for browsers that are gone are ignored up to a bound that no honest relay reaches", () => {
  // 8 browsers with 8 connections at once, 10 more in 10 seconds and 8 from before. Each sends 120
  // messages at once, and from its 4 places a browser goes on with 60 a second. And two messages
  // of each open that was refused.
  assert.equal(honestStrays, 8 * ((8 + 10 + 8) * 120 + 4 * 60 * 10) + 200 * 2);
  assert.equal(linkBounds.strays, 2 * honestStrays);
  const rig = createRig();
  const page = rig.enter();
  rig.owners[0]!.line.cut();
  for (let i = 0; i < linkBounds.strays - 1; i++) rig.link.give({ kind: "data", n: page.n, bytes: Uint8Array.of(1) });
  rig.link.give({ kind: "closed", n: page.n });
  assert.equal(rig.link.at.isCut, false);
  rig.time.pass(linkBounds.withinMs);
  for (let i = 0; i < linkBounds.strays; i++) rig.link.give({ kind: "data", n: page.n, bytes: Uint8Array.of(1) });
  assert.equal(rig.link.at.isCut, false);
  rig.link.give({ kind: "data", n: page.n, bytes: Uint8Array.of(1) });
  assert.deepEqual([rig.link.at.isCut, rig.log.at(-1)], [true, { event: "lost", why: "strays" }]);
  // The same when the relay never says that it has closed one.
  const other = createRig();
  const silent = other.enter();
  other.owners[0]!.line.cut();
  for (let i = 0; i <= linkBounds.strays; i++) other.link.give({ kind: "data", n: silent.n, bytes: Uint8Array.of(1) });
  assert.equal(other.link.at.isCut, true);
});

test("one digest has 4 unfinished handshakes, 8 connections at once and one more a second, and takes nothing from another", () => {
  const rig = createRig();
  const [phone, laptop] = rig.people;
  const four = [1, 2, 3, 4].map(() => rig.open(phone));
  assert.deepEqual(four.map(page => page.over), [false, false, false, false]);
  assert.equal(rig.open(phone).over, true);
  assert.equal(rig.open(laptop).over, false);
  // A finished one is no longer unfinished. The fifth took nothing from the eight.
  for (const page of four) { page.first(); page.third(); }
  const more = [5, 6, 7, 8].map(() => rig.open(phone));
  assert.deepEqual(more.map(page => page.over), [false, false, false, false]);
  for (const page of more) page.gone();
  assert.equal(rig.open(phone).over, true, "the ninth at once");
  rig.time.pass(second - 1);
  assert.equal(rig.open(phone).over, true);
  rig.time.pass(1);
  assert.equal(rig.open(phone).over, false);
  assert.equal(rig.open(phone).over, true);
  // Never more than eight, however long nothing came.
  four[0]!.gone();
  rig.link.give({ kind: "beat" });
  rig.time.pass(9 * second);
  rig.link.give({ kind: "beat" });
  rig.time.pass(50 * second);
  let let_in = 0;
  for (let i = 0; i < 12; i++) {
    const page = rig.open(phone);
    if (!page.over) { let_in++; page.gone(); }
  }
  assert.equal(let_in, 8);
  assert.equal(rig.open(laptop).over, false);
  // A clock that goes back and forth earns nothing.
  const at = rig.time.clocks.steady();
  rig.time.set([rig.time.clocks.wall(), at - 5 * second]);
  assert.equal(rig.open(phone).over, true);
  rig.time.set([rig.time.clocks.wall(), at]);
  assert.equal(rig.open(phone).over, true);
  // One that this side has closed is not unfinished, also before the relay says so.
  const next = createRig();
  for (let i = 0; i < 4; i++) {
    const page = next.open(next.people[0]);
    page.first();
    next.link.give({ kind: "data", n: page.n, bytes: Uint8Array.of(1) });
    assert.equal(page.over, true);
  }
  assert.equal(next.open(next.people[0]).over, false);
});

test("a handshake that is not finished ends after 10 seconds, and so do all of them", () => {
  const rig = createRig();
  const pages = [rig.open(), rig.open(), rig.open(rig.people[1])];
  pages[1]!.first();
  rig.time.pass(10 * second);
  assert.deepEqual(pages.map(page => page.over), [false, false, false]);
  rig.time.pass(1);
  assert.deepEqual(pages.map(page => page.over), [true, true, true]);
});

test("the first bad frame ends that browser alone, and swapped numbers end both", () => {
  const rig = createRig();
  const [phone, laptop] = [rig.enter(rig.people[0]), rig.enter(rig.people[1])];
  const third = rig.open(rig.people[1]);
  third.first();
  rig.link.give({ kind: "data", n: phone.n, bytes: new Uint8Array(40) });
  assert.deepEqual([phone.over, laptop.over, rig.owners.map(it => it.closes)], [true, false, [1, 0]]);
  const again = rig.enter(rig.people[0]);
  again.read();
  laptop.read();
  const real = rig.link.give;
  // What one says arrives under the number of the other.
  rig.link.give = item => real("n" in item ? { ...item, n: item.n === again.n ? laptop.n : again.n } : item);
  again.report();
  laptop.report();
  assert.deepEqual([again.over, laptop.over], [true, true]);
  assert.equal(rig.link.at.isCut, false);
});

test("a megabyte of messages of the link itself is the most that waits", () => {
  const rig = createRig({ held: true });
  const stranger = person("stranger");
  const fits = () => rig.link.waiting + 7 + relayLimits.messageCost <= linkBounds.controlBytes;
  while (fits()) {
    // Slowly enough for the bound of opens. One message leaves now and then.
    for (let i = 0; i < 200 && fits(); i++) rig.open(stranger);
    if (!fits()) break;
    rig.link.drain(1);
    rig.time.set([rig.time.clocks.wall(), rig.time.clocks.steady() + linkBounds.withinMs]);
    rig.link.give({ kind: "beat" });
  }
  assert.equal(rig.link.at.isCut, false);
  assert.ok(rig.link.waiting > linkBounds.controlBytes - 135);
  rig.open(stranger);
  assert.deepEqual([rig.link.at.isCut, rig.log.at(-1)], [true, { event: "lost", why: "control" }]);
});

test("at most 256 KiB lie in the socket, and the next frame leaves when one has gone", () => {
  const rig = createRig();
  // Both have reported the welcome, so that the window has room for four full frames.
  for (const page of [rig.enter(), rig.enter(rig.people[1])]) page.report();
  rig.link.at.held = true;
  const before = rig.link.sent.length;
  for (const it of rig.owners) it.line.send("x".repeat(sizes.messageBytes));
  assert.equal(rig.link.sent.length - before, 3, "a fourth full one would be more");
  assert.ok(rig.link.waiting <= linkBounds.socketBytes && rig.link.waiting + 65_540 + relayLimits.messageCost > linkBounds.socketBytes);
  rig.link.drain(1);
  assert.equal(rig.link.sent.length - before, 4);
  // The fourth fills the window of the first, and the second goes on alone.
  rig.link.drain(2);
  assert.deepEqual(rig.link.sent.slice(before).map(item => "n" in item && item.n), [1, 1, 1, 1, 2, 2]);
});

test("while the relay has not closed after a stop, nothing more is sent to it", async () => {
  const rig = createRig();
  rig.time.pass(beatMs - second);
  const stopped = rig.remote.stop();
  await new Promise(done => setImmediate(done));
  assert.equal(rig.link.at.finished, true);
  const sent = rig.link.sent.length;
  rig.open();
  rig.time.pass(second);
  assert.deepEqual([rig.link.sent.length, rig.link.at.isCut], [sent, false]);
  rig.link.closed(1000);
  await stopped;
  assert.ok(!rig.log.some(item => item.event === "lost"));
});

test("after a stop nothing connects, and a try that was on its way is given up", async () => {
  const rig = createRig({ connect: false });
  rig.remote.start();
  await rig.remote.stop();
  assert.deepEqual([rig.relay.tries[0]!.gaveUp, rig.time.pending, rig.remote.state], [true, 0, "off"]);
  rig.relay.refuse(null);
  const late = rig.relay.accept();
  assert.deepEqual([late.at.isCut, late.sent, rig.time.pending], [true, [], 0]);
  rig.remote.start();
  assert.equal(rig.relay.tries.length, 1);
  // One that waits for its next try.
  const other = createRig({ connect: false });
  other.remote.start();
  other.relay.refuse(503);
  assert.equal(other.time.pending, 1);
  await other.remote.stop();
  assert.equal(other.time.pending, 0);
  // One that was never started.
  const idle = createRig({ connect: false });
  await idle.remote.stop();
  idle.remote.start();
  assert.deepEqual([idle.relay.tries.length, idle.time.pending], [0, 0]);
});
