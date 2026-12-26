import * as fs from "node:fs";
import { dirname, join } from "node:path";

export const permitName = "remote-access.permit";

// What this file uses of node:fs. Tests replace it to fail or to stop at each step.
export type Files = Pick<typeof fs, "openSync" | "readSync" | "writeFileSync" | "ftruncateSync" | "fsyncSync" |
  "closeSync" | "renameSync" | "unlinkSync" | "lstatSync" | "fstatSync">;

const { constants } = fs;
// Never through a link, and never waiting for the other end of a pipe. Windows has neither
// flag, so what was opened is also compared with what was looked at before.
const careful = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

// A small file without a secret. Remote access starts only while it names this machine and
// the epoch of the database. So a revoke that the database did not get still holds after a
// restart. Whatever else is found there means closed. [A7] rests on this too: only a return
// at the machine writes a new one.
export class Permit {
  readonly path: string;
  // A permit was deleted, and the directory could not be synced. After a power cut it could
  // stand there again, so "nothing there" is no proof then.
  private unsynced = false;

  constructor(directory: string, private readonly self: string, private readonly files: Files = fs,
    private readonly platform: string = process.platform) {
    this.path = join(directory, permitName);
  }

  private text(epoch: number) {
    return `${JSON.stringify({ version: 1, self: this.self, epoch })}\n`;
  }

  // Opens the permit, or gives undefined when there is no regular file. Throws when it
  // cannot tell.
  private open(flags: number): { file: number; size: bigint; names: bigint } | undefined {
    const seen = this.files.lstatSync(this.path, { bigint: true, throwIfNoEntry: false });
    if (!seen?.isFile()) return undefined;
    const file = this.files.openSync(this.path, flags | careful);
    try {
      const found = this.files.fstatSync(file, { bigint: true });
      if (!found.isFile() || found.ino !== seen.ino || found.dev !== seen.dev) throw Error("The permit was replaced");
      return { file, size: found.size, names: found.nlink };
    } catch (error) {
      this.close(file);
      throw error;
    }
  }

  // Compared as a whole, so nothing in the file is interpreted. Its size comes first, so a
  // large one is not read.
  allows(epoch: number): boolean {
    let file: number | undefined;
    try {
      const right = Buffer.from(this.text(epoch));
      const found = this.open(constants.O_RDONLY);
      file = found?.file;
      if (!found || found.size !== BigInt(right.length)) return false;
      const text = Buffer.alloc(right.length + 1);
      const length = this.files.readSync(found.file, text, 0, text.length, 0);
      return text.subarray(0, length).equals(right);
    } catch {
      return false;
    } finally {
      this.close(file);
    }
  }

  // The last step before memory. After false the caller destroys whatever is there.
  write(epoch: number): boolean {
    const draft = this.path + ".new";
    let file: number | undefined;
    try {
      this.unlink(draft);
      file = this.files.openSync(draft, "wx", 0o600);
      this.files.writeFileSync(file, this.text(epoch));
      this.files.fsyncSync(file);
      this.close(file);
      file = undefined;
      this.files.renameSync(draft, this.path);
      // Without this a power cut can lose the new name. Then access stays closed.
      if (this.syncDirectory()) this.unsynced = false;
    } catch {
      return false;
    } finally {
      this.close(file);
    }
    return this.allows(epoch);
  }

  // The first step of every end. True once a restart can no longer find a valid permit.
  destroy(): boolean {
    let file: number | undefined;
    // What is no regular file is no permit. It is not opened, only deleted.
    let there = true, emptied = false;
    try {
      const found = this.open(constants.O_RDWR);
      file = found?.file;
      there = file !== undefined;
      // With a second name it can be the file of somebody else, so it only loses this one.
      if (file !== undefined && found!.names === 1n) {
        this.files.ftruncateSync(file, 0);
        this.files.fsyncSync(file);
        // An empty file that is on disk counts as destroyed, also when it cannot be deleted.
        emptied = true;
      }
    } catch {
      // Deleting it can still work.
    } finally {
      this.close(file);
    }
    let deleted = false;
    try {
      this.unlink(this.path);
      deleted = true;
    } catch {
      // Emptied or no permit is enough.
    }
    if (deleted && this.syncDirectory()) this.unsynced = false;
    else if (deleted && there && !emptied) this.unsynced = true;
    return !this.unsynced && (deleted || emptied || !there);
  }

  // After the commit of an end or a removal. The journal of the database is a file in the
  // same directory. This service empties it at a commit and keeps it, and SQLite syncs the emptied
  // file, see src/database.ts. A connection in SQLite's default mode deletes the journal instead,
  // and a power cut can undo such a commit as long as the directory was not synced. So this stays,
  // whatever way the journal went. What a sync does to the cache of the drive is not shown here. It
  // never opens the database file: closing a second handle on it would drop the locks of SQLite. Windows cannot sync a
  // directory, so the commit alone counts there. Anywhere else a sync that fails is a failure.
  syncCommit(): boolean {
    return this.syncDirectory() || this.platform === "win32";
  }

  private unlink(path: string) {
    try {
      this.files.unlinkSync(path);
    } catch (error) {
      if (code(error) !== "ENOENT") throw error;
    }
  }

  // False where a directory cannot be opened, as on Windows.
  private syncDirectory(): boolean {
    let folder: number | undefined;
    try {
      folder = this.files.openSync(dirname(this.path), "r");
      this.files.fsyncSync(folder);
      return true;
    } catch {
      return false;
    } finally {
      this.close(folder);
    }
  }

  private close(file: number | undefined) {
    if (file === undefined) return;
    try { this.files.closeSync(file); } catch { /* The content was synced before, or the step has failed already. */ }
  }
}
