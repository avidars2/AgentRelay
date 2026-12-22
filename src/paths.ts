import { homedir } from "node:os";
import { join } from "node:path";
import { lstatSync, mkdirSync } from "node:fs";

export const directory = join(homedir(), "Library/Application Support/AgentRelay/ar1");
export const socketPath = join(directory, "relay.sock");

export function checkDirectory(path: string, create = false) {
  if (create) mkdirSync(path, { mode: 0o700, recursive: true });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) {
    throw new Error("Private user-owned directory required");
  }
}
