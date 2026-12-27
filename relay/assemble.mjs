// Makes the folder that is pushed to a host: the built relay, the built page and what the host needs to
// start them. The host then builds nothing. docs/ar11/deploy.md has the steps around it.
//   node relay/assemble.mjs <folder of the built page> <new folder>
// It needs Git and the packages of the root, for the compiler. It asks for no setting and uses no network.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const read = name => JSON.parse(readFileSync(join(here, name), "utf8"));
const start = "dist/relay/src/main.js";
// The host takes the newest Node 24 at each push. Without this line it would take another major version.
const engines = { node: "24.x" };

// Else the folder would hold something that no revision has. Only the page cannot be told: it is built before.
function cleanRevision() {
  const git = (...args) => execFileSync("git", ["-C", here, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  let changed, unknown, revision;
  try {
    changed = git("status", "--porcelain", "--untracked-files=all", "--", ".", "../dashboard");
    // Also those that a rule of Git ignores, because the compiler takes them all the same.
    unknown = git("ls-files", "--others", "--", "src", "../dashboard/src");
    revision = git("rev-parse", "HEAD");
  } catch { throw Error("Git could not tell the revision of this clone."); }
  if (changed) throw Error("There are changes or new files in relay/ or dashboard/ that are in no commit.");
  if (unknown) throw Error(`Git ignores files that are in no commit. Seen from relay/ they are:\n${unknown}`);
  return revision;
}

// What the page consists of: index.html, the files that it names, and those that they name. Anything else in
// the folder is left out, because the relay would serve it to everybody.
function partsOf(files) {
  const index = files.get("/").body.toString("utf8");
  if (!/<script [^>]*src="\/assets\//.test(index)) throw Error("The page names no script.");
  // Every name in index.html is an address in quotes that begins with one slash, or the page is not understood.
  for (const [, value] of index.matchAll(/\s(?:src|srcset|href)\s*=\s*("[^"]*"|[^\s>]+)/gi)) {
    if (!/^"\/[\w.-][\w./-]*"$/.test(value)) throw Error(`The page names something in a way that is not known here: ${value}`);
  }
  const parts = new Set(["/"]);
  for (const target of parts) {
    if (!/\.(js|css)$|^\/$/.test(target)) continue;
    const named = target === "/" ? /\s(?:src|srcset|href)\s*=\s*"([^"]+)"/gi
      : /["'`(]((?:\/?assets\/|\.\.?\/)[\w./-]+\.(?:js|css|json|txt|svg|png|jpg|webp|ico|woff2|webmanifest))["'`)]/g;
    for (const [, name] of files.get(target).body.toString("utf8").matchAll(named)) {
      // "assets/..." is seen from the top, "./..." and "../..." from the file that says it.
      const part = new URL(name.replace(/^assets\//, "/assets/"), `https://relay.example.org${target}`).pathname;
      if (!files.has(part)) throw Error(`The page names a file that is not there: ${part.slice(1)}`);
      parts.add(part);
    }
  }
  return parts;
}

async function assemble(page, to) {
  const revision = cleanRevision();
  const compiler = createRequire(import.meta.url).resolve("typescript/lib/tsc.js");
  execFileSync(process.execPath, [compiler, "-p", here, "--outDir", join(to, "dist"), "--declaration", "false"], { stdio: ["ignore", "inherit", "inherit"] });

  // The relay's own check of the folder, so that a page it would refuse never reaches the host. The name and
  // the room are made up. What is copied is the page as it was built: the relay puts the real ones in at its start.
  const { loadPage } = await import(pathToFileURL(join(to, "dist/relay/src/page.js")).href);
  for (const target of partsOf(loadPage(page, { name: "relay.example.org", rooms: ["A".repeat(43)], secure: true }))) {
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
  // The two folders by name, because a rule for all repositories of this computer often leaves out "dist".
  write(".gitignore", "!/dist/\n!/page/\n/node_modules/\n.DS_Store\n");
  const count = readdirSync(to, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).length;
  console.log(`Made from revision ${revision}: ${count} files.`);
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
