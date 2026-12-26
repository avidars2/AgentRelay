// #48, step 1. The protocol of docs/ar11/channel.md: its numbers against the shared
// values, and its test vectors against node:crypto. The files come from
// tests/ar11-vectors/generate.py. Nothing here is product code and nothing starts
// Python. The rules are written out a second time, from the document.
import assert from "node:assert/strict";
import {
  createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman,
  hkdfSync, sign, verify
} from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as channel from "../dashboard/src/live/contracts/channel.js";
import { limits } from "../dashboard/src/live/contracts/wire.js";
import { requestFrameSize } from "../src/dashboard/host/channels.js";

const { ageMs, kinds, labels, largeAgeMs, lastFrame, pauseMs, sizes } = channel;
const read = <T>(name: string) => JSON.parse(readFileSync(`tests/ar11-vectors/${name}.json`, "utf8")) as T;
const hex = (text: string) => Buffer.from(text, "hex");
const sha256 = (...data: Buffer[]) => createHash("sha256").update(Buffer.concat(data)).digest();
const nothing = Buffer.alloc(0);

// The first failed check, by the number in the document.
class Failed extends Error {
  constructor(readonly check: string | number, readonly by = "") { super(`check ${check} ${by}`); }
}
const failure = (run: () => unknown) => refusal(run)?.check ?? null;
const refusal = (run: () => unknown) => {
  try { run(); } catch (error) {
    if (error instanceof Failed) return error;
    throw error;
  }
  return null;
};

test("the document, the shared values and the frames of #47 name the same numbers", () => {
  const text = readFileSync("docs/ar11/channel.md", "utf8");
  const rows = new Map([...text.matchAll(/^\| `(\w+)` \| ([\d,]+) \|/gm)].map(row => [row[1], Number(row[2]!.replaceAll(",", ""))]));
  const { channelVersion, handshakeMs, rememberedKeys, tagBytes, headerBytes, beatMs, reportMs, challengeMs, challengeWaitMs } = channel;
  assert.deepEqual(Object.fromEntries(rows), { channelVersion, handshakeMs, rememberedKeys, tagBytes, headerBytes,
    ...sizes, reportMs, lastFrame, beatMs, ageMs, largeAgeMs, pauseMs, challengeMs, challengeWaitMs });
  assert.ok(text.includes(`GET ${channel.challengePath} HTTP/1.1`));
  const fields = (heading: string) => [...text.split(heading)[1]!.split("\n\n")[1]!.matchAll(/^\| (\d+) \| (\d+) \| `(\w+)`/gm)]
    .map(row => [Number(row[1]), row[3], Number(row[2])]);
  const placed = (table: Record<string, number>) => {
    let offset = 0;
    return Object.entries(table).map(([name, size]) => [(offset += size) - size, name, size]);
  };
  assert.deepEqual(fields("**The fields of a claim.**"), placed(channel.claimSizes));
  assert.deepEqual(fields("**The challenge.**"), placed(channel.challengeSizes));
  for (const [name, label] of Object.entries(labels)) assert.ok(text.includes(`| \`${name}\` | \`${label}\` | ${label.length} |`), name);
  for (const [name, kind] of Object.entries(kinds)) assert.ok(text.includes(`| ${kind} | \`${name}\` |`), name);
  assert.ok(text.includes(`exactly ${channel.handshakeSizes.slice(0, 2).join(", ")} or ${channel.handshakeSizes[2]}`));
  const reasons = channel.byeReasons.map(reason => `\`${reason}\``);
  const flowing = text.replaceAll("\n", " ");
  assert.ok(flowing.includes(`\`bye\` are ${reasons.slice(0, -1).join(", ")} and ${reasons.at(-1)}.`));
  const waiting = [...text.matchAll(/^\| Its first view, with a session \| (.+?) \|/gm)].flatMap(row => row[1]!.split(", "));
  assert.deepEqual(waiting, channel.beforeFirstView.map(kind => `\`${kind}\``));
  const later = [...text.matchAll(/^\| `\{"type":"(\w+)".*` \| Browser \| After its first view \|$/gm)].map(row => row[1]);
  assert.deepEqual(later, [...channel.afterFirstView]);
  for (const name of [channel.noiseName, channel.enrolNoiseName, channel.claimHeader, channel.beatText, ...Object.values(channel.subprotocols)]) assert.ok(text.includes(`\`${name}\``), name);
  assert.ok(flowing.includes(`Eight may come at once, and one more for every ${channel.earlyBeats.everyMs.toLocaleString("en")} ms`));
  assert.equal(channel.earlyBeats.atOnce, 8);
  assert.ok(flowing.includes(`a body of at most ${channel.earlyTexts.bodyBytes.toLocaleString("en")} bytes. A browser may send at most ${channel.earlyTexts.most} texts`));

  // What the numbers follow from.
  const around = channel.headerBytes + channel.tagBytes;
  assert.equal(sizes.smallestFrame, around);
  assert.equal(sizes.serviceFrame, sizes.partBytes + around);
  assert.equal(sizes.serviceFrame, 65_535, "the largest message of Noise");
  assert.equal(sizes.browserFrame, sizes.requestBytes + around);
  assert.equal(sizes.reportBytes, 2 * sizes.serviceFrame);
  assert.equal(Math.floor(sizes.windowBytes / sizes.serviceFrame), 4);
  assert.equal(sizes.unopenedBytes, 9 * sizes.windowBytes);
  assert.equal(Math.ceil(sizes.messageBytes / sizes.partBytes), 17);
  assert.equal(sizes.messageBytes - 16 * sizes.partBytes, 352);
  // A full frame is 4,095 blocks of text and one for the tag. The key needs one more.
  assert.ok((lastFrame * (Math.ceil((sizes.partBytes + channel.headerBytes) / 16) + 1)) + 1 <= 2 ** 32);
  assert.equal(channel.beatText.length + around, 36);
  assert.equal(sizes.messageBytes, limits.frameBytes);
  assert.equal(sizes.requestBytes, requestFrameSize);
});

