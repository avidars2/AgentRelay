// Opt-in provider for the AR2 experiment. No credentials or live thread IDs
// are passed on the command line, and the child gets no API key variables.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const model = "gpt-6.1-terra";

export async function startWorker(directory: string) {
  const child = spawn("codex", ["app-server", "--listen", "stdio://"], {
    cwd: directory,
    env: { HOME: process.env.HOME, PATH: process.env.PATH, LANG: "en_US.UTF-8" },
    stdio: ["pipe", "pipe", "ignore"]
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let sequence = 0;
  let rerouted = false;
  let starts = 0;
  let used = false;
  const deadline = setTimeout(() => child.kill("SIGKILL"), 120_000);

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    if (!child.pid || child.exitCode !== null || child.signalCode) return;
    const exit = once(child, "exit");
    child.stdin.end();
    const force = setTimeout(() => child.kill("SIGKILL"), 3000);
    try {
      await exit;
    } finally {
      clearTimeout(force);
    }
  }

  async function readFrame() {
    const line = await lines.next();
    if (line.done) throw Error("Worker disconnected. Reconcile before retry.");
    const frame = JSON.parse(line.value);
    if (frame.method === "model/rerouted") rerouted = true;
    if (frame.method === "turn/started") starts++;
    if (frame.method && frame.id != null) {
      throw Error("Unexpected request from worker. No approvals granted.");
    }
    return frame;
  }

  async function rpc(method: string, params: object) {
    const id = ++sequence;
    child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    for (;;) {
      const frame = await readFrame();
      if (frame.id !== id) continue;
      if (frame.error) throw Error(method + " failed: " + frame.error.code);
      return frame.result;
    }
  }

  try {
    await once(child, "spawn");
    await rpc("initialize", {
      clientInfo: { name: "relay_fixture", version: "1" }
    });
    child.stdin.write('{"method":"initialized"}\n');
    const { account } = await rpc("account/read", { refreshToken: false });
    if (account?.type !== "chatgpt") throw Error("ChatGPT sign-in required");
    const picker = await rpc("model/list", { limit: 100 });
    if (!picker.data.some((item: { id: string }) => item.id === model)) {
      throw Error("Terra unavailable");
    }
    const opened = await rpc("thread/start", {
      cwd: directory, ephemeral: true, model, modelProvider: "openai",
      sandbox: "workspace-write", approvalPolicy: "never",
      config: {
        "sandbox_workspace_write.network_access": false,
        "sandbox_workspace_write.exclude_tmpdir_env_var": true,
        "sandbox_workspace_write.exclude_slash_tmp": true,
        "sandbox_workspace_write.writable_roots": []
      },
      developerInstructions: "Only use apply_patch to edit message.txt in this isolated fixture. " +
        "No shell, network, MCP, other files, git operations or delegation."
    });
    assert.equal(opened.model, model);
    assert.equal(opened.modelProvider, "openai");
    assert.equal(resolve(opened.cwd), directory);
    assert.equal(opened.sandbox.type, "workspaceWrite");
    assert.equal(opened.sandbox.networkAccess, false);
    assert.equal(opened.approvalPolicy, "never");

    async function edit() {
      if (used) throw Error("One turn per worker");
      used = true;
      const text = "The file message.txt contains two lines. The last line is " +
        "'Expected response is an acknowledgment of message 001.' " +
        "Use apply_patch once to append a third line exactly " +
        "'ACK 001' with a final newline. Keep both original lines. " +
        "After the edit respond only with: ACK 001";
      const threadId = opened.thread.id;
      const { turn } = await rpc("turn/start", {
        threadId, input: [{ type: "text", text }], effort: "low"
      });
      let reported = false;
      let tokens: number | undefined;
      for (;;) {
        const { method, params } = await readFrame();
        if (params?.threadId !== threadId) continue;
        if (method === "item/completed" && params.turnId === turn.id &&
            params.item.type === "agentMessage") {
          reported = params.item.text?.trim() === "ACK 001";
        }
        if (method === "thread/tokenUsage/updated" && params.turnId === turn.id) {
          tokens = params.tokenUsage.last.totalTokens;
        }
        if (method === "turn/completed" && params.turn.id === turn.id) {
          assert.equal(params.turn.status, "completed");
          assert.equal(starts, 1);
          assert.equal(rerouted, false);
          assert.ok(reported, "Missing completion report");
          console.log("Managed turn", { model, starts, tokens, reported });
          return;
        }
      }
    }
    return { edit, close };
  } catch (error) {
    await close();
    throw error;
  }
}
