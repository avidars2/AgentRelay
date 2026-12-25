// #41. A task that refers to a repository, from the operator's request to the
// checked revision, through the composed service. The repository is a
// disposable one. AgentRelay only carries its name and a commit as text.
import { toolsPath } from "./no-client.js";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";

// Neither hooks, signing nor settings of whoever runs this.
export function gitIn(directory: string, home: string) {
  return (...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
    "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
  { cwd: directory, encoding: "utf8", env: { PATH: toolsPath, HOME: home, GIT_CONFIG_NOSYSTEM: "1" } }).trim();
}

// repository holds fixtures/message.txt in its HEAD commit and is only read
// and changed here, by the part of the agent.
export async function rehearse(t: TestContext, repository: string, name: string) {
  const f = await assembled(t);
  const { builder } = await f.team();
  const git = gitIn(repository, f.root);
  const base = git("rev-parse", "HEAD");
  const reference = `${name}@${base}`;
  const [one, two] = [await f.tab(), await f.tab()];
  const text = `Add the line ACK 001 to fixtures/message.txt on ${base.slice(0, 12)}`;
  const id = await f.running(builder, { title: "Acknowledge fixture 001", instruction: text, repository: reference,
    resources: ["sample"] });

  // The agent reads the task as sent and works from the commit that it names.
  const { job } = await builder.call({ op: "read", id }) as unknown as { job: { instruction: string } };
  assert.equal(job.instruction, text);
  const file = join(repository, "fixtures", "message.txt");
  const expected = readFileSync(file, "utf8") + "ACK 001\n";
  writeFileSync(file, expected);
  git("add", "--", "fixtures/message.txt");
  git("commit", "-q", "-m", "Acknowledge fixture 001");
  const revision = git("rev-parse", "HEAD");
  assert.equal((await f.step(builder, "report", id, { evidence: revision })).phase, "verification");

  // Both tabs name the same repository and commit, and the operator checks them.
  for (const tab of [one, two]) {
    const view = await tab.shows(seen => seen.tasks.find(item => item.id === id)?.phase === "verification", "the report");
    const row = view.tasks.find(item => item.id === id)!;
    assert.deepEqual([row.repository, row.report, row.resources], [reference, revision, ["sample"]]);
  }
  const reported = f.row(id).report!;
  assert.equal(git("rev-parse", `${reported}^`), base);
  assert.equal(git("diff", "--name-only", base, reported), "fixtures/message.txt");
  assert.equal(git("show", `${reported}:fixtures/message.txt`) + "\n", expected);
  confirmed(await f.operate("verify", id, { evidence: `Checked ${reported.slice(0, 12)} and its parent` }));

  // The reference and the evidence are still there after a restart.
  await f.restart();
  const row = f.row(id);
  assert.deepEqual([row.phase, row.repository, row.report], ["completed", reference, revision]);
  assert.equal(git("status", "--porcelain"), "");
  return { base, revision };
}