// --- Noise with node:crypto, each end with what it knows and no more ---

const privateKey = (kind: "6e" | "70", raw: Buffer) => createPrivateKey({
  key: Buffer.concat([hex(`302e020100300506032b65${kind}04220420`), raw]), format: "der", type: "pkcs8" });
const publicKey = (kind: "6e" | "70", raw: Buffer) => createPublicKey({
  key: Buffer.concat([hex(`302a300506032b65${kind}032100`), raw]), format: "der", type: "spki" });
const publicOf = (kind: "6e" | "70", raw: Buffer) =>
  Buffer.from(createPublicKey(privateKey(kind, raw)).export({ format: "der", type: "spki" }).subarray(-32));
const nonce = (counter: number) => {
  const out = Buffer.alloc(12);
  out.writeBigUInt64BE(BigInt(counter), 4);
  return out;
};
function seal(key: Buffer, counter: number, extra: Buffer, plain: Buffer) {
  const cipher = createCipheriv("aes-256-gcm", key, nonce(counter)).setAAD(extra);
  return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}
function open(key: Buffer, counter: number, extra: Buffer, sealed: Buffer, check: string | number) {
  const cipher = createDecipheriv("aes-256-gcm", key, nonce(counter), { authTagLength: 16 }).setAAD(extra);
  cipher.setAuthTag(sealed.subarray(-16));
  const plain = cipher.update(sealed.subarray(0, -16));
  try { cipher.final(); } catch { throw new Failed(check); }
  return plain;
}
const pair = (salt: Buffer, input: Buffer) => {
  const both = Buffer.from(hkdfSync("sha256", input, salt, nothing, 64));
  return [both.subarray(0, 32), both.subarray(32)] as const;
};

type Own = { fixed: Buffer; ephemeral: Buffer };
class End {
  h = Buffer.alloc(32);
  ck: Buffer;
  k = nothing;
  n = 0;
  peer = nothing;
  // Takes a result of zeros, as an end that forgot check H2 would.
  careless = false;
  // With a shared key it is the handshake of an enrolment.
  constructor(prologue: Buffer, readonly own: Own, readonly service: Buffer, readonly shared: Buffer | null = null) {
    this.h.write(shared ? channel.enrolNoiseName : channel.noiseName, "latin1");
    this.ck = this.h;
    this.mix(prologue);
    this.mix(service);
  }
  mix(data: Buffer) { this.h = sha256(this.h, data); }
  agree(mine: Buffer, theirs: Buffer) {
    let shared: Buffer;
    try { shared = diffieHellman({ privateKey: privateKey("6e", mine), publicKey: publicKey("6e", theirs) }); } catch {
      if (!this.careless) throw new Failed("H2");
      shared = Buffer.alloc(32);
    }
    [this.ck, this.k] = pair(this.ck, shared);
    this.n = 0;
  }
  ephemeral(shown: Buffer) {
    this.mix(shown);
    if (!this.shared) return;
    [this.ck, this.k] = pair(this.ck, shown);
    this.n = 0;
  }
  // HKDF with three outputs, step by step.
  takeShared() {
    if (!this.shared) return;
    const mac = (key: Buffer, ...data: Buffer[]) => createHmac("sha256", key).update(Buffer.concat(data)).digest();
    const t = mac(this.ck, this.shared);
    this.ck = mac(t, Buffer.from([1]));
    const extra = mac(t, this.ck, Buffer.from([2]));
    this.k = mac(t, extra, Buffer.from([3]));
    this.mix(extra);
    this.n = 0;
  }
  seal(plain: Buffer) {
    const out = seal(this.k, this.n++, this.h, plain);
    this.mix(out);
    return out;
  }
  open(sealed: Buffer) {
    const out = open(this.k, this.n++, this.h, sealed, "H3");
    this.mix(sealed);
    return out;
  }
  // Messages 1 and 2: a fresh key, an agreement, a payload. with is the key of the other side.
  write(payload: Buffer, other: Buffer) {
    const mine = publicOf("6e", this.own.ephemeral);
    this.ephemeral(mine);
    this.agree(this.own.ephemeral, other);
    return Buffer.concat([mine, this.seal(payload)]);
  }
  read(message: Buffer, mine: Buffer) {
    this.peer = Buffer.from(message.subarray(0, 32));
    this.ephemeral(this.peer);
    this.agree(mine, this.peer);
    return this.open(message.subarray(32));
  }
  writeLast(payload: Buffer) {
    const name = this.seal(publicOf("6e", this.own.fixed));
    this.agree(this.own.fixed, this.peer);
    this.takeShared();
    return Buffer.concat([name, this.seal(payload)]);
  }
  readLast(message: Buffer) {
    const who = this.open(message.subarray(0, 48));
    this.agree(this.own.ephemeral, who);
    this.takeShared();
    return { who, payload: this.open(message.subarray(48)) };
  }
}

