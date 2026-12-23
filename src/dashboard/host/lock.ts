import { randomUUID } from "node:crypto";
import { linkSync, lstatSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const lockName = "dashboard-host.lock";
export const takeoverName = "dashboard-host.takeover";

export type LockProbe = {
  platform: NodeJS.Platform;
  pid: number;
  // Undefined where the platform has no user ids.
  uid: number | undefined;
  alive(pid: number): boolean;
};

const system: LockProbe = {
  platform: process.platform,
  pid: process.pid,
  uid: process.getuid?.(),
  alive(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      // Anything but "no such process" may be a live host of another user.
      return (error as NodeJS.ErrnoException).code !== "ESRCH";
    }
  }
};

const running = (pid?: number) => Error(
  `Another dashboard host is already running for this workspace${pid ? ` (process ${pid})` : ""}. ` +
  `Stop it first. If none is running, delete ${lockName} from the workspace state directory.`);

// Windows has no mode bits. There the user profile's access list protects
// the directory, and Node cannot inspect it.
function requirePrivate(directory: string, probe: LockProbe) {
  const stat = lstatSync(directory, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) throw Error("The workspace state directory does not exist.");
  if (probe.platform !== "win32" && (stat.uid !== probe.uid || (stat.mode & 0o077))) {
    throw Error("The workspace state directory must belong to this user and be closed to others.");
  }
}

function owner(text: string): number | null {
  try {
    const pid: unknown = JSON.parse(text).pid;
    return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

// Puts a complete file in place in one step, or returns false when the name
// is taken. A crash can never leave a lock without its owner in it.
function place(path: string, text: string): boolean {
  const draft = `${path}.${randomUUID()}`;
  writeFileSync(draft, text, { flag: "wx", mode: 0o600 });
  try {
    linkSync(draft, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return false;
  } finally {
    rmSync(draft);
  }
}

function read(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return null;
  }
}

// One host per workspace. Returns the release function. A lock left by a
// process that no longer exists is replaced. Anything unclear fails closed.
export function acquireLock(directory: string, probe: LockProbe = system): () => void {
  requirePrivate(directory, probe);
  const path = join(directory, lockName);
  const mine = JSON.stringify({ pid: probe.pid, id: randomUUID() });
  const release = () => {
    // Never remove a lock that someone else now holds.
    try { if (readFileSync(path, "utf8") === mine) rmSync(path); } catch { /* already gone */ }
  };
  if (place(path, mine)) return release;
  const found = read(path);
  const pid = found === null ? null : owner(found);
  if (pid === null) throw running();
  if (probe.alive(pid)) throw running(pid);

  // Only the holder of the takeover file may remove a lock that is not its
  // own. So the stale lock judged above cannot be swapped for a live one
  // between the second look and its removal, however many hosts start.
  const takeover = join(directory, takeoverName);
  if (!place(takeover, mine)) {
    throw Error(`Another dashboard host is starting for this workspace. Try again. If none is running, delete ${takeoverName} ` +
      "from the workspace state directory.");
  }
  try {
    if (read(path) !== found) throw running();
    rmSync(path);
    // A host that starts right now may still be first. Then it wins.
    if (!place(path, mine)) throw running();
    return release;
  } finally {
    rmSync(takeover);
  }
}
