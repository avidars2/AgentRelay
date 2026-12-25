// Opt-in rehearsal with the public fixtures of the sibling AgentRelayTest:
//
//   node --test dist/tests/ar4-integration-rehearsal.js
//
// AGENTRELAY_TEST_REPO names another checkout than ../AgentRelayTest. Outside
// the *.test.js glob, so npm test never needs the sibling. It clones
// the pinned commit into a temporary directory and only reads the sibling.
import { toolsPath } from "./no-client.js";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { gitIn, rehearse } from "./ar4-integration-rehearse.js";
import { disposable, installedPackages } from "./helpers.js";

const revision = "a98988b07a3959491ce7b5f9aba22a9651d57ee1";
const sibling = realpathSync(resolve(process.env.AGENTRELAY_TEST_REPO ?? "../AgentRelayTest"));
const python = process.platform === "win32" ? ["py", "-3"] as const : ["python3"] as const;
// Without these, status could write a new index into the sibling.
const read = (...args: string[]) => execFileSync("git", ["--no-optional-locks", "-C", sibling, ...args], { encoding: "utf8", env: { ...process.env, PATH: toolsPath } }).trim();
const state = () => [read("rev-parse", "HEAD"), read("status", "--porcelain", "--ignored"), read("for-each-ref")];

test("fixtures-v1 of the sibling, copied: verification, the offline probe and a reference through the dashboard", async t => {
  const before = state();
  assert.equal(before[0], revision, "The sibling must be at fixtures-v1");
  const parent = disposable(t);
  const copy = join(parent, "AgentRelayTest");
  gitIn(parent, parent)("clone", "-q", "--no-hardlinks", "--no-checkout", sibling, copy);
  const git = gitIn(copy, parent);
  git("checkout", "-q", "--detach", revision);
  const verify = () => execFileSync(python[0], [...python.slice(1), join(copy, "verify.py")],
    { encoding: "utf8", env: { PATH: toolsPath, HOME: parent, PYTHONDONTWRITEBYTECODE: "1" } });
  const lines = verify().trim().split("\n");
  assert.equal(lines.length, 5);
  assert.ok(lines.every(line => line.startsWith("OK ")), lines.join("\n"));
  t.diagnostic(`verify.py on the copy: ${lines.length} OK`);

  // The probe looks for its sibling next to the folder that it runs in.
  const here = join(parent, "AgentRelay");
  mkdirSync(here);
  cpSync("dist", join(here, "dist"), { recursive: true });
  writeFileSync(join(here, "package.json"), '{"type":"module"}');
  symlinkSync(installedPackages(), join(here, "node_modules"), "junction");
  const probe = execFileSync(process.execPath, ["dist/tests/managed-probe.js", "--offline", "--ar3"],
    { cwd: here, encoding: "utf8", env: { PATH: toolsPath, HOME: parent }, timeout: 120_000 });
  for (const part of [/live: false/, /replayDenied: true/, /recovered: 1/, /contentVerified: true/]) assert.match(probe, part);
  assert.equal(git("status", "--porcelain"), "");
  t.diagnostic(`managed probe: ${probe.replace(/\s+/g, " ").trim()}`);

  const result = await rehearse(t, copy, "AgentRelayTest");
  assert.equal(result.base, revision);
  t.diagnostic(`reference through the dashboard: ${result.base} to ${result.revision}`);
  // The one changed sample is exactly what the verifier now reports.
  assert.throws(verify, (error: { stdout: string }) => /FAIL message\.txt/.test(error.stdout) && error.stdout.match(/OK /g)?.length === 4);

  assert.deepEqual(state(), before);
  assert.equal(existsSync(join(sibling, "__pycache__")), false);
});