test("node:crypto gives the published vectors of cacophony and snow, also that of an enrolment", () => {
  type Published = { vectors: ({ source: string; protocol_name: string; handshake_hash?: string;
    init_psks?: string[]; resp_psks?: string[]; messages: { payload: string; ciphertext: string }[] } & Record<string, unknown>)[] };
  const { vectors } = read<Published>("published");
  assert.deepEqual(vectors.map(vector => vector.source), ["cacophony", "snow"]);
  const { vectors: enrolments } = read<Published>("published-enrol");
  assert.deepEqual(enrolments.map(vector => vector.source), ["cacophony"]);
  for (const v of [...vectors, ...enrolments]) {
    const enrolment = v === enrolments[0];
    assert.equal(v.protocol_name, enrolment ? channel.enrolNoiseName : channel.noiseName);
    assert.deepEqual([v.init_psks?.length, v.init_psks], [enrolment ? 1 : undefined, v.resp_psks]);
    const shared = enrolment ? hex(v.init_psks![0]!) : null;
    const at = (name: string) => hex(v[name] as string);
    const service = publicOf("6e", at("resp_static"));
    assert.deepEqual(service, at("init_remote_static"));
    const browser = new End(at("init_prologue"), { fixed: at("init_static"), ephemeral: at("init_ephemeral") }, service, shared);
    const home = new End(at("resp_prologue"), { fixed: at("resp_static"), ephemeral: at("resp_ephemeral") }, service, shared);
    const [one, two, three, ...rest] = v.messages.map(message => ({ payload: hex(message.payload), sealed: hex(message.ciphertext) }));
    assert.deepEqual(browser.write(one!.payload, service), one!.sealed);
    assert.deepEqual(home.read(one!.sealed, home.own.fixed), one!.payload);
    assert.deepEqual(home.write(two!.payload, home.peer), two!.sealed);
    assert.deepEqual(browser.read(two!.sealed, browser.own.ephemeral), two!.payload);
    assert.deepEqual(browser.writeLast(three!.payload), three!.sealed);
    assert.deepEqual(home.readLast(three!.sealed).payload, three!.payload);
    assert.deepEqual(browser.h, home.h);
    if (v.handshake_hash) assert.equal(browser.h.toString("hex"), v.handshake_hash);
    const [toService, toBrowser] = pair(browser.ck, nothing);
    rest.forEach(({ payload, sealed }, i) =>
      assert.deepEqual(seal(i % 2 ? toService : toBrowser, Math.floor(i / 2), nothing, payload), sealed));
  }
});

type Points = { serviceStatic: string; serviceEphemeral: string; browserStatic: string; browserEphemeral: string };
type HandshakeFile = {
  note: string; pattern: string; workspace: string; prologue: string; scalars: Points; points: Points;
  messages: { number: number; from: string; bytes: string; hashAfter: string }[]; handshakeHash: string;
  transport: { toService: string; toBrowser: string };
  mustFail: { name: string; message: 1 | 2 | 3; bytes: string; check: string; serviceEphemeral?: string;
    madeWith?: { prologue?: string; serviceStatic?: string } }[];
  enrol: EnrolPart;
};
type EnrolPart = Pick<HandshakeFile, "pattern" | "prologue" | "scalars" | "points" | "messages" | "handshakeHash" | "transport"> & {
  label: string; secret: string; psk: string; knock: string; knockDigest: string;
  mustFail: (HandshakeFile["mustFail"][number] & { madeWith?: { psk?: string } })[];
};
const shake = read<HandshakeFile>("handshake");

// Both ends up to the given message, which is not read yet.
function ends(before: 1 | 2 | 3 | 4, serviceEphemeral = shake.scalars.serviceEphemeral, prologue = shake.prologue) {
  const { scalars, points } = shake;
  const service = hex(points.serviceStatic);
  const browser = new End(hex(prologue), { fixed: hex(scalars.browserStatic), ephemeral: hex(scalars.browserEphemeral) }, service);
  const home = new End(hex(prologue), { fixed: hex(scalars.serviceStatic), ephemeral: hex(serviceEphemeral) }, service);
  const sent = [browser.write(nothing, service)];
  const hashes = [browser.h];
  if (before > 1) {
    home.read(sent[0]!, home.own.fixed);
    sent.push(home.write(nothing, home.peer));
    hashes.push(home.h);
  }
  if (before > 2) {
    browser.read(sent[1]!, browser.own.ephemeral);
    sent.push(browser.writeLast(nothing));
    hashes.push(browser.h);
  }
  if (before > 3) home.readLast(sent[2]!);
  return { browser, home, sent, hashes };
}

test("the handshake has the bytes of the document", () => {
  const { points, scalars } = shake;
  for (const name of Object.keys(points) as (keyof Points)[]) assert.equal(publicOf("6e", hex(scalars[name])).toString("hex"), points[name]);
  assert.deepEqual(hex(shake.prologue), Buffer.concat([Buffer.from(`${labels.channel}\0`), hex(shake.workspace)]));
  assert.equal(hex(shake.prologue).length, 53);
  const { browser, home, sent, hashes } = ends(4);
  assert.deepEqual(shake.messages.map(message => [message.from, message.bytes, message.hashAfter]),
    sent.map((bytes, i) => [i === 1 ? "service" : "browser", bytes.toString("hex"), hashes[i]!.toString("hex")]));
  assert.deepEqual(sent.map(bytes => bytes.length), [...channel.handshakeSizes]);
  for (const end of [browser, home]) {
    assert.equal(end.h.toString("hex"), shake.handshakeHash);
    assert.deepEqual(pair(end.ck, nothing).map(key => key.toString("hex")), [shake.transport.toService, shake.transport.toBrowser]);
  }
  assert.equal(shake.pattern, channel.noiseName);
});

