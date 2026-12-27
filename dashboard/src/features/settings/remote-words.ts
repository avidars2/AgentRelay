// What Settings says about remote access, in one place.
import type { RemoteAccessEvent, RemoteAnswer, RemoteDo, RemoteLink, RemoteWhy, WeakPassword } from "../../live/contracts/remote";
import { badAddress, hasNoLink, otherAddress, shownLink, type Known, type Told } from "../../shared/remote-access";

// "ok": done, and there is something to say all the same.
export type Said = { tone: "ok" | "warn" | "danger" | "unknown"; text: string };

// With the year, because a browser can have been added long ago.
export const when = (at: number) => new Date(at).toLocaleString("en-GB",
  { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
// A name inside a sentence that is only text. Its direction ends with it.
export const isolated = (name: string) => `\u2068${name}\u2069`;

export const notHere = "Not part of this version yet.";
export const noAdding = "No browser can be added while there is no connection.";
export const synchronised = "May be on your other devices too.";
export const weaker = "Weaker than a passkey. A false page or a program that records keys can take it, and it is not tied to one approval.";
export const unknown = "No answer. It may have happened. The page has looked again, so check what it says now before you repeat this.";
const unread = "No answer. It may have happened. The page could not look again either, so it does not know how things stand now.";

const unclear = "This page cannot tell whether there is a connection.";
export const stateText = (now: Known): string => {
  if (now.damaged) return "Something stored is damaged. No remote browser gets in.";
  switch (now.mode) {
    case "off": return now.addresses ? "Off. No remote browser gets in." : "Not set up.";
    case "on":
      if (hasNoLink(now)) return "On, but without a connection. No remote browser gets in.";
      if (!now.open) return "On, but closed. It could not be opened when the service started. No remote browser gets in.";
      if (shownLink(now) === "waiting") return "On, but the relay cannot be reached at the moment. No remote browser gets in until it can.";
      if (now.link === "replaced") return "On, but another copy of this service has the place at the relay. No remote browser gets in here while it does.";
      if (now.link === "refused") return "On, but the relay does not know this computer yet. No remote browser gets in until it does.";
      if (now.link === "connecting") return "On. The service is connecting to the relay. No remote browser gets in until it is connected.";
      if (now.link === "connected") return "On. The remote browsers that you added can get in.";
      return knowsLink(now) ? "On, but without a connection. No remote browser gets in." : `On. ${unclear}`;
    case "revoked": return "Ended, by a revoke or by other addresses. No remote browser gets in.";
  }
};
export const linkText: Record<RemoteLink, string> = {
  none: "No connection, because access is closed.",
  connecting: "Connecting.",
  connected: "Connected.",
  waiting: "The relay cannot be reached. The service tries again by itself.",
  replaced: "Another copy of this service has the place at the relay. This one tries again by itself within an hour. To take the place back at once, turn access off and on again here.",
  refused: "The relay does not know this computer yet. Put the workspace id into the configuration of the relay.",
  bad_address: otherAddress,
  broken: "The connection has stopped because of a fault. It comes back only when you start AgentRelay again."
};
// In each dialog that opens access.
export const openOverFault = `${linkText.broken} You can turn access on now, but no remote browser gets in before that.`;
// A newer service may give a value that this page has no words for.
export const knowsLink = ({ link }: Pick<Known, "link">) => Object.hasOwn(linkText, link);
export const relayText = (now: Known) => !knowsLink(now) ? unclear
  // “Change addresses” is off or missing over damage.
  : now.link === "bad_address" && now.damaged ? badAddress : linkText[shownLink(now)];
export const trust = {
  alone: "One server is the relay and serves the page. Whoever runs that server could change the page. A changed page can read what you see and act as you.",
  apart: "One server serves the page, and the relay is another one. Whoever runs the server of the page could change it. A changed page can read what you see and act as you. The relay can neither read nor act.",
  attached: "The page and the relay are part of another app. Whoever can change that app could change the page. A changed page can read what you see and act as you."
} as const;

const weak: Record<WeakPassword, string> = {
  short: "Use at least 12 characters.", long: "Use at most 128 characters.",
  common: "This is on the lists of common passwords. Choose another one.",
  pattern: "This repeats itself or is a simple row. Choose another one.",
  address: "This is too close to the address of the page. Choose another one."
};
const noneSet = "No password is set.";
export const full = "There are as many remote browsers as there can be. Remove one first.";
// Left out in a practice try, where localhost can be used.
const noNumbers = " Neither localhost nor a number such as 127.0.0.1 can be used.";
const whys: Record<RemoteWhy, string> = {
  stopped: "The service is stopping, so nothing was done.",
  not_now: "That does not fit how things stand now, so nothing was done.",
  not_set_up: "Remote access is not set up.",
  changed: "Something else happened at the same time. Check what the page says now, then try again.",
  no_store: "This computer has no credential store that can be used.",
  store_locked: "The credential store did not do it. It may be locked, or a question of the system is still open.",
  damaged: "Something stored is damaged, so nothing was done.",
  database: "It could not be saved. Access may have ended all the same, so check what the page says now.",
  removal: "The credential store still has the key of a browser that was removed or never fully added. The machine cannot be sure that this browser stays out after a restart or a power cut, so access stays closed. The store may be locked, or a question of the system is still open. See to that, then try again.",
  permit: "The file that allows access could not be written, so access is off.",
  address: `The address of the page cannot be used. It needs https:// and a name, and nothing after the name.${noNumbers} Nothing was changed.`,
  relay: `The address of the relay cannot be used. It needs wss:// and a name, and nothing after the name.${noNumbers} Nothing was changed.`,
  revoked: "Something that access needs was missing, so every remote browser was suspended.",
  no_password: noneSet,
  no_pin: "The key of this browser is missing from the credential store. Remove it and add it again.",
  altered: "The entry of this browser was changed. Remove it and add it again.",
  name: "This cannot be a name. Use up to 40 characters, with a letter or a digit, and none that nobody can see.",
  name_taken: "Another browser has this name, or one that reads the same.",
  full,
  known: "This browser or its passkey is known already, perhaps from one that was removed. Nothing was added.",
  busy: "Another password is being checked. Wait a moment, then try again.",
  fingerprint: "What you typed is not what the other browser shows. Nothing was added.",
  not_connected: "The other browser is not connected, so nothing was done.",
  refused: "The proof was not right, so nothing was done.",
  weak: "This password is too weak. Choose another one."
};
const wrong = "Wrong password:";
const unchecked = "A password that could not be checked, counted as wrong:";
export const eventText: Record<RemoteAccessEvent["event"], string> = {
  enrolled: "Added:", removed: "Removed:", revoked: "Remote access was revoked.", locked: "Suspended after five wrong passwords:",
  returned: "Let back in:", wrong_password: wrong, unchecked_password: unchecked,
  link_used_twice: "Two browsers used the link of one enrolment, so nobody was added.",
  counter_went_back: "The passkey may have been copied, because its counter went back:",
  session_not_ended: "The session could not be ended cleanly:", watcher_failed: "A part of the service missed a change of remote access.",
  altered: "The stored entry was changed by something else, so it cannot get in:"
};
// The return itself has an entry too, and that one names no browser.
export const openedAgain = "Access was opened again after a revoke.";
// What the machine says after a removal. isOn: access was on, so the other browsers count on the
// file that allows access.
export function removedText({ database, store, permit }: Extract<RemoteAnswer<"remove">, { ok: true }>, isOn: boolean): Said {
  if (database || store) return permit !== "destroyed" ? { tone: "ok", text: "Removed." } : { tone: "warn", text: "Removed. After a restart you have to let the other browsers back in." };
  return { tone: "danger", text: `This removal was not saved. Remove it again after a restart.${
    isOn ? " You also have to let the other browsers back in then." : ""}` };
}
// Null when all of it was done.
// now: for the name of the browser that an answer is about.
// isPractice: addresses at localhost can be used here.
export function saidOf(wanted: RemoteDo, told: Told, now?: Known, isPractice = false): Said | null {
  if (told.kind === "unknown") return { tone: "unknown", text: told.unread ? unread : unknown };
  if (told.kind === "nothing") return { tone: "warn", text: "The service did not take this, so nothing was done." };
  const answer: RemoteAnswer = told.answer;
  if (!answer.ok) {
    // Only a "Start over" that was not finished leaves addresses without keys.
    if (wanted === "let_back_in" && answer.why === "not_set_up") return { tone: "danger", text: "“Start over” was not finished, so there are no keys yet. Nobody was let in. Start over again." };
    const text = answer.why === "weak" && answer.weak ? weak[answer.weak] : whys[answer.why] ?? "This was refused.";
    if (isPractice && (answer.why === "address" || answer.why === "relay")) return { tone: "danger", text: text.replace(noNumbers, "") };
    const about = now?.browsers.find(row => row.id === answer.browser);
    return { tone: "danger", text: about ? `${isolated(about.name)}: ${text} Nobody was let in.` : text };
  }
  if ((wanted === "off" || wanted === "revoke") && "saved" in answer && !answer.saved) {
    return { tone: "warn", text: "Access has ended, but that is not saved. A restart could undo it." };
  }
  return null;
}
