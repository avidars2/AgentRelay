// What the wakes look at when news of transfers counts beside messages (AR7). It has the interface that they read of the messages, so
// one wake-up covers all that waits and both use the same limits. The calls of chats count with it what waits for them.
import { longestHoldMs, type MessageService } from "../messages/index.js";
import type { News } from "./news.js";

export type WakeSource = Pick<MessageService, "waiting" | "waitingFor" | "waitingFromOperator" | "waitingFromOwn" | "onChange">;

// isHeld: something stops this chat now, as a pause or a freeze does. Its messages do not wait for it then, and neither does its news.
export function joinNews({ messages, news, clock, isHeld }: {
  messages: WakeSource & Pick<MessageService, "read">; news: Pick<News, "waking" | "onChange">; clock: () => number; isHeld(agent: string): boolean;
}): Omit<WakeSource, "waitingFor"> & { waitingFor(agent: string, lost?: boolean): string[] } {
  // The wakes forget after this time that they woke a chat for something, so older news would wake it again. It stays for the inbox.
  // News that cannot be read now waits, and the messages do not wait for it.
  const newsOf = (agent: string | null, lost = false) => { try { return news.waking(clock() - longestHoldMs, agent, lost); } catch { return []; } };
  const timeOf = (message: string | undefined) => message === undefined ? Infinity : messages.read(message)?.at ?? -Infinity;
  return {
    // Oldest first over both, because the wakes take what is behind the last one that was paid for as newer. Each of the two keeps its own order.
    // lost: also the lines of an answer that the chat may not have got. The wakes do not ask for them, so none of these wakes or counts twice.
    waitingFor(agent: string, lost = false) {
      const texts = messages.waitingFor(agent), lines = newsOf(agent, lost);
      if (!lines.length || isHeld(agent)) return texts;
      const all: string[] = [];
      for (const text of texts) {
        const at = timeOf(text);
        while (lines.length && lines[0]!.at < at) all.push(lines.shift()!.id);
        all.push(text);
      }
      return [...all, ...lines.map(({ id }) => id)];
    },
    // The one whose oldest waits longest first, as the messages name them.
    waiting() {
      const counts = messages.waiting(), oldest = new Map<string, number>(), more = new Map<string, number>();
      for (const { chat, at } of newsOf(null)) { oldest.set(chat, Math.min(at, oldest.get(chat) ?? Infinity)); more.set(chat, (more.get(chat) ?? 0) + 1); }
      for (const chat of more.keys()) if (isHeld(chat)) more.delete(chat);
      if (!more.size) return counts;
      return new Map([...new Set([...counts.keys(), ...more.keys()])]
        .map(agent => ({ agent, count: (counts.get(agent) ?? 0) + (more.get(agent) ?? 0), at: Math.min(more.has(agent) ? oldest.get(agent)! : Infinity, timeOf(messages.waitingFor(agent)[0])) }))
        .sort((one, other) => one.at - other.at).map(({ agent, count }) => [agent, count]));
    },
    // No news is from the operator, so none passes a limit.
    waitingFromOperator: agent => messages.waitingFromOperator(agent),
    waitingFromOwn: agent => messages.waitingFromOwn(agent),
    onChange(listener) {
      const stops = [messages.onChange(listener), news.onChange(listener)];
      return () => { for (const stop of stops) stop(); };
    }
  };
}
