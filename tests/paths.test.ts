import assert from "node:assert/strict";
import { lstatSync, symlinkSync } from "node:fs";
import { test } from "node:test";
import { checkDirectory } from "../src/paths.js";
import { disposable } from "./helpers.js";

test("state and IPC require a private user directory", t => {
  const dir = disposable(t);
  checkDirectory(dir + "/private", true);
  assert.equal(lstatSync(dir + "/private").mode & 0o077, 0);
  symlinkSync(dir + "/private", dir + "/alias");
  assert.throws(() => checkDirectory(dir + "/alias"), /Private/);
  assert.throws(() => checkDirectory("/private/tmp"), /Private/);
});
