import { createInterface } from "node:readline";
import type { Client } from "./client.js";

export async function diagnostics(client: Client, input: NodeJS.ReadableStream, output: NodeJS.WritableStream) {
  const lines = createInterface({ input, terminal: false });
  const print = (value: unknown) => output.write(JSON.stringify(value) + "\n");
  try {
    const commands = lines[Symbol.asyncIterator]();
    print(await client.call({ op: "status" }));
    for (let next = await commands.next(); !next.done; next = await commands.next()) {
      try { print(await client.call(JSON.parse(next.value))); }
      catch { print({ error: "invalid" }); }
    }
  } finally {
    client.close();
    lines.close();
  }
}
