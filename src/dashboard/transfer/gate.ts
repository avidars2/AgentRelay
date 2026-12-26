// How many child processes a chat can make the service start. Each look at the disk is one,
// so a chat that asks without end would keep this computer busy. In memory: a restart ends
// the processes too. A chat has one request at work at a time, and a request has one process
// at a time, so a chat has one process at most.
export const gateLimits = { perMinute: 30, chats: 4 };
export const tooFast = Symbol("too many requests");

export function createGate(clock: () => number, { perMinute, chats } = gateLimits) {
  const busy = new Set<string>(), starts = new Map<string, number[]>();
  return async <T>(session: string, work: (step: () => void) => Promise<T>): Promise<T> => {
    if (busy.has(session) || busy.size >= chats) throw tooFast;
    busy.add(session);
    try {
      return await work(() => {
        const now = clock();
        for (const [chat, times] of starts) {
          const left = times.filter(time => now - time < 60_000);
          if (left.length) starts.set(chat, left); else starts.delete(chat);
        }
        const mine = starts.get(session) ?? [];
        if (mine.length >= perMinute) throw tooFast;
        starts.set(session, [...mine, now]);
      });
    } finally { busy.delete(session); }
  };
}
