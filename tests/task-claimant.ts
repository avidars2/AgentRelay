import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import { TaskJournal } from "../src/task-journal.js";
import { Denied } from "../src/protocol.js";

const { path, session } = workerData;
const db = new DatabaseSync(path, { timeout: 3000 });
const journal = new TaskJournal(db);
const task = journal.current("build");
parentPort!.once("message", () => {
  try {
    journal.apply("build", task.version, { kind: "accept", session }, 3);
    parentPort!.postMessage(session);
  } catch (error) {
    if (!(error instanceof Denied) || error.message !== "stale_version") throw error;
    parentPort!.postMessage("stale");
  } finally {
    db.close();
  }
});
parentPort!.postMessage("ready");
