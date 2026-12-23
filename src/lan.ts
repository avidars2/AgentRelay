import { createInterface } from "node:readline";
import { discover } from "./lan-discovery.js";
import { LanPeer, identity, localAddress } from "./lan-peer.js";

const [mode, address, port] = process.argv.slice(2);
if (!address || !localAddress(address) || (mode !== "host" && mode !== "guest")) {
  throw Error("Choose host or guest and a local private IPv4 address");
}
const show = (value: object) => console.log(JSON.stringify(value));
const keys = await identity();
const input = createInterface({ input: process.stdin, terminal: false });
let stopDiscovery: (() => void) | undefined;
const peer = new LanPeer(keys, address, (event, sequence) => {
  show({ event, sequence });
  if (event === "closed") input.close();
});
process.once("SIGINT", () => input.close());
process.once("SIGTERM", () => input.close());
try {
  const listening = mode === "host" ? await peer.listen(Number(port ?? 0)) : undefined;
  show({ event: "ready", pin: keys.pin, address, port: listening });
  for await (const line of input) {
    const [command, first, second] = line.trim().split(/\s+/);
    if (command === "stop") break;
    try {
      switch (command) {
        case "pair": peer.pair(first ?? ""); break;
        case "connect": peer.dial(first ?? "", Number(second)); break;
        case "discover":
          stopDiscovery?.();
          stopDiscovery = discover(address, listening, show);
          show({ event: listening ? "advertising" : "searching" });
          break;
        case "manual": stopDiscovery?.(); stopDiscovery = undefined; break;
        case "ping": peer.ping(); break;
        case "replay": peer.ping(true); break;
        case "drop": peer.drop(); break;
        case "revoke": peer.revoke(); break;
        case "status": show(peer.status()); break;
        default: show({ event: "invalid" });
      }
    } catch {
      show({ event: "denied" });
    }
  }
} finally {
  stopDiscovery?.();
  peer.close();
  process.stdin.destroy();
}
