import { Client } from "./client.js";
import { diagnostics } from "./diagnostics.js";

await diagnostics(new Client(), process.stdin, process.stdout);
