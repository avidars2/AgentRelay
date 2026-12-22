// Exercise the service's real stdin and shutdown even where binding is denied.
// This runs only in a disposable child and provides no socket coverage.
import { Server } from "node:net";
import { mock } from "node:test";

mock.method(Server.prototype, "listen", function (this: Server, _path: string, ready: () => void) {
  ready();
  return this;
});
await import("../src/service.js");
