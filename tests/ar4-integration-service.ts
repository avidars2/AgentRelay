// #41. The composed service with counters, for ar4-integration-kit.ts. Takes
// the state directory, the page, the port and, for the wakes of AR12, a stand-in
// for the Codex program. Answers one message at a time.
import "./no-store.js";
import { subscribe } from "node:diagnostics_channel";
import type { Socket } from "node:net";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { assemble } from "../src/dashboard/assembly.js";

export type Counters = {
  // Requests that Node's HTTP server handed on, and accepted upgrades with them.
  http: number;
  connections: number;
  // Everything on the dashboard port, headers and event socket included.
  bytesIn: number; bytesOut: number;
  // The same on the private socket of the agents.
  agentIn: number; agentOut: number;
  // Every statement that ran, BEGIN and COMMIT included, and how many began one.
  sql: number; transactions: number;
  cpuUs: number;
  rss: number; heap: number; peakRss: number;
};

const [stateDirectory, assets, port, codex] = process.argv.slice(2);
if (!stateDirectory || !assets || !port || !process.send) throw Error("Run by ar4-integration-kit.ts only");

const count = { http: 0, connections: 0, sql: 0, transactions: 0, closedIn: 0, closedOut: 0, agentIn: 0, agentOut: 0 };
const open = new Set<Socket>();
const agents = new Set<Socket>();
subscribe("http.server.request.start", () => { count.http++; });
subscribe("net.server.socket", message => {
  const { socket } = message as { socket: Socket };
  // The private sockets of the agents have no address.
  if (!socket.remoteAddress) {
    agents.add(socket);
    socket.once("close", () => {
      agents.delete(socket);
      count.agentIn += socket.bytesRead;
      count.agentOut += socket.bytesWritten;
    });
    return;
  }
  count.connections++;
  open.add(socket);
  socket.once("close", () => {
    open.delete(socket);
    count.closedIn += socket.bytesRead;
    count.closedOut += socket.bytesWritten;
  });
});
for (const method of ["get", "all", "run", "iterate"] as const) {
  const original = StatementSync.prototype[method] as (...args: unknown[]) => unknown;
  Object.assign(StatementSync.prototype, { [method](this: StatementSync, ...args: unknown[]) {
    count.sql++;
    return original.apply(this, args);
  } });
}
const exec = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function (sql) {
  count.sql++;
  if (/^\s*BEGIN/i.test(sql)) count.transactions++;
  return exec.call(this, sql);
};

const app = await assemble({ stateDirectory, assets, port: Number(port), name: "Studio",
  machine: { name: "Studio desk", platform: null }, ...(codex ? { codex } : {}) });

// What the collections below cost. It is no part of what is measured.
let collecting = 0;
const cpu = () => { const { user, system } = process.cpuUsage(); return user + system; };
function counters(): Counters {
  const before = cpu();
  globalThis.gc?.();
  collecting += cpu() - before;
  const { rss, heapUsed } = process.memoryUsage();
  const live = [...open], joined = [...agents];
  return {
    http: count.http, connections: count.connections, sql: count.sql, transactions: count.transactions,
    bytesIn: live.reduce((sum, socket) => sum + socket.bytesRead, count.closedIn),
    bytesOut: live.reduce((sum, socket) => sum + socket.bytesWritten, count.closedOut),
    agentIn: joined.reduce((sum, socket) => sum + socket.bytesRead, count.agentIn),
    agentOut: joined.reduce((sum, socket) => sum + socket.bytesWritten, count.agentOut),
    cpuUs: cpu() - collecting, rss, heap: heapUsed, peakRss: process.resourceUsage().maxRSS * 1024
  };
}

// Rebuilds of the whole view that change nothing, as every commit causes one.
function rebuild(times = 50) {
  const sql = count.sql;
  const start = performance.now();
  for (let index = 0; index < times; index++) app.state.invalidate();
  return { times, ms: (performance.now() - start) / times, sql: (count.sql - sql) / times };
}

const reply = (message: unknown) => process.send!(message);
process.on("message", async message => {
  if (message === "launch") reply(app.launch());
  else if (message === "counters") reply(counters());
  else if (message === "view") reply(app.state.snapshot());
  else if (message === "rebuild") reply(rebuild());
  else if (message === "stop") {
    await app.stop();
    process.disconnect();
  }
});
// Never outlive the test that started it.
process.on("disconnect", () => { void app.stop().finally(() => process.exit()); });
reply({ port: app.port });
