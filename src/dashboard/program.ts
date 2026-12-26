import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { WorkspaceView } from "../../dashboard/src/contracts.js";

// How the operator starts the dashboard. PowerShell can refuse the script of npm and take
// away the -- before its options, so on Windows it is started without npm.
export const startLine = (platform = process.platform) => platform === "win32" ? "node dist/src/dashboard.js" : "npm run dashboard";

const own = fileURLToPath(new URL("../../..", import.meta.url)).replace(/(?<=.)[\\/]$/, "");
// The page puts these paths between double quotes, in commands and in files that
// the operator pastes. A character that ends the quotes or means something inside
// them is refused, and so is one that nobody can see. PowerShell also takes the
// curly double quotes as quotes.
const unsafe = /["\u201c-\u201e`$%!<>\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const longest = 500;

// Where this service runs from, for the setup steps on the page of the operator:
// its Node and its checkout. Undefined where the steps would not work with them.
// The page then shows its placeholders. Reads nothing but whether two files exist.
export function runsFrom(node = process.execPath, checkout = own, platform = process.platform): WorkspaceView["runsFrom"] {
  const fits = (path: string) => isAbsolute(path) && path.length <= longest && !unsafe.test(path) &&
    (platform === "win32" || !path.includes("\\"));
  const there = ["dist/src/connector/main.js", "plugins/install.mjs"].every(file => existsSync(join(checkout, file)));
  return fits(node) && fits(checkout) && there ? { node, checkout } : undefined;
}
