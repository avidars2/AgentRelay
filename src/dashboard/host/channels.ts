import { z } from "zod";
import type { StateProvider } from "../../../dashboard/src/live/contracts/service.js";
import {
  limits, protocolVersion, type BeatFrame, type ReplyFrame, type RequestFrame, type ServerFrame
} from "../../../dashboard/src/live/contracts/wire.js";
import type { Answer, Timers } from "./requests.js";
import type { Session } from "./sessions.js";

type Bye = Extract<ServerFrame, { type: "bye" }>["reason"];
// Why the service ends a channel. Only the first three are told in a bye frame.
export type Ending = Bye
  // A frame that the service could not build or send.
  | "failed"
  // The other side sent something else than text, or a frame that is not allowed here.
  | "binary" | "invalid"
  // The other side did not answer the heartbeat.
  | "silent";

// One open connection to a page, whatever carries it. It keeps the order of what it is given.
export interface Channel {
  // Bytes that were handed over and have not left yet.
  readonly waiting: number;
  send(text: string): void;
  // Ends it after everything that was sent before.
  close(why: Ending): void;
  // Ends it at once. Harmless when it is over already.
  cut(): void;
}
// What the transport reports about its channel.
export type Connection = {
  // Null for a message that is not text.
  receive(text: string | null): void;
  // Called once, whoever ended it.
  closed(): void;
};
// What a transport lets its channels do beyond following the view.
export type Ways = {
  transport: string;
  // Absent: actions and history do not travel this way.
  requests?: {
    submit(session: Session, body: string, onGone: (stop: () => void) => void): Promise<Answer>;
    history(session: Session, query: string): Answer;
  };
  // Absent: no heartbeat, so a channel without news stays silent.
  heartbeatMs?: number;
};

// The most characters in one frame of the other side. Room for an action of
// limits.intentBytes whose every character is escaped.
export const requestFrameSize = 2 * limits.intentBytes + 1_024;
// The number only joins a reply to its request.
const id = z.int().nonnegative();
const clientFrame = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("resync") }),
  z.strictObject({ type: z.literal("beat") }),
  z.strictObject({ type: z.literal("intent"), id, body: z.string() }),
  z.strictObject({ type: z.literal("history"), id, query: z.string() })
]);
const byes: readonly Ending[] = ["expired", "shutdown", "slow"] satisfies Bye[];

// A client gets deltas only while it is live. A leaving one was dismissed.
type Client = {
  channel: Channel;
  session: Session;
  ways: Ways;
  phase: "joining" | "live" | "leaving";
  // The pause after a resync while live, the close deadline while leaving.
  timer: unknown;
  // Asked for another snapshot during the pause.
  again: boolean;
  beat: unknown;
  // Said something since the last beat.
  heard: boolean;
  // Actions that still run. stop() gives up waiting for the answer.
  running: Set<{ stop(): void }>;
};
const text = (frame: ServerFrame | ReplyFrame | BeatFrame) => JSON.stringify(frame);

