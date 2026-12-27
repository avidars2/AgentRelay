// The files of a transfer against a computer that he trusts and that does what it likes (AR7, slice 4b). It speaks byte by byte.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import type { LeftOut, TransferRow } from "../dashboard/src/shared/transfer.js";
import { receivedRefusal } from "../dashboard/src/shared/received.js";
import { leftDigest } from "../src/dashboard/transfer/contract.js";
import { contentsDigest } from "../src/dashboard/transfer/pieces.js";
import { offerOf, lists, raw, stranger } from "./ar7-talk-kit.js";
import { day, done, join, long, minute, site, stands, until, waits, type Site, type SiteOptions } from "./ar7-running-kit.js";

type Test = Parameters<typeof site>[0];
type Talking = Awaited<ReturnType<Awaited<ReturnType<typeof stranger>>["files"]>>;
const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const names = { mine: "1".repeat(32), theirs: "2".repeat(32) };
type Wrong = { sha256?: string; length?: number; packed?: number };
function piece(file: number, number: number, data: string | Buffer, { sha256 = sha(data), length = Buffer.byteLength(data), packed = 0 }: Wrong = {}) {
  const head = Buffer.alloc(45);
  head.write(sha256, 0, 32, "hex");
  [file, number, length].forEach((value, at) => head.writeUInt32BE(value, 32 + 4 * at));
  head[44] = packed;
  return raw(Buffer.concat([head, Buffer.from(data)]), { kind: 2 });
}
const end = (data: string) => ({ op: "file", bytes: Buffer.byteLength(data), sha256: sha(data) });
const all = (...data: string[]) => ({ op: "all", digest: contentsDigest(data.map(sha)) });

async function meet(t: Test, options: SiteOptions = {}) {
  const one = await site(t, "Studio", options), other = await stranger(one as never);
  one.peer.machine = other.machine;
  one.peer.names = { [one.sable]: names.mine, [one.peer.chat]: names.theirs };
  return { one, other };
}
// The stranger offers two files of four bytes, and this computer takes them.
const rows: TransferRow[] = [{ kind: "file", parts: ["a"], bytes: 4 }, { kind: "file", parts: ["b"], bytes: 4 }];
async function offered(other: Awaited<ReturnType<typeof stranger>>) {
  const talking = await other.files(), offer = offerOf(rows, { from: names.theirs, to: names.mine });
  talking.say({ op: "bring" }, { op: "open", ...offer });
  assert.equal((await talking.answer())!.op, "go");
  talking.say(...lists(rows));
  assert.deepEqual(await talking.answer(), { op: "take", done: 0, at: 0, digest: null });
  return { talking, id: offer.id };
}
const nothing = (one: Site) => until(() => one.parts().length === 0 && readdirSync(one.inbox.place).length === 0, "nothing to stay");

test("each piece and each end of a file is answered when it is on the disk, and the last word is the arrival", long, async t => {
  const { one, other } = await meet(t), { talking, id } = await offered(other);
  talking.socket.write(piece(0, 0, "aaaa"));
  assert.deepEqual(await talking.answer(), { op: "got", n: 1 });
  talking.say(end("aaaa"));
  assert.deepEqual(await talking.answer(), { op: "got", n: 2 });
  assert.equal(one.parts()[0]!.done, 1);
  talking.socket.write(piece(1, 0, "bbbb"));
  talking.say(end("bbbb"), all("aaaa", "bbbb"));
  const heard = [];
  for (let next = await talking.answer(); next; next = await talking.answer()) heard.push(next);
  assert.deepEqual(heard, [{ op: "got", n: 3 }, { op: "got", n: 4 }, { op: "arrived", digest: contentsDigest([sha("aaaa"), sha("bbbb")]) }]);
  assert.equal(one.stored(id)!.state, "arrived");
  assert.equal(readFileSync(join(one.line(id).path!, "b"), "utf8"), "bbbb");
});

