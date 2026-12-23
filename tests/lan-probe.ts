// Opt-in CLI smoke test. mDNS is confined to the loopback interface.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import assert from "node:assert/strict";

function launch(mode: string) {
  const child = spawn(process.execPath, ["dist/src/lan.js", mode, "127.0.0.1"], {
    stdio: ["pipe", "pipe", "inherit"]
  });
  const exit = once(child, "close");
  const timer = setTimeout(() => child.kill(), 20000);
  child.once("close", () => clearTimeout(timer));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = (line: string) => child.stdin.write(line + "\n");
  async function wait(event: string) {
    for (;;) {
      const next = await lines.next();
      assert.ok(!next.done, "CLI stopped before " + event);
      const data = JSON.parse(next.value);
      if (data.event === event) return data;
      if (data.event === "discovery_unavailable") throw Error("mDNS unavailable");
    }
  }
  async function stop() {
    if (child.exitCode === null && !child.signalCode) send("stop");
    assert.equal((await exit)[0], 0);
  }
  return { send, wait, stop };
}

const host = launch("host");
const guest = launch("guest");
try {
  const mac = await host.wait("ready");
  const laptop = await guest.wait("ready");
  const discovery = process.argv[2] === "--discover";
  if (discovery) {
    host.send("discover");
    await host.wait("advertising");
    await new Promise(done => setTimeout(done, 500));
    guest.send("discover");
    const route = await guest.wait("candidate");
    assert.ok(route.host === mac.address && route.port === mac.port);
  }
  host.send("pair " + laptop.pin);
  guest.send("pair " + mac.pin);
  await Promise.all([host.wait("paired"), guest.wait("paired")]);
  guest.send("connect " + mac.address + " " + mac.port);
  const connected = () => Promise.all([host.wait("tls13"), guest.wait("tls13")]);
  await connected();
  for (const side of [host, guest]) {
    side.send("ping");
    assert.equal((await side.wait("ack")).sequence, 1);
  }
  guest.send("drop");
  await connected();
  guest.send("replay");
  assert.equal((await guest.wait("rejected")).sequence, 1);
  guest.send("ping");
  assert.equal((await guest.wait("ack")).sequence, 2);
  host.send("revoke");
  await host.wait("revoked");
  await host.wait("denied");
  console.log({ discovery, twoWay: true, reconnect: true, replayDenied: true, revoked: true });
} finally {
  await Promise.all([host.stop(), guest.stop()]);
}
