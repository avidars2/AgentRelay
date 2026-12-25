import { beforeFirstView, earlyTexts } from "../../../dashboard/src/live/contracts/channel.js";
import type { Browser } from "./records.js";
import type { Standing, Why } from "./standing.js";

// The waiting room: channels of enrolled browsers that have no view yet, and what may come on
// them. The number and the size of the texts and all beats belong to the channel.

// The longest that one connection may stay on the locked page. The page then offers to go on
// and does not connect by itself.
export const waitingMs = 600_000;

export type Kind = typeof beforeFirstView[number];
// signed_in: it has a session and may wait for its first view. locked: it has none.
export type Place = "signed_in" | "locked";
// The one list of what passes before the first view. "door": the door takes it.
export const passes: Record<Kind, { by: "door" | "here"; in: readonly Place[] }> = {
  intent: { by: "door", in: ["signed_in"] },
  revoke_all: { by: "here", in: ["signed_in", "locked"] },
  sign_out: { by: "here", in: ["signed_in"] },
  prove_begin: { by: "here", in: ["signed_in", "locked"] },
  prove: { by: "here", in: ["signed_in", "locked"] }
};
const known = (kind: unknown): kind is Kind => typeof kind === "string" && Object.hasOwn(passes, kind);

type Frame = { type: Kind; [field: string]: unknown };
const large = (text: string) => Buffer.byteLength(text) > earlyTexts.bodyBytes;
function read(text: string): Frame | null {
  try {
    const frame = JSON.parse(text) as Frame | null;
    return known(frame?.type) ? frame : null;
  } catch {
    return null;
  }
}

// Whether this text may come before the first view. The channel ends for a no.
export function mayWait(place: Place, text: string): boolean {
  // No kind may be large there, so this needs no parsing.
  if (place === "locked" && large(text)) return false;
  const frame = read(text);
  if (!frame || !passes[frame.type].in.includes(place)) return false;
  if (large(text)) return passes[frame.type].by === "door";
  // On the locked page there is no action to prove.
  return place !== "locked" || frame.type !== "prove_begin" || frame.purpose === "sign_in";
}

// A frame of this folder, or null for one that goes to the door. After the first view only
// prove_begin may be larger than the others, because it carries an action. It is told by its
// beginning, as JSON.stringify writes it. So a password or an answer of a passkey above
// 8,192 bytes is never parsed here. The door does not know these kinds and ends the channel.
export function ownFrame(text: string): Frame | null {
  const big = large(text);
  if (big && !text.startsWith('{"type":"prove_begin",')) return null;
  const frame = read(text);
  return frame && passes[frame.type].by === "here" && (!big || frame.type === "prove_begin") ? frame : null;
}

// The first frame on every channel of an enrolled browser, and again when a proof moved the
// end. The page keeps the epoch, so that its next "Revoke all" names the right one.
export type Account = {
  type: "account"; now: number; epoch: number; state: Place;
  // The end of the sign-in.
  expires: number | null;
  // Why the page is locked. needs: what ends that.
  why: Why | null; needs: Browser["method"];
};
export function accountOf(standing: Standing, { method }: Pick<Browser, "method">, now: number, epoch: number): Account {
  return { type: "account", now, epoch, needs: method, ...standing.signedIn
    ? { state: "signed_in", expires: standing.expires, why: null } : { state: "locked", expires: null, why: standing.why } };
}
