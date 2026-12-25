// Text of the live service on the private socket: managed guests (#39), whose
// text, identity and limits stay with AR6, and clients that ask for theirs (#60),
// on this machine or on a paired one (#64).
import type { DeviceService } from "../devices/index.js";
import type { SessionLink, Timers } from "../messages/coordination.js";
import type { MachineChats } from "./chats.js";
import { isCall } from "./client-frames.js";
import type { createClientCalls } from "./clients.js";
import { guestFrame, limiter, type Pinned } from "./frames.js";
import { createGuests } from "./guests.js";
import { createMachineText, type Client } from "./machines.js";

const framesPerMinute = 60;

export function createTextChannel(options: {
  devices: DeviceService;
  // Lists a guest of another machine for the operator. See sessions.connect.
  connect(link: { fingerprint: string; machine: string; end(): void }): () => void;
  agentsOf(keys: string[]): ReadonlyMap<string, string>;
  attach(agent: string, send: (packet: object) => boolean, closed: () => void): SessionLink;
  // The stored freeze of this workspace.
  frozen(): boolean;
  // Another machine was frozen or resumed. The text for its guests follows.
  freezeChanged(): void;
  // The calls of clients that ask for their text.
  calls: Pick<ReturnType<typeof createClientCalls>, "receive" | "has" | "left" | "sweep" | "close">;
  // Chats of paired machines, on the same links as their guests.
  chats: Pick<MachineChats, "up" | "down" | "receive" | "sync" | "close">;
  clock: () => number;
  timers: Timers;
}) {
  const guests = createGuests(options);
  const machines = createMachineText({ ...options, guests });
  const limits = new WeakMap<Client, () => boolean>();
  let closed = false;

  return {
    // Call after each commit that may have started a session, or frozen or
    // resumed this workspace.
    sync() {
      if (closed) return;
      machines.sync();
      guests.sync();
      options.calls.sweep();
      options.chats.sync();
    },
    isFrozen: machines.isFrozen,
    // Whether this connection is a managed guest, of this machine or another.
    isGuest: (client: Client) => guests.has(client.fingerprint) || machines.carries(client),

    // One frame of an authenticated client on the private socket. Throws for a
    // frame that no guest sends, and the caller then ends the connection.
    receive(client: Client, input: unknown) {
      if (closed) return client.end();
      if (isCall(input)) return options.calls.receive(client, input);
      if (options.calls.has(client)) throw Error("A client that takes text is no guest");
      const { fingerprint } = client;
      let admit = limits.get(client);
      if (!admit) limits.set(client, admit = limiter(framesPerMinute, options.clock));
      if (!admit()) throw Error("Too many frames");
      const frame = guestFrame.parse(input);
      if (frame.packet?.kind === "online") {
        const { machine } = frame as { machine?: string | Pinned };
        if (machine !== undefined ? guests.has(fingerprint) : machines.carries(client)) {
          throw Error("A guest belongs to one machine");
        }
        if (machine !== undefined) return machines.carry(client, machine, frame.packet);
        guests.join(fingerprint, frame.packet, packet => client.send({ op: "text", packet } as Parameters<Client["send"]>[0]));
        client.send({ op: "text", state: "registered", fingerprint });
      } else if (machines.carries(client)) {
        machines.answer(client, frame.packet);
        if (!frame.packet) machines.drop(client);
      } else if (frame.packet) guests.receive(fingerprint, frame.packet);
      else guests.over(fingerprint);
    },

    // The connection of a client has ended.
    left(client: Client) {
      if (closed) return;
      options.calls.left(client);
      machines.drop(client);
      guests.leave(client.fingerprint);
    },

    // Before the text sessions and the machine links close.
    close() {
      closed = true;
      options.calls.close();
      options.chats.close();
      machines.close();
    }
  };
}
export type { Client } from "./machines.js";
