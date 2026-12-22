import assert from "node:assert/strict";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Check the working tree itself so ignored or untracked extras also fail.
export function verifyEdit(directory: string, expected: string) {
  const path = join(directory, "message.txt");
  const entries = readdirSync(directory).filter(name => name !== ".git");
  assert.ok(entries.length === 1 && entries[0] === "message.txt", "Unexpected file");
  const stat = lstatSync(path);
  assert.ok(stat.isFile() && stat.nlink === 1, "Expected one regular file");
  assert.equal(stat.size, Buffer.byteLength(expected));
  assert.ok(readFileSync(path).equals(Buffer.from(expected)), "Incorrect edit");
}
