// #48, step 3. The claim at the real core of the relay: the vectors, what is remembered,
// who holds the room, and which offered names make a request what. No network.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { afterEach, test } from "node:test";
import { challengeMs, subprotocols } from "../dashboard/src/live/contracts/channel.js";
import { closeCodes, encode, relayLimits as limits, replacedBy } from "../relay/src/wire.js";
import {
  bytesOf, claimOf, createRig, createTime, entry, faults, made, offer, pageOrigin, roomKey, statusOf, TestSocket, type Rig, type RoomKey
} from "./ar11-relay-kit.js";

type Vectors = {
  relayName: string; relayMac: string; roomSeed: string; workspaceShown: string; knock: string; browserOffers: string[];
  relay: { name: string; events: { at: [number, number]; do: "ask" | "claim" | "restart"; mac?: string; random?: string; headers?: string[];
    then: { challenge?: string; check?: string | null; status?: number } }[] }[];
  claims: { name: string; check: string | null; status: number; holder: string | null; now: number; used: boolean; headers: string[] }[];
};
const file = JSON.parse(readFileSync("tests/ar11-vectors/claim.json", "utf8")) as Vectors;
const hex = (text: string) => Buffer.from(text, "hex");
afterEach(() => assert.deepEqual(faults.splice(0), []));
const second = made("second process").subarray(0, 16);
const first = made("process").subarray(0, 16);

// 101 stands for a place, as in the file.
const outcome = ({ answer, socket }: ReturnType<Rig["upgrade"]>) => {
  assert.equal(answer === null, socket !== null);
  return answer?.status ?? 101;
};

test("the claims of the vectors get the statuses of the vectors at the real core", () => {
  assert.equal(file.claims.length, 29);
  for (const claim of file.claims) {
    const key = roomKey(hex(file.roomSeed));
    assert.equal(key.workspace, file.workspaceShown);
    const rig = createRig({ keys: [key], name: file.relayName, random: size => size === 32 ? hex(file.relayMac) : made(`${claim.name} ${size}`).subarray(0, size) });
    rig.time.jump(claim.now);
    if (claim.used) {
      // Used by the same key before, so that only the list can know it.
      const given = Buffer.from(claim.headers[0]!, "base64url").subarray(32, 88);
      assert.equal(outcome(rig.upgrade([subprotocols.room], [claimOf(key, given)])), 101, claim.name);
    }
    if (claim.holder) rig.service({ process: hex(claim.holder), takeover: 1 });
    const holder = rig.sockets.at(-1);
    const remembered = rig.core.counts().rememberedChallenges;
    const result = rig.upgrade([subprotocols.room], claim.headers);
    assert.equal(outcome(result), claim.status, claim.name);
    assert.deepEqual(result.answer?.headers ?? {}, claim.status === 401 ? { "WWW-Authenticate": "AgentRelay-Claim" } : {}, claim.name);
    // Only what passed C0 to C5 is remembered, with the answer 409 too.
    assert.equal(rig.core.counts().rememberedChallenges, remembered + (claim.check === null ? 1 : 0), claim.name);
    if (holder) assert.equal(holder.over, claim.status === 101, claim.name);
  }
});

test("the sequences of the vectors hold at the real core, with a wall clock that is moved", t => {
  assert.deepEqual(file.relay.map(({ events }) => events.length), [8, 4, 6, 5]);
  let wall = 0;
  t.mock.method(Date, "now", () => wall);
  for (const { name, events } of file.relay) {
    let rig: Rig | null = null;
    let draw = "";
    events.forEach((event, i) => {
      const title = `${name}, event ${i + 1}`;
      wall = event.at[0];
      if (event.do === "restart") {
        const mac = hex(event.mac!);
        rig = createRig({ keys: [roomKey(hex(file.roomSeed))], name: file.relayName, time: createTime(), random: size => size === 32 ? mac : hex(draw) });
        return;
      }
      // Timers run too, so that the list is cleared as in a real relay.
      rig!.time.advance(event.at[1] - rig!.time.now());
      if (event.do === "ask") {
        draw = event.random!;
        assert.equal(Buffer.from(rig!.core.challenge()!).toString("hex"), event.then.challenge, title);
      } else assert.equal(outcome(rig!.upgrade([subprotocols.room], event.headers!)), event.then.status, title);
    });
  }
});

