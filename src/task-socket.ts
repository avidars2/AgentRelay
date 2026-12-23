import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { applicationData } from "./paths.js";
import { authenticate, challenge, receive, send } from "./wire.js";
import { TaskService } from "./task-service.js";
import { Denied, failure } from "./protocol.js";
import { Refusal } from "./dashboard/actions/refusal.js";
import { createWorkingSessions } from "./dashboard/sessions/index.js";
import { taskEndpoint, type Endpoint } from "./dashboard/sessions/ipc.js";

export const taskDirectory = join(applicationData(), "ar3");

export type ServeOptions = {
  clock?: () => number;
  endpoint?: Endpoint;
  // The id of this computer, once device trust knows it. Asked per connection.
  machine?: () => string | null;
  trusted?: (machineId: string) => boolean;
};

const opOf = (input: unknown) => input && typeof input === "object" && "op" in input ? input.op : undefined;
const reads: unknown[] = ["status", "list", "read"];
// Operator input has no confirmation step, so tier C keeps its first limit here.
const tierCLimit = 7_200_000;
const tierCTooLong = { error: "tier_c_limit",
  reason: "A tier C session lasts at most 2 hours when it is started here. Use the dashboard for a longer one." };
// Answers that a client has not read yet.
const unreadBytes = 1_048_576;

// Local operator input is separate from the authenticated client channel.
// Acquire exclusive socket ownership before opening or recovering the DB.
export async function serveTasks(directory: string, options: ServeOptions = {}) {
  const { clock = Date.now, endpoint = taskEndpoint(directory), machine = () => null, trusted = () => false } = options;
  endpoint.directory(true);
  const peers = new Map<Socket, string>();
  const server = createServer();
  server.listen(endpoint.address);
  await once(server, "listening");
  let db: DatabaseSync | undefined;
  try {
    endpoint.channel("service");
    const store = db = new DatabaseSync(join(directory, "tasks.sqlite"), { timeout: 3000 });
    const sessions = createWorkingSessions({ db, clock, trusted });
    const tasks = new TaskService(db, sessions.clock, sessions.mayTakeWork);
    const recovered = tasks.recover();

    // A paused orchestrator hands out nothing new. The task service asks the
    // same for accept, start and acknowledge. A retry still gets its receipt.
    function checkHandout(key: string, input: object) {
      const grant = store.prepare("SELECT session FROM task_grants WHERE fingerprint=? AND expires>?")
        .get(key, sessions.clock());
      // Without an active session the task service gives its own refusal.
      if (!grant || sessions.mayStartWork(String(grant.session))) return;
      const opId = "opId" in input && typeof input.opId === "string" ? input.opId : "";
      if (!store.prepare("SELECT 1 FROM task_receipts WHERE actor=? AND op_id=?").get(grant.session!, opId)) {
        throw new Denied("paused");
      }
    }

    // Everything that an authenticated agent may ask, whatever channel it uses.
    function request(key: string, input: unknown): Record<string, unknown> {
      const op = opOf(input);
      if (op === "usage") return sessions.reportUsage(key, input);
      if (op === "create" || op === "deliver") checkHandout(key, input as object);
      const result = tasks.request(key, input);
      if (!reads.includes(op) && !result.duplicate) sessions.changed();
      return result;
    }

    server.on("connection", socket => {
      if (peers.size >= 16) return socket.destroy();
      peers.set(socket, "");
      const nonce = challenge();
      const timer = setTimeout(() => socket.destroy(), 5000);
      let disconnect = () => {};
      socket.once("close", () => {
        clearTimeout(timer);
        peers.delete(socket);
        disconnect();
      });
      send(socket, nonce);
      receive(socket, input => {
        const key = peers.get(socket);
        if (!key) {
          const fingerprint = authenticate(input, nonce, "AR3");
          // Throws when this key is connected already, which ends this socket.
          disconnect = sessions.connect({ fingerprint, machine: machine(), end: () => socket.destroy() });
          peers.set(socket, fingerprint);
          clearTimeout(timer);
          send(socket, { workspace: "ar3", fingerprint });
          return;
        }
        try {
          send(socket, request(key, input));
        } catch (error) {
          send(socket, failure(error));
        }
        if (socket.writableLength > unreadBytes) socket.destroy();
      }, 8192);
    });

    return {
      recovered,
      // For the dashboard, which shares this one handle and these rules.
      db, tasks, sessions, request,
      operator(input: unknown): Record<string, unknown> {
        const op = opOf(input);
        try {
          let result: Record<string, unknown>;
          if (op === "grant") {
            const request = input as { fingerprint?: unknown; tier?: unknown; ttlMs?: unknown };
            if (request.tier === "C" && Number(request.ttlMs ?? 0) > tierCLimit) return tierCTooLong;
            const { fingerprint } = request;
            if (typeof fingerprint !== "string" || !sessions.isConnected(fingerprint)) return { error: "not_connected" };
            result = tasks.batch(tx => sessions.grant(tx, { ...request, fingerprint }));
          } else {
            const { tier, session } = (input ?? {}) as { tier?: unknown; session?: unknown };
            // Raising a longer session to C would go around the limit.
            if (op === "tier" && tier === "C" && typeof session === "string" &&
              tasks.batch(tx => (tx.session(session)?.expires ?? 0) - tx.now) > tierCLimit) return tierCTooLong;
            result = tasks.operator(input);
          }
          if (!reads.includes(op)) {
            sessions.dropRevoked();
            sessions.changed();
          }
          return result;
        } catch (error) {
          return error instanceof Refusal ? { error: error.code } : failure(error);
        }
      },
      async close() {
        // Listeners of a closing connection may still read the store.
        const closed = [...peers.keys()].map(socket => once(socket, "close"));
        for (const socket of peers.keys()) socket.destroy();
        await Promise.all([new Promise<void>(resolve => server.close(() => resolve())), ...closed]);
        db?.close();
      }
    };
  } catch (error) {
    db?.close();
    server.close();
    throw error;
  }
}
