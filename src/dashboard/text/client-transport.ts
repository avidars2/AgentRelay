// The transport for agents that are ordinary clients. Nothing is ever pushed: a
// text leaves the store only while its agent holds an inbox or wait call open,
// as a part of the answer to that call.
import { randomUUID } from "node:crypto";
import type { Outbound, RouteRefusal, Submission, TextTransport, TransportEvent } from "../messages/transport.js";
import type { Stop } from "./client-frames.js";

// An open call. add() takes a text into its answer, or says that it is full.
export type Asker = { add(text: Outbound): boolean };
// A text in an answer that is not sent yet.
export type Pending = { request: string };

const reasons = {
  looks: "It waits until this agent looks for its texts.",
  lost: "The connection ended while the text was handed over. It is not known whether the agent got it. " +
    "It gets it again only when it asks."
};

export function createClientTransport({ stopOf, denialOf }: {
  // Why this agent gets no text now, from the stored state, or null.
  stopOf(agent: string): Stop | null;
  // Why the text of this sender may not reach this agent any more, or null.
  denialOf(sender: string, agent: string): string | null;
}) {
  const listeners = new Set<(event: TransportEvent) => void>();
  const watchers = new Set<(agent: string) => void>();
  const askers = new Map<string, Asker & { taken: Pending[] }>();
  // Agents whose waiting text was held back, with the reason it has now.
  const stopped = new Map<string, string>();
  const news = new Set<string>();

  function emit(event: TransportEvent) {
    const problems: unknown[] = [];
    for (const listener of [...listeners]) {
      try { listener(event); } catch (error) { problems.push(error); }
    }
    if (problems.length) throw problems[0];
  }

  // Only once the store says that the text waits.
  function tell(agent: string) {
    if (!news.size) queueMicrotask(() => {
      const agents = [...news];
      news.clear();
      for (const waiting of agents) for (const watcher of [...watchers]) {
        try { watcher(waiting); } catch { /* The text waits either way. */ }
      }
    });
    news.add(agent);
  }

  const transport: TextTransport = {
    refusal(agent): RouteRefusal | null {
      const stop = stopOf(agent);
      return stop?.code === "expired" ? { state: "unsupported", reason: stop.reason } : null;
    },
    // Routes decide, for each text. See submit().
    senderRefusal: () => null,
    submit(text): Submission {
      const { agent, sender, copy } = text;
      const stop = stopOf(agent);
      if (stop) {
        stopped.set(agent, stop.reason);
        return { state: stop.code === "expired" ? "unsupported" : "deferred", reason: stop.reason };
      }
      // The copy goes to the orchestrator whatever the routes say.
      const denied = sender === "operator" || copy ? null : denialOf(sender, agent);
      if (denied !== null) return { state: "failed", reason: denied };
      const asker = askers.get(agent);
      if (!asker?.add(text)) {
        tell(agent);
        return { state: "deferred", reason: reasons.looks };
      }
      const request = `client:${randomUUID()}`;
      asker.taken.push({ request });
      return { state: "submitted", request };
    },
    // Each text asks for the stored freeze. The calls end their waits themselves.
    freeze() {},
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };

  return {
    transport,
    // This agent asks now. Its waiting texts are offered at once and go to
    // add(). Later ones too, until release(). Returns what was taken.
    ask(agent: string, asker: Asker) {
      const before = askers.get(agent);
      const entry = { ...asker, taken: [] as Pending[] };
      askers.set(agent, entry);
      return {
        taken: entry.taken,
        offer: () => emit({ type: "route", agent }),
        release() {
          if (askers.get(agent) !== entry) return;
          if (before) askers.set(agent, before);
          else askers.delete(agent);
        }
      };
    },
    // The answer with these texts has left, or could not.
    settle(taken: Pending[], sent: boolean) {
      const problems: unknown[] = [];
      for (const { request } of taken) {
        try {
          emit(sent ? { type: "outcome", request, state: "delivered", reply: null }
            : { type: "outcome", request, state: "unknown", reason: reasons.lost });
        } catch (error) { problems.push(error); }
      }
      if (problems.length) throw problems[0];
    },
    // The way to this agent is new. Its waiting texts get a new look.
    open: (agent: string) => emit({ type: "route", agent }),
    // Call after each commit that may have changed what holds an agent back.
    sweep() {
      for (const [agent, reason] of [...stopped]) {
        if ((stopOf(agent)?.reason ?? null) === reason) continue;
        stopped.delete(agent);
        try { emit({ type: "route", agent }); } catch { /* The next call offers it again. */ }
      }
    },
    // SEAM for #62. A text waits for this agent and no open call of it takes it. Named again for the same text after a resume or a later text,
    // and never while the agent is frozen, paused or without a running session.
    // It says nothing about the text, and nothing leaves the service here.
    onWaiting(watcher: (agent: string) => void) {
      watchers.add(watcher);
      return () => { watchers.delete(watcher); };
    }
  };
}
export type ClientTransport = ReturnType<typeof createClientTransport>;
