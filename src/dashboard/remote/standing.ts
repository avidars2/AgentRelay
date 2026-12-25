import type { Browser } from "./records.js";

// Whether an enrolled browser is signed in: 30 days from its last good proof. Using it adds
// nothing. This is asked anew each time and never concluded from a session that is there.

export const signInMs = 30 * 24 * 60 * 60_000;
// How far a stored time may lie ahead of the clock.
export const slackMs = 5 * 60_000;

// Why a page is locked. no_proof: none since the enrolment, a sign-out, a return or a new
// password. clock: the clock was set back behind the last proof or the last use.
export type Why = "no_proof" | "expired" | "clock";
export type Standing = { signedIn: true; expires: number } | { signedIn: false; why: Why };

// A time that may be stored or signed. A row with any other one could not be read again.
export const wholeTime = (time: number) => Number.isSafeInteger(time) && time > 0;

export function createStanding({ clock, steady }: { clock: () => number; steady: () => number }) {
  // The end of each sign-in by the steady clock, from the first look at its proof. So a clock
  // that is set back while the service runs adds no time, also when the page connects again.
  const ends = new Map<string, { provenAt: number; end: number }>();

  // expires is an end by the wall clock, and never more than 30 days from now. It is the
  // earlier of what both clocks say. When a clock that was set back made a later proof store
  // an earlier time, that earlier time counts.
  return function standing({ id, provenAt, usedAt }: Pick<Browser, "id" | "provenAt" | "usedAt">): Standing {
    const now = clock(), even = steady();
    if (!(provenAt > 0)) {
      ends.delete(id);
      return { signedIn: false, why: "no_proof" };
    }
    // A clock that gives no number is a no, and nothing is kept from it.
    if (!Number.isFinite(now) || !Number.isFinite(even)) return { signedIn: false, why: "clock" };
    let held = ends.get(id);
    if (held?.provenAt !== provenAt) {
      ends.set(id, held = { provenAt, end: even + Math.min(signInMs, provenAt + signInMs - now) });
    }
    if (Math.max(provenAt, usedAt ?? 0) > now + slackMs) return { signedIn: false, why: "clock" };
    const left = Math.floor(Math.min(signInMs, provenAt + signInMs - now, held.end - even));
    return left > 0 ? { signedIn: true, expires: now + left } : { signedIn: false, why: "expired" };
  };
}
