// The frames of a transfer (AR7, slice 4a), over a real TLS connection on loopback.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { connect, type TLSSocket } from "node:tls";
import { deviceIdentity, filesProtocol, newIdentitySecret } from "../src/dashboard/devices/identity.js";
import { openWire, sound, wireLimits, WireFault, type FaultCode, type Offered } from "../src/dashboard/transfer/wire.js";
import { loopback, until } from "./ar4-devices-kit.js";
import { long, offerOf, plain, raw, server } from "./ar7-talk-kit.js";

const fails = (code: FaultCode) => (error: unknown) => error instanceof WireFault && error.code === code;
async function line(t: TestContext, limits: Partial<typeof wireLimits> = {}) {
  const there = await server(t), me = await deviceIdentity(newIdentitySecret());
  const socket = connect({ host: loopback, port: there.port, key: me.key, cert: me.cert, ALPNProtocols: [filesProtocol], rejectUnauthorized: false });
  socket.on("error", () => {});
  t.after(() => socket.destroy());
  await once(socket, "secureConnect");
  await until(() => there.taken.length === 1, "the other end");
  return { socket: socket as TLSSocket, wire: openWire(there.taken[0]!, { ...wireLimits, ...limits }) };
}
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
// A piece by hand. Each field can be wrong.
function piece(data: Buffer, { file = 0, number = 0, plain = data.length, packed = 0 } = {}) {
  const head = Buffer.alloc(45);
  head.write(sha(data), 0, 32, "hex");
  [file, number, plain].forEach((value, at) => head.writeUInt32BE(value, 32 + 4 * at));
  head[44] = packed;
  return raw(Buffer.concat([head, data]), { kind: 2 });
}

test("a frame has to be of the kind, the length and the form that is expected now", long, async t => {
  const bad: [string, Buffer][] = [
    ["another kind", raw('{"op":"go"}', { kind: 3 })], ["no kind", raw('{"op":"go"}', { kind: 0 })],
    ["a piece where none is expected", piece(Buffer.from("x"))], ["nothing in it", raw("")],
    ["no JSON", raw("{op}")], ["broken text", raw(Buffer.from([0x22, 0xff, 0x22]))], ["an unknown word", raw('{"op":"read","path":"/etc"}')],
    ["a field more", raw('{"op":"go","path":"/x"}')], ["a word of another moment", raw('{"op":"bring"}')],
    // Refused by its length alone. The bytes never come.
    ["too long by one", raw("{", { length: wireLimits.control + 1 })], ["very long", raw("{", { length: 0xffff_ffff })]
  ];
  for (const [what, bytes] of bad) {
    const { socket, wire } = await line(t);
    socket.write(bytes);
    const started = performance.now();
    await assert.rejects(wire.next(["go"], 5_000), fails("protocol"), what);
    assert.ok(performance.now() - started < 4_000, what);
  }
  const { socket, wire } = await line(t), long = " ".repeat(wireLimits.control - 11) + '{"op":"go"}';
  // In single bytes, two in one, and the longest that is allowed.
  for (const byte of raw('{"op":"go"}')) socket.write(Buffer.from([byte]));
  assert.deepEqual(await wire.next(["go"]), { op: "go" });
  socket.write(Buffer.concat([raw('{"op":"go"}'), raw(long)]));
  assert.deepEqual([await wire.next(["go"]), await wire.next(["go", "bring"])], [{ op: "go" }, { op: "go" }]);
});

test("no memory is taken for a length that was only announced", long, async t => {
  const { socket, wire } = await line(t, { piece: 300 });
  await new Promise(done => setTimeout(done, 50));
  const before = process.memoryUsage().arrayBuffers;
  const head = Buffer.alloc(5);
  head[0] = 2;
  head.writeUInt32BE(4_194_304 + 45, 1);
  socket.write(head);
  const waiting = assert.rejects(wire.piece({ file: 0, number: 0, length: 4_194_304 }, []), fails("stalled"));
  await new Promise(done => setTimeout(done, 150));
  assert.ok(process.memoryUsage().arrayBuffers - before < 2_000_000);
  await waiting;
});

test("the time is for the whole frame, however slowly its bytes come", long, async t => {
  const { socket, wire } = await line(t);
  const bytes = raw('{"op":"go"}');
  let at = 0;
  const drip = setInterval(() => { if (at < bytes.length - 1) socket.write(bytes.subarray(at, ++at)); }, 40);
  t.after(() => clearInterval(drip));
  await assert.rejects(wire.next(["go"], 300), fails("stalled"));
  assert.ok(at > 2, "Bytes came all the time");
});