const wrongs: [string, (Buffer | object)[], string][] = [
  ["content that is not what its digest says", [piece(0, 0, "aaaa", { sha256: sha("bbbb") })], "digest"],
  ["a piece of another file", [piece(1, 0, "aaaa")], "protocol"],
  ["a piece out of its order", [piece(0, 1, "aaaa")], "protocol"],
  ["a piece that is too short", [piece(0, 0, "aaa")], "protocol"],
  ["a piece that is longer than the file", [piece(0, 0, "aaaaa")], "protocol"],
  ["a length that is not the one of its bytes", [piece(0, 0, "aaaa", { length: 5 })], "protocol"],
  ["a packed piece", [piece(0, 0, "aaaa", { packed: 1 })], "protocol"],
  ["the end of a file before its bytes", [end("aaaa")], "protocol"],
  ["a second piece instead of the end", [piece(0, 0, "aaaa"), piece(0, 1, "aaaa")], "protocol"],
  ["an end with another size", [piece(0, 0, "aaaa"), { ...end("aaaa"), bytes: 5 }], "protocol"],
  ["an end with another digest", [piece(0, 0, "aaaa"), { ...end("aaaa"), sha256: sha("bbbb") }], "digest"],
  ["the end of all before the second file", [piece(0, 0, "aaaa"), end("aaaa"), all("aaaa")], "protocol"],
  ["another digest of all", [piece(0, 0, "aaaa"), end("aaaa"), piece(1, 0, "bbbb"), end("bbbb"), all("bbbb", "aaaa")], "digest"],
  ["a word of the receiver", [{ op: "got", n: 1 }], "protocol"]
];
test("whatever is wrong with what comes, the transfer fails and nothing of it stays", { timeout: 240_000 }, async t => {
  // Each one is an offer, and an hour has a place for a hundred.
  const { one, other } = await meet(t);
  for (const [what, sent, reason] of wrongs) {
    const { talking, id } = await offered(other);
    for (const next of sent) if (Buffer.isBuffer(next)) talking.socket.write(next); else talking.say(next);
    await done(one, id);
    await talking.closed;
    assert.deepEqual([one.stored(id)!.state, one.stored(id)!.reason, one.line(id).state], ["failed", reason, "failed"], what);
    await nothing(one);
  }
});

test("the names of what stays out are taken only whole, in order and as announced", long, async t => {
  const { one, other } = await meet(t), left = (...names: string[]): LeftOut[] => names.map(name => ({ parts: [name], reason: "link" }));
  const inside: TransferRow[] = [{ kind: "file", parts: ["a"], bytes: 4 }], right = left("x", "y"), part = { from: 0, total: 2, digest: leftDigest(right), left: right };
  const cases: [string, object, string][] = [
    ["right", part, "take"], ["another number in all", { ...part, total: 3 }, "stop"], ["not from the start", { ...part, from: 1 }, "stop"], ["none in a part", { ...part, left: [] }, "stop"],
    ["more than announced", { ...part, left: left("x", "y", "z") }, "stop"], ["a name that leads out", { ...part, left: left("..", "y") }, "stop"], ["a reason of its own", { ...part, left: [{ parts: ["x"], reason: "text" }, right[1]] }, "stop"],
    ["another digest", { ...part, digest: sha("x") }, "no"], ["out of order", { ...part, left: left("y", "x") }, "no"], ["one name twice", { ...part, digest: leftDigest(left("x", "x")), left: left("x", "x") }, "no"],
    ["the name of a file that comes", { ...part, digest: leftDigest(left("a", "x")), left: left("a", "x") }, "no"]
  ];
  for (const [what, sent, answer] of cases) {
    const talking = await other.files(), offer = offerOf(inside, { kind: "folder", from: names.theirs, to: names.mine, left: 2 });
    talking.say({ op: "bring" }, { op: "open", ...offer });
    assert.equal((await talking.answer())!.op, "go");
    talking.say(...lists(inside), { op: "left", part: sent });
    const said = await talking.answer();
    assert.deepEqual([said?.op, one.stored(offer.id) !== null], [answer, answer === "take"], what);
    if (answer === "take") assert.equal(one.cancel(other.machine, offer.id), null);
    await talking.closed;
    await nothing(one);
  }
  // Only a folder leaves anything out, and at most a thousand things.
  for (const more of [{ kind: "file", left: 1 }, { kind: "folder", left: 1_001 }] as const) {
    const talking = await other.files();
    talking.say({ op: "bring" }, { op: "open", ...offerOf(inside, { from: names.theirs, to: names.mine, ...more }) });
    assert.deepEqual(await talking.answer(), { op: "stop", code: "protocol" });
  }
});

