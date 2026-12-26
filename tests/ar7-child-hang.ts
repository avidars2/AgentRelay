// The child process of a transfer with one fault: before it opens a file it opens a named
// pipe that nobody writes to, and waits there without end. The pipe is called "pipe" and
// lies in the folder that has to hold the file. That folder is the last one it looked at.
import { constants, openSync } from "node:fs";
import { join } from "node:path";
import { serve } from "../src/dashboard/transfer/child.js";

let last = "";
serve({
  stat(stats, path) { last = path ?? last; return stats; },
  beforeOpen() { openSync(join(last, "pipe"), constants.O_RDONLY); }
});