test("a restart draws a new key, so a challenge from before it is worth nothing", () => {
  const time = createTime();
  const before = createRig({ time });
  const old = claimOf(before.key, before.core.challenge()!);
  let draws = 100;
  const after = createRig({ time, random: size => bytesOf(size, ++draws) });
  assert.equal(outcome(after.upgrade([subprotocols.room], [old])), 401);
  assert.equal(outcome(before.upgrade([subprotocols.room], [old])), 101);
});

test("the end of a challenge counts from the start of the relay in whole milliseconds, and it is over at its end", () => {
  for (const [late, status] of [[challengeMs - 0.5, 101], [challengeMs, 401]] as const) {
    const rig = createRig();
    rig.time.jump(1_000);
    const challenge = rig.core.challenge()!;
    assert.equal(Buffer.from(challenge).readBigUInt64BE(16), 31_000n);
    const claim = claimOf(rig.key, challenge);
    rig.time.jump(1_000 + late);
    assert.equal(outcome(rig.upgrade([subprotocols.room], [claim])), status);
  }
  // Fractions are cut from the end, so no challenge lives longer than it should.
  const rig = createRig();
  rig.time.jump(0.75);
  assert.equal(Buffer.from(rig.core.challenge()!).readBigUInt64BE(16), 30_000n);
});

test("a clock that gives no number gives no challenge and lets nobody in", () => {
  let broken = false;
  const time = createTime();
  const rig = createRig({ time, steady: () => broken ? NaN : time.steady() });
  const claim = claimOf(rig.key, rig.core.challenge()!);
  const service = rig.service();
  const knock = made("knock");
  service.knocks(entry(knock));
  broken = true;
  assert.equal(rig.core.challenge(), null);
  assert.equal(outcome(rig.upgrade([subprotocols.room], [claim])), 401);
  assert.equal(statusOf(rig.browser(knock).answer), 503);
  service.say({ kind: "beat" });
  assert.equal(service.socket.closedWith?.code, closeCodes.silent);
  broken = false;
  assert.equal(outcome(rig.upgrade([subprotocols.room], [claim])), 101);
});

const broken: [string, () => unknown][] = [["NaN", () => NaN], ["Infinity", () => Infinity], ["-Infinity", () => -Infinity], ["nothing", () => undefined],
  ["a text", () => "5"], ["a big number", () => 5n], ["an error", () => { throw new Error("no clock"); }]];

test("a relay does not start with a steady clock that gives no number", () => {
  for (const [name, steady] of broken) assert.throws(() => createRig({ steady: steady as () => number }), /steady clock/, name);
  assert.equal(createRig({ steady: () => Number.MAX_VALUE }).core.challenge() !== null, true);
});

test("a steady clock that fails for a moment forgets no challenge and switches no timer off", () => {
  for (const [name, fails] of broken) {
    // The timer that forgets runs while the clock gives nothing.
    const time = createTime();
    const forget: (() => void)[] = [];
    let failing = false;
    let once = -1;
    const steady = () => (failing || once-- === 0 ? fails() : time.steady()) as number;
    const rig = createRig({ time, steady, timers: { set: (run, ms) => { if (ms === challengeMs) forget.push(run); return time.timers.set(run, ms); }, clear: time.timers.clear } });
    const claim = claimOf(rig.key, rig.core.challenge()!, { takeover: 1 });
    assert.equal(outcome(rig.upgrade([subprotocols.room], [claim])), 101, name);
    failing = true;
    forget[0]!();
    failing = false;
    assert.equal(outcome(rig.upgrade([subprotocols.room], [claim])), 401, name);
    assert.equal(rig.core.counts().rememberedChallenges, 1, name);
    assert.equal(forget.length, 2, `${name}: it is tried again`);

    // Each single reading of the clock fails once, in a claim, a message and a timer. The link
    // ends then or later, and never stays for good.
    for (let reading = 0; reading < 6; reading++) {
      const next = createRig({ time: createTime(), steady: () => (once-- === 0 ? fails() : 5) as number });
      const header = claimOf(next.key, next.core.challenge()!);
      once = reading;
      const { socket } = next.upgrade([subprotocols.room], [header]);
      if (socket) socket.receiver.message(encode({ kind: "beat" }), true);
      once = -1;
      assert.equal(next.time.pending() > 0 || socket === null || socket.over, true, `${name}, ${reading}`);
      if (socket && !socket.over) assert.equal(next.core.counts().rooms, 1);
    }
    const last = createTime();
    let at = -1;
    const linked = createRig({ time: last, steady: () => (at-- === 0 ? fails() : last.steady()) as number });
    const service = linked.service();
    at = 1;
    service.say({ kind: "beat" });
    at = -1;
    last.advance(limits.silenceMs);
    assert.equal(service.socket.over, true, name);
  }
});

