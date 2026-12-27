// Starts the relay as a program of its own, for the attack run. The kit of the joined service takes
// away every way to start a program in its process. So this file is imported before that kit and
// keeps the one it needs, which starts the relay and nothing else. Loopback and free ports only.
// It cannot import no-store.ts itself: that one waits for something, and the kit would come first.
// The relay loads it as every child does.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
// So that the build of the tests has the program too. Nothing of it runs here.
import type {} from "../relay/src/main.js";
import { noStore } from "./helpers.js";

const start = spawn;
const program = fileURLToPath(new URL("../relay/src/main.js", import.meta.url));
// Tells the parent what the process holds when it asks.
const before = `data:text/javascript,${encodeURIComponent(`
  process.on("message", id => {
    globalThis.gc?.();
    process.send({ id, rss: process.memoryUsage.rss(), heap: process.memoryUsage().heapUsed });
  });
  process.channel?.unref();
`)}`;
export type Held = { id: number; rss: number; heap: number };
export type RelayProgram = Awaited<ReturnType<typeof startRelayProgram>>;

export async function startRelayProgram(t: { after(run: () => unknown): void }, given: { name: string; room: string; page: string; behindProxy: boolean }) {
  const child = start(process.execPath, ["--expose-gc", ...noStore(), "--import", before, program], {
    env: { AGENTRELAY_RELAY_NAME: given.name, AGENTRELAY_RELAY_ROOMS: given.room, AGENTRELAY_RELAY_PAGE: given.page, AGENTRELAY_RELAY_HOST: "127.0.0.1", PORT: "0",
      ...given.behindProxy ? { AGENTRELAY_RELAY_BEHIND_PROXY: "yes" } : {} },
    stdio: ["ignore", "pipe", "pipe", "ipc"]
  });
  t.after(() => { child.kill("SIGKILL"); });
  const ended = new Promise<void>(done => child.once("close", () => done()));
  let out = "", asked = 0;
  const port = await new Promise<number>((done, failed) => {
    for (const stream of [child.stdout!, child.stderr!]) stream.setEncoding("utf8").on("data", (text: string) => {
      out += text;
      const found = /"event":"listening".*?"port":(\d+)/.exec(out);
      if (found) done(Number(found[1]));
    });
    void ended.then(() => failed(Error(`The relay ended: ${out}`)));
  });
  return {
    port, ended, pid: child.pid!,
    out: () => out,
    held: () => new Promise<Held>(done => {
      const id = ++asked;
      const hear = (message: unknown) => {
        const held = message as Held;
        if (held.id !== id) return;
        child.off("message", hear);
        done(held);
      };
      child.on("message", hear);
      child.send(id);
    }),
    // As a host does it.
    async end() { child.kill("SIGTERM"); await ended; }
  };
}