test("a bad handshake message fails at the check that is named", () => {
  const seen = new Set<string>();
  assert.equal(shake.mustFail.length, 23);
  for (const bad of shake.mustFail) {
    const { browser, home } = ends(bad.message, bad.serviceEphemeral);
    const bytes = hex(bad.bytes);
    assert.equal(failure(() => {
      if (bytes.length !== channel.handshakeSizes[bad.message - 1]) throw new Failed("H1");
      if (bad.message === 1) home.read(bytes, home.own.fixed);
      if (bad.message === 2) browser.read(bytes, browser.own.ephemeral);
      if (bad.message === 3 && !home.readLast(bytes).who.equals(hex(shake.points.browserStatic))) throw new Failed("H4");
    }), bad.check, bad.name);
    seen.add(bad.check);
    // The message is right but for the one thing that its name says.
    if (bad.check === "H2") {
      const again = ends(bad.message, bad.serviceEphemeral);
      again.home.careless = again.browser.careless = true;
      assert.doesNotThrow(() => bad.message === 1 ? again.home.read(bytes, again.home.own.fixed)
        : bad.message === 2 ? again.browser.read(bytes, again.browser.own.ephemeral) : again.home.readLast(bytes), bad.name);
    }
    if (bad.madeWith?.prologue) {
      const { home: other } = ends(1, undefined, bad.madeWith.prologue);
      assert.doesNotThrow(() => other.read(bytes, other.own.fixed), bad.name);
    }
    if (bad.madeWith?.serviceStatic) {
      const { sent, browser: waiting } = ends(1);
      const other = new End(hex(shake.prologue), { fixed: hex(bad.madeWith.serviceStatic), ephemeral: hex(shake.scalars.serviceEphemeral) },
        hex(shake.points.serviceStatic));
      // It cannot open message 1. It takes the bytes as they came, so only its key is wrong.
      other.peer = sent[0]!.subarray(0, 32);
      other.mix(other.peer);
      other.agree(other.own.fixed, other.peer);
      other.mix(sent[0]!.subarray(32));
      assert.deepEqual(other.h, waiting.h);
      assert.deepEqual(other.write(nothing, other.peer), bytes, bad.name);
    }
  }
  assert.deepEqual([...seen].sort(), ["H1", "H2", "H3", "H4"]);
});

// Both ends of the enrolment up to the given message, which is not read yet.
function enrolEnds(before: 1 | 2 | 3 | 4, given: { prologue?: string; psk?: string; serviceStatic?: string; serviceEphemeral?: string } = {}) {
  const { scalars, points, psk, prologue } = { ...shake.enrol, ...given };
  const service = hex(points.serviceStatic);
  const browser = new End(hex(prologue), { fixed: hex(scalars.browserStatic), ephemeral: hex(scalars.browserEphemeral) }, service, hex(psk));
  const home = new End(hex(prologue), { fixed: hex(scalars.serviceStatic), ephemeral: hex(given.serviceEphemeral ?? scalars.serviceEphemeral) }, service, hex(psk));
  const sent = [browser.write(nothing, service)];
  const hashes = [browser.h];
  if (before > 1) {
    home.read(sent[0]!, home.own.fixed);
    sent.push(home.write(nothing, home.peer));
    hashes.push(home.h);
  }
  if (before > 2) {
    browser.read(sent[1]!, browser.own.ephemeral);
    sent.push(browser.writeLast(nothing));
    hashes.push(browser.h);
  }
  if (before > 3) home.readLast(sent[2]!);
  return { browser, home, sent, hashes };
}

test("the handshake of an enrolment has the bytes of the document", () => {
  const { enrol } = shake;
  assert.deepEqual([enrol.pattern, enrol.label, enrol.pattern.length], [channel.enrolNoiseName, labels.enrol, 32]);
  for (const name of Object.keys(enrol.points) as (keyof Points)[]) assert.equal(publicOf("6e", hex(enrol.scalars[name])).toString("hex"), enrol.points[name]);
  // One lasting key of the service, and nothing else that both kinds share.
  assert.deepEqual((Object.keys(enrol.points) as (keyof Points)[]).filter(name => enrol.points[name] === shake.points[name]), ["serviceStatic"]);
  const derive = (info: string) => Buffer.from(hkdfSync("sha256", hex(enrol.secret), nothing, info, 32));
  assert.deepEqual([derive("enrol psk"), derive("enrol knock"), sha256(derive("enrol knock"))].map(bytes => bytes.toString("hex")),
    [enrol.psk, enrol.knock, enrol.knockDigest]);
  const text = readFileSync("docs/ar11/channel.md", "utf8");
  for (const info of ["enrol psk", "enrol knock"]) assert.ok(text.includes(`| \`${info}\` |`), info);
  assert.deepEqual(hex(enrol.prologue), Buffer.concat([Buffer.from(`${labels.enrol}\0`), hex(shake.workspace)]));
  assert.equal(hex(enrol.prologue).length, 51);
  const { browser, home, sent, hashes } = enrolEnds(4);
  assert.deepEqual(enrol.messages.map(message => [message.from, message.bytes, message.hashAfter]),
    sent.map((bytes, i) => [i === 1 ? "service" : "browser", bytes.toString("hex"), hashes[i]!.toString("hex")]));
  assert.deepEqual(sent.map(bytes => bytes.length), [...channel.handshakeSizes]);
  for (const end of [browser, home]) {
    assert.equal(end.h.toString("hex"), enrol.handshakeHash);
    assert.deepEqual(pair(end.ck, nothing).map(key => key.toString("hex")), [enrol.transport.toService, enrol.transport.toBrowser]);
  }
});