test("a steady clock that falls back all the same lengthens no challenge", () => {
  const rig = createRig();
  rig.time.jump(40_000);
  const claim = claimOf(rig.key, rig.core.challenge()!);
  rig.time.jump(70_000);
  assert.equal(outcome(rig.upgrade([subprotocols.room], [claim])), 401);
  rig.time.jump(50_000);
  assert.equal(outcome(rig.upgrade([subprotocols.room], [claim])), 401);
});

test("a source of random bytes that gives too few stops the relay instead of a weak challenge", () => {
  assert.throws(() => createRig({ random: () => new Uint8Array(8) }), /random bytes/);
  const rig = createRig({ random: size => new Uint8Array(size === 32 ? 32 : size - 1) });
  assert.throws(() => rig.core.challenge(), /random bytes/);
});

test("the same claim twice at once gives one place, also from inside the answer to the first", () => {
  const rig = createRig();
  const claim = claimOf(rig.key, rig.core.challenge()!, { takeover: 1 });
  const both = [rig.upgrade([subprotocols.room], [claim]), rig.upgrade([subprotocols.room], [claim])];
  assert.deepEqual(both.map(outcome), [101, 401]);
  assert.equal(rig.sockets.length, 1);
  assert.equal(rig.sockets[0]!.over, false);

  // The second one comes while the first is being answered. No order can be closer.
  const other = createRig();
  const again = claimOf(other.key, other.core.challenge()!, { takeover: 1 });
  let inner: number | null = null;
  const answer = other.core.upgrade({ protocols: [subprotocols.room], claims: [again], origins: [], accept: () => {
    // Nothing is decided in the middle of another decision.
    inner = statusOf(other.core.upgrade({ protocols: [subprotocols.room], claims: [again], origins: [], accept: () => assert.fail("a second place") }));
    return null;
  } });
  assert.equal(answer, null);
  assert.equal(inner, 503);
  assert.equal(outcome(other.upgrade([subprotocols.room], [again])), 401);

  // The same with another process, which has no takeover either. The first one has the room.
  const third = createRig();
  const [one, two] = [first, second].map(process => claimOf(third.key, third.core.challenge()!, { process }));
  let socket: TestSocket | null = null;
  assert.equal(third.core.upgrade({ protocols: [subprotocols.room], claims: [one!], origins: [], accept: (protocol, receiver) => {
    inner = outcome(third.upgrade([subprotocols.room], [two!]));
    return socket = new TestSocket(protocol, receiver);
  } }), null);
  assert.equal(inner, 503);
  assert.equal(socket!.over, false);
  assert.equal(outcome(third.upgrade([subprotocols.room], [two!])), 409);
});

