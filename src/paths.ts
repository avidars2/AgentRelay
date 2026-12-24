import { homedir } from "node:os";
import { join, win32 } from "node:path";
import { lstatSync, mkdirSync } from "node:fs";

type Environment = Record<string, string | undefined>;

// Where this user's private state lives. Linux keeps the layout that existing
// installations already use. A Windows profile that does not name a local
// folder, or names one on a network, is refused.
export function applicationData(
  platform: NodeJS.Platform = process.platform, env: Environment = process.env, home = homedir()
) {
  if (platform !== "win32") return join(home, "Library/Application Support/AgentRelay");
  const local = env.LOCALAPPDATA;
  if (!local || !/^[A-Za-z]:[\\/]/.test(local)) throw new Error("Local application data folder required");
  return win32.join(local, "AgentRelay");
}

export const directory = join(applicationData(), "ar1");
export const socketPath = join(directory, "relay.sock");

export function checkDirectory(path: string, create = false) {
  if (create) mkdirSync(path, { mode: 0o700, recursive: true });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) {
    throw new Error("Private user-owned directory required");
  }
}