test("a bad message of an enrolment fails at the check that is named", () => {
  const { enrol } = shake;
  assert.equal(enrol.mustFail.length, 29);
  const forgets = (end: End) => { end.ephemeral = shown => end.mix(shown); };
  const asKey = (end: End) => {
    [end.ck, end.k] = pair(end.ck, end.shared!);
    end.n = 0;
  };
  const mistakes: Record<string, (end: End) => void> = {
    "Message 1 without the ephemeral key in the keys": forgets,
    "Message 2 without the ephemeral key in the keys": forgets,
    "Made with the pattern of a channel"(end) {
      Object.assign(end, new End(hex(enrol.prologue), end.own, end.service));
    },
    "The shared key is not in the hash"(end) { end.takeShared = () => asKey(end); },
    "The shared key comes before the last agreement"(end) {
      const { agree, takeShared } = End.prototype;
      end.takeShared = () => {};
      end.agree = (mine, theirs) => {
        // Only in message 3, which its own key agrees on last.
        if (end.n === 2) takeShared.call(end);
        agree.call(end, mine, theirs);
      };
    }
  };
  let made = 0;
  const checks = { H1: 0, H2: 0, H3: 0, H4: 0 };
  const take = ({ browser, home }: ReturnType<typeof enrolEnds>, bad: EnrolPart["mustFail"][number]) => {
    const bytes = hex(bad.bytes);
    if (bytes.length !== channel.handshakeSizes[bad.message - 1]) throw new Failed("H1");
    if (bad.message === 1) home.read(bytes, home.own.fixed);
    if (bad.message === 2) browser.read(bytes, browser.own.ephemeral);
    // The list has the browser of the channel.
    if (bad.message === 3 && home.readLast(bytes).who.equals(hex(shake.points.browserStatic))) throw new Failed("H4");
  };
  for (const bad of enrol.mustFail) {
    assert.equal(failure(() => take(enrolEnds(bad.message, { serviceEphemeral: bad.serviceEphemeral }), bad)), bad.check, bad.name);
    checks[bad.check as keyof typeof checks]++;
    if (bad.check === "H2") {
      const again = enrolEnds(bad.message);
      again.home.careless = again.browser.careless = true;
      assert.doesNotThrow(() => take(again, bad), bad.name);
    }
    // Right for an end that makes the same mistake, so the row has no other fault.
    if (mistakes[bad.name]) {
      const again = enrolEnds(bad.message);
      mistakes[bad.name]!(bad.message === 2 ? again.browser : again.home);
      assert.doesNotThrow(() => take(again, bad), bad.name);
      made++;
    }
    if (bad.madeWith?.serviceStatic) {
      const { sent, browser: waiting } = enrolEnds(1);
      const other = enrolEnds(1).home;
      other.peer = sent[0]!.subarray(0, 32);
      other.ephemeral(other.peer);
      other.agree(hex(bad.madeWith.serviceStatic), other.peer);
      // It cannot open message 1 and takes the bytes as they came.
      other.mix(sent[0]!.subarray(32));
      assert.deepEqual(other.h, waiting.h);
      assert.deepEqual(other.write(nothing, other.peer).toString("hex"), bad.bytes, bad.name);
    }
    // Right but for the one value that is named.
    if (bad.madeWith && !bad.madeWith.serviceStatic) assert.doesNotThrow(() => take(enrolEnds(bad.message, bad.madeWith), bad), bad.name);
  }
  assert.equal(made, Object.keys(mistakes).length);
  assert.deepEqual(checks, { H1: 6, H2: 3, H3: 19, H4: 1 });
});

// --- Sealed frames ---

type To = "service" | "browser";
type Pieces = [string, number][];
type Sealed = { sealedBytes: number; sealedSha256: string; sealed?: string };
type FramesFile = {
  note: string;
  messages: { name: string; to: To; seen: number; bytes: number; sha256: string; pieces: Pieces;
    frames: ({ number: number; kind: number; bodyBytes: number } & Sealed)[] }[];
  frames: ({ name: string; to: To; number: number; lastSeen: number; sentByReceiver: number; check: number | null;
    inside?: { header: string; pieces: Pieces } } & Sealed)[];
};
const transport = { service: hex(shake.transport.toService), browser: hex(shake.transport.toBrowser) };
const joined = (pieces: Pieces) => Buffer.from(pieces.map(([text, times]) => text.repeat(times)).join(""));
const utf8 = new TextDecoder("utf-8", { fatal: true });

// What both kinds of vectors need of checks 3 to 5.
function fits(to: To, number: number, kind: number, body: number) {
  if (to === "service") return kind === kinds.last && body > 0;
  if (number === 1) return kind === kinds.welcome && body === 0;
  return kind === kinds.part ? body === sizes.partBytes : kind === kinds.last && body > 0;
}
function checkSeen(to: To, seen: number, last: number, sent: number) {
  if (seen < last || seen > sent) throw new Failed(4, "seen");
  if (to === "service" && seen === 0) throw new Failed(5, "seen");
}
const largest = { service: sizes.browserFrame, browser: sizes.serviceFrame };
const checkSize = (to: To, size: number) => { if (size < sizes.smallestFrame || size > largest[to]) throw new Failed(1, "size"); };