test("a sender that takes a transfer and falls silent loses the connection, and the part stays paused", long, async t => {
  const { one, other } = await meet(t, { wire: { control: 32_768, frame: 300, piece: 600, farewell: 200 } }), { talking, id } = await offered(other), from = performance.now();
  talking.socket.write(piece(0, 0, "aaaa"));
  talking.say(end("aaaa"));
  await talking.closed;
  await stands(one, id, "paused");
  assert.ok(performance.now() - from < 3_000);
  assert.deepEqual([one.one().reason, one.one().files.done, one.parts()[0]!.state], ["stalled", 1, "open"]);
});

test("a sender that falls silent after the last piece of a file has not finished it", long, async t => {
  const { one, other } = await meet(t, { wire: { control: 32_768, frame: 300, piece: 600, farewell: 200 } }), { talking, id } = await offered(other);
  talking.socket.write(piece(0, 0, "aaaa"));
  talking.say(end("aaaa"));
  talking.socket.write(piece(1, 0, "bbbb"));
  await talking.closed;
  await stands(one, id, "paused");
  // Every byte is on the disk. Only the word that the file was the same after its last byte is missing.
  assert.deepEqual([one.one().bytes.done, one.one().files.done, one.parts()[0]!.state, one.parts()[0]!.done, one.stored(id)!.digest], [4, 1, "open", 1, null]);
  assert.deepEqual(readdirSync(one.inbox.place).filter(name => !name.startsWith(".")), []);
  assert.deepEqual(one.desk.record.rows({ machine: other.machine, id }).map(row => row.digest), [sha("aaaa"), null]);
});

// The other way round: this computer sends to the stranger, who made the link. So the stranger is asked to come.
async function sending(t: Test, content: string[], options: SiteOptions = {}) {
  const { one, other } = await meet(t, options), path = join(one.made.home, "work", "art");
  content.forEach((text, at) => one.made.put(`users/me/work/art/f${at}`, text));
  const entry = await one.approve(path);
  // Its answers about the size, and then the wish to be dialed.
  const hear = async (op: string) => { for (;;) { const said = await other.told(); if (said.op === op) return said; if (said.op === "files_size") other.tell({ op: "files_told", n: said.n, state: "ready" }); } };
  const asking = one.ask({ kind: "folder", path }), called = hear("files_call"), { id } = await asking;
  async function come(call = called) {
    assert.deepEqual(await call, { op: "files_call", id });
    const talking = await other.files();
    talking.say({ op: "fetch", id });
    return talking;
  }
  async function taken() {
    const talking = await come();
    assert.equal((await talking.hear())!.op, "open");
    talking.say({ op: "go" });
    assert.equal((await talking.hear())!.op, "list");
    return talking;
  }
  // The next try, after the other computer was asked to come once more.
  async function next(run: () => unknown = () => one.pass(5 * minute)) {
    const call = hear("files_call");
    run();
    return come(call);
  }
  return { one, other, id, entry, come, taken, hear, next };
}
// A piece of four bytes on the wire. More than that means that the end of its file came too.
const small = 5 + 45 + 4;
// Counts what comes, because pieces are no words.
function count(talking: Talking) {
  const seen = { bytes: 0 };
  talking.socket.removeAllListeners("data");
  talking.socket.on("data", chunk => { seen.bytes += (chunk as Buffer).length; });
  return seen;
}

test("without an answer no more than two pieces are on their way, and after that silence it is paused", long, async t => {
  const big = "x".repeat(4_194_304), { one, id, taken } = await sending(t, [big, big, big, big], { pieces: { silence: 700 } }), talking = await taken(), seen = count(talking);
  talking.say({ op: "take", done: 0, at: 0, digest: null });
  await stands(one, id, "paused");
  assert.ok(seen.bytes > 2 * big.length && seen.bytes < 2.1 * big.length, String(seen.bytes));
  assert.deepEqual([one.one().reason, one.one().files.done], ["stalled", 0]);
});

