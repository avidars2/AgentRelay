import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { Coordinator, Correspondent } from "../src/coordination.js";
import { model } from "../src/neon.js";

function fixture(ask: (message: string) => Promise<string>) {
  const owner = randomUUID();
  const events: object[] = [];
  const packets: object[] = [];
  let connected = true;
  const mac = new Coordinator(packet => {
    packets.push(packet);
    guest.receive(packet);
    return true;
  }, item => events.push(item));
  const guest: Correspondent = new Correspondent({ owner, ask }, packet => {
    if (connected) mac.receive(packet);
    return connected;
  });
  guest.online();
  return {
    owner, mac, guest, events, packets,
    drop() { connected = false; mac.disconnected(); },
    reconnect() { connected = true; guest.online(); }
  };
}

test("repeated delivery during inference and after a lost reply runs one turn", async () => {
  let resolve!: (text: string) => void;
  const pending = new Promise<string>(done => { resolve = done; });
  let calls = 0;
  const f = fixture(async () => { calls++; return pending; });
  f.mac.ask("sample");
  f.drop();
  assert.throws(() => f.mac.ask("offline"));
  f.reconnect();
  assert.equal(calls, 1);
  f.drop();
  resolve("answer");
  await setImmediate();
  f.reconnect();
  assert.deepEqual(f.events.at(-1), { event: "answer", id: 1, text: "answer" });
  assert.equal(calls, 1);
  assert.throws(() => f.guest.receive({ ...f.packets[0], text: "different" }));
  assert.throws(() => f.guest.receive({ ...f.packets[0], id: 3 }));
  assert.throws(() => f.guest.receive({ ...f.packets[0], op: "command" }));
});

test("freeze defers reconnect delivery and owner changes fail closed", async () => {
  const f = fixture(async () => "finished");
  f.mac.ask("sample");
  f.drop();
  f.mac.freeze(true);
  await setImmediate();
  f.reconnect();
  assert.equal(f.packets.length, 1);
  assert.throws(() => f.mac.ask("blocked"));
  f.mac.freeze(false);
  assert.equal(f.mac.status().pending, undefined);
  f.drop();
  assert.throws(() => f.mac.receive({ kind: "online", owner: randomUUID(), model }));
  assert.equal(f.mac.status().unknown, true);
  assert.throws(() => f.mac.ask("replacement"));
});

test("unknown outcomes prevent further inference and prohibit model fallback", async () => {
  const f = fixture(async () => { throw Error("interrupted"); });
  assert.throws(() => f.mac.receive({ kind: "online", owner: f.owner, model: "other" }));
  f.mac.ask("sample");
  await setImmediate();
  assert.equal(f.mac.status().unknown, true);
  assert.throws(() => f.mac.ask("retry"));
  assert.throws(() => f.guest.receive({ ...f.packets[0], id: 2 }));
});

test("turn and payload bounds apply before provider invocation", async () => {
  const f = fixture(async () => "short");
  assert.throws(() => f.mac.ask("x".repeat(1601)));
  for (let i = 0; i < 20; i++) {
    f.mac.ask("hello");
    await setImmediate();
  }
  assert.throws(() => f.mac.ask("over budget"));
  assert.equal(f.packets.length, 20);
});