// Each channel gets a snapshot, then every delta in order. What else it may
// say depends on its transport.
export function createChannels(options: {
  state: StateProvider;
  clock: () => number;
  timers: Timers;
  // For each transport, so that one cannot take the places of another.
  maxClients: number;
  // Below maxClients, so one session cannot keep the others out.
  maxSessionClients: number;
  // Bytes one client may have waiting. Past this it is told "slow" and dropped.
  queueBytes: number;
  // Shortest time between two snapshots that one client asks for.
  resyncMs: number;
  // How long a dismissed client has to finish closing.
  closeMs: number;
  // Actions that one channel may have running at the same time.
  maxRunning: number;
}) {
  const { state, clock, timers } = options;
  // Every channel still open.
  const clients = new Set<Client>();
  const live = () => [...clients].filter(client => client.phase === "live");

  function rest(client: Client) {
    timers.clear(client.timer);
    timers.clear(client.beat);
    for (const action of client.running) action.stop();
    client.running.clear();
  }

  function dismiss(client: Client, why: Ending) {
    if (client.phase === "leaving") return;
    client.phase = "leaving";
    rest(client);
    try {
      if (byes.includes(why)) client.channel.send(text({ type: "bye", reason: why as Bye }));
      client.channel.close(why);
    } catch {
      client.channel.cut();
    }
    // A client that never reads would keep its queue. Cut it off after a moment.
    if (clients.has(client)) client.timer = timers.set(() => client.channel.cut(), options.closeMs);
  }

  // The deadline timer can fire late, for example after the computer slept.
  function expired(client: Client) {
    if (client.session.expires > clock()) return false;
    dismiss(client, "expired");
    return true;
  }

  function push(client: Client, data: string, bytes: number) {
    // The contract keeps a view inside one frame. Never send a larger one.
    if (bytes > limits.frameBytes) return dismiss(client, "failed");
    if (client.channel.waiting + bytes > options.queueBytes) return dismiss(client, "slow");
    // One channel that fails must not keep the update from the others.
    try { client.channel.send(data); } catch { dismiss(client, "failed"); }
  }
  const say = (client: Client, frame: ReplyFrame | BeatFrame) => {
    const data = text(frame);
    push(client, data, Buffer.byteLength(data));
  };

  function snapshot(client: Client) {
    let data: string;
    try {
      data = text({ type: "snapshot", protocol: protocolVersion, now: clock(), view: state.snapshot() });
    } catch {
      // A view that cannot be read must cost this client, never the host.
      return dismiss(client, "failed");
    }
    push(client, data, Buffer.byteLength(data));
  }

  // Serialized once, however many clients are open.
  const stop = state.onDelta(delta => {
    const open = live().filter(client => !expired(client));
    if (!open.length) return;
    const data = text({ type: "delta", now: clock(), delta });
    const bytes = Buffer.byteLength(data);
    for (const client of open) push(client, data, bytes);
  });

  // Building a snapshot is the most a client can ask for this way. Requests
  // that come during the pause share one snapshot at its end.
  function resync(client: Client) {
    client.again = false;
    snapshot(client);
    if (client.phase !== "live") return;
    client.timer = timers.set(() => {
      client.timer = undefined;
      if (client.again && !expired(client)) resync(client);
    }, options.resyncMs);
  }

  // Every beat wants an answer before the next one. It extends no session.
  function keepAlive(client: Client, ms: number) {
    client.beat = timers.set(() => {
      if (expired(client)) return;
      if (!client.heard) return dismiss(client, "silent");
      client.heard = false;
      say(client, { type: "beat" });
      if (client.phase === "live") keepAlive(client, ms);
    }, ms);
  }

  function serve(client: Client, frame: RequestFrame, requests: NonNullable<Ways["requests"]>) {
    const reply = ({ status, body }: Answer) => {
      if (client.phase === "live" && !expired(client)) say(client, { type: "reply", id: frame.id, status, body });
    };
    // Says nothing about the cause. It may hold operator data.
    const internal: Answer = { status: 500, body: { error: "internal" } };
    if (frame.type === "history") {
      let answer = internal;
      try { answer = requests.history(client.session, frame.query); } catch { /* internal */ }
      return reply(answer);
    }
    if (client.running.size >= options.maxRunning) {
      return reply({ status: 429, body: { status: "denied", code: "failed",
        message: "Too many actions wait for an answer. Nothing was sent. Try again in a moment." } });
    }
    const action = { stop() {} };
    client.running.add(action);
    requests.submit(client.session, frame.body, give => { action.stop = give; })
      .catch(() => internal).then(answer => {
        client.running.delete(action);
        reply(answer);
      });
  }

  function receive(client: Client, data: string | null) {
    if (client.phase !== "live" || expired(client)) return;
    if (data === null) return dismiss(client, "binary");
    if (data.length > requestFrameSize) return dismiss(client, "invalid");
    let read: unknown = null;
    try { read = JSON.parse(data); } catch { /* refused below */ }
    const parsed = clientFrame.safeParse(read);
    if (!parsed.success) return dismiss(client, "invalid");
    const frame = parsed.data;
    const { requests, heartbeatMs } = client.ways;
    if (frame.type === "beat" ? !heartbeatMs : frame.type !== "resync" && !requests) return dismiss(client, "invalid");
    client.heard = true;
    if (frame.type === "resync") {
      if (client.timer === undefined) resync(client);
      else client.again = true;
    } else if (frame.type !== "beat") serve(client, frame, requests!);
  }

  return {
    full(session: Session, transport: string) {
      const near = [...clients].filter(client => client.ways.transport === transport);
      return near.length >= options.maxClients ||
        near.filter(client => client.session === session).length >= options.maxSessionClients;
    },
    // Call only for a session that holds and while there is room.
    join(channel: Channel, session: Session, ways: Ways): Connection {
      const client: Client = { channel, session, ways, phase: "joining", timer: undefined, again: false,
        beat: undefined, heard: true, running: new Set() };
      clients.add(client);
      // Snapshot first and join in the same turn, so no delta can fall between.
      snapshot(client);
      if (client.phase === "joining") {
        client.phase = "live";
        if (ways.heartbeatMs) keepAlive(client, ways.heartbeatMs);
      }
      return {
        receive: data => receive(client, data),
        closed() {
          client.phase = "leaving";
          rest(client);
          clients.delete(client);
        }
      };
    },
    // The session ended. Its clients must stop receiving at once.
    end(session: Session) {
      for (const client of clients) if (client.session === session) dismiss(client, "expired");
    },
    shutdown() {
      stop();
      for (const client of live()) dismiss(client, "shutdown");
    },
    // Cuts every channel and forgets it, close deadlines included.
    terminate() {
      for (const client of [...clients]) {
        client.phase = "leaving";
        rest(client);
        client.channel.cut();
      }
      clients.clear();
    }
  };
}