test("the frames of a connection have the bytes of the document", () => {
  const { messages } = read<FramesFile>("frames");
  const counted = { service: 0, browser: 0 };
  assert.equal(messages.length, 9);
  for (const message of messages) {
    const text = joined(message.pieces);
    assert.equal(text.length, message.bytes, message.name);
    assert.equal(sha256(text).toString("hex"), message.sha256, message.name);
    const got: Buffer[] = [];
    message.frames.forEach((frame, i) => {
      const last = i === message.frames.length - 1;
      assert.equal(frame.number, ++counted[message.to]);
      assert.equal(frame.kind, !text.length ? kinds.welcome : last ? kinds.last : kinds.part);
      const header = Buffer.from([frame.kind, 0, 0, 0, 0]);
      header.writeUInt32BE(message.seen, 1);
      const inside = Buffer.concat([header,
        text.subarray(i * sizes.partBytes, (i + 1) * sizes.partBytes)]);
      const sealed = seal(transport[message.to], frame.number - 1, nothing, inside);
      assert.deepEqual([sealed.length, sha256(sealed).toString("hex")], [frame.sealedBytes, frame.sealedSha256], message.name);
      if (frame.sealed !== undefined) assert.equal(sealed.toString("hex"), frame.sealed);
      const given = frame.sealed === undefined ? sealed : hex(frame.sealed);
      const opened = open(transport[message.to], frame.number - 1, nothing, given, 2);
      checkSize(message.to, sealed.length);
      assert.equal(opened.readUInt32BE(1), message.seen);
      assert.equal(opened.length - 5, frame.bodyBytes);
      assert.ok(fits(message.to, frame.number, opened[0]!, frame.bodyBytes), message.name);
      got.push(opened.subarray(5));
    });
    assert.equal(utf8.decode(Buffer.concat(got)), text.toString());
  }
  const cut = messages.find(message => message.frames.length === 2)!;
  assert.throws(() => utf8.decode(joined(cut.pieces).subarray(0, sizes.partBytes)), "the cut goes through a letter");
  const view = messages.find(message => message.bytes === sizes.messageBytes)!;
  assert.deepEqual(view.frames.map(frame => frame.bodyBytes), [...Array<number>(16).fill(65_514), 352]);
  assert.equal(joined(messages[1]!.pieces).toString(), channel.beatText);
});

test("a bad frame fails at the check that is named", () => {
  const { frames } = read<FramesFile>("frames");
  const seen = new Set<number | null>();
  assert.equal(frames.length, 34);
  for (const frame of frames) {
    const { to, number } = frame;
    const sealed = frame.sealed !== undefined ? hex(frame.sealed) : seal(transport[to], number - 1, nothing,
      Buffer.concat([hex(frame.inside!.header), joined(frame.inside!.pieces)]));
    assert.deepEqual([sealed.length, sha256(sealed).toString("hex")], [frame.sealedBytes, frame.sealedSha256], frame.name);
    assert.equal(failure(() => {
      checkSize(to, sealed.length);
      if (number > lastFrame) throw new Failed(2);
      const inside = open(transport[to], number - 1, nothing, sealed, 2);
      if (!fits(to, number, inside[0]!, inside.length - 5)) throw new Failed(3);
      checkSeen(to, inside.readUInt32BE(1), frame.lastSeen, frame.sentByReceiver);
      // A part may end inside a letter.
      if (inside[0] !== kinds.part) try { utf8.decode(inside.subarray(5)); } catch { throw new Failed(7); }
    }), frame.check, frame.name);
    seen.add(frame.check);
  }
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5, 7, null]);
  // These two are refused although their tags are right.
  for (const name of ["20 bytes: shorter than header and tag. The tag is right", "Frame 1,048,576. The tag is right"]) {
    const frame = frames.find(item => item.name === name)!;
    assert.doesNotThrow(() => open(transport[frame.to], frame.number - 1, nothing, hex(frame.sealed!), 2));
  }
});

// --- Window, reports, beats and delay ---

type Clocks = [wall: number, steady: number];
type Rule = { at: Clocks; do: string; times?: number; sealed?: number; kind?: number; seen?: number; tag?: false; beat?: true;
  name?: string; then: Record<string, unknown> };
type RulesFile = { note: string } & Record<To, { name: string; events: Rule[] }[]>;
const since = (now: Clocks, then: Clocks) => Math.max(0, now[0] - then[0], now[1] - then[1]);
const total = (list: { sealed: number }[]) => list.reduce((sum, item) => sum + item.sealed, 0);

function checkFrame(to: To, event: Rule, number: number, last: number, sent: number) {
  checkSize(to, event.sealed!);
  if (event.tag === false) throw new Failed(2, "tag");
  if (!fits(to, number, event.kind!, event.sealed! - sizes.smallestFrame)) throw new Failed(3, "kind");
  checkSeen(to, event.seen!, last, sent);
}

function browserEnd() {
  const opened: { number: number; sealed: number; at: Clocks }[] = [];
  const sentAt: Clocks[] = [[0, 0]];
  let queue: { name: string; seen: number }[] = [];
  let [last, sentSeen, stopped, size] = [0, 0, false, 0];
  // Where the longer bound stands: a message is arriving, or it was complete at that moment.
  let large: "arriving" | Clocks | null = null;
  return (event: Rule) => {
    const now = event.at;
    const age = () => since(now, sentAt[last]!);
    const bound = () => large === "arriving" || (large && since(now, large) < ageMs) ? largeAgeMs : ageMs;
    if (age() > bound()) throw new Failed(6, "deadline");
    const out: Record<string, unknown> = {};
    const reports: number[] = [];
    const flush = () => queue.splice(0).map(({ seen }) => {
      if (since(now, sentAt.at(-1)!) > pauseMs) throw new Failed("N5", "pause");
      sentAt.push(now);
      sentSeen = Math.max(sentSeen, seen);
      return seen;
    });
    const say = (name: string) => {
      queue.push({ name, seen: opened.length });
      if (!stopped) flush();
      return opened.length;
    };
    for (let round = 0; round < (event.times ?? 1); round++) {
      if (event.do === "frame") {
        checkFrame("browser", event, opened.length + 1, last, sentAt.length - 1);
        if (since(now, sentAt[event.seen!]!) > bound()) throw new Failed(6, "age");
        last = event.seen!;
        opened.push({ number: opened.length + 1, sealed: event.sealed!, at: now });
        size += event.sealed! - sizes.smallestFrame;
        if (size > sizes.messageBytes) throw new Failed(7, "messageBytes");
        if (event.kind === kinds.part) large = "arriving";
        if (event.kind === kinds.last) {
          out.message = size;
          size = 0;
          if (large === "arriving") large = now;
          if (event.beat) out.answer = say("answer");
        }
      } else if (event.do === "say") out.seen = say(event.name!);
      else if (event.do === "hold") stopped = true;
      else if (event.do === "release") {
        stopped = false;
        out.left = flush();
      } else if (event.do === "drop") queue = queue.filter(item => item.name !== event.name);
      else assert.equal(event.do, "time");
      const reported = Math.max(sentSeen, ...queue.map(item => item.seen));
      const fresh = opened.filter(item => item.number > reported);
      if (fresh.length && (total(fresh) >= sizes.reportBytes || fresh.length >= sizes.reportFrames ||
        since(now, fresh[0]!.at) >= channel.reportMs)) reports.push(say("report"));
    }
    return { page: age() <= ageMs ? "live" : "updating", ...out, ...(reports.length && { reports }) };
  };
}

