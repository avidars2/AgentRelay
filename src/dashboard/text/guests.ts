import type { SessionLink } from "../messages/coordination.js";
import type { Online, Reply } from "./frames.js";

type Guest = {
  online: Online | null;
  connected: boolean;
  send: (packet: object) => boolean;
  link?: SessionLink;
};

// Guests of this workspace, by the key that the operator grants a session to.
// A guest may register at any time. Its text session starts with its working
// session, and only while that one is active.
export function createGuests({ agentsOf, attach }: {
  // The agent of each key that has an active working session now.
  agentsOf(keys: string[]): ReadonlyMap<string, string>;
  attach(agent: string, send: (packet: object) => boolean, closed: () => void): SessionLink;
}) {
  const guests = new Map<string, Guest>();

  function deliver(link: SessionLink | undefined, packet: Online | Reply) {
    // A repeated answer is refused here and changes nothing. A worker that
    // is not the bound one stops the session, which the agent then shows.
    try { link?.receive(packet); } catch { /* The text session keeps its own state. */ }
  }

  function sync() {
    const waiting = [...guests].filter(([, guest]) => guest.connected && guest.online && !guest.link);
    if (!waiting.length) return;
    const agents = agentsOf(waiting.map(([key]) => key));
    for (const [key, guest] of waiting) {
      const agent = agents.get(key);
      if (!agent) continue;
      try {
        guest.link = attach(agent, packet => guest.connected && guest.send(packet), () => {
          guest.link = undefined;
          if (!guest.connected) guests.delete(key);
        });
      } catch {
        // The session ended at this moment.
        continue;
      }
      deliver(guest.link, guest.online!);
    }
  }

  return {
    // Call after each commit that may have started a session.
    sync,

    // Whether this workspace gives this key its text.
    has: (key: string) => guests.has(key),

    // Throws when the same connection now claims to be another worker.
    join(key: string, online: Online, send: Guest["send"]) {
      const known = guests.get(key);
      if (known?.connected && known.online) {
        if (known.online.owner !== online.owner) throw Error("Another worker on the same connection");
        return;
      }
      const guest = known ?? { online, connected: true, send };
      Object.assign(guest, { online, connected: true, send });
      guests.set(key, guest);
      if (guest.link) deliver(guest.link, online);
      else sync();
    },

    receive(key: string, packet: Reply) {
      deliver(guests.get(key)?.link, packet);
    },

    // The connection is gone. The same worker may come back and go on.
    leave(key: string) {
      const guest = guests.get(key);
      if (!guest?.connected) return;
      guest.connected = false;
      if (!guest.link) return void guests.delete(key);
      // The caller goes on to end the connection, whatever could not be stored.
      try { guest.link.disconnected(); } catch { /* The text under way still becomes late. */ }
    },

    // The guest ended its text session itself.
    over(key: string) {
      const guest = guests.get(key);
      if (!guest) return;
      const { link } = guest;
      guest.online = null;
      guest.link = undefined;
      try { link?.close(); } catch { /* The link takes no more text either way. */ }
    }
  };
}
