import * as fs from "node:fs";
import { dirname, join } from "node:path";

export const permitName = "remote-access.permit";

// What this file uses of node:fs. Tests replace it to fail or to stop at each step.
export type Files = Pick<typeof fs, "openSync" | "readFileSync" | "writeFileSync" | "ftruncateSync" | "fsyncSync" |
  "closeSync" | "renameSync" | "unlinkSync">;

const { constants } = fs;
// Windows has no such flag. There Node leaves it undefined.
const noLinks = constants.O_NOFOLLOW ?? 0;
const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

// A small file without a secret. Remote access starts only while it names this machine and
// the epoch of the database. So a revoke that the database did not get still holds after a
// restart. Whatever else is found there means closed. [A7] rests on this too: only a return
// at the machine writes a new one.
export class Permit {
  readonly path: string;

  constructor(directory: string, private readonly self: string, private readonly files: Files = fs) {
    this.path = join(directory, permitName);
  }

  private text(epoch: number) {
    return `${JSON.stringify({ version: 1, self: this.self, epoch })}\n`;
  }

  // Compared as a whole, so nothing in the file is interpreted.
  allows(epoch: number): boolean {
    let file: number | undefined;
    try {
      file = this.files.openSync(this.path, constants.O_RDONLY | noLinks);
      return this.files.readFileSync(file, "utf8") === this.text(epoch);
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
      this.syncDirectory();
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
    let emptied = false;
    try {
      file = this.files.openSync(this.path, constants.O_RDWR | noLinks);
      this.files.ftruncateSync(file, 0);
      this.files.fsyncSync(file);
      // An empty file that is on disk counts as destroyed, also when it cannot be deleted.
      emptied = true;
    } catch (error) {
      emptied = code(error) === "ENOENT";
    } finally {
      this.close(file);
    }
    try {
      this.unlink(this.path);
      return this.syncDirectory() || emptied;
    } catch {
      return emptied;
    }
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