test("only claims that passed every check are remembered, and the list is empty after 30 seconds", () => {
  const rig = createRig();
  const remembered = () => rig.core.counts().rememberedChallenges;
  const { key, upgrade } = rig;
  const ask = () => rig.core.challenge()!;
  const wrongMac = Buffer.from(ask());
  wrongMac[55]! ^= 1;
  const good = () => claimOf(key, ask());
  for (const [header, status] of [
    [`${good()}=`, 403], [claimOf(roomKey("elsewhere"), ask()), 403], [claimOf(key, wrongMac), 401],
    [claimOf(key, ask(), { name: "agents.example.org" }), 403], [claimOf(key, ask(), { signer: roomKey("elsewhere") }), 403]
  ] as const) {
    assert.equal(outcome(upgrade([subprotocols.room], [header])), status);
    assert.equal(remembered(), 0);
  }
  const late = good();
  rig.time.advance(challengeMs);
  assert.equal(outcome(upgrade([subprotocols.room], [late])), 401);
  assert.equal(remembered(), 0);

  rig.service({ process: first });
  assert.equal(remembered(), 1);
  rig.time.advance(10_000);
  assert.equal(outcome(rig.claim({ process: second })), 409);
  assert.equal(remembered(), 2);
  rig.time.advance(19_999);
  assert.equal(remembered(), 2);
  rig.time.advance(1);
  assert.equal(remembered(), 1);
  rig.time.advance(10_000);
  assert.equal(remembered(), 0);
});

test("a used challenge is not forgotten by a timer that runs early", () => {
  const time = createTime();
  const early: (() => void)[] = [];
  const rig = createRig({ time, timers: { set: (run, ms) => { if (ms === challengeMs) early.push(run); return time.timers.set(run, ms); }, clear: time.timers.clear } });
  const claim = claimOf(rig.key, rig.core.challenge()!);
  assert.equal(outcome(rig.upgrade([subprotocols.room], [claim])), 101);
  assert.equal(early.length, 1);
  time.jump(challengeMs - 1);
  early[0]!();
  assert.equal(outcome(rig.upgrade([subprotocols.room], [claim])), 401);
  assert.equal(rig.core.counts().rememberedChallenges, 1);
});

test("the room goes to a new process only with takeover or when it is empty, and to the same process always", () => {
  const rig = createRig();
  const service = rig.service({ process: first });
  assert.equal(outcome(rig.claim({ process: second })), 409);
  assert.equal(service.socket.over, false);
  rig.time.advance(59_999);
  service.say({ kind: "beat" });
  rig.time.advance(1);
  assert.deepEqual(rig.log.at(-1), { event: "refused", kind: "roomHeld", times: 1 });

  const newer = rig.service({ process: second, takeover: 1 });
  assert.equal(service.socket.closedWith?.code, closeCodes.replaced);
  assert.deepEqual(Buffer.from(replacedBy(service.socket.closedWith!.reason!)!), second);
  assert.equal(newer.socket.over, false);

  // Its own older connection, which the relay has not noticed as dead.
  const own = rig.service({ process: second });
  assert.equal(newer.socket.closedWith?.code, closeCodes.replaced);
  assert.deepEqual(Buffer.from(replacedBy(newer.socket.closedWith!.reason!)!), second);

  own.socket.gone();
  assert.equal(rig.core.counts().rooms, 0);
  rig.service({ process: first });
  assert.deepEqual(rig.log.filter(item => item.event.startsWith("room")), [
    { event: "roomTaken" }, { event: "roomLost", by: "replaced" }, { event: "roomTaken" }, { event: "roomLost", by: "replaced" },
    { event: "roomTaken" }, { event: "roomLost", by: "closed" }, { event: "roomTaken" }
  ]);
});

