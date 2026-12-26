import { z } from "zod";
import type { WorkspaceView } from "../../../dashboard/src/contracts.js";
import type { StateProvider, Transport } from "../../../dashboard/src/live/contracts/service.js";
import {
  diff, limits, protocolVersion, type BeatFrame, type ReplyFrame, type RequestFrame, type ServerFrame
} from "../../../dashboard/src/live/contracts/wire.js";
import { parseBody, type Answer, type Timers } from "./requests.js";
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
  // Ends it at once. Harmless when it is over already. closed() must follow, unless this throws.
  cut(): void;
}
// What the transport reports about its channel.
export type Connection = {
  // Sends the first snapshot. Call it once, when the other two can be called. An action
  // that comes before it is carried out and answered like any other.
  start(): void;
  // Null for a message that is not text.
  receive(text: string | null): void;
  // Called once, whoever ended it.
  closed(): void;
};
// What a transport lets its channels do beyond following the view.
export type Ways = {
  transport: Transport;
  // Absent: actions do not travel this way. One that comes in a frame never has a proof.
  submit?(session: Session, body: string, onGone: (stop: () => void) => void): Promise<Answer>;
  // Absent: history does not travel this way.
  history?(session: Session, query: string): Answer;
  // Absent: the view travels as it is.
  view?(view: WorkspaceView): WorkspaceView;
  // Absent: no heartbeat, so a channel without news stays silent.
  heartbeatMs?: number;
};

// The most bytes in one frame of the other side. Room for an action of
// limits.intentBytes whose every character is escaped. A longer frame ends the
// channel, as a longer message ends the event socket of the local page.
export const requestFrameSize = 2 * limits.intentBytes + 1_024;
// Of the places for running actions, the most that one session has. A freeze takes none of
// them. Each session has this many of its own for those, with no common limit, so that other
// actions that hang can never keep a freeze out, whoever sent them.
export const sessionRunning = 2;
export const tooMany: Answer = { status: 429, body: { status: "denied", code: "failed",
  message: "Too many actions wait for an answer. Nothing was sent. Try again in a moment." } };
// Only the freeze of everything, and not its end. Read as the action itself will be read, so one
// that is too large is none.
function isFreeze(body: string) {
  const read = parseBody(Buffer.from(body), limits.intentBytes);
  const action = "value" in read ? read.value as { kind?: unknown; enabled?: unknown } | null : null;
  return action?.kind === "freeze" && action.enabled === true;
}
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
  // Beats since it last said something.
  unanswered: number;
};
const text = (frame: ServerFrame | ReplyFrame | BeatFrame) => JSON.stringify(frame);

