import { execFileSync } from "node:child_process";

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" });
}

// Fast local guardrails. Full-history signature scanning is separate.
const sensitivePath = /(^|\/)(\.env(?:\..*)?|.*\.(?:key|pem|p12|sqlite.*)|id_rsa|id_ed25519)$/i;
const staged = git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z");
for (const file of staged.split("\0").filter(Boolean)) {
  if (sensitivePath.test(file) && !file.endsWith(".env.example")) {
    throw new Error("Possible credential or state file staged. Review the index.");
  }
}
const patterns = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/,
  /\b(?:gh[pousr]_|github_pat_|sk-(?:ant-|proj-)?)[A-Za-z0-9_-]{20,}/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /(?:password|api[_-]?key|access[_-]?token)\s*[:=]\s*["'][^"']{12,}["']/i
];
const diff = git("diff", "--cached", "--no-ext-diff", "--no-textconv", "-U0");
for (const line of diff.split("\n")) {
  if (!line.startsWith("+") || line.startsWith("+++ ")) continue;
  if (patterns.some(pattern => pattern.test(line))) {
    throw new Error("Possible secret in staged changes. Review without printing it.");
  }
  if (line.includes("\r") || /^\+\t+ /.test(line)) {
    throw new Error("Use LF endings and consistent indentation.");
  }
}
