// The two inherited full-duplex streams represent separate connections before
// and after a service restart. Production has no test transport switch.
import { Socket } from "node:net";
import { serveMcp } from "../src/adapter.js";
import { Client } from "../src/client.js";

let fd = 3;
await serveMcp(new Client(() => new Socket({ fd: fd++, readable: true, writable: true })));
