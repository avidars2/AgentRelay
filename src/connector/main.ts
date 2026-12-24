// Started by the client of a chat, from any folder:
//   node <checkout>/dist/src/connector/main.js [--name <name of the key>]
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { parseArgs } from "node:util";
import { platformCredentialStore } from "../dashboard/devices/credentials.js";
import { taskEndpoint } from "../dashboard/sessions/ipc.js";
import { taskDirectory } from "../task-socket.js";
import { keyName } from "./key.js";
import { serveConnector } from "./server.js";

function chosenName() {
  try {
    const { name } = parseArgs({ options: { name: { type: "string" } } }).values;
    if (name === undefined || keyName.test(name)) return name;
  } catch { /* Said below. */ }
  console.error("Usage: main.js [--name <1 to 40 lowercase letters, digits and dots>]");
  process.exit(1);
}

const connector = await serveConnector(new StdioServerTransport(), {
  endpoint: () => taskEndpoint(taskDirectory), store: platformCredentialStore(), name: chosenName()
});
// The client has gone, and with it the chat.
process.stdin.once("end", () => void connector.close());