function serviceEnd() {
  const sent: { sealed: number; at: Clocks }[] = [];
  const early: number[] = [];
  let [last, received, door] = [0, 0, false];
  let left: Clocks = [0, 0];
  return (event: Rule) => {
    const now = event.at;
    let out: Record<string, unknown> = {};
    for (let round = 0; round < (event.times ?? 1); round++) {
      if (event.do === "door") {
        door = true;
        out = { pass: true };
      } else if (event.do === "send") {
        const unreported = sent.slice(last);
        const room = total(unreported) + event.sealed! <= sizes.windowBytes && unreported.length < sizes.windowFrames;
        if (room) {
          if (since(now, left) > pauseMs) throw new Failed("N5", "pause");
          sent.push({ sealed: event.sealed!, at: left = now });
        }
        out = room ? { sent: true } : { wait: true };
      } else {
        checkFrame("service", event, ++received, last, sent.length);
        if (since(now, sent[event.seen! - 1]!.at) > ageMs) throw new Failed(6, "age");
        last = event.seen!;
        if (event.beat && !door) {
          // Any run of beats: no more than eight and those earned since its first one.
          early.push(now[1]);
          const { atOnce, everyMs } = channel.earlyBeats;
          if (early.some((first, i) => early.length - i > atOnce + Math.floor((now[1] - first) / everyMs))) throw new Failed(7, "beats");
        }
        out = { pass: true };
      }
    }
    return out;
  };
}

test("window, reports, beats and delay follow the rules of the document", () => {
  const rules = read<RulesFile>("rules");
  for (const [side, make, count] of [["browser", browserEnd, 53], ["service", serviceEnd, 34]] as const) {
    assert.equal(rules[side].length, count, side);
    const ended = new Set<unknown>();
    for (const { name, events } of rules[side]) {
      const end = make();
      events.forEach((event, i) => {
        const what = `${side}: ${name}, event ${i + 1}`;
        let result: Record<string, unknown> = {};
        const over = refusal(() => { result = end(event); });
        if (!over) return assert.deepEqual(result, event.then, what);
        assert.deepEqual({ end: over.check, by: over.by }, event.then, what);
        assert.equal(i, events.length - 1, `${what} is not the last`);
        ended.add(over.check);
      });
    }
    // Check 5 is for the service alone.
    assert.deepEqual([...ended].sort(), side === "browser" ? [1, 2, 3, 4, 6, 7, "N5"] : [1, 2, 3, 4, 5, 6, 7, "N5"]);
  }
});

// --- The claim ---

type ClaimFile = {
  note: string; relayName: string; relayMac: string; roomSeed: string; workspace: string; workspaceShown: string; signedBytes: string;
  knock: string; knockShown: string; knockDigest: string;
  browserOffers: string[];
  relay: { name: string; events: { at: Clocks; do: "ask" | "claim" | "restart"; mac?: string; random?: string; headers?: string[];
    then: { challenge?: string; check?: string | null; status?: number } }[] }[];
  claims: { name: string; check: string | null; status: number; holder: string | null; now: number; used: boolean; headers: string[];
    signedAs?: { relayName?: string; process?: string; version?: number; takeover?: number } }[];
};
type Fields = { roomPublic: string; challenge: string; signature: string; process: string; version: number; takeover: number };

// Check C0: the header is there once, in the one right spelling, and takeover is 0 or 1.
function fieldsOf(headers: string[]) {
  const raw = Buffer.from(headers[0] ?? "", "base64url");
  const size = Object.values(channel.claimSizes).reduce<number>((sum, bytes) => sum + bytes, 0);
  if (headers.length !== 1 || raw.length !== size || raw.toString("base64url") !== headers[0]) throw new Failed("C0");
  let offset = 0;
  const cut = Object.entries(channel.claimSizes).map(([name, bytes]) => {
    const part = raw.subarray(offset, offset += bytes);
    return [name, bytes === 1 ? part[0] : part.toString("hex")];
  });
  const fields = Object.fromEntries(cut) as Fields;
  if (fields.takeover > 1) throw new Failed("C0");
  return fields;
}

// What the relay answers, by the table in the document. 101 is a place.
function statusOf(check: string | null, holder: string | null, fields: Fields | null) {
  const row = [...readFileSync("docs/ar11/channel.md", "utf8").matchAll(/^\| (\d{3}) \| (C.+?) failed \|/gm)]
    .find(([, , checks]) => check && checks!.includes(check));
  if (check) return Number(row?.[1]);
  return holder && fields && holder !== fields.process && !fields.takeover ? 409 : 101;
}

