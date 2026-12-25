// Makes the folder for a static host that serves the page while the relay runs elsewhere:
//   node dist/relay/src/prepare.js <folder of the built page> <new folder>
// AGENTRELAY_RELAY_NAME and AGENTRELAY_RELAY_ROOMS are those of the relay.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readNameAndRooms, tellable } from "./config.js";
import { OptionError } from "./core.js";
import { loadPage, pageHeaders } from "./page.js";

try {
  const [from, to, ...more] = process.argv.slice(2);
  if (!from || !to || more.length > 0) throw new OptionError("It needs the folder of the built page and the name of a new folder.");
  const options = { ...readNameAndRooms(process.env), secure: true };
  const files = loadPage(from, options);
  // Fails when it exists, so nothing is ever written over and nothing old is left in it.
  mkdirSync(to);
  for (const [target, { body }] of files) {
    const path = join(to, target === "/" ? "index.html" : target);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body, { flag: "wx" });
  }
  // Some static hosts read this file. The policy is in the page itself too, for the others.
  const caches = [...files, ["/index.html", files.get("/")!] as const].map(([target, { cache }]) => `${target}\n  Cache-Control: ${cache}\n`);
  writeFileSync(join(to, "_headers"), [`/*\n${pageHeaders(options).map(([name, value]) => `  ${name}: ${value}\n`).join("")}`, ...caches].join(""), { flag: "wx" });
} catch (error) {
  process.stderr.write(`Nothing usable was made. ${tellable(error)}\n`);
  process.exitCode = 1;
}