test("the present holder stays when a claim with takeover fails or its socket closes before it has the place", () => {
  const rig = createRig();
  const service = rig.service({ process: first });
  const knock = made("knock");
  service.knocks(entry(knock));
  const { socket } = rig.enter(service, knock);
  const untouched = (what: string) => {
    assert.equal(service.socket.over, false, what);
    assert.equal(socket.over, false, what);
    socket.receiver.message(bytesOf(30), true);
    assert.match(service.news().at(-1)!, /^data/, what);
    assert.equal(rig.core.counts().rooms, 1);
  };
  assert.equal(outcome(rig.claim({ process: second, takeover: 1, name: "agents.example.org" })), 403);
  untouched("a wrong signature");
  const used = claimOf(rig.key, rig.core.challenge()!, { process: second });
  assert.equal(outcome(rig.upgrade([subprotocols.room], [used])), 409);
  untouched("409");
  const dead = rig.claim({ process: second, takeover: 1, dead: true });
  assert.deepEqual([dead.answer, dead.socket], [null, null]);
  untouched("a socket that has closed");

  // The same with an upgrade that throws, and with one that is over before accept() returns.
  const takeover = () => ({ protocols: [subprotocols.room], claims: [claimOf(rig.key, rig.core.challenge()!, { process: second, takeover: 1 })], origins: [] });
  assert.equal(rig.core.upgrade({ ...takeover(), accept: () => { throw new Error("no"); } }), null);
  untouched("an upgrade that throws");
  assert.equal(rig.core.upgrade({ ...takeover(), accept: (protocol, receiver) => {
    const socket = new TestSocket(protocol, receiver);
    socket.gone();
    socket.gone();
    receiver.message(Uint8Array.of(4), true);
    return socket;
  } }), null);
  untouched("a socket that closes at once");
  // A first message in the same turn is heard once the place is taken.
  assert.equal(rig.core.upgrade({ ...takeover(), accept: (protocol, receiver) => {
    receiver.message(encode({ kind: "knocks", entries: [entry(made("early"))] }), true);
    return new TestSocket(protocol, receiver);
  } }), null);
  assert.equal(service.socket.closedWith?.code, closeCodes.replaced);
  assert.equal(rig.browser(made("early")).answer, null);
});

test("every mix of offered names, with and without a right claim, gives a place only as the document says", () => {
  const rig = createRig();
  const { key } = rig;
  const knock = made("knock");
  const link = made("enrolment");
  const setUp = () => {
    const service = rig.service({ process: first, takeover: 1 });
    service.knocks(entry(knock), entry(link, "enrol"));
    service.news();
    return service;
  };
  let service = setUp();
  const { room, channel, enrol } = subprotocols;
  const shown = knock.toString("base64url");
  const invited = link.toString("base64url");
  const id = key.workspace;
  const names = [room, channel, enrol, "agentrelay.channel.2", "AGENTRELAY.ROOM.1", "", id, shown, invited];
  const offers: string[][] = [[]];
  for (const a of names) {
    offers.push([a]);
    for (const b of names) {
      offers.push([a, b]);
      for (const c of names) offers.push([a, b, c], [a, b, c, a], [a, b, c, ""]);
    }
  }
  assert.equal(offers.length, 1 + 9 + 81 + 3 * 729);
  let places = 0;
  for (const offered of offers) {
    for (const withClaim of [false, true]) {
      const title = `${offered.join(",")} ${withClaim}`;
      const claims = withClaim ? [claimOf(key, rig.core.challenge()!, { process: second, takeover: 1 })] : [];
      const remembered = rig.core.counts().rememberedChallenges;
      const result = rig.upgrade(offered.length === 0 ? [] : [offered.join(", ")], claims, [pageOrigin]);
      const is = (...right: string[]) => offered.length === right.length && right.every((name, i) => offered[i] === name);
      const asService = withClaim && is(room);
      const asBrowser = !withClaim && (is(channel, id, shown) || is(enrol, id, invited));
      assert.equal(outcome(result), asService || asBrowser ? 101 : 403, title);
      assert.equal(rig.core.counts().rememberedChallenges, remembered + (asService ? 1 : 0), title);
      if (asService || asBrowser) {
        places++;
        assert.equal(result.socket!.protocol, offered[0]);
        service = setUp();
      } else {
        assert.equal(service.socket.over, false, title);
        assert.deepEqual(service.news(), [], title);
      }
    }
  }
  assert.equal(places, 3);
});

test("names may come in several lines, and white space around them does not count", () => {
  const rig = createRig();
  const service = rig.service();
  const knock = made("knock");
  service.knocks(entry(knock));
  const [a, b, c] = offer(rig.key, knock).split(", ") as [string, string, string];
  assert.equal(outcome(rig.upgrade([a, `${b} ,\t${c} `], [], [pageOrigin])), 101);
  assert.equal(outcome(rig.upgrade([`${a}, ${b}, ${c},`], [], [pageOrigin])), 403);
  assert.equal(outcome(rig.upgrade([`${a}, ${b}, ${c}`, ""], [], [pageOrigin])), 403);
});

