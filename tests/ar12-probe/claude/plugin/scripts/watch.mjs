// Variants B and C: wait for trigger/<id>, then say the fixed notice.
//   watch.mjs rewake    started by a PostToolUse hook with asyncRewake; the id is in
//                       the tool's result on stdin; ends with code 2, once
//   watch.mjs monitor   started as a plugin monitor; the id is that of the joined chat
//                       whose server has the same client process as this program
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { dir, notice } = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../probe.json"), "utf8"));
const kind = process.argv[2];
mkdirSync(join(dir, "wakes"), { recursive: true, mode: 0o700 });
const note = (what, id) => appendFileSync(join(dir, "wakes", kind + ".jsonl"),
  JSON.stringify({ t: new Date().toISOString(), what, id, pid: process.pid, envNames: Object.keys(process.env).filter(key => /^CLAUDE/.test(key)).sort() }) + "\n");
const sleep = ms => new Promise(done => setTimeout(done, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const chat = id => { try { return JSON.parse(readFileSync(join(dir, "chats", id + ".json"), "utf8")); } catch { return null; } };
const trigger = id => join(dir, "trigger", id);

if (kind === "rewake") {
  let input = "";
  for await (const piece of process.stdin) input += piece;
  const id = /\\*"id\\*":\\*"([0-9a-f]{6})/.exec(JSON.stringify(JSON.parse(input).tool_response ?? null))?.[1];
  if (!id) { note("no id in the tool result"); process.exit(0); }
  const lock = join(dir, "wakes", `rewake-${id}.pid`);
  const other = existsSync(lock) ? Number(readFileSync(lock, "utf8")) : 0;
  if (other && alive(other)) process.exit(0);
  writeFileSync(lock, String(process.pid));
  process.once("exit", () => rmSync(lock, { force: true }));
  process.once("SIGTERM", () => process.exit(0));
  note("armed", id);
  while (!existsSync(trigger(id))) {
    if (!alive(chat(id)?.pid ?? -1)) { note("chat ended", id); process.exit(0); }
    await sleep(500);
  }
  note("exit 2", id);
  process.stderr.write(notice + "\n", () => process.exit(2));
} else {
  const above = new Set();
  for (let pid = process.ppid; pid > 1; ) {
    above.add(pid);
    pid = Number(execFileSync("/bin/ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8" }).trim());
  }
  note("started");
  const mine = () => readdirSync(join(dir, "chats")).map(name => chat(name.replace(/\.json$/, "")))
    .filter(entry => entry?.joined && above.has(entry.ppid) && alive(entry.pid)).sort((a, b) => b.joined.localeCompare(a.joined))[0]?.id;
  let said = 0;
  // The shell between the client and this program survives a killed client, so look at all of them.
  while ([...above].every(alive)) {
    const id = mine();
    if (id && existsSync(trigger(id))) {
      const made = statSync(trigger(id), { throwIfNoEntry: false })?.mtimeMs ?? said;
      if (made !== said) { said = made; note("line", id); console.log(notice); }
    }
    await sleep(500);
  }
}
