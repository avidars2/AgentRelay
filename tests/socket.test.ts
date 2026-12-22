import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { adapter, disposable } from "./helpers.js";

test("Mac socket, manual pairing and automatic service restart with two adapters", { timeout: 12000 }, async t => {
  const home = disposable(t);
  const probe = createServer();
  try {
    probe.listen(home + "/probe.sock");
    await once(probe, "listening");
    probe.close();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES") return t.skip("Unix socket bind denied: " + code);
    throw error;
  }
  async function start(...args: string[]) {
    const child = spawn(process.execPath, ["dist/src/service.js", ...args], { env: { HOME: home } });
    t.after(() => { child.kill(); });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    assert.match((await lines.next()).value!, /^Ready/);
    return { child, lines };
  }
  const { child, lines } = await start("--restart-on-offline-submit");
  const game = await adapter(t, home);
  const unreal = await adapter(t, home);
  for (const [role, client] of [["game", game], ["unreal", unreal]] as const) {
    const { fingerprint } = await client.call("status");
    child.stdin.write(`pair ${role} ${fingerprint}\n`);
    assert.equal((await lines.next()).value, "Updated " + role);
    assert.equal((await client.call("status")).role, role);
  }
  await unreal.call("disconnect", { ms: 100 });
  assert.deepEqual((await game.call("status")).online, ["game"]);
  const id = randomUUID();
  const exit = once(child, "exit");
  assert.equal((await game.call("submit", { id })).duplicate, false);
  assert.equal((await exit)[0], 75);
  const second = await start();
  assert.equal((await unreal.call("inbox")).id, id);
  assert.equal((await game.call("submit", { id })).duplicate, true);
  const stopped = once(second.child, "exit");
  second.child.stdin.write("stop\n");
  assert.equal((await stopped)[0], 0);
});
