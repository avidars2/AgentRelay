import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync
} from "node:fs";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { disposable } from "./helpers.js";

const installer = resolve("scripts/install-hooks.mjs");
const limit = { timeout: 15_000 };

// Build the child environment from nothing. Inherited GIT_* variables or a
// real home directory could otherwise redirect a write to the user's files.
function fixture(t: TestContext) {
  const root = disposable(t);
  const home = join(root, "home");
  mkdirSync(home);
  const globalConfig = join(home, ".gitconfig");
  const env = {
    PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: join(home, ".config"),
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: globalConfig,
    GIT_CEILING_DIRECTORIES: root, GIT_TERMINAL_PROMPT: "0"
  };
  function run(cwd: string, command: string, ...args: string[]) {
    const result = spawnSync(command, args,
      { cwd, env, encoding: "utf8", timeout: 5000, killSignal: "SIGKILL" });
    assert.equal(result.error, undefined);
    return result;
  }
  function git(cwd: string, ...args: string[]) {
    const result = run(cwd, "git", ...args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  return {
    root, globalConfig, git,
    repository(name: string) {
      const directory = join(root, name);
      mkdirSync(directory);
      git(directory, "init", "--quiet", "--template=");
      // Git normally supplies inactive samples. Create one explicitly so the
      // result does not depend on the machine's Git template.
      const hooks = join(directory, ".git/hooks");
      mkdirSync(hooks);
      writeFileSync(join(hooks, "pre-commit.sample"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      return directory;
    },
    install: (cwd: string) => run(cwd, process.execPath, installer),
    localPath: (cwd: string) => run(cwd, "git", "config", "--local", "--get-all", "core.hooksPath")
  };
}

// Every path, mode and byte below a directory, including Git's own files.
function snapshot(root: string) {
  return readdirSync(root, { recursive: true, encoding: "utf8" }).sort().map(name => {
    const path = join(root, name);
    const stat = lstatSync(path);
    return [name, stat.mode, stat.isFile() ? readFileSync(path, "base64") : null];
  });
}

test("a fresh repository enables hooks for that clone only", limit, t => {
  const f = fixture(t);
  const target = f.repository("target");
  const other = f.repository("other");
  const untouched = snapshot(other);
  const result = f.install(target);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /in this clone only/);
  assert.equal(f.git(target, "config", "--show-scope", "--get", "core.hooksPath"),
    "local\t.githooks");
  assert.deepEqual(snapshot(other), untouched);
  assert.equal(f.localPath(other).status, 1);
  assert.equal(existsSync(f.globalConfig), false);
});

test("repeated installation changes nothing", limit, t => {
  const f = fixture(t);
  const target = f.repository("target");
  assert.equal(f.install(target).status, 0);
  const installed = snapshot(f.root);
  const repeated = f.install(target);
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.equal(f.localPath(target).stdout, ".githooks\n");
  assert.deepEqual(snapshot(f.root), installed);
});

for (const scope of ["local", "global"] as const) {
  test(`an existing ${scope} hooks path is refused and preserved`, limit, t => {
    const f = fixture(t);
    const target = f.repository("target");
    const custom = join(f.root, "custom-hooks");
    mkdirSync(custom);
    writeFileSync(join(custom, "pre-commit"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    f.git(target, "config", `--${scope}`, "core.hooksPath", custom);
    const before = snapshot(f.root);
    const result = f.install(target);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Review the existing Git hooks configuration/);
    assert.deepEqual(snapshot(f.root), before);
    assert.equal(f.git(target, "config", "--show-scope", "--get", "core.hooksPath"),
      `${scope}\t${custom}`);
  });
}

test("an active hook in the default directory is refused and preserved", limit, t => {
  const f = fixture(t);
  const target = f.repository("target");
  // Any active hook counts, not only pre-commit. This one leaves a file
  // behind if anything runs it.
  writeFileSync(join(target, ".git/hooks/post-checkout"),
    "#!/bin/sh\ntouch hook-ran\n", { mode: 0o755 });
  const before = snapshot(f.root);
  const result = f.install(target);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Existing hooks detected/);
  assert.deepEqual(snapshot(f.root), before);
  assert.equal(f.localPath(target).status, 1);
});