const answers: [string, object[], string, string | null][] = [
  ["an answer for nothing", [{ op: "got", n: 0 }], "failed", "protocol"],
  ["an answer for more than went", [{ op: "got", n: 5 }], "failed", "protocol"],
  ["the same answer twice", [{ op: "got", n: 1 }, { op: "got", n: 1 }], "failed", "protocol"],
  ["an arrival before everything went", [{ op: "arrived", digest: sha("x") }], "failed", "protocol"],
  ["work before everything went", [{ op: "working", turn: true }], "failed", "protocol"],
  ["a word of the sender", [{ op: "all", digest: sha("x") }], "failed", "protocol"],
  ["no more room", [{ op: "no", code: "space", space: { reserve: 10, missing: 3 } }], "failed", "there_space"],
  ["its rules changed", [{ op: "no", code: "route" }], "failed", "route"],
  ["it is stopped for now", [{ op: "no", code: "held" }], "paused", "held"],
  ["it failed there", [{ op: "stop", code: "failed" }], "failed", null],
  ["it stops", [{ op: "stop", code: "stopped" }], "paused", null]
];
test("a receiver that answers something else ends it or pauses it, and a file counts only by its word", { timeout: 240_000 }, async t => {
  for (const [what, said, state, reason] of answers) {
    const { one, id, taken } = await sending(t, ["aaaa", "bbbb"]), talking = await taken();
    // The second file waits, so two things can be answered: the piece of the first one and its end.
    let go = () => {};
    const heard = new Promise<void>(open => { go = open; });
    one.control.before = async (_, at) => { if (at === 1) await heard; };
    const seen = count(talking);
    talking.say({ op: "take", done: 0, at: 0, digest: null });
    await until(() => seen.bytes > small, "the first file");
    talking.say(...said);
    await waits(one, id, () => ["failed", "paused"].includes(String(one.stored(id)!.state)), what);
    go();
    assert.deepEqual([one.stored(id)!.state, one.stored(id)!.reason, one.one().files.done], [state, reason, 0], what);
    if (reason === "there_space") assert.deepEqual(one.one().space, { needed: 8, reserve: 10e9, missing: 3e9 });
  }
});

test("only the digest of what was sent makes it an arrival", long, async t => {
  for (const right of [true, false]) {
    const { one, id, taken } = await sending(t, ["aaaa"]), talking = await taken();
    const seen = count(talking);
    talking.say({ op: "take", done: 0, at: 0, digest: null });
    await until(() => seen.bytes > small, "the file");
    talking.say({ op: "got", n: 1 }, { op: "got", n: 2 });
    await stands(one, id, "checking");
    // It is being completed there, and that can take a while.
    talking.say({ op: "working", turn: true }, { op: "arrived", digest: contentsDigest([sha(right ? "aaaa" : "bbbb")]) });
    await done(one, id);
    assert.deepEqual([one.stored(id)!.state, one.stored(id)!.reason], right ? ["arrived", null] : ["failed", "digest"]);
  }
});

test("nobody is asked about a transfer that ended before everything went, and an answer that says it arrived is not believed", long, async t => {
  const { one, other, id, taken, come, hear } = await sending(t, ["aaaa", "bbbb"]), talking = await taken();
  talking.say({ op: "take", done: 0, at: 0, digest: null }, { op: "stop", code: "stopped" });
  await stands(one, id, "paused");
  // It says that it knows this number already, and then that it came.
  const next = hear("files_call");
  one.pass(minute);
  const again = await come(next);
  assert.equal((await again.hear())!.op, "again");
  const asked = hear("files_call");
  again.say({ op: "no", code: "known" });
  const last = await come(asked);
  assert.deepEqual(await last.hear(), { op: "ask", id });
  last.say({ op: "ended", state: "arrived", digest: contentsDigest([sha("aaaa"), sha("bbbb")]) });
  await done(one, id);
  assert.deepEqual([one.stored(id)!.state, one.stored(id)!.reason], ["failed", "known"]);
  assert.ok(other.machine);
});