test("the claim: workspace id, signed bytes, knock and the order of its checks", () => {
  const file = read<ClaimFile>("claim");
  const idOf = (room: Buffer) => sha256(Buffer.from(`${labels.room}\0`), room);
  const signed = (claim: Omit<Fields, "signature">, relayName = file.relayName) => {
    const name = Buffer.from(relayName, "latin1");
    const length = Buffer.alloc(2);
    length.writeUInt16BE(name.length);
    return Buffer.concat([Buffer.alloc(64, " "), Buffer.from(`${labels.claim}\0`), length, name,
      idOf(hex(claim.roomPublic)), hex(claim.challenge), hex(claim.process), Buffer.from([claim.version, claim.takeover])]);
  };
  assert.equal(file.claims.length, 29);
  const first = fieldsOf(file.claims[0]!.headers);
  assert.equal(file.claims[0]!.headers[0]!.length, 227);
  assert.equal(publicOf("70", hex(file.roomSeed)).toString("hex"), first.roomPublic);
  assert.equal(idOf(hex(first.roomPublic)).toString("hex"), file.workspace);
  assert.equal(file.workspace, shake.workspace);
  assert.equal(hex(file.workspace).toString("base64url"), file.workspaceShown);
  assert.equal(file.workspaceShown.length, 43);
  assert.equal(signed(first).toString("hex"), file.signedBytes);
  assert.equal(signed(first).length, 196 + file.relayName.length);
  assert.equal(sign(null, signed(first), privateKey("70", hex(file.roomSeed))).toString("hex"), first.signature);
  assert.equal(hex(file.knock).toString("base64url"), file.knockShown);
  assert.equal(sha256(hex(file.knock)).toString("hex"), file.knockDigest);
  assert.deepEqual(file.browserOffers, [channel.subprotocols.channel, file.workspaceShown, file.knockShown]);
  const { random, end, mac } = channel.challengeSizes;
  assert.equal(channel.claimSizes.challenge, random + end + mac);
  assert.equal(Number(hex(first.challenge).readBigUInt64BE(random)) - file.claims[0]!.now, channel.challengeMs);

  const checked = (headers: string[], mac: Buffer, now: number, used: (challenge: string) => boolean) => {
    let kept: Fields | null = null;
    const check = failure(() => {
      const fields = kept = fieldsOf(headers);
      const challenge = hex(fields.challenge);
      const start = challenge.subarray(0, random + end);
      if (idOf(hex(fields.roomPublic)).toString("hex") !== file.workspace) throw new Failed("C1");
      if (!createHmac("sha256", mac).update(start).digest().equals(challenge.subarray(random + end))) throw new Failed("C2");
      if (now >= Number(challenge.readBigUInt64BE(random))) throw new Failed("C3");
      if (!verify(null, signed(fields), publicKey("70", hex(fields.roomPublic)), hex(fields.signature))) throw new Failed("C4");
      if (used(fields.challenge)) throw new Failed("C5");
    });
    return { check: check === null ? null : String(check), fields: kept as Fields | null };
  };
  const seen = new Set<string | number | null>();
  for (const claim of file.claims) {
    const { check, fields: given } = checked(claim.headers, hex(file.relayMac), claim.now, () => claim.used);
    assert.equal(check, claim.check, claim.name);
    assert.equal(statusOf(check, claim.holder, given), claim.status, claim.name);
    seen.add(claim.check);
    const as = claim.signedAs;
    if (as) {
      const fields = fieldsOf(claim.headers);
      assert.ok(verify(null, signed({ ...fields, ...as }, as.relayName), publicKey("70", hex(fields.roomPublic)), hex(fields.signature)), claim.name);
    }
  }
  assert.deepEqual([...seen].sort(), ["C0", "C1", "C2", "C3", "C4", "C5", null]);
  assert.deepEqual([...new Set(file.claims.map(claim => claim.status))].sort(), [101, 401, 403, 409]);

  // One relay over time. It looks at its steady clock alone, for the end and for forgetting.
  assert.deepEqual(file.relay.map(({ events }) => events.length), [8, 4, 6, 5]);
  for (const { name, events } of file.relay) {
    let mac = nothing;
    let used: { challenge: string; end: number }[] = [];
    events.forEach((event, i) => {
      const steady = event.at[1];
      used = used.filter(item => item.end > steady);
      if (event.do === "restart") {
        mac = hex(event.mac!);
        used = [];
        assert.equal(steady, 0);
      } else if (event.do === "ask") {
        const ends = Buffer.alloc(end);
        ends.writeBigUInt64BE(BigInt(steady + channel.challengeMs));
        const start = Buffer.concat([hex(event.random!), ends]);
        assert.equal(Buffer.concat([start, createHmac("sha256", mac).update(start).digest()]).toString("hex"), event.then.challenge);
      } else {
        const { check, fields } = checked(event.headers!, mac, steady, challenge => used.some(item => item.challenge === challenge));
        assert.deepEqual({ check, status: statusOf(check, null, fields) }, event.then, `${name}, event ${i + 1}`);
        if (!check) used.push({ challenge: fields!.challenge, end: Number(hex(fields!.challenge).readBigUInt64BE(random)) });
      }
    });
  }
});

test("every file says at its top that it is test data", () => {
  for (const name of ["published", "handshake", "frames", "rules", "claim"]) {
    const [first, note] = Object.entries(read<Record<string, unknown>>(name))[0]!;
    assert.equal(first, "note");
    assert.match(String(note), /test data/i);
  }
});
