import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkDirectory } from "../src/paths.js";
import { disposable } from "./helpers.js";

test("state and IPC require a private user directory", t => {
  const dir = disposable(t);
  const state = join(dir, "private");
  const alias = join(dir, "alias");
  checkDirectory(state, true);
  assert.equal(lstatSync(state).mode & 0o077, 0);
  symlinkSync(state, alias);
  assert.throws(() => checkDirectory(alias), /Private/);

  // Grant group access only inside the private disposable parent.
  chmodSync(state, 0o750);
  assert.throws(() => checkDirectory(state), /Private/);
});

test("disposable homes stay short and are removed after use", async t => {
  const longPath = join(disposable(t), "x".repeat(150));
  mkdirSync(longPath);
  t.mock.property(process, "env", { ...process.env, TMPDIR: longPath });
  let home = "";
  await t.test("socket path fits the macOS limit", child => {
    home = disposable(child);
    const socket = join(home, "Library/Application Support/AgentRelay/ar1/relay.sock");
    assert.ok(Buffer.byteLength(socket) < 104);
  });
  assert.ok(home);
  assert.equal(existsSync(home), false);
});
