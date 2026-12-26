// The assembled service in a process of its own, for a test that kills it.
// Takes the state directory, the page and the time that it is there. The credential store is the
// disposable in-memory one, and only a temporary directory is used.
import "./no-store.js";
import { assemble } from "../src/dashboard/assembly.js";
import { loopback, memoryCredentials } from "./ar4-devices-kit.js";
import { journalWith } from "./store-journal.js";

// What is killed here has the journal of the product.
journalWith(() => {});
const [stateDirectory, assets, now] = process.argv.slice(2);
if (!stateDirectory || !assets || !now) throw Error("State directory, page and time required");
await assemble({
  stateDirectory, assets, clock: () => Number(now), showLink() {}, name: "Studio", machine: { name: "Studio desk", platform: "macOS" },
  pairing: { address: loopback, credentials: memoryCredentials().store }
});
console.log("ready");
