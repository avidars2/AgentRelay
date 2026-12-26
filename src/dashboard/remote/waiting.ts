import { afterFirstView, beforeFirstView, earlyTexts } from "../../../dashboard/src/live/contracts/channel.js";
import type { Browser } from "./records.js";
import type { Standing, Why } from "./standing.js";
import type { WindowShown } from "./window.js";

// The waiting room: channels that have no view yet, of enrolled browsers and of one that is
// being enrolled, and what may come on them. The number and the size of the texts and all beats belong to the channel.

// The longest that one connection may stay on the locked page. The page then offers to go on
// and does not connect by itself.
export const waitingMs = 600_000;
// A link lives this long until a browser uses it, and the enrolment as long again from then
// on. So ten minutes in all, and one connection never longer than the second half.
export const linkMs = 300_000;
// Nothing lives on without a screen that shows it. The local page asks once a second.
export const unwatchedMs = 90_000;

export type Kind = typeof beforeFirstView[number] | "enrol_key" | "enrol_proof" | "enrol_cancel";
// signed_in: it has a session and may wait for its first view. locked: it has none. enrolment:
// it is not enrolled yet and has only the link.
export type Place = "signed_in" | "locked" | "enrolment";
// The one list of what passes before the first view. "door": the door takes it. "here":
// browsers.ts, also after the first view. "enrol": enrol.ts, and nobody else ever.
export const passes: Record<Kind, { by: "door" | "here" | "enrol"; in: readonly Place[] }> = {
  intent: { by: "door", in: ["signed_in"] },
  revoke_all: { by: "here", in: ["signed_in"] },
  sign_out: { by: "here", in: ["signed_in"] },
  prove_begin: { by: "here", in: ["signed_in", "locked"] },
  prove: { by: "here", in: ["signed_in", "locked"] },
  enrol_key: { by: "enrol", in: ["enrolment"] },
  enrol_proof: { by: "enrol", in: ["enrolment"] },
  enrol_cancel: { by: "enrol", in: ["enrolment"] }
};
const known = (kind: unknown): kind is Kind => typeof kind === "string" && Object.hasOwn(passes, kind);

type Frame = { type: Kind; [field: string]: unknown };
const large = (text: string) => Buffer.byteLength(text) > earlyTexts.bodyBytes;
function read(text: string): Frame | null;
function read(text: string, also: (kind: unknown) => boolean): OwnFrame | null;
function read(text: string, also = (_kind: unknown) => false): OwnFrame | null {
  try {
    const frame = JSON.parse(text) as OwnFrame | null;
    return known(frame?.type) || also(frame?.type) ? frame : null;
  } catch {
    return null;
  }
}

// Whether this text may come before the first view. The channel ends for a no.
export function mayWait(place: Place, text: string): boolean {
  // No kind may be large there, so this needs no parsing.
  if (place !== "signed_in" && large(text)) return false;
  const frame = read(text);
  if (!frame || !passes[frame.type].in.includes(place)) return false;
  if (large(text)) return passes[frame.type].by === "door";
  // On the locked page there is no action to prove.
  return place !== "locked" || frame.type !== "prove_begin" || frame.purpose === "sign_in";
}

// No stop without a sign-in, neither "Freeze all" nor "Revoke all" (the owner, 26 December 2026). A page can
// hold a "Revoke all" from before its sign-in ended and send it here. So this one kind is answered with the
// refusal of proofs.ts, whatever else is in it, and does not end the connection on which the operator signs in.
export const isLockedStop = (text: string) => !large(text) && read(text)?.type === "revoke_all";

type After = typeof afterFirstView[number];
type OwnFrame = Frame | { type: After; [field: string]: unknown };
// Not in the list above, so before the first view and on a locked page they end the channel.
const after = (kind: unknown): kind is After => (afterFirstView as readonly unknown[]).includes(kind);
const carriers = ["prove_begin", "covered"] as const;

// A frame of this folder, or null for one that goes to the door. After the first view only
// those two may be larger than the others, because they carry an action. They are told by their
// beginning, as JSON.stringify writes it. So a password or an answer of a passkey above
// 8,192 bytes is never parsed here. The door does not know these kinds and ends the channel.
export function ownFrame(text: string): OwnFrame | null {
  const big = large(text), carrier = carriers.find(kind => text.startsWith(`{"type":"${kind}",`));
  if (big && !carrier) return null;
  const frame = read(text, after);
  return frame && (after(frame.type) || passes[frame.type].by === "here") && (!big || frame.type === carrier) ? frame : null;
}

// A frame of an enrolment, or null for everything that may not come on its connection.
export function enrolFrame(text: string): Frame | null {
  return mayWait("enrolment", text) ? read(text) : null;
}

// The first frame on every channel of an enrolled browser, and again when a proof moved the
// end, when the time that a proof covers began or ended, and after each covered action. The page keeps the epoch, so that its next "Revoke all" names the right one.
export type Account = {
  type: "account"; now: number; epoch: number; state: Exclude<Place, "enrolment">;
  // The end of the sign-in.
  expires: number | null;
  // Why the page is locked. needs: what ends that.
  why: Why | null; needs: Browser["method"];
  // The time in which an earlier proof covers other actions, and how many it has covered. now above says
  // what the clock of the service shows. Every page of the browser gets it, and never the value.
  window: WindowShown | null;
};
export function accountOf(standing: Standing, { method }: Pick<Browser, "method">, now: number, epoch: number, window: WindowShown | null): Account {
  return { type: "account", now, epoch, needs: method, ...standing.signedIn
    ? { state: "signed_in", expires: standing.expires, why: null, window } : { state: "locked", expires: null, why: standing.why, window: null } };
}