test("offered names of more than 512 characters are refused before anybody looks at them", () => {
  const rig = createRig();
  const service = rig.service();
  const knock = made("knock");
  service.knocks(entry(knock));
  const right = offer(rig.key, knock);
  const padded = (length: number) => right.replace(", ", `,${" ".repeat(length - right.length + 1)}`);
  assert.equal(padded(512).length, 512);
  assert.equal(outcome(rig.upgrade([padded(512)], [], [pageOrigin])), 101);
  assert.equal(outcome(rig.upgrade([padded(513)], [], [pageOrigin])), 403);
  // Two lines count together, with the comma that joins them.
  const [head, ...rest] = padded(512).split(",") as [string, ...string[]];
  assert.equal(outcome(rig.upgrade([head, rest.join(",")], [], [pageOrigin])), 101);
  assert.equal(outcome(rig.upgrade([`${head} `, rest.join(",")], [], [pageOrigin])), 403);
  // A right claim does not help either.
  for (const long of [`a${" ".repeat(16_000)}b`, " ".repeat(16_384), ",".repeat(16_384), `${subprotocols.room}${" ".repeat(16_000)}`]) {
    assert.deepEqual(rig.upgrade([long], [claimOf(rig.key, rig.core.challenge()!, { takeover: 1 })], [pageOrigin]).answer, { status: 403, headers: {} });
  }
  assert.equal(service.socket.over, false);
});

test("one room takes eight right claims at once and one more every five seconds, and the rest leaves nothing", () => {
  const keys = [roomKey("one"), roomKey("two")];
  const rig = createRig({ keys });
  const holder = rig.service({ process: first });
  for (let i = 0; i < 7; i++) assert.equal(outcome(rig.claim({ process: second })), 409);
  // What fails a check takes nothing from it, and neither does a claim that comes again.
  const again = claimOf(keys[0]!, rig.core.challenge()!, { process: second });
  const often = rig.upgrade([subprotocols.room], [again]);
  assert.deepEqual(often.answer, { status: 429, headers: {} });
  assert.equal(rig.core.counts().rememberedChallenges, 8);
  assert.equal(outcome(rig.claim({ process: second, takeover: 1 })), 429);
  assert.equal(holder.socket.over, false);
  assert.equal(outcome(rig.claim({ key: keys[1]! })), 101);
  rig.time.advance(4_999);
  assert.equal(outcome(rig.claim({ process: second })), 429);
  rig.time.advance(1);
  for (let i = 0; i < 20; i++) assert.equal(outcome(rig.claim({ process: second, name: "agents.example.org" })), 403);
  assert.equal(outcome(rig.upgrade([subprotocols.room], [again])), 409);
  for (let i = 0; i < 20; i++) assert.equal(outcome(rig.upgrade([subprotocols.room], [again])), 401);
  assert.equal(outcome(rig.claim({ process: second })), 429);
  rig.time.advance(5_000);
  assert.equal(outcome(rig.claim({ process: second })), 409);
  rig.time.advance(60_000);
  assert.deepEqual(rig.log.filter(entry => entry.event === "refused" && entry.kind === "claimsTooOften"),
    [{ event: "refused", kind: "claimsTooOften", times: 4 }]);
});

test("somebody with a stolen room key fills neither the list nor the log", () => {
  const rig = createRig();
  let most = 0;
  let places = 0;
  for (let second = 0; second < 600; second++) {
    for (let i = 0; i < 20; i++) places += outcome(rig.claim({ takeover: 1 })) === 101 ? 1 : 0;
    most = Math.max(most, rig.core.counts().rememberedChallenges);
    rig.time.advance(1_000);
  }
  // Eight at once and 12 a minute. In 30 seconds these are 14.
  assert.equal(places, 8 + 119);
  assert.ok(most <= 14, `${most}`);
  assert.equal(rig.log.filter(item => item.event === "roomTaken" || item.event === "roomLost").length, 2 * places - 1);
  assert.ok(rig.log.length < 2 * places + 12);
});

test("the vectors' offer of a browser gets in with the digest of the vectors", () => {
  const rig = createRig({ keys: [roomKey(hex(file.roomSeed))] });
  const service = rig.service();
  service.knocks({ digest: hex((file as unknown as { knockDigest: string }).knockDigest), purpose: "browser" });
  const { socket } = rig.upgrade([file.browserOffers.join(", ")], [], [pageOrigin]);
  assert.equal(socket?.protocol, "agentrelay.channel.1");
});

