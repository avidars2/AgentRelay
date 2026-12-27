// The lasting key of the two clients that a person starts in a terminal: the task
// client (tasks.js client) and the managed guest (coordinate.js join). The operator
// chooses a name on the command line, and the credential store holds one secret for it.
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import type { SharedStore } from "../dashboard/devices/credentials.js";
import type { Endpoint } from "../dashboard/sessions/ipc.js";
import { Identity } from "../wire.js";
import { identityFor, keptKey, keyName, type Key } from "./key.js";
import { reach } from "./link.js";
import { Problem } from "./problem.js";

// Each kind has entries of its own in the store and a text of its own for the key. So a
// secret that somebody copies to the entry of another kind gives another key there.
const kinds = {
  task: { prefix: "task.", text: "AgentRelay/AR11/task-client" },
  guest: { prefix: "guest.", text: "AgentRelay/AR11/managed-guest" }
} as const;
export type ClientKind = keyof typeof kinds;

export const clientIdentity = (kind: ClientKind, secret: string) => identityFor(secret, kinds[kind].text);

// Null when the command line is not as the usage says. A word that nobody knows is
// refused, so that a mistyped --name does not end in a key in memory. So is a second --name.
export function clientArguments(args: string[], mostOthers: number) {
  try {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { name: { type: "string", multiple: true } } });
    const [name, ...more] = values.name ?? [];
    if (positionals.length <= mostOthers && !more.length && (name === undefined || keyName.test(name))) return { name, others: positionals };
  } catch { /* What was typed is not repeated. */ }
  return null;
}
export const nameUsage = "--name keeps the key of this client in the credential store. It takes 1 to 40 lowercase letters, digits and dots.";

// The name comes from the command line and from nowhere else.
export type Named = { name: string; store: () => SharedStore };

// Without a name nothing asks for a store.
export async function clientKey(kind: ClientKind, named: Named | undefined, endpoint: Endpoint): Promise<Key> {
  if (!named) return { identity: new Identity(), kept: false, note: "" };
  const { name, store } = named;
  if (!keyName.test(name)) throw Error("Invalid name for the key");
  // So that a missing service is known before a key is made or read.
  await reach({ endpoint: () => endpoint, gone: new AbortController().signal, answerMs: 0 });
  return keptKey({ entry: kinds[kind].prefix + name, identity: secret => clientIdentity(kind, secret), who: "this client",
    note: "The key is kept. After a restart, start this client with the same name to be the same agent.",
    damaged: "What is kept under this name cannot be used. The client does not go on. Choose another name.",
    unavailable: "The credential store could not be used. It may be locked. The client does not go on. " +
      "Try again, or start it without --name for a key in memory only." }, store());
}

// Which start of the program this is. Made once at each start and never kept, so that the service
// can tell a connection that came back from a program that was started again.
export const newRun = () => randomBytes(16).toString("hex");

// Whether the service answered the proof of this key. A new name is kept only after that.
export const isTaken = (answer: unknown, { fingerprint }: Identity) =>
  !!answer && typeof answer === "object" && "fingerprint" in answer && answer.fingerprint === fingerprint;

export const keyRefused = () => new Problem("key_refused", "The AgentRelay service refused this key. " +
  "A client with this name is connected already, or the service did not accept the proof.");
export const wrongService = () => new Problem("wrong_service",
  "What answered did not name the key of this client. It is not a service that AgentRelay can use.");
export const serviceClosed = () => new Problem("service_closed",
  "The AgentRelay service ended the connection. It is stopping, or it has as many connections as it takes.");
