// The end of a working session, for the service, the page and the preview. null: it has
// none. Compare one only here: in a comparison JavaScript takes null for 0, which is long
// past. Keep free of browser and Node imports.
export type End = number | null;

// Whether a working session with this end still runs. Whether there is one is another question.
export const runs = (end: End, now: number) => end === null || end > now;
// For a timer or the first of several ends. It never decides whether a working session runs.
export const timerEnd = (end: End) => end ?? Infinity;
// How long a timer waits for whichever comes first, a time or this end. No end never shortens
// it, whatever a caller took it for.
export const waitFor = (until: number, end: End, now: number) => Math.max(0, Math.min(until, timerEnd(end)) - now);
