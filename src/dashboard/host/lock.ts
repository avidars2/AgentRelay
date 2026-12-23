import { randomUUID } from "node:crypto";
import { linkSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const lockName = "dashboard-host.lock";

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

// One host per workspace. Returns the release function. A lock left by a
// process that no longer exists is replaced. Anything unclear fails closed.
export function acquireLock(directory: string, probe: LockProbe = system): () => void {
  requirePrivate(directory, probe);
  const path = join(directory, lockName);
  const mine = JSON.stringify({ pid: probe.pid, id: randomUUID() });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(path, mine, { flag: "wx", mode: 0o600 });
      return () => {
        // Never remove a lock that someone else now holds.
        try { if (readFileSync(path, "utf8") === mine) rmSync(path); } catch { /* already gone */ }
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    let found: string;
    try { found = readFileSync(path, "utf8"); } catch { continue; }
    const pid = owner(found);
    if (pid === null) throw running();
    if (probe.alive(pid)) throw running(pid);
    // Set the stale lock aside in one step, then confirm it is the one that
    // was judged. A second starter may have replaced it in between.
    const aside = `${path}.${randomUUID()}`;
    try { renameSync(path, aside); } catch { continue; }
    const moved = readFileSync(aside, "utf8");
    if (moved !== found) {
      try { linkSync(aside, path); } catch { /* a newer lock is already in place */ }
      rmSync(aside);
      throw running(owner(moved) ?? undefined);
    }
    rmSync(aside);
  }
  throw running();
}
