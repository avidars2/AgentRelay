// Shared by the kit's scripts: where state goes, and careful writing of configs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// AR12_ROOT, or ignored/ar12 of the checkout that holds this file.
export const root = resolve(process.env.AR12_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "../../ignored/ar12"));

// Writes files = { name: text } into folder. An existing file with other content
// may serve a live test, so without force nothing at all is written.
export function writeConfigs(folder, files, force) {
  console.log(`target folder: ${folder}`);
  const differs = Object.keys(files).filter(name => existsSync(join(folder, name)) && readFileSync(join(folder, name), "utf8") !== files[name]);
  if (differs.length && !force) {
    console.error(`Refused. These exist with other content: ${differs.join(", ")}\nGive --force to overwrite them, or set AR12_ROOT to another folder.`);
    process.exit(1);
  }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), text);
  }
}
