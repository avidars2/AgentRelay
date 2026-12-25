// The rules for each socket of the relay, with work that is put off by hand. No socket is
// opened and no program started.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createLines } from "../relay/src/socket.js";
import { bytesOf, createTime, faults, TestSocket } from "./ar11-relay-kit.js";

afterEach(() => assert.deepEqual(faults.splice(0), []));

function createLine() {
  const time = createTime();
  const put: (() => void)[] = [];
  const told: string[] = [];
  let busy = false;
  const lines = createLines({ timers: time.timers, event: work => { if (busy) put.push(work); else work(); } });
  let socket: TestSocket | null = null;
  const line = lines.take((protocol, receiver) => socket = new TestSocket(protocol, receiver), "one", {
    message: bytes => { told.push(`message ${bytes.length}`); },
    over: () => { told.push("over"); }
  })!;
  return {
    time, lines, line, told, socket: socket!,
    busy() { busy = true; },
    done() { busy = false; for (const work of put.splice(0)) work(); }
  };
}

test("nothing is called on a socket whose end is known but not handled yet", () => {
  const { line, lines, told, socket, time, busy, done } = createLine();
  busy();
  socket.receiver.message(bytesOf(1), true);
  socket.gone();
  socket.receiver.message(bytesOf(2), true);
  // The test socket notes each of these as a fault if it arrives.
  line.send(bytesOf(3), () => told.push("left"));
  line.pause();
  line.resume();
  line.close(4000, 5_000);
  assert.deepEqual([told, lines.open(), time.pending()], [[], 1, 0]);
  done();
  assert.deepEqual([told, lines.open(), line.over], [["message 1", "over"], 0, true]);
  line.cut();
  line.close(4000, 5_000);
  assert.deepEqual([told.length, time.pending()], [2, 0]);
});

test("what was put off is dropped when the socket has been cut meanwhile", () => {
  const { line, told, socket, busy, done } = createLine();
  socket.held = true;
  line.send(bytesOf(1), () => told.push("left"));
  busy();
  socket.receiver.message(bytesOf(1), true);
  socket.drain();
  assert.deepEqual(told, []);
  line.cut();
  done();
  assert.deepEqual(told, ["over"]);
});

test("the report that bytes have left waits for the work under way", () => {
  const { line, told, busy, done } = createLine();
  busy();
  line.send(bytesOf(1), () => told.push("left"));
  assert.deepEqual(told, []);
  done();
  assert.deepEqual(told, ["left"]);
});

test("a socket closes once, and its timer cuts it after the work under way", () => {
  const { line, told, socket, time, busy, done } = createLine();
  line.close(4000, 5_000);
  line.close(4001, 9_000);
  assert.deepEqual([socket.closedWith, time.pending()], [{ code: 4000 }, 1]);
  busy();
  time.advance(5_000);
  assert.deepEqual([socket.wasCut, told], [false, []]);
  done();
  assert.deepEqual([socket.wasCut, told, time.pending()], [true, ["over"], 0]);
});

test("a socket that ends or speaks from inside close or cut leaves no timer and is not heard", () => {
  const closing = createLine();
  closing.socket.within.close = () => closing.socket.gone();
  closing.line.close(4000, 5_000);
  assert.deepEqual([closing.told, closing.time.pending(), closing.lines.open()], [["over"], 0, 0]);
  const cut = createLine();
  cut.socket.within.cut = () => {
    cut.socket.receiver.message(bytesOf(1), true);
    cut.socket.receiver.closed();
  };
  cut.line.cut();
  assert.deepEqual([cut.told, cut.lines.open()], [["over"], 0]);
});