test("each reason for refusing a browser gives the same 403 for the same work, and the service hears nothing", t => {
  const keys = [roomKey("one"), roomKey("two")];
  const rig = createRig({ keys });
  const service = rig.service();
  const knock = made("knock");
  const link = made("enrolment");
  service.knocks(entry(knock), entry(link, "enrol"));
  // The product's own import follows the mock.
  const compared = t.mock.method(crypto, "timingSafeEqual");
  syncBuiltinESMExports();
  t.after(() => { compared.mock.restore(); syncBuiltinESMExports(); });
  const work = (run: () => unknown) => {
    const before = compared.mock.callCount();
    run();
    return compared.mock.callCount() - before;
  };
  const refusals: [string, () => ReturnType<Rig["upgrade"]>][] = [
    ["an unknown workspace id", () => rig.browser(knock, { key: roomKey("three") })],
    ["no service", () => rig.browser(knock, { key: keys[1]! })],
    ["an unknown knock", () => rig.browser(made("other"))],
    ["the knock of an enrolment", () => rig.browser(link)],
    ["an enrolment with the knock of a browser", () => rig.browser(knock, { purpose: "enrol" })],
    ["a wrong origin", () => rig.browser(knock, { origins: ["https://agents.example.org"] })],
    ["the origin with a slash", () => rig.browser(knock, { origins: [`${pageOrigin}/`] })],
    ["no origin", () => rig.browser(knock, { origins: [] })],
    ["two origins", () => rig.browser(knock, { origins: [pageOrigin, pageOrigin] })]
  ];
  for (const [name, run] of refusals) {
    let result: ReturnType<Rig["upgrade"]> | null = null;
    assert.equal(work(() => { result = run(); }), 64, name);
    assert.deepEqual(result!.answer, { status: 403, headers: {} }, name);
  }
  // Another number or form of the names. The sender knows that himself.
  const shown = knock.toString("base64url");
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const respelled = shown.slice(0, -1) + letters[(letters.indexOf(shown.at(-1)!) + 1) % 64];
  assert.notEqual(respelled, shown);
  assert.deepEqual(Buffer.from(respelled, "base64url"), knock);
  for (const names of [[], [keys[0]!.workspace], [keys[0]!.workspace, shown, ""], [keys[0]!.workspace, `${shown}=`], [keys[0]!.workspace, shown.slice(1)],
    [keys[0]!.workspace, respelled], [shown, keys[0]!.workspace], [`${keys[0]!.workspace}=`, shown]]) {
    assert.deepEqual(rig.upgrade([[subprotocols.channel, ...names].join(", ")], [], [pageOrigin]).answer, { status: 403, headers: {} });
  }
  assert.deepEqual(service.heard(), []);
  assert.equal(work(() => assert.equal(rig.browser(knock).answer, null)), 64);
  assert.deepEqual(service.news(), ["open 1"]);
  // The HMAC of a challenge is compared the same way.
  assert.equal(work(() => rig.claim()), 1);
});

test("without the room key nobody gets the place, whatever he repeats", () => {
  const rig = createRig();
  const stranger = roomKey("stranger");
  const posing = (challenge: Uint8Array): string => claimOf(rig.key as RoomKey, challenge, { signer: stranger, takeover: 1 });
  const service = rig.service();
  for (let i = 0; i < 200; i++) {
    assert.equal(outcome(rig.upgrade([subprotocols.room], [posing(rig.core.challenge()!)])), 403);
    assert.equal(outcome(rig.upgrade([subprotocols.room], [claimOf(stranger, rig.core.challenge()!, { takeover: 1 })])), 403);
    assert.equal(outcome(rig.upgrade([subprotocols.room], [posing(Buffer.concat([made(`${i}`), made(`${i} more`)]).subarray(0, 56))])), 401);
  }
  assert.equal(service.socket.over, false);
  assert.equal(rig.core.counts().rememberedChallenges, 1);
});
