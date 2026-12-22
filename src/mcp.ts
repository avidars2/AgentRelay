import { serveMcp } from "./adapter.js";
import { Client } from "./client.js";

await serveMcp(new Client());
