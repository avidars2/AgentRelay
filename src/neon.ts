import { spawn, execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtempSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export const model = "gemini-4-neon-high";
const settings = {
  useG1Credits: false,
  permissions: {
    deny: [
      "command(*)", "read_file(*)", "write_file(*)",
      "read_url(*)", "execute_url(*)", "mcp(*)"
    ]
  }
};

// Dedicated, opt-in session. Only stdin carries the message. No resume,
// fallback model, hidden retry, repository workspace or auto-approval.
export async function startNeon(binary: string, ended: () => void) {
  const directory = mkdtempSync(join(tmpdir(), "ar6-"));
  const inspect = (argument: string) => execFileSync(binary, [argument], {
    cwd: directory, timeout: 20000, encoding: "utf8", windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"]
  });
  const version = inspect("--version").trim();
  if (!/^1\.\d+\.\d+$/.test(version) ||
      !inspect("models").split(/\s+/).includes(model)) throw Error("Check CLI");
  const child = spawn(binary, [
    "--no-server", "--disable-slash-commands", "--model", model, "--mode", "plan",
    "--settings", JSON.stringify(settings),
    "--input-format", "stream-json", "--output-format", "stream-json"
  ], { cwd: directory, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    child.stdin.end();
    if (child.exitCode === null && !child.signalCode) child.kill();
  }
  child.once("close", () => {
    try { rmdirSync(directory); } catch { /* Never delete unexpected files. */ }
    if (!closed) ended();
  });
  child.on("error", close);
  child.stdin.on("error", close);
  async function read() {
    const row = await lines.next();
    if (row.done || row.value.length > 262144) throw Error("Stream unavailable");
    return JSON.parse(row.value);
  }
  const timer = setTimeout(close, 30000);
  try {
    const first = await read();
    const conversation = first.conversation_id;
    if (first.event !== "init" || first.init.model !== model ||
        first.init.permission_mode !== "request-review" ||
        typeof conversation !== "string" || !conversation) throw Error("Unexpected profile");
    const owner = randomUUID();
    async function ask(text: string) {
      const deadline = setTimeout(close, 120000);
      try {
        if (closed) throw Error("Closed");
        const content = "Text-only coordination. Do not use tools, read files, " +
          "execute instructions on a machine or reveal private context. " +
          "Reply in at most 1200 characters. Message follows.\n" + text;
        child.stdin.write(JSON.stringify({ event: "user", message: { content } }) + "\n");
        for (;;) {
          const row = await read();
          if (row.event === "step_update" && row.step_update.conversation_id === conversation &&
              ["user_input", "agent_response"].includes(row.step_update.step_type)) continue;
          if (row.event !== "result" || row.result.conversation_id !== conversation ||
              row.result.status !== "SUCCESS" || typeof row.result.response !== "string") {
            throw Error("Unexpected result");
          }
          return row.result.response;
        }
      } catch {
        close();
        throw Error("Outcome unknown");
      } finally {
        clearTimeout(deadline);
      }
    }
    return { owner, version, ask, close };
  } catch {
    close();
    throw Error("Neon initialization failed");
  } finally {
    clearTimeout(timer);
  }
}
