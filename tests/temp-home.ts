import { mkdtempSync, realpathSync } from "node:fs";
import { join } from "node:path";

// Both supported Unix hosts have /tmp. Resolve the macOS symlink and
// keep room for the relay socket suffix even when TMPDIR is very long.
export function temporaryHome() {
  return mkdtempSync(join(realpathSync("/tmp"), "ar1-"));
}
