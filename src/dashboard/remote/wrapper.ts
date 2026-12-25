import type { ByeReason } from "../../../dashboard/src/live/contracts/ends.js";
import type { Channel, Connection, Ending } from "../host/channels.js";

// One connection of a browser, as this folder needs it. Whoever owns the network makes it from
// the service's end of the sealed channel.
export type Line = {
  // Bytes of this browser that have not left the computer.
  readonly waiting: number;
  // Keeps the order. Before the welcome it is held and goes after it.
  send(text: string): void;
  // A sealed goodbye after everything before it, then the end.
  goodbye(reason: ByeReason): void;
  // The end after everything before it. The page is told nothing.
  finish(): void;
  // The end at once.
  cut(): void;
  // The door has this page now. When it is its turn, call start() once and tell the channel
  // that the door has started. After an end start() does nothing.
  firstView(start: () => void): void;
};

const byes = ["expired", "shutdown", "slow"].map(reason => JSON.stringify({ type: "bye", reason }));

// Stands between the door and a line. The door ends all channels of a session with one word,
// "expired". This leaves the goodbye to whoever knows the reason, and can take one line away
// from the door, so that it outlives the session. A line that throws in send() or cut() throws
// into the door, which catches both and gives its place back.
export function wrap(line: Line, end: (why: Ending) => void) {
  let connection: Connection | null = null;
  let quiet = false;
  const channel: Channel = {
    get waiting() { return line.waiting; },
    // The goodbye comes from end(), or the page would get two.
    send(text) { if (!quiet && !byes.includes(text)) line.send(text); },
    close(why) { if (!quiet) end(why); },
    // Also after a goodbye. A line that was taken away is no longer the door's to cut.
    cut() { if (connection) line.cut(); }
  };
  // Once, or the place of this channel would stay taken, or be given back twice.
  function closed() {
    quiet = true;
    const last = connection;
    connection = null;
    last?.closed();
  }
  return {
    channel,
    joined(made: Connection) {
      connection = made;
      line.firstView(() => { if (!quiet) connection?.start(); });
    },
    // What the door takes. False when it has no part in this line.
    receive(text: string) {
      connection?.receive(text);
      return connection !== null;
    },
    // Nothing of the door reaches the line any more, but its place stays taken until closed().
    mute() { quiet = true; },
    // The line has ended, or the door has to believe so.
    closed
  };
}
