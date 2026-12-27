// Makes the folder that is pushed to a host: the built relay, the built page and what the host needs to
// start them. The host then builds nothing. docs/ar11/deploy.md has the steps around it.
//   node relay/assemble.mjs <folder of the built page> <new folder>
// It needs the packages of the root, for the compiler. It asks for no setting and uses no network.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const read = name => JSON.parse(readFileSync(join(here, name), "utf8"));
const start = "dist/relay/src/main.js";
// The host takes the newest Node 24 at each push. Without this line it would take another major version.
const engines = { node: "24.x" };

async function assemble(page, to) {
  const compiler = createRequire(import.meta.url).resolve("typescript/lib/tsc.js");
  execFileSync(process.execPath, [compiler, "-p", here, "--outDir", join(to, "dist"), "--declaration", "false"], { stdio: ["ignore", "inherit", "inherit"] });

  // The relay's own check of the folder, so that a page it would refuse never reaches the host. The name and
  // the room are made up. What is copied is the page as it was built: the relay puts the real ones in at its start.
  const { loadPage } = await import(pathToFileURL(join(to, "dist/relay/src/page.js")).href);
  for (const target of loadPage(page, { name: "relay.example.org", rooms: ["A".repeat(43)], secure: true }).keys()) {
    const file = target === "/" ? "index.html" : target.slice(1);
    mkdirSync(dirname(join(to, "page", file)), { recursive: true });
    copyFileSync(join(page, file), join(to, "page", file));
  }

  // No scripts: a host runs one named "build" by itself.
  const { name, version, type, dependencies, license } = read("package.json");
  const lock = read("package-lock.json");
  Object.assign(lock.packages[""], { engines });
  const write = (file, text) => writeFileSync(join(to, file), text, { flag: "wx" });
  write("package.json", `${JSON.stringify({ name, version, private: true, type, engines, dependencies, license }, null, 2)}\n`);
  write("package-lock.json", `${JSON.stringify(lock, null, 2)}\n`);
  write("Procfile", `web: node ${start}\n`);
  write(".gitignore", "/node_modules/\n");
}

const [page, folder, ...more] = process.argv.slice(2);
if (!page || !folder || more.length > 0) {
  console.error("It needs the folder of the built page and the name of a new folder.");
  process.exit(1);
}
const to = resolve(folder);
// Fails when it exists, so nothing is written over and nothing old is pushed with it.
try { mkdirSync(to); } catch (error) {
  console.error(`The new folder could not be made. The system said ${error.code}.`);
  process.exit(1);
}
try { await assemble(resolve(page), to); } catch (error) {
  rmSync(to, { recursive: true, force: true });
  console.error(`Nothing was made. ${error.message}`);
  process.exit(1);
}