// Both files went and were answered, and then the connection broke, before anybody said how it ended.
async function allSent(t: Test) {
  const it = await sending(t, ["aaaa", "bbbb"]), talking = await it.taken(), seen = count(talking);
  talking.say({ op: "take", done: 0, at: 0, digest: null });
  // The end of the second file waits until a piece was answered.
  const word = 5 + JSON.stringify(end("aaaa")).length;
  await until(() => seen.bytes === 2 * small + word, "both pieces");
  talking.say({ op: "got", n: 2 });
  await until(() => seen.bytes === 2 * (small + word), "both files");
  talking.say({ op: "got", n: 4 });
  await stands(it.one, it.id, "checking");
  return { ...it, talking };
}
const broken = (one: Site, id: string) => waits(one, id, () => one.running.talk.channels().length === 0 && Number(one.stored(id)!.next_try) > one.clock.now, "the break");
const whole = contentsDigest([sha("aaaa"), sha("bbbb")]);

test("a computer that says after each first piece that it is stopped gets that file three times on one link, and after seven days it ends", long, async t => {
  const { one, id, taken, next } = await sending(t, ["aaaa", "bbbb"]);
  for (let n = 1; n <= 3; n++) {
    const talking = n === 1 ? await taken() : await next();
    if (n > 1) assert.equal((await talking.hear())!.op, "again");
    const seen = count(talking);
    talking.say({ op: "take", done: 0, at: 0, digest: null });
    await until(() => seen.bytes > small, "the first file");
    talking.say({ op: "got", n: 1 }, { op: "no", code: "held" });
    await waits(one, id, () => one.one().state === "paused" && Number(one.stored(id)!.tries) === n && one.running.talk.channels().length === 0, `round ${n}`);
  }
  const first = () => one.read.filter(name => name === "f0").length, read = first();
  assert.deepEqual([one.one().reason, one.one().nextTry, read], ["held", null, 3]);
  // So the page does not promise another try.
  assert.equal(one.one().needsLink, true);
  for (let n = 0; n < 5; n++) { one.pass(5 * minute); one.review(); }
  await new Promise(soon => setTimeout(soon, 100));
  assert.deepEqual([first(), one.running.talk.channels().length], [read, 0]);
  one.pass(7 * day);
  assert.deepEqual([one.stored(id)!.state, one.stored(id)!.reason], ["failed", "lost"]);
});

test("a computer that knows nothing any more of a file that it had gets no file twice", long, async t => {
  const { one, id, taken, next } = await sending(t, ["aaaa", "bbbb"]), talking = await taken(), seen = count(talking);
  talking.say({ op: "take", done: 0, at: 0, digest: null });
  await until(() => seen.bytes > small, "the first file");
  talking.say({ op: "got", n: 2 }, { op: "stop", code: "stopped" });
  await stands(one, id, "paused");
  assert.equal(one.one().files.done, 1);
  const again = await next();
  assert.equal((await again.hear())!.op, "again");
  const read = one.read.length;
  again.say({ op: "no", code: "unknown" });
  await done(one, id);
  one.pass(5 * minute);
  assert.deepEqual([one.stored(id)!.state, one.one().saidBy, one.line(id).state, one.read.length], ["failed", "other_computer", "failed", read]);
});

test("after everything went nothing goes a second time, whatever the other computer says and the rules are", { timeout: 240_000 }, async t => {
  for (const ended of ["chat", "folder", "tier"] as const) for (const says of ["unknown", "less"] as const) {
    const { one, id, entry, talking, next } = await allSent(t);
    talking.say({ op: "stop", code: "stopped" });
    await broken(one, id);
    if (ended === "chat") one.control.chat = false; else if (ended === "folder") one.desk.actions.remove(entry); else one.control.tier = "A";
    one.review();
    const asked = await next();
    assert.deepEqual(await asked.hear(), { op: "ask", id });
    const again = await next(() => asked.say({ op: "ended", state: "open", digest: null }));
    assert.equal((await again.hear())!.op, "again");
    again.say(says === "unknown" ? { op: "no", code: "unknown" } : { op: "take", done: 0, at: 0, digest: null });
    await done(one, id);
    assert.deepEqual([one.stored(id)!.state, one.stored(id)!.reason, one.read.length], ["outcome_unknown", says === "unknown" ? null : "protocol", 2], `${ended} ${says}`);
  }
});

