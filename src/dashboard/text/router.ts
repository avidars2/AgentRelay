// Picks the way for each agent: a managed guest or a client that asks for its
// text. What an agent was first stays so while its session exists, so a guest
// can never write by calling itself a client later.
import type { DatabaseSync } from "node:sqlite";
import type { TextTransport } from "../messages/transport.js";

// remote: a chat that joined the service of a paired machine (#64).
export type Kind = "guest" | "client" | "remote";
const neither = { state: "unsupported", reason: "This agent has not said that it takes text. " +
  "It does so when its chat joins through the AgentRelay connector." } as const;

export function createKinds(db: DatabaseSync) {
  db.exec("CREATE TABLE IF NOT EXISTS dash_text_kinds (session TEXT PRIMARY KEY, kind TEXT NOT NULL) WITHOUT ROWID");
  const add = db.prepare("INSERT OR IGNORE INTO dash_text_kinds VALUES (?,?)");
  // The view asks for every agent, so this costs no statement.
  const known = new Map(db.prepare("SELECT session, kind FROM dash_text_kinds").all()
    .map(row => [String(row.session), row.kind as Kind]));
  return {
    of: (agent: string) => known.get(agent) ?? null,
    // False when it is the other kind already.
    settle(agent: string, kind: Kind) {
      if (!known.has(agent)) {
        add.run(agent, kind);
        known.set(agent, kind);
      }
      return known.get(agent) === kind;
    }
  };
}
export type Kinds = ReturnType<typeof createKinds>;

export function routeText({ kindOf, guests, clients, remote }: {
  kindOf(agent: string): Kind | null; guests: TextTransport; clients: TextTransport; remote: TextTransport;
}): TextTransport {
  const of = (agent: string) => ({ guest: guests, client: clients, remote })[kindOf(agent)!] as TextTransport | undefined;
  return {
    refusal(agent) { const way = of(agent); return way ? way.refusal(agent) : neither; },
    // While nobody holds a role there is no way to ask yet. It is asked when
    // the text leaves.
    senderRefusal: (sender, agent) => of(agent)?.senderRefusal(sender, agent) ?? null,
    copyRefusal: agent => of(agent)?.copyRefusal?.(agent) ?? null,
    // A text for a role that nobody holds waits under the rules of clients. A
    // guest gets no text of an agent, so nothing can stand in its way.
    barrier(route) {
      const kind = kindOf(route.agent);
      if (kind === "remote") return remote.barrier!(route);
      return kind === "client" || (kind === null && route.role !== null) ? clients.barrier!(route) : null;
    },
    submit(text) { const way = of(text.agent); return way ? way.submit(text) : neither; },
    freeze(enabled) {
      for (const way of [guests, clients, remote]) way.freeze(enabled);
    },
    subscribe(listener) {
      const stops = [guests, clients, remote].map(way => way.subscribe(listener));
      return () => { for (const stop of stops) stop(); };
    }
  };
}
