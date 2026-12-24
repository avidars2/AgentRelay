// A simulated client of one chat. It speaks MCP to the connector in this
// process. Never a real client, a model or the credential store of a person.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { TestContext } from "node:test";
import { serveConnector, type ConnectorOptions } from "../src/connector/server.js";
import { memoryCredentials } from "./ar4-devices-kit.js";

// A thread of Codex as its real ids look, always the same one for a name.
export const threadId = (name: string) => createHash("sha256").update(name).digest("hex")
  .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");

export type Reply = { isError: boolean; text: string; value: Record<string, unknown> };

export async function chat(t: TestContext, options: Partial<ConnectorOptions> & Pick<ConnectorOptions, "endpoint">,
  as: { client?: string; meta?: Record<string, unknown> } = {}) {
  const [near, far] = InMemoryTransport.createLinkedPair();
  const connector = await serveConnector(far, { store: memoryCredentials().store, env: {}, workingFolder: "/work/site", ...options });
  const client = new Client({ name: as.client ?? "test-client", version: "1.2.3" });
  await client.connect(near);
  const close = () => connector.close();
  t.after(close);
  async function call(name: string, args: object = {}, meta = as.meta, signal?: AbortSignal): Promise<Reply> {
    const result = await client.callTool({ name, arguments: { ...args }, ...(meta ? { _meta: meta } : {}) }, undefined,
      { timeout: 60_000, ...(signal ? { signal } : {}) });
    const [{ text }] = result.content as [{ text: string }];
    return { isError: result.isError === true, text, value: text.startsWith("{") ? JSON.parse(text) : {} };
  }
  return { client, call, close,
    async ok(name: string, args: object = {}) {
      const reply = await call(name, args);
      assert.equal(reply.isError, false, reply.text);
      return reply.value;
    },
    async refused(name: string, args: object = {}) {
      const reply = await call(name, args);
      assert.equal(reply.isError, true, reply.text);
      assert.ok(String(reply.value.reason ?? "").length > 0, `no reason: ${reply.text}`);
      return String(reply.value.error);
    } };
}
