// What "Add a browser" says, in one place.
import type { RemoteAnswer, RemoteWhy, ShownEnrolment } from "../../live/contracts/remote";
import { hasNoLink, type Known, type Told } from "../../shared/remote-access";
import { knowsLink, linkText, noAdding, relayText, removedText, saidOf, type Said } from "./remote-words";

type Ended = Extract<ShownEnrolment, { step: "ended" }>;
// old: it is about the browser that this one should replace. Whether that one is still there can
// change after this was said, so the dialog asks oldIsGone() when it draws.
export type AddSaid = Said & { old?: true };
const oldChanged = "The browser that this one should replace has changed meanwhile, so this one was not added. Make a new link to try again.";
export const oldGone = "The browser that this one should replace was removed meanwhile, so this one was not added. Close this, and then use “Add a browser”.";
export const oldIsGone = (now: Pick<Known, "browsers">, id: string) => !now.browsers.some(row => row.id === id && row.state !== "removed");
const noneWorks = "No password can be used now, so the browser was not added.";

const whys: Partial<Record<RemoteWhy, string>> = {
  not_connected: "The browser is not connected at the moment. Open its page again, then press “Add” once more.",
  no_password: noneWorks,
  store_locked: "The credential store did not keep the key for this browser, so it was not added. The store may be locked, or a question of the system is still open.",
  database: "It could not be saved, so the browser was not added.",
  stopped: linkText.broken
};
const wrong = (left: number | undefined) => `These are not the last two groups. ${left === undefined ? "" : left === 1 ? "One try is left. " : `${left} tries are left. `}Read them from the browser again.`;

// Why there is no link.
export function saidOfLink(told: Told<"enrol">, replaces: boolean): AddSaid {
  // Also an answer without a link that can be used.
  if (told.kind !== "answer" || told.answer.ok) return { tone: "unknown", text: told.kind === "nothing" ? saidOf("enrol", told)!.text
    : `No answer. A link may have been made, but this page does not have it. ${told.kind === "unknown" && told.unread
      ? "The page could not look again either, so it does not know how things stand now." : "The page has looked again."} A new link ends the old one.` };
  const { why } = told.answer;
  if (why === "not_now" && replaces) return { tone: "warn", text: "No link was made. Access may be closed, or the browser that you want to replace is gone.", old: true };
  return why === "not_now" ? { tone: "warn", text: "No link was made. Access may be closed." }
    : { tone: "danger", text: whys[why] ?? saidOf("enrol", told)!.text };
}
// Why the browser is not added after "Add". Null when it is.
// uncertain: an answer before this one never came.
export function saidOfAdd(told: Told<"enrol_confirm">, replaces: boolean, uncertain = false): AddSaid | null {
  if (told.kind !== "answer") return saidOf("enrol_confirm", told);
  const answer: RemoteAnswer<"enrol_confirm"> = told.answer;
  if (answer.ok) return null;
  if (uncertain && answer.why === "not_now") return gone(true);
  if (answer.why === "changed" && replaces) return { tone: "danger", text: oldChanged, old: true };
  return { tone: "danger", text: answer.why === "fingerprint" ? wrong(answer.left)
    : answer.why === "not_now" ? "The service does not wait for this any more, so the browser was not added." : whys[answer.why] ?? saidOf("enrol_confirm", told)!.text };
}

const none = "No browser was added.";
const ends: Record<Exclude<Ended["why"], "added">, string> = {
  cancelled: `The link was closed. ${none}`,
  another: `Another link was made, and that ended this one. ${none}`,
  unwatched: `The service heard nothing from this page for too long and ended the link. ${none}`,
  over: `The time is over. ${none}`,
  left: `The browser gave up. ${none}`,
  used_twice: `Two browsers used this link. Somebody else may have seen it. ${none} Make a new link, and let nobody see the screen.`,
  refused: `The browser sent something that is not right, for example a passkey that does not work. ${none}`,
  wrong_fingerprint: `The groups were wrong three times. ${none} Somebody else's browser may have used the link.`,
  not_added: none,
  revoked: `Remote access was revoked. ${none}`,
  locked: `Remote access was locked after five wrong passwords. ${none}`,
  off: `Remote access was turned off. ${none}`,
  changed: `Something else about remote access changed meanwhile. ${none}`,
  stopped: `${linkText.broken} ${none}`
};
export function saidOfEnd({ why, failed }: Ended & { why: keyof typeof ends }, replaces: boolean): AddSaid {
  if (replaces && (why === "changed" || failed === "changed")) return { tone: "warn", text: oldChanged, old: true };
  return { tone: why === "used_twice" || why === "wrong_fingerprint" ? "danger" : "warn",
    text: failed ? saidOfAdd({ kind: "answer", answer: { ok: false, why: failed } }, replaces)!.text : ends[why] };
}
// uncertain: the answer to "Add" never came.
export const gone = (uncertain: boolean): Said => uncertain
  ? { tone: "unknown", text: "The service does not know this link any more, for example after a restart. The browser may have been added, so check before you make a new link." }
  : { tone: "warn", text: `The service does not know this link any more, for example after a restart. ${none}` };

// The connection went away while the dialog is open. Nothing is ended for it, so it can come back in time.
// pressed: "Add" was pressed and its answer did not come yet. Then the browser may still be added.
export const lostText = (now: Known, pressed: boolean) => [now.open || now.link !== "connected" ? relayText(now) : linkText.none,
  ...pressed ? ["The answer to “Add” can still come. The list shows whether the browser was added."] : knowsLink(now) ? [noAdding] : [],
  ...!pressed && now.open && !hasNoLink(now) ? ["If the connection comes back in time, you can go on here."] : [], "Closing this ends the link."].join(" ");
// The removal of the replaced browser may not outlast a restart. The same words as for a removal.
export const removedOld = (permit: "destroyed" | "failed") => removedText({ ok: true, saved: false, database: permit === "destroyed", store: false, permit }, true);
export const permitUnknown = "The answer to “Add” did not come. So it is not known whether the removal of the old browser outlasts a restart.";
const notClosed = "The service did not answer when the link was closed. It ends the link by itself after 90 seconds.";
// What the operator has to hear after the dialog was closed. Null: nothing.
export function saidOfClose(answer: RemoteAnswer<"enrol_cancel"> | null, uncertain: boolean): string | null {
  if (!answer) return uncertain ? `${notClosed} It is not known whether the browser was added.` : notClosed;
  return !uncertain ? null : answer.ok ? ends.cancelled : gone(true).text;
}
