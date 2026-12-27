// A stand-in for the credential store that several processes can share: a folder with one
// file for each entry. What the store does and how often it was asked is in files beside it.
// ar11-key-preload.ts puts it in the place of the real one in a child.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CredentialFailure, type SharedStore } from "../src/dashboard/devices/credentials.js";

// locked add: it can be read and takes nothing new. race: somebody else keeps the secret
// "faster" just before the new one arrives. held and held add: that call waits until the test
// chooses another mode, and then does what that one says.
export type Mode = "works" | "none" | "locked" | "locked add" | "damaged" | "race" | "held" | "held add";
export const faster = "7f".repeat(32);

export function folderStore(folder: string): SharedStore {
  const file = (name: string) => join(folder, "entries", name);
  const mode = () => readFileSync(join(folder, "mode"), "utf8") as Mode;
  const asked = async (what: string) => {
    appendFileSync(join(folder, "calls"), what + "\n");
    while (mode() === (what === "add" ? "held add" : "held")) await new Promise(done => setTimeout(done, 10));
    if (mode() === "locked") throw new CredentialFailure();
  };
  const read = (name: string) => existsSync(file(name)) ? readFileSync(file(name), "utf8") : null;
  return {
    capability() {
      appendFileSync(join(folder, "calls"), "capability\n");
      return mode() === "none" ? { available: false, reason: "None here" } : { available: true };
    },
    async get(name) {
      await asked("get");
      if (mode() === "damaged") throw new CredentialFailure(true);
      return read(name);
    },
    async add(name, secret) {
      await asked("add");
      if (mode() === "locked add") throw new CredentialFailure();
      try { writeFileSync(file(name), mode() === "race" ? faster : secret, { flag: "wx" }); } catch { /* It is there. */ }
      return read(name)!;
    },
    async set() { await asked("set"); throw Error("Nobody may replace a kept secret"); },
    async delete() { await asked("delete"); throw Error("Nobody may delete a kept secret"); }
  };
}

// Below root, which the test removes at its end.
export function vault(root: string) {
  const folder = join(root, "vault");
  mkdirSync(join(folder, "entries"), { recursive: true });
  const is = (mode: Mode) => writeFileSync(join(folder, "mode"), mode);
  is("works");
  writeFileSync(join(folder, "calls"), "");
  return { folder, is, store: () => folderStore(folder),
    calls: () => readFileSync(join(folder, "calls"), "utf8").split("\n").filter(Boolean),
    names: () => readdirSync(join(folder, "entries")).sort(),
    secret: (name: string) => readFileSync(join(folder, "entries", name), "utf8"),
    put: (name: string, secret: string) => writeFileSync(join(folder, "entries", name), secret) };
}
export type Vault = ReturnType<typeof vault>;

// The first arguments of node for a client: no-store.ts keeps the real store away whatever
// happens, and the program gets the stand-in in the folder.
export const withVault = ({ folder }: Vault) =>
  ["--import", new URL("./ar11-key-preload.js?folder=" + encodeURIComponent(folder), import.meta.url).href];
