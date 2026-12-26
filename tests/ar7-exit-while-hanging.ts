// A service that ends while its child hangs. It prints the number of the child. The file that
// it is started with lies beside a pipe, see ar7-child-hang.ts.
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { dirname } from "node:path";
import type { System } from "../src/dashboard/transfer/places.js";
import { createReader } from "../src/dashboard/transfer/reader.js";

const real = process.argv[2]!, stats = statSync(real, { bigint: true });
const places = { system: process.platform as System, home: "/nothing/me", homes: ["/nothing"], closed: [] };
const reader = createReader({ places, program: new URL("./ar7-child-hang.js", import.meta.url) });
void reader.read([{ real, within: dirname(real), secrets: false,
  print: { device: stats.dev, file: stats.ino, size: stats.size, modified: stats.mtimeNs, changed: stats.ctimeNs } }], () => {});
setTimeout(() => {
  const rows = execFileSync("/bin/ps", ["-axo", "pid,ppid,comm"], { encoding: "utf8" }).split("\n").map(line => line.trim().split(/\s+/));
  console.log(rows.find(([, parent, name]) => parent === String(process.pid) && !name!.endsWith("ps"))?.[0] ?? "none");
  process.exit(0);
}, 1_000);
