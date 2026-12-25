// The relay as a program. It writes one line of JSON for each event and stops on SIGTERM and
// SIGINT. It must run as exactly one process, because the rooms are in its memory.
import { readConfig, tellable } from "./config.js";
import { createRelay } from "./server.js";

const write = (entry: object) => { process.stdout.write(`${JSON.stringify(entry)}\n`); };
// A log that nobody reads any more ends nothing.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});

// Node would print the error with everything that hangs on it, and that may be a request.
for (const event of ["uncaughtException", "unhandledRejection"]) {
  process.on(event, () => {
    write({ event: "failed" });
    process.exit(1);
  });
}

try {
  const { port, host, ...options } = readConfig(process.env);
  const relay = createRelay({ ...options, log: write });
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => void relay.stop().then(() => process.exit(0)));
  }
  const taken = await relay.listen(port, host);
  // Only a port that the system chose is new to whoever set the others.
  write(port === 0 ? { event: "listening", port: taken } : { event: "listening" });
} catch (error) {
  process.stderr.write(`The relay did not start. ${tellable(error)}\n`);
  process.exit(1);
}
