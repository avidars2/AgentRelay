// The relay of a practice try, in a process of its own that start.ts starts. It is the relay of this
// repository. Its own program speaks for https only, and here everything is on this computer, so it is made
// here with http. It ends when the process that started it is gone, however that ended.
import { tellable } from "../relay/src/config.js";
import { createRelay, type Relay } from "../relay/src/server.js";

export type Wanted = { name: string; room: string; folder: string; port: number };
export type Said = { event: "listening" } | { event: "failed"; why: string };

let relay: Relay | undefined;
const say = (what: Said, then = () => {}) => { process.send?.(what, then); };
// Ctrl+C reaches every process of the terminal. The service says goodbye through this one first.
for (const signal of ["SIGINT", "SIGHUP"] as const) process.on(signal, () => {});
const end = () => { void Promise.resolve(relay?.stop()).finally(() => process.exit(0)); };
process.once("SIGTERM", end);
process.once("disconnect", end);
process.once("message", async ({ name, room, folder, port }: Wanted) => {
  try {
    relay = createRelay({ name, rooms: [room], page: { folder }, behindProxy: false, plain: true, log() {} });
    await relay.listen(port, "127.0.0.1");
    say({ event: "listening" });
  } catch (error) {
    say({ event: "failed", why: tellable(error) }, () => process.exit(1));
  }
});
// Without a parent there is nothing to do here.
if (!process.send) process.exit(1);
