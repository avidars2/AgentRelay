// The sockets the relay has been given, and the rules that hold for each of them: nothing
// is called on one that has ended, its timer ends with it, and what it tells is handled
// after the work that is under way.
import type { Timers } from "./claim.js";

// One open WebSocket, as the core needs it. Whoever joins the core to a server makes it.
export type Socket = {
  // One binary message. left() runs once, when the bytes have left this process.
  send(bytes: Uint8Array, left: () => void): void;
  // No message comes after this but those that were read already.
  pause(): void;
  resume(): void;
  // Closes after everything that was sent before has left.
  close(code: number, reason?: string): void;
  // Ends the socket at once and drops what waits in it.
  cut(): void;
};
// Both may be called at any moment, also from inside a call of the core. Nobody may change
// the bytes afterwards.
export type Receiver = { message(bytes: Uint8Array, binary: boolean): void; closed(): void };
// Answers the upgrade with 101 and this one subprotocol. It does so in the same turn, or
// gives null because the socket has closed meanwhile. No extension may be agreed.
export type Accept = (protocol: string, receiver: Receiver) => Socket | null;

export type Line = {
  readonly over: boolean;
  send(bytes: Uint8Array, left: () => void): void;
  pause(): void;
  resume(): void;
  // Closes with a code, and cuts a socket that has not closed `ms` later.
  close(code: number, ms: number, reason?: string): void;
  cut(): void;
};
export type LineOwner = {
  message(bytes: Uint8Array, binary: boolean): void;
  // Runs once, however the socket ended. By then nothing of it is left here.
  over(): void;
};

export function createLines({ timers, event }: { timers: Timers; event(work: () => void): void }) {
  const lines = new Set<Line>();

  function take(accept: Accept, protocol: string, owner: LineOwner): Line | null {
    let socket: Socket | null = null;
    let state: "open" | "closing" | "over" = "open";
    // The other side has gone. Known at once, while the owner may hear of it a little later.
    let closed = false;
    let timer: unknown = null;

    const end = () => {
      if (state === "over") return;
      state = "over";
      timers.clear(timer);
      lines.delete(line);
      owner.over();
    };
    // A socket that throws is of no use any more.
    const call = (work: (socket: Socket) => void) => {
      if (closed || state === "over") return;
      try { work(socket!); } catch { line.cut(); }
    };
    const line: Line = {
      get over() { return state === "over"; },
      send(bytes, left) {
        let gone = false;
        call(open => open.send(bytes, () => {
          if (gone) return;
          gone = true;
          event(() => { if (state !== "over") left(); });
        }));
      },
      pause: () => call(open => open.pause()),
      resume: () => call(open => open.resume()),
      close(code, ms, reason) {
        if (closed || state !== "open") return;
        state = "closing";
        timer = timers.set(() => event(line.cut), ms);
        call(open => open.close(code, reason));
      },
      cut() {
        if (state === "over") return;
        const told = closed;
        closed = true;
        if (!told) {
          try { socket!.cut(); } catch { /* It is over either way. */ }
        }
        end();
      }
    };

    try {
      socket = accept(protocol, {
        message: (bytes, binary) => { if (!closed) event(() => { if (state !== "over") owner.message(bytes, binary); }); },
        closed: () => {
          if (closed) return;
          closed = true;
          event(end);
        }
      });
    } catch {
      // The upgrade failed. What was thrown may hold the request, so nobody gets it.
    }
    if (!socket || closed) {
      closed = true;
      state = "over";
      return null;
    }
    lines.add(line);
    return line;
  }

  return {
    take,
    open: () => lines.size,
    cutAll() { for (const line of [...lines]) line.cut(); }
  };
}
