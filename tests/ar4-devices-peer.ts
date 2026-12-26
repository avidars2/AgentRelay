// A second machine as its own process, for ar4-devices-process.test.ts.
// Loopback only. Its credential store is the disposable in-memory one. The
// parent hands the entries in on the first stdin line and reads them back,
// so they can outlive a killed process the way a real store would.
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { createDeviceProvider } from "../src/dashboard/devices/index.js";
import { loopback, memoryCredentials } from "./ar4-devices-kit.js";
import { journalWith } from "./store-journal.js";

// What is killed here has the journal of the product.
journalWith(() => {});
const [path, name] = process.argv.slice(2);
if (!path || !name) throw Error("Database path and machine name required");
const lines = createInterface({ input: process.stdin, terminal: false })[Symbol.asyncIterator]();
const vault = memoryCredentials(JSON.parse((await lines.next()).value ?? "{}"));
const db = new DatabaseSync(path);
const devices = createDeviceProvider({
  db, self: { name, platform: "Windows" }, address: loopback, credentials: vault.store
});
const show = (data: object) => console.log(JSON.stringify({
  ...data, machines: devices.list(), port: devices.port(), vault: Object.fromEntries(vault.kept)
}));
devices.onChange(() => show({ event: "change" }));
devices.onMessage((from, body) => show({ event: "message", from, body }));
await devices.start();
show({ event: "ready" });
for await (const line of lines) {
  const command = JSON.parse(line);
  if (command.dial) devices.dial(loopback, command.dial);
  if (command.act) show({ event: "outcome", outcome: await devices.act(command.act) });
  if (command.send) show({ event: "sent", sent: devices.send(command.send, command.body) });
  if (command.stop) break;
}
devices.close();
db.close();
process.stdin.destroy();
