import { join } from "node:path";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { checkDirectory, directory, socketPath } from "./paths.js";
import { failure, role } from "./protocol.js";
import { Store } from "./store.js";
import { Relay } from "./relay.js";

process.umask(0o077);
checkDirectory(directory, true);
if (Buffer.byteLength(socketPath) > 103) throw new Error("Socket path too long");
const restart = process.argv[2] === "--restart-on-offline-submit";
const server = createServer();
server.on("error", error => {
  console.error("Cannot listen. Check permissions or an existing/stale socket.", (error as NodeJS.ErrnoException).code);
  process.exitCode = 1;
});

// Bind first so a second service cannot run recovery on a live store.
server.listen(socketPath, () => {
  let stopping = false;
  const relay = new Relay(new Store(join(directory, "relay.sqlite")), restart ? () => {
    console.log("Offline submission committed. Stopping for one restart.");
    setTimeout(() => stop(75), 250);
  } : undefined);
  const input = createInterface({ input: process.stdin });
  function stop(code: number) {
    if (stopping) return;
    stopping = true;
    console.log(JSON.stringify(relay.status()));
    input.close();
    // Readline only pauses stdin. Release the pipe even if its writer stays open.
    process.stdin.destroy();
    server.close();
    relay.close();
    process.exitCode = code;
  }
  server.on("connection", stream => relay.connect(stream));
  process.on("SIGINT", () => stop(0));
  process.on("SIGTERM", () => stop(0));
  console.log("Ready. Commands: status | pair game|unreal FINGERPRINT | revoke game|unreal | stop");
  input.on("line", line => {
    const [cmd, name, fingerprint, ...extra] = line.trim().split(/\s+/);
    try {
      if (cmd === "stop" && !name) return stop(0);
      if (cmd === "status" && !name) return console.log(JSON.stringify(relay.status()));
      if (cmd === "pair" && fingerprint && !extra.length) relay.pair(role.parse(name), fingerprint);
      else if (cmd === "revoke" && !fingerprint) relay.revoke(role.parse(name));
      else return console.log("Invalid command");
      console.log("Updated", name);
    } catch (error) { console.log(failure(error)); }
  });
});
