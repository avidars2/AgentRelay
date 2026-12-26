// For ar11-link-closed.test.ts, which starts the shipped program as a child: this file is
// loaded there first, by node's --import. From then on that process cannot start a program,
// connect to anything, ask a name server, use UDP or listen beyond loopback. Each of these
// throws and is written to the file named by ?log=. The credential store and the search in the
// network are other modules, so the real ones are never asked. What is loaded, where the
// process listens and which doors of the host are taken is written down too.
// ?secrets= names a file with the entries that the stand-in store has. Each question to it is written down.
// ?deliberate= makes it do one forbidden thing, to show that the test would see it.
import child from "node:child_process";
import dgram from "node:dgram";
import dns from "node:dns";
import promises from "node:dns/promises";
import { appendFileSync, readFileSync } from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import net from "node:net";
import workers from "node:worker_threads";

const { searchParams } = new URL(import.meta.url);
const log = searchParams.get("log")!, secrets = searchParams.get("secrets");
const entries = secrets ? readFileSync(secrets, "utf8") : "[]";
const note = (what: string, detail: string) => appendFileSync(log, `${JSON.stringify([what, detail])}\n`);
function refuse(what: string, detail: unknown): never {
  note("refused", `${what} ${typeof detail === "string" ? detail : typeof detail}`);
  throw Error(`Not in this test: ${what}`);
}
type Bag = Record<string, (...args: unknown[]) => unknown>;
const block = (owner: object, names: readonly string[], what: string) => {
  for (const name of names) (owner as Bag)[name] = (...args) => refuse(`${what} ${name}`, args[0]);
};

// Programs, and threads, which would have their own copies of all this.
block(child, ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"], "program");
block(child.ChildProcess.prototype, ["spawn"], "program");
(workers as unknown as Record<string, unknown>).Worker = class { constructor(path: unknown) { refuse("thread", path); } };

// Every way out ends in this method: net, tls, http, https, fetch and WebSockets.
block(net.Socket.prototype, ["connect"], "connection");
block(dgram, ["createSocket"], "udp");
block(dgram.Socket.prototype, ["bind", "send", "connect"], "udp");

// Node asks its own lookup also for a number, when it listens. Nobody hears of that.
const questions = (owner: object) => Object.getOwnPropertyNames(owner).filter(name => /^(lookup|resolve|reverse)/.test(name));
const { lookup } = dns;
for (const owner of [dns, promises]) block(owner, questions(owner), "dns");
for (const { Resolver } of [dns, promises]) block(Resolver.prototype, questions(Resolver.prototype), "dns");
(dns as unknown as Bag).lookup = (host, ...rest) =>
  typeof host === "string" && net.isIP(host) ? (lookup as unknown as Bag[string])(host, ...rest) : refuse("dns lookup", host);

const listen = net.Server.prototype.listen as unknown as (...args: unknown[]) => net.Server;
net.Server.prototype.listen = function (this: net.Server, ...args: unknown[]) {
  const [first, second] = args;
  const at: { path?: unknown; host?: unknown } = typeof first === "object" && first !== null ? first : typeof first === "string" ? { path: first } : { host: second };
  if (typeof at.path === "string") note("listens", "socket");
  else if (at.host === "127.0.0.1") note("listens", "loopback");
  else refuse("listen", at.host);
  return listen.apply(this, args);
} as typeof net.Server.prototype.listen;
syncBuiltinESMExports();

// Without a terminal the program stops at once.
Object.defineProperty(process.stdout, "isTTY", { value: true });

// The real module stays reachable for its own stand-in, under the same address and "?real".
const standIns: Record<string, (real: string) => string> = {
  "/dist/src/dashboard/devices/credentials.js": real => `
    export * from ${JSON.stringify(real)};
    import { appendFileSync } from "node:fs";
    const kept = new Map(${entries});
    const note = what => appendFileSync(${JSON.stringify(log)}, JSON.stringify(["store", what]) + "\\n");
    export const platformCredentialStore = () => ({
      capability: () => ({ available: true }), get: async name => { note("get"); return kept.get(name) ?? null; },
      set: async (name, value) => { note("set"); kept.set(name, value); }, delete: async name => { note("delete"); kept.delete(name); }
    });`,
  "/dist/src/lan-discovery.js": () => "export const discover = () => () => {};",
  "/dist/src/dashboard/host/access.js": real => `
    import { createAccess as make } from ${JSON.stringify(real)};
    import { appendFileSync } from "node:fs";
    export * from ${JSON.stringify(real)};
    const note = name => appendFileSync(${JSON.stringify(log)}, JSON.stringify(["door", name]) + "\\n");
    export function createAccess(options) {
      const made = make(options);
      return { ...made, local(rule) { note("local"); return made.local(rule); }, relay(wanted) { note("relay"); return made.relay(wanted); } };
    }`
};
registerHooks({
  load(url, context, next) {
    // From the build or the packages on, and whole where it is in neither.
    if (url.startsWith("file:")) note("module", url.slice(Math.max(0, url.indexOf("/dist/") >= 0 ? url.indexOf("/dist/") : url.lastIndexOf("/node_modules/"))));
    const path = new URL(url);
    const [, standIn] = Object.entries(standIns).find(([end]) => path.protocol === "file:" && path.search === "" && path.pathname.endsWith(end)) ?? [];
    if (standIn) {
      note("stands in", path.pathname.slice(path.pathname.indexOf("/dist/")));
      return { format: "module", shortCircuit: true, source: standIn(`${url}?real`) };
    }
    return next(url, context);
  }
});

const deliberate = searchParams.get("deliberate");
if (deliberate) setTimeout(() => {
  // Swallowed, as a careless caller would. Only what was written down shows it.
  try {
    if (deliberate === "connection") net.connect(9, "127.0.0.1").on("error", () => {});
    if (deliberate === "listener") net.createServer().listen(0, "0.0.0.0");
    if (deliberate === "module") import(new URL("./dashboard/remote/index.js", `file://${process.argv[1]}`).href).catch(() => {});
  } catch { /* It was written down. */ }
}, 50);
