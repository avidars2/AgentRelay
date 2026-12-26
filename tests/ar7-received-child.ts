// The child process of the received folder for tests. The only difference to the real one is that
// the look for a project ends at ignored/, because this checkout is a project itself. A file called "hang"
// in the made-up computer holds it up until it is ended, like a question of the system on the screen. One called
// "wait" holds it up only while it is there. "hang-folders" holds it up while it makes the folders of a transfer, and "hang-name" before the final name.
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serveReceived } from "../src/dashboard/transfer/received-child.js";

const top = resolve(dirname(fileURLToPath(import.meta.url)), "../../ignored");
let root = "";
process.once("message", (ask: { rules: { places: { home: string } } }) => { root = resolve(ask.rules.places.home, "../.."); });
const held = (name: string) => root && existsSync(join(root, name));
const wait = () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); };
serveReceived({
  top,
  between(moment) { if (moment === "make" && process.cwd().includes(".incoming-")) while (held("hang-folders")) wait(); if (moment === "name") while (held("hang-name")) wait(); },
  stat(stats) { if (held("hang")) for (;;) wait(); while (held("wait")) wait(); return stats; }
});
