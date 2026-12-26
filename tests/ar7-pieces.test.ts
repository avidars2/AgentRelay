// The files of a transfer against a computer that he trusts and that does what it likes (AR7, slice 4b). It speaks byte by byte.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import type { LeftOut, TransferRow } from "../dashboard/src/shared/transfer.js";
import { leftDigest } from "../src/dashboard/transfer/contract.js";
import { contentsDigest } from "../src/dashboard/transfer/pieces.js";
import { offerOf, lists, raw, stranger } from "./ar7-talk-kit.js";
import { done, join, long, minute, site, stands, until, waits, type Site, type SiteOptions } from "./ar7-running-kit.js";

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
  // Each one is an offer, and an hour has a place for twenty.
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
  await one.approve(path);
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
  return { one, other, id, come, taken, hear };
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
