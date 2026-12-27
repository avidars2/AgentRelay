// The starter of a try in a process of its own, for the browser run of step 7d. The store is a
// stand-in that outlives a restart of the service, as the one of a computer does. One command at a time over
// the channel to the parent. When the parent is gone, this ends too.
import "./no-client.js";
import "./no-store.js";
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Identity, receive, send } from "../src/wire.js";
import { startTry, type Try } from "../try/start.js";
import { memoryCredentials } from "./ar4-devices-kit.js";

const [folder, assets] = process.argv.slice(2);
if (!folder || !assets || !process.send) throw Error("Run by dashboard/e2e/support/path-kit.ts only");
const visitorFolder = "/workshop/harbour/rope-store";
const { store } = memoryCredentials(), said: string[] = [], log: string[] = [];
let it: Try | null = null;
const stateOf = (name: string) => join(folder, "state", name);
// The same chat again after a restart.
const visitor = new Identity();
let guest: Socket | null = null;
const commands = {
  async start() {
    it = await startTry({ folder, assets, credentials: store, say: text => { said.push(text); }, log: ({ event }) => { log.push(event); } });
    return { origin: it.origin, page: it.page, relayAddress: it.relayAddress };
  },
  async stop() { await it?.stop(); it = null; },
  launch: async () => it!.launch(),
  link: async () => it!.link(),
  view: async () => it!.view(),
  relayOff: () => it!.relayOff(),
  relayOn: () => it!.relayOn(),
  told: async () => ({ said, log }),
  // One more made-up chat, which says that it works in a folder. Gives its fingerprint. A session is for the test.
  async visit() {
    const socket = guest = connect(stateOf("tasks.sock"));
    const frames: unknown[] = [];
    let heard = () => {};
    receive(socket, frame => { frames.push(frame); heard(); }, 32_768);
    const next = () => new Promise<unknown>((done, fail) => {
      const look = () => {
        if (!frames.length) return;
        // The next one is for whoever asks next.
        heard = () => {};
        done(frames.shift());
      };
      heard = look;
      socket.once("close", () => fail(Error("The chat was not let in")));
      look();
    });
    send(socket, visitor.prove(await next(), "AR3"));
    await next();
    send(socket, { op: "text", id: 1, call: "hello", client: "other", folder: visitorFolder });
    await next();
    return { fingerprint: visitor.fingerprint, folder: visitorFolder };
  },
  async leave() { guest?.destroy(); guest = null; },
  // While the service is stopped: as if the computer had been off until every working session was over.
  async sessionsEnd() {
    if (it) throw Error("Stop the service first");
    const db = new DatabaseSync(stateOf("tasks.sqlite"));
    try { db.prepare("UPDATE task_grants SET expires = ? WHERE expires > 0").run(Date.now() - 1); } finally { db.close(); }
  },
  // The next key of a room cannot be read. No link can be made then, as with a computer whose
  // cryptography is broken, and the service cannot go on.
  async breakLink() {
    const { createPrivateKey } = crypto;
    crypto.createPrivateKey = (...given) => {
      if (!Error().stack!.includes("roomKeyOf")) return createPrivateKey(...given);
      crypto.createPrivateKey = createPrivateKey;
      syncBuiltinESMExports();
      throw Error("Made to fail by a test");
    };
    syncBuiltinESMExports();
  }
};
export type Commands = { [K in keyof typeof commands]: Awaited<ReturnType<(typeof commands)[K]>> };
process.on("message", async (name: keyof typeof commands) => {
  try { process.send!({ value: await commands[name]() ?? null }); } catch (error) { process.send!({ error: String(error) }); }
});
process.once("disconnect", () => { void Promise.resolve(it?.stop()).finally(() => process.exit(0)); });
process.send({ value: "ready" });