test("a folder that is taken off or changed after everything went does not keep it from being completed", long, async t => {
  const { one, id, entry, talking, next } = await allSent(t);
  talking.say({ op: "stop", code: "stopped" });
  await broken(one, id);
  one.desk.actions.remove(entry);
  one.made.put("users/me/work/art/new");
  one.review();
  const asked = await next();
  assert.deepEqual(await asked.hear(), { op: "ask", id });
  const again = await next(() => asked.say({ op: "ended", state: "open", digest: null }));
  assert.equal((await again.hear())!.op, "again");
  again.say({ op: "take", done: 2, at: 0, digest: null });
  // Only the word for all comes, and no file.
  assert.deepEqual(await again.answer(), { op: "all", digest: whole });
  again.say({ op: "arrived", digest: whole });
  await done(one, id);
  assert.deepEqual([one.stored(id)!.state, one.read.length], ["arrived", 2]);
});

test("asked how it ended, only the digest of what was sent makes it an arrival", long, async t => {
  for (const [said, state, reason] of [[{ state: "arrived", digest: whole }, "arrived", null], [{ state: "arrived", digest: sha("x") }, "failed", "digest"],
    [{ state: "over", digest: null }, "cancelled", null], [{ state: "failed", digest: null }, "failed", null], [{ state: "unknown", digest: null }, "outcome_unknown", null]] as const) {
    const { one, id, talking, next } = await allSent(t);
    talking.say({ op: "stop", code: "stopped" });
    await broken(one, id);
    const asked = await next();
    assert.deepEqual(await asked.hear(), { op: "ask", id });
    asked.say({ op: "ended", ...said });
    await done(one, id);
    assert.deepEqual([one.stored(id)!.state, one.stored(id)!.reason, one.one().saidBy], [state, reason, reason ? "this_computer" : "other_computer"]);
  }
});

test("a wrong word after everything went leaves the end open", long, async t => {
  const { one, id, talking } = await allSent(t);
  talking.say({ op: "got", n: 9 });
  await done(one, id);
  assert.deepEqual([one.stored(id)!.state, one.stored(id)!.reason, one.line(id).state], ["outcome_unknown", "protocol", "outcome_unknown"]);
});

test("the names of the files do not go when the yes ended while the other computer took its time", long, async t => {
  for (const how of ["cancel", "folder"] as const) {
    const { one, id, entry, come } = await sending(t, ["aaaa"]), talking = await come();
    assert.equal((await talking.hear())!.op, "open");
    // A cancel ends the connection at once, without a word of the other computer.
    if (how === "cancel") assert.equal(one.cancel(one.id, id), null);
    // Nobody has looked at it since, so the question after the word is the first one.
    else { one.desk.actions.remove(entry); talking.say({ op: "go" }); }
    assert.deepEqual(await talking.answer(), { op: "stop", code: "stopped" }, how);
    await done(one, id);
    await talking.closed;
    assert.deepEqual([one.stored(id)!.state, one.stored(id)!.reason, one.running.talk.channels().length, one.read], ["cancelled", how === "cancel" ? "stopped" : "rules", 0, []]);
  }
});

test("a transfer that he cancels while it is tried again stays cancelled, and the answer changes nothing", long, async t => {
  const { one, id, taken, next } = await sending(t, ["aaaa", "bbbb"]), talking = await taken();
  talking.say({ op: "take", done: 0, at: 0, digest: null }, { op: "stop", code: "stopped" });
  await stands(one, id, "paused");
  const again = await next();
  assert.equal((await again.hear())!.op, "again");
  again.say({ op: "no", code: "unknown" });
  assert.equal(one.cancel(one.id, id), null);
  await waits(one, id, () => one.running.talk.channels().length === 0, "the end");
  await new Promise(soon => setTimeout(soon, 100));
  assert.deepEqual([one.stored(id)!.state, one.one().state, one.line(id).state], ["cancelled", "cancelled", "cancelled"]);
});

