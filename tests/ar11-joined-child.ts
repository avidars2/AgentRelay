// For ar11-link-closed.test.ts, which starts this file as a child of its own, because the kits in here
// let no test of their process start a program. argv: "make" or "again", the state directory, and a file for
// the entries of the stand-in store. "make" turns remote access on in that directory, enrols a
// browser and stops. "again" starts there with those entries. Both print the digests that the relay
// was given.
import { readFileSync, writeFileSync } from "node:fs";
import { joinedKit } from "./ar11-joined-kit.js";

const [what, stateDirectory, secrets] = process.argv.slice(2) as [string, string, string];
const afters: (() => unknown)[] = [];
const it = await joinedKit({ after(run: () => unknown) { afters.push(run); } } as never, { options: { stateDirectory }, entries: what === "again" ? JSON.parse(readFileSync(secrets, "utf8")) as [string, string][] : [] });
if (what === "make") {
  await it.on();
  await it.enrol("Phone");
} else it.accept();
const listed = it.listed();
await it.stop();
if (what === "make") writeFileSync(secrets, JSON.stringify([...it.vault.kept]));
for (const run of afters) await run();
console.log(JSON.stringify(listed));
