// The relay as a program. It writes one line of JSON for each event and stops on SIGTERM and
// SIGINT. It must run as exactly one process, because the rooms are in its memory.
import { enoughFiles, readConfig, tellable } from "./config.js";
import { createRelay } from "./server.js";

const write = (entry: object) => { process.stdout.write(`${JSON.stringify(entry)}\n`); };
// A log that nobody reads any more ends nothing.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});

// Node would print the error with everything that hangs on it, and that may be a request.
// A promise that nobody looked after comes here too.
process.on("uncaughtException", () => {
  write({ event: "failed" });
  process.exit(1);
});

// The limit of open files that holds now. Node tells it only in a report about the whole process, so
// the environment and the network are left out of that, and nothing else of it is used.
function openFiles(): unknown {
  try {
    const report = Object.assign(process.report, { excludeEnv: true, excludeNetwork: true });
    return (report.getReport() as { userLimits?: { open_files?: { soft?: unknown } } }).userLimits?.open_files?.soft;
  } catch {
    return undefined;
  }
}

let ending = false;
try {
  if (!enoughFiles(openFiles())) write({ event: "openFilesUnknown" });
  const { port, host, ...options } = readConfig(process.env);
  const relay = createRelay({ ...options, log: write });
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => {
      ending = true;
      void relay.stop().then(() => process.exit(0));
    });
  }
  const taken = await relay.listen(port, host);
  // Only a port that the system chose is new to whoever set the others.
  write(port === 0 ? { event: "listening", port: taken } : { event: "listening" });
} catch (error) {
  // Told to stop while it started, it ends as it does later.
  if (!ending) {
    process.stderr.write(`The relay did not start. ${tellable(error)}\n`);
    process.exit(1);
  }
}
