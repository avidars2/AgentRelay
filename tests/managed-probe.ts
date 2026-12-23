// Manual only. This file is deliberately outside the *.test.js glob.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  lstatSync, mkdirSync, mkdtempSync,
  realpathSync, rmSync, writeFileSync
} from "node:fs";
import { join, resolve } from "node:path";
import { verifyEdit } from "./managed-fixture.js";
import { taskExchange } from "./task-exchange.js";
import { exchange } from "./managed-exchange.js";
import { startWorker } from "./managed-worker.js";
import { temporaryHome } from "./temp-home.js";

const live = process.argv[2] === "--terra";
if (!live && process.argv[2] !== "--offline") {
  throw Error("Choose --offline or explicitly authorize --terra");
}
const root = realpathSync(resolve("../AgentRelayTest"));
const fixtureRevision = "a98988b07a3959491ce7b5f9aba22a9651d57ee1";
const initial = execFileSync("git", [
  "-C", root, "show", fixtureRevision + ":fixtures/message.txt"
], { encoding: "utf8" });
const expected = initial + "ACK 001\n";
const scratch = join(root, "scratch");
mkdirSync(scratch, { recursive: true });
assert.equal(realpathSync(scratch), scratch);
assert.equal(lstatSync(scratch).isDirectory(), true);
const directory = mkdtempSync(join(scratch, "managed-"));
const path = join(directory, "message.txt");
const home = temporaryHome();
function git(...args: string[]) {
  return execFileSync("git", [
    "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
    "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    ...args
  ], {
    encoding: "utf8", cwd: directory,
    env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1" }
  });
}
function commit(message: string) {
  git("add", "--", "message.txt");
  git("commit", "-q", "-m", message);
  return git("rev-parse", "HEAD").trim();
}

try {
  git("init", "-q", "--template=", "-b", "main");
  writeFileSync(path, initial, { flag: "wx" });
  const base = commit("Sample before delivery");
  const worker = live ? await startWorker(directory) : undefined;
  try {
    const run = process.argv[3] === "--ar3" ? taskExchange : exchange;
    const summary = await run(home, async () => {
      if (worker) await worker.edit();
      else writeFileSync(path, expected);
      await worker?.close();
      verifyEdit(directory, expected);
      assert.equal(git("rev-parse", "HEAD").trim(), base);
      return commit("Acknowledge fixture 001");
    }, sha => {
      verifyEdit(directory, expected);
      assert.equal(git("rev-parse", "HEAD").trim(), sha);
      assert.equal(git("rev-parse", "HEAD^").trim(), base);
      assert.equal(git("diff", "--name-only", base, sha), "message.txt\n");
      assert.ok(git("show", sha + ":message.txt") === expected);
      assert.equal(git("status", "--porcelain"), "");
    });
    console.log("Verified exchange", {
      live, ...summary, file: "message.txt", added: "ACK 001", contentVerified: true
    });
  } finally {
    await worker?.close();
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
}