test("a writer waits for the other end only for so long, and a closed connection is told as that", long, async t => {
  const { socket, wire } = await line(t, { frame: 400 });
  socket.pause();
  const data = randomBytes(4_194_304), one = { sha256: sha(data), data };
  await assert.rejects((async () => { for (let number = 0; number < 20; number++) await wire.sendPiece({ file: 0, number }, one); })(), fails("stalled"));
  // It waits for the other end, and then the connection is gone. That is no yes, though nothing waits any more.
  const cut = await line(t, { frame: 5_000 });
  cut.socket.pause();
  let yes = 0;
  const sending = assert.rejects((async () => { for (let number = 0; number < 20; number++) { await cut.wire.sendPiece({ file: 0, number }, one); yes++; } })(), fails("closed"));
  await until(() => cut.wire.stuck, "a full connection");
  const before = yes;
  cut.wire.close();
  assert.equal(cut.wire.gone, true);
  await sending;
  assert.equal(yes, before);
  const other = await line(t), waiting = assert.rejects(other.wire.next(["go"]), fails("closed"));
  other.socket.destroy();
  await waiting;
  await until(() => other.wire.closed.aborted, "the end");
  await assert.rejects(other.wire.send({ op: "go" }), fails("closed"));
  // Half a frame and then the end is no frame.
  const half = await line(t);
  half.socket.end(raw('{"op":"go"}').subarray(0, 9));
  await assert.rejects(half.wire.next(["go"]), fails("closed"));
});

test("a piece is the one that is next, whole and not packed", long, async t => {
  const data = randomBytes(70_000), want = { file: 3, number: 2, length: data.length };
  const bad: [string, Buffer][] = [
    ["packed", piece(data, { file: 3, number: 2, packed: 1 })], ["an unknown mark", piece(data, { file: 3, number: 2, packed: 2 })],
    ["another file", piece(data, { file: 4, number: 2 })], ["a place further on", piece(data, { file: 3, number: 3 })], ["a place before", piece(data, { file: 3, number: 1 })],
    ["shorter than said", piece(data.subarray(1), { file: 3, number: 2, plain: data.length })], ["short", piece(data.subarray(1), { file: 3, number: 2 })],
    ["longer than said", piece(Buffer.concat([data, data.subarray(0, 1)]), { file: 3, number: 2, plain: data.length })], ["no bytes", piece(Buffer.alloc(0), { file: 3, number: 2 })]
  ];
  for (const [what, bytes] of bad) {
    const { socket, wire } = await line(t);
    socket.write(bytes);
    await assert.rejects(wire.piece(want, ["stop"]), fails("protocol"), what);
  }
  const { socket, wire } = await line(t);
  socket.write(piece(data, { file: 3, number: 2 }));
  const said = await wire.piece(want, ["stop"]);
  assert.ok("data" in said && said.data.equals(data) && said.sha256 === sha(data));
  socket.write(raw('{"op":"stop","code":"stopped"}'));
  assert.deepEqual(await wire.piece(want, ["stop"]), { op: "stop", code: "stopped" });
  // What this side writes is what it reads.
  const other = openWire(socket);
  await wire.sendPiece({ file: 3, number: 2 }, { sha256: sha(data), data });
  const back = await other.piece(want, []);
  assert.ok("data" in back && back.data.equals(data) && back.sha256 === sha(data));
  assert.throws(() => wire.sendPiece({ file: 0, number: 0 }, { sha256: sha(data), data: Buffer.alloc(4_194_305) }));
});

test("the last word still arrives, and what comes after it is not kept", long, async t => {
  const { socket, wire } = await line(t), heard: Buffer[] = [];
  socket.on("data", chunk => heard.push(chunk));
  wire.close({ op: "no", code: "crowded" });
  for (let at = 0; at < 20 && !socket.destroyed; at++) socket.write(randomBytes(100_000));
  await until(() => socket.destroyed && wire.closed.aborted, "both ends");
  assert.deepEqual(JSON.parse(Buffer.concat(heard).toString("utf8", 5)), { op: "no", code: "crowded" });
});

test("the numbers of an offer have to belong together", () => {
  const good = offerOf(plain("a", "b")), of = (more: Partial<Offered>) => sound({ ...good, ...more });
  assert.deepEqual([good, offerOf(), offerOf([], { kind: "folder" }), offerOf([{ kind: "folder", parts: ["x"] }], { kind: "folder" })].map(sound), [true, true, true, true]);
  assert.deepEqual([of({ kind: "file" }), of({ rows: 3 }), of({ files: 3 }), of({ files: 0, rows: 0, bytes: 0 }), of({ files: 101, rows: 101 }),
    of({ kind: "folder", files: 0, rows: 2, bytes: 1 }), of({ kind: "folder", files: 3, rows: 2 })], Array(7).fill(false));
});