// Each channel gets a snapshot, then every delta in order. What else it may
// say depends on its transport.
export function createChannels(options: {
  state: StateProvider;
  clock: () => number;
  // Whether the session is not over yet.
  holds(session: Session): boolean;
  timers: Timers;
  // For each transport, so that one cannot take the places of another.
  maxClients: number;
  // Below maxClients, so one session cannot keep the others out.
  maxSessionClients: number;
  // The same for a session of the relay.
  relaySessionClients: number;
  // Bytes one client may have waiting. Past this it is told "slow" and dropped.
  queueBytes: number;
  // Shortest time between two snapshots that one client asks for.
  resyncMs: number;
  // How long a dismissed client has to finish closing.
  closeMs: number;
  // Actions that one transport may have running in frames at the same time.
  maxRunning: number;
  // History pages that one session may ask for in frames within historyMs.
  maxHistory: number;
  historyMs: number;
}) {
  const { state, clock, timers } = options;
  // Every channel still open.
  const clients = new Set<Client>();
  // Actions from frames that still run, also when their channel is gone. Hanging
  // up frees no place, or a client could start more than its share. The session is known by
  // its id, so one that signs in again under the same id does not begin anew either.
  const running = new Set<{ transport: string; session: string; freeze: boolean; stop(): void }>();
  const asked = new WeakMap<Session, { since: number; pages: number }>();
  let wakeDrained: (() => void)[] = [];
  const live = () => [...clients].filter(client => client.phase === "live");

  function rest(client: Client) {
    timers.clear(client.timer);
    timers.clear(client.beat);
  }
  function forget(client: Client) {
    client.phase = "leaving";
    rest(client);
    clients.delete(client);
    if (clients.size) return;
    for (const wake of wakeDrained) wake();
    wakeDrained = [];
  }
  // A channel that cannot even be cut keeps no place.
  function cut(client: Client) {
    try { client.channel.cut(); } catch { forget(client); }
  }

  function dismiss(client: Client, why: Ending) {
    if (client.phase === "leaving") return;
    client.phase = "leaving";
    rest(client);
    try {
      if (byes.includes(why)) client.channel.send(text({ type: "bye", reason: why as Bye }));
      client.channel.close(why);
    } catch {
      return cut(client);
    }
    // A client that never reads would keep its queue. Cut it off after a moment.
    if (clients.has(client)) client.timer = timers.set(() => cut(client), options.closeMs);
  }

  // The deadline timer can fire late, for example after the computer slept.
  function expired(client: Client) {
    if (options.holds(client.session)) return false;
    dismiss(client, "expired");
    return true;
  }

  function push(client: Client, data: string, bytes: number) {
    // Ended since the caller looked, for example by the send to another one.
    if (client.phase === "leaving") return;
    // The contract keeps a view inside one frame. Never send a larger one.
    if (bytes > limits.frameBytes) return dismiss(client, "failed");
    // One channel that fails must not keep the update from the others.
    try {
      if (client.channel.waiting + bytes > options.queueBytes) return dismiss(client, "slow");
      client.channel.send(data);
    } catch { dismiss(client, "failed"); }
  }
  const say = (client: Client, frame: ReplyFrame | BeatFrame) => {
    const data = text(frame);
    push(client, data, Buffer.byteLength(data));
  };

  // For a transport with a view of its own: the one that its live clients have. Its deltas lead
  // from this one to the next.
  const kept = new Map<Ways, WorkspaceView>();
  function viewFor(client: Client): WorkspaceView {
    const { ways } = client, view = state.snapshot();
    if (!ways.view) return view;
    const own = ways.view(view);
    // While others are live it is current. Without one no change has moved it. A client that
    // joins is not live before it has its snapshot.
    if (!live().some(other => other !== client && other.ways === ways)) kept.set(ways, own);
    return own;
  }
  function snapshot(client: Client) {
    let data: string;
    try {
      data = text({ type: "snapshot", protocol: protocolVersion, now: clock(), view: viewFor(client) });
    } catch {
      // A view that cannot be read must cost this client, never the host.
      return dismiss(client, "failed");
    }
    push(client, data, Buffer.byteLength(data));
  }

  // Serialized once for each view, however many clients are open.
  const stop = state.onDelta((delta, view) => {
    const open = live().filter(client => !expired(client));
    // Nobody follows it any more, so it would get old. The next one that joins sets it.
    for (const ways of kept.keys()) if (!open.some(client => client.ways === ways)) kept.delete(ways);
    for (const ways of new Set(open.map(client => client.ways))) {
      const mine = open.filter(client => client.ways === ways);
      let data: string;
      try {
        data = text({ type: "delta", now: clock(), delta: ways.view ? nextFor(ways, ways.view(view)) : delta });
      } catch {
        // Costs these clients. They connect again and get a new view.
        for (const client of mine) dismiss(client, "failed");
        continue;
      }
      const bytes = Buffer.byteLength(data);
      for (const client of mine) push(client, data, bytes);
    }
  });
  // Also when nothing but the version is new there. Without it the next one would leave a gap.
  function nextFor(ways: Ways, next: WorkspaceView) {
    const last = kept.get(ways);
    if (!last) throw Error("A live client has no view");
    kept.set(ways, next);
    return diff(last, next);
  }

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

  // Two beats in a row without a word end the channel. After one alone the answer may
  // lie there unread, when this timer is late after a sleep. It extends no session.
  function keepAlive(client: Client, ms: number) {
    client.beat = timers.set(() => {
      if (expired(client)) return;
      if (client.unanswered >= 2) return dismiss(client, "silent");
      client.unanswered++;
      say(client, { type: "beat" });
      if (client.phase === "live") keepAlive(client, ms);
    }, ms);
  }

  function mayAsk(session: Session) {
    const now = clock();
    let last = asked.get(session);
    if (!last || now - last.since >= options.historyMs || now < last.since) asked.set(session, last = { since: now, pages: 0 });
    return ++last.pages <= options.maxHistory;
  }

  // Only for a frame that this way carries.
  function serve(client: Client, frame: RequestFrame) {
    const reply = ({ status, body }: Answer) => {
      if (client.phase !== "leaving" && !expired(client)) say(client, { type: "reply", id: frame.id, status, body });
    };
    // Says nothing about the cause. It may hold operator data.
    const internal: Answer = { status: 500, body: { error: "internal" } };
    if (frame.type === "history") {
      if (!mayAsk(client.session)) return reply({ status: 429, body: { error: "busy" } });
      let answer = internal;
      try { answer = client.ways.history!(client.session, frame.query); } catch { /* internal */ }
      return reply(answer);
    }
    const { transport } = client.ways;
    const freeze = isFreeze(frame.body);
    const near = [...running].filter(action => action.transport === transport && action.freeze === freeze);
    if ((!freeze && near.length >= options.maxRunning) || near.filter(action => action.session === client.session.id).length >= sessionRunning) {
      return reply(tooMany);
    }
    const action = { transport, session: client.session.id, freeze, stop() {} };
    running.add(action);
    client.ways.submit!(client.session, frame.body, give => { action.stop = give; })
      .catch(() => internal).then(answer => {
        running.delete(action);
        reply(answer);
      });
  }

  // Before the first view only an action counts, so that a freeze need not wait for
  // it. Anything else is dropped then.
  function receive(client: Client, data: string | null) {
    const early = client.phase === "joining";
    const refuse = (why: Ending) => { if (!early) dismiss(client, why); };
    // Nothing of a session that is over is read or counted.
    if (client.phase === "leaving" || expired(client)) return;
    if (early && !client.ways.submit) return;
    if (data === null) return refuse("binary");
    if (Buffer.byteLength(data) > requestFrameSize) return refuse("invalid");
    let read: unknown = null;
    try { read = JSON.parse(data); } catch { /* refused below */ }
    const parsed = clientFrame.safeParse(read);
    if (!parsed.success) return refuse("invalid");
    const frame = parsed.data;
    if (early && frame.type !== "intent") return;
    const { submit, history, heartbeatMs } = client.ways;
    if (!{ resync: true, beat: heartbeatMs, intent: submit, history }[frame.type]) return refuse("invalid");
    client.unanswered = 0;
    if (frame.type === "resync") {
      if (client.timer === undefined) resync(client);
      else client.again = true;
    } else if (frame.type !== "beat") serve(client, frame);
  }

  return {
    full(session: Session, transport: Transport) {
      const near = [...clients].filter(client => client.ways.transport === transport);
      return near.length >= options.maxClients ||
        near.filter(client => client.session === session).length >=
          (transport === "local" ? options.maxSessionClients : options.relaySessionClients);
    },
    // Call only for a session that holds and while there is room.
    join(channel: Channel, session: Session, ways: Ways): Connection {
      const client: Client = { channel, session, ways, phase: "joining", timer: undefined, again: false,
        beat: undefined, unanswered: 0 };
      clients.add(client);
      return {
        start() {
          if (client.phase !== "joining" || expired(client)) return;
          // Snapshot first and join in the same turn, so no delta can fall between.
          snapshot(client);
          // A snapshot that could not be sent has dismissed the client.
          if ((client.phase as Client["phase"]) === "leaving") return;
          client.phase = "live";
          if (ways.heartbeatMs) keepAlive(client, ways.heartbeatMs);
        },
        receive: data => receive(client, data),
        closed: () => forget(client)
      };
    },
    // The session ended. Its clients must stop receiving at once.
    end(session: Session) {
      for (const client of [...clients]) if (client.session === session) dismiss(client, "expired");
    },
    shutdown() {
      stop();
      for (const client of [...clients]) dismiss(client, "shutdown");
    },
    drained: () => clients.size ? new Promise<void>(done => { wakeDrained.push(done); }) : Promise.resolve(),
    // Cuts every channel and forgets it, close deadlines included.
    terminate(transport?: string) {
      const gone = (from: string) => transport === undefined || from === transport;
      for (const client of [...clients]) if (gone(client.ways.transport)) {
        cut(client);
        forget(client);
      }
      for (const action of running) if (gone(action.transport)) {
        action.stop();
        running.delete(action);
      }
    }
  };
}
