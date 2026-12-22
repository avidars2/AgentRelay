import { parentPort, workerData } from "node:worker_threads";
import { Store } from "../src/store.js";

const { path, id, gate } = workerData;
const store = new Store(path);
const session = store.session("b")!;
parentPort!.postMessage("ready");
Atomics.wait(gate, 0, 0, 5000);
parentPort!.postMessage(store.change(session, { op: "claim", id }).execute);
store.close();
