// Manual only. Two synthetic turns, no repository content.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";

const binary = process.argv[2];
if (!binary) throw Error("Pass the approved agy binary explicitly");
function launch(...args: string[]) {
  const child = spawn(process.execPath, ["dist/src/coordinate.js", ...args], {
    stdio: ["pipe", "pipe", "inherit"]
  });
  const exit = once(child, "close");
  const timer = setTimeout(() => child.kill("SIGKILL"), 200000);
  child.once("close", () => clearTimeout(timer));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = (text: string) => child.stdin.write(text + "\n");
  async function wait(event: string) {
    for (;;) {
      const line = await lines.next();
      assert.ok(!line.done, "closed before " + event);
      const item = JSON.parse(line.value);
      console.log(args[0], item.event);
      assert.ok(!["unknown", "setup_failed", "denied", "provider_exit"].includes(item.event));
      if (item.event === event) return item;
    }
  }
  async function stop() {
    if (child.exitCode === null && !child.signalCode) send("stop");
    await exit;
  }
  return { send, wait, stop };
}
const host = launch("host", "127.0.0.1");
try {
  const route = await host.wait("ready");
  const guest = launch("guest", "127.0.0.1", route.address, String(route.port), route.pin, binary);
  try {
    const remote = await guest.wait("ready");
    await host.wait("awaiting_pin");
    host.send("pair " + remote.pin);
    const first = await host.wait("online");
    assert.equal(first.model, "gemini-4-neon-high");
    const marker = "SAMPLE-" + randomBytes(5).toString("hex");
    host.send("ask Reply with only " + marker);
    await host.wait("submitted");
    host.send("drop");
    assert.equal((await host.wait("online")).resumed, true);
    assert.ok((await host.wait("answer")).text.includes(marker));
    host.send("ask Repeat only the sample marker from the prior message.");
    assert.ok((await host.wait("answer")).text.includes(marker));
    console.log("Same owner and marker confirmed");
  } finally { await guest.stop(); }
} finally { await host.stop(); }