test("a new offer begins without the digests of the one that nobody knows", long, async t => {
  const { one, id, taken, next, hear } = await sending(t, ["aaaa", "bbbb"]), talking = await taken(), seen = count(talking);
  talking.say({ op: "take", done: 0, at: 0, digest: null });
  // The first file went, and its answer never came.
  await until(() => seen.bytes > small, "the first file");
  const kept = () => Number(one.db.prepare("SELECT count(*) AS n FROM dash_transfer_running_files").get()!.n);
  assert.ok(kept() > 0);
  talking.say({ op: "stop", code: "stopped" });
  await stands(one, id, "paused");
  const again = await next();
  assert.equal((await again.hear())!.op, "again");
  const call = hear("files_call");
  again.say({ op: "no", code: "unknown" });
  assert.deepEqual([(await call).id, kept(), one.one().state], [id, 0, "offered"]);
});

test("the sender says that it is at work while it looks at its folder once more", long, async t => {
  const { one, taken } = await sending(t, ["aaaa"], { pieces: { working: 20 } }), talking = await taken();
  let go = () => {}, looks = false;
  const held = new Promise<void>(open => { go = open; });
  one.control.listing = () => { looks = true; return held; };
  const seen = count(talking);
  talking.say({ op: "take", done: 0, at: 0, digest: null });
  await until(() => seen.bytes > small && looks, "the look");
  const from = seen.bytes;
  try { await until(() => seen.bytes >= from + 3 * (5 + '{"op":"working","turn":true}'.length), "signs of work"); } finally { go(); }
});

test("a chat is named only on the side where it is, and every wrong name gets the same answer before the list", long, async t => {
  const { one, other } = await meet(t), nobody = "9".repeat(32);
  for (const [what, from, to] of [["my chat as the writer", names.mine, names.mine], ["its own chat as the reader", names.theirs, names.theirs], ["the two exchanged", names.mine, names.theirs],
    ["a writer that nobody knows", nobody, names.mine], ["a reader that nobody knows", names.theirs, nobody]] as const) {
    const talking = await other.files();
    talking.say({ op: "bring" }, { op: "open", ...offerOf(rows, { from, to }) });
    assert.deepEqual(await talking.answer(), { op: "no", code: "route" }, what);
    await talking.closed;
  }
  assert.deepEqual([one.view(), one.parts()], [[], []]);
});

test("the word that a transfer is over says whether it failed, and ends also one that is not stored yet", long, async t => {
  const { one, other } = await meet(t), word = async (op: string, id: string) => { for (;;) { const said = await other.told(); if (said.op === op && said.id === id) return said; } };
  for (const failed of [true, false]) {
    const { talking, id } = await offered(other);
    other.tell({ op: "files_over", id, failed });
    await done(one, id);
    assert.deepEqual([one.stored(id)!.state, one.line(id).state, one.stored(id)!.said_by], [failed ? "failed" : "cancelled", failed ? "failed" : "cancelled", "other_computer"]);
    await talking.closed;
    await nothing(one);
    const asks = await other.files();
    asks.say({ op: "bring" }, { op: "ask", id });
    assert.deepEqual(await asks.answer(), { op: "ended", state: failed ? "failed" : "over", digest: null });
  }
  // The same the other way: a wrong word fails here, and a cancel does not.
  for (const failed of [true, false]) {
    const { talking, id } = await offered(other);
    if (failed) talking.say(end("aaaa")); else assert.equal(one.cancel(other.machine, id), null);
    assert.deepEqual(await word("files_over", id), { op: "files_over", id, failed });
    await nothing(one);
  }
  // The folders are made, and the sender leaves the connection open.
  const { accept } = one.inFolder, talking = await other.files(), offer = offerOf(rows, { from: names.theirs, to: names.mine });
  one.inFolder.accept = async (...what) => {
    const part = await accept(...what);
    other.tell({ op: "files_over", id: offer.id, failed: false });
    await word("files_over_heard", offer.id);
    return part;
  };
  talking.say({ op: "bring" }, { op: "open", ...offer });
  assert.equal((await talking.answer())!.op, "go");
  talking.say(...lists(rows));
  await talking.closed;
  await nothing(one);
  assert.equal(one.stored(offer.id), null);
});

