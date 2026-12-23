import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter, once } from "node:events";
import { LanPeer, identity, localAddress } from "../src/lan-peer.js";
import { candidate, records } from "../src/lan-discovery.js";

const address = "127.0.0.1";

test("private IPv4 DNS-SD hints require a matching address and service", () => {
  for (const invalid of ["0.0.0.0", "8.8.8.8", "172.32.0.1", "10.1.2.999", "localhost"]) {
    assert.equal(localAddress(invalid), false);
  }
  const host = "192.168.1.5";
  const answers = records(host, 48001, "test");
  assert.deepEqual(candidate(answers, host), { host, port: 48001 });
  assert.equal(candidate(answers, "192.168.1.6"), undefined);
  assert.equal(candidate(answers.slice(1), host), undefined);
  assert.equal(candidate(answers.slice(0, 3), host), undefined);
});

test("two-way pinned TLS, rejection, reconnect, replay and revoke", { timeout: 15000 }, async t => {
  const [mac, laptop, other] = await Promise.all([identity(), identity(), identity()]);
  function fixture(keys: typeof mac) {
    const events = new EventEmitter();
    const peer = new LanPeer(keys, address, (name, seq) => events.emit(name, seq));
    t.after(() => peer.close());
    const wait = (name: string) => once(events, name, { signal: AbortSignal.timeout(5000) });
    return { peer, wait };
  }
  const host = fixture(mac);
  const guest = fixture(laptop);
  const wrong = fixture(other);
  const port = await host.peer.listen();
  assert.throws(() => guest.peer.dial(address, port));
  host.peer.pair(laptop.pin);
  wrong.peer.pair(mac.pin);
  const denied = host.wait("denied");
  wrong.peer.dial(address, port);
  await denied;
  wrong.peer.close();
  assert.equal(host.peer.status().connected, false);
  guest.peer.pair(mac.pin);
  const online = () => Promise.all([host.wait("tls13"), guest.wait("tls13")]);
  const first = online();
  guest.peer.dial(address, port);
  await first;
  const ack = guest.wait("ack");
  guest.peer.ping();
  assert.deepEqual(await ack, [1]);
  const response = host.wait("ack");
  host.peer.ping();
  assert.deepEqual(await response, [1]);
  const resumed = online();
  guest.peer.drop();
  await resumed;
  const rejected = guest.wait("rejected");
  guest.peer.ping(true);
  assert.deepEqual(await rejected, [1]);
  assert.equal(host.peer.status().received, 1);
  const fresh = guest.wait("ack");
  guest.peer.ping();
  assert.deepEqual(await fresh, [2]);
  const retry = host.wait("denied");
  host.peer.revoke();
  assert.throws(() => host.peer.pair(laptop.pin));
  assert.throws(() => host.peer.ping());
  await retry;
  assert.equal(host.peer.status().connected, false);
});

test("guest rejects a changed server certificate before sending data", async t => {
  const [mac, laptop] = await Promise.all([identity(), identity()]);
  const host = new LanPeer(mac, address, () => {});
  const events = new EventEmitter();
  const guest = new LanPeer(laptop, address, name => events.emit(name));
  t.after(() => { guest.close(); host.close(); });
  host.pair(laptop.pin);
  guest.pair("0".repeat(64));
  const denied = once(events, "denied", { signal: AbortSignal.timeout(5000) });
  guest.dial(address, await host.listen());
  await denied;
  assert.throws(() => guest.ping());
  assert.equal(host.status().received, 0);
});
