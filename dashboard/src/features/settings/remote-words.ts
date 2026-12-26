// What Settings says about remote access, in one place.
import type { RemoteAnswer, RemoteDo, RemoteLink, RemoteWhy, WeakPassword } from "../../live/contracts/remote";
import { badAddress, hasNoLink, otherAddress, shownLink, type Known, type Told } from "../../shared/remote-access";

export type Said = { tone: "warn" | "danger" | "unknown"; text: string };

export const notHere = "Not part of this version yet.";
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
    case "locked": return "Locked after five wrong passwords. No remote browser gets in.";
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
const whys: Partial<Record<RemoteWhy, string>> = {
  stopped: "The service is stopping, so nothing was done.",
  not_now: "That does not fit how things stand now, so nothing was done.",
  not_set_up: "Remote access is not set up.",
  changed: "Something else happened at the same time. Check what the page says now, then try again.",
  no_store: "This computer has no credential store that can be used.",
  store_locked: "The credential store did not do it. It may be locked, or a question of the system is still open.",
  damaged: "Something stored is damaged, so nothing was done.",
  database: "It could not be saved. Access may have ended all the same, so check what the page says now.",
  permit: "The file that allows access could not be written, so access is off.",
  address: "The address of the page cannot be used. It needs https:// and a name, and nothing after the name. Nothing was changed.",
  relay: "The address of the relay cannot be used. It needs wss:// and a name, and nothing after the name. Nothing was changed.",
  revoked: "Something that access needs was missing, so every remote browser was suspended.",
  locked: "There were five wrong passwords, so access is locked.",
  no_password: noneSet
};
// Null when all of it was done.
export function saidOf(wanted: RemoteDo, told: Told): Said | null {
  if (told.kind === "unknown") return { tone: "unknown", text: told.unread ? unread : unknown };
  if (told.kind === "nothing") return { tone: "warn", text: "The service did not take this, so nothing was done." };
  const answer: RemoteAnswer = told.answer;
  if (!answer.ok) return { tone: "danger", text: answer.why === "weak" && answer.weak ? weak[answer.weak]
    : whys[answer.why] ?? "This was refused." };
  if ((wanted === "off" || wanted === "revoke") && "saved" in answer && !answer.saved) {
    return { tone: "warn", text: "Access has ended, but that is not saved. A restart could undo it." };
  }
  return null;
}