test("a word that waited for the end of a connection goes again after five minutes, and nothing else has to happen for that", long, async t => {
  const { one, other } = await meet(t), { talking, id } = await offered(other);
  let words = 0;
  const listen = async () => { for (;;) { const said = await other.told(); if (said.op === "files_over" && said.id === id) words++; } };
  listen().catch(() => {});
  talking.say(end("aaaa"));
  await talking.closed;
  await nothing(one);
  await until(() => words === 1, "the word after the connection");
  await new Promise(soon => setTimeout(soon, 100));
  one.pass(5 * minute - 1);
  await new Promise(soon => setTimeout(soon, 100));
  assert.deepEqual([words, one.toTell()], [1, [id]]);
  one.pass(1);
  await until(() => words === 2, "the word once more");
  assert.deepEqual([one.stored(id)!.state, one.stored(id)!.reason], ["failed", "protocol"]);
});

test("one that came whole gets its name also when the sender comes back and says that it failed", long, async t => {
  for (const said of ["during", "after"] as const) {
    const { one, other } = await meet(t), { talking, id } = await offered(other), finish = one.inFolder.finish;
    let tries = 0, go = () => {};
    const held = new Promise<void>(open => { go = open; });
    one.control.finish = async (...what) => {
      tries++;
      // Whoever breaks this step off leaves a folder that nobody here knows of.
      if (said === "during") await held; else if (tries === 1) return receivedRefusal("unmarked");
      one.control.finish = null;
      return finish(...what);
    };
    talking.socket.write(piece(0, 0, "aaaa"));
    talking.say(end("aaaa"));
    talking.socket.write(piece(1, 0, "bbbb"));
    talking.say(end("bbbb"), all("aaaa", "bbbb"));
    await waits(one, id, () => said === "during" ? tries === 1 : one.stored(id)!.reason === "here_unmarked", "the first try");
    const again = await other.files(), offer = JSON.parse(String(one.stored(id)!.offered)) as object;
    again.say({ op: "bring" }, { op: "again", ...offer });
    setTimeout(go, 100);
    const answer = await again.answer();
    if (said === "during") assert.deepEqual(answer, { op: "no", code: "known" });
    else { assert.deepEqual(answer, { op: "take", done: 2, at: 0, digest: null }); again.say({ op: "stop", code: "failed" }); }
    await done(one, id);
    assert.equal(one.stored(id)!.state, "arrived");
    assert.equal(readFileSync(join(one.line(id).path!, "b"), "utf8"), "bbbb");
  }
});

test("a cancel while the other computer is asked to come frees the way to it at once", long, async t => {
  const { one, id } = await sending(t, ["aaaa"]), to = { session: one.peer.chat, key: "k1", machine: one.peer.machine };
  await until(() => one.stored(id) !== null, "its row");
  assert.equal(one.running.port.ready(to), false);
  assert.equal(one.cancel(one.id, id), null);
  await until(() => one.running.port.ready(to), "the free way");
});

test("after everything went the sender goes on asking, also after more than three tries in a row without an answer", long, async t => {
  const { one, id, talking, next } = await allSent(t);
  talking.say({ op: "stop", code: "stopped" });
  for (let n = 0; n < 5; n++) {
    await broken(one, id);
    const asked = await next();
    assert.deepEqual(await asked.hear(), { op: "ask", id });
    asked.say({ op: "no", code: "crowded" });
  }
  await broken(one, id);
  const last = await next();
  last.say({ op: "ended", state: "arrived", digest: whole });
  await done(one, id);
  assert.equal(one.stored(id)!.state, "arrived");
});
