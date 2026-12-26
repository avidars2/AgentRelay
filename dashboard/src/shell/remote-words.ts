// What the page of a remote browser says instead of the workspace, in one place. "Add" is the act, and
// "link" is only the one-time link.
import { clock, moment } from "../shared/format";
import type { EnrolFailure, EnrolStep, RemoteScreen, RevokeState, UnansweredRevoke, WaitingRevoke } from "../shared/remote-page";
export { signOutUnsaved } from "../shared/remote-page";

export type Words = { title: string; text: readonly string[] };
type Locked = Extract<RemoteScreen, { at: "locked" }>;

const newLink = "Make a new link at the machine.";
export const ownLink = "Use only a link that you made yourself just now at your machine.";
export const linkHint = `The whole address, with everything after the #. ${ownLink}`;

// Why it failed. link: a link that he pastes here can help.
export const failures: Record<EnrolFailure, { text: string; link: boolean }> = {
  damaged: { text: "This is not a whole link. Open it again, or copy all of it.", link: true },
  version: { text: `This link and this page do not fit together. Reload the page. If that does not help: ${newLink}`, link: true },
  elsewhere: { text: `This link belongs to another AgentRelay or to another address. Nothing was sent. ${newLink}`, link: true },
  framed: { text: "This page is shown inside another page. A browser is never added there. Open its own address in a tab.", link: false },
  too_old: { text: "This browser cannot be added. It is too old, or this page was not opened with https. Use another browser.", link: false },
  tags: { text: "This page does not name its relay in the right way, so no browser can be added. Set up the relay again.", link: false },
  no_storage: { text: "This browser cannot keep its key, so nothing was sent and the link was not used. A private window often cannot. Open the link in a normal window or in another browser.", link: true },
  unreachable: { text: `The link was not taken. It may be too old or used already, or the machine is off or not connected. ${newLink}`, link: true },
  lost: { text: `The connection broke. This link cannot be used again. ${newLink}`, link: true },
  late: { text: `This waited for longer than two minutes, so it ended. ${newLink}`, link: true },
  no_passkey: { text: "This browser cannot make a passkey that works here, and no password is set at the machine. Use another browser, or set a password at the machine first. Then make a new link at the machine.", link: true },
  left: { text: `You stopped it. The link cannot be used again. ${newLink}`, link: true },
  not_saved: { text: "The machine has added this browser, but this browser could not keep its key. So it does not get in.", link: true },
  mismatch: { text: `The machine sent something that does not fit, so this page ended it. Reload the page. ${newLink}`, link: true },
  failed: { text: `Something in this page went wrong. Reload the page. ${newLink} If the address of this page still shows the old link, close this tab.`, link: true },
  cancelled: { text: `It was ended at the machine. ${newLink}`, link: true },
  over: { text: `The time of the link is over. ${newLink}`, link: true },
  used_twice: { text: `Two browsers used this link. Somebody else may have seen it. ${newLink} Let nobody see the screen.`, link: true },
  refused: { text: `The machine did not take what this browser sent, for example because its passkey does not work. ${newLink}`, link: true },
  not_added: { text: `The machine did not add this browser. Look there for the reason. ${newLink}`, link: true },
  ended: { text: "Remote access has ended or changed at the machine. Look there first, then make a new link.", link: true }
};
export const maybeAdded = "Look at the list of browsers at the machine. If this browser is there, remove it.";
export const maybeReplaced = "If this browser had been added before, that may not work any more.";

export function enrolWords(now: EnrolStep): Words {
  switch (now.step) {
    case "link": return { title: now.replaces ? "Add this browser again?" : "Add this browser", text: now.replaces
      ? ["This browser keeps an entry from before, or one that cannot be read. The new one takes its place. The old one stays until the machine has added the new one."]
      : ["This browser will belong to the machine that made the link.", `${ownLink} If somebody sent it to you, cancel.`] };
    case "connecting": return { title: "Connecting", text: ["Connecting to the machine through the relay. This can take some twenty seconds."] };
    case "make": return { title: "Choose how you prove that it is you", text: !now.passkey ? ["This browser cannot make a passkey here. You can use the password."]
      : [`Make a passkey for this browser. It is good only for this address.${now.password ? " The password is weaker." : ""}`] };
    case "use": return { title: "Check the passkey", text: ["Use the new passkey once, so that the machine knows that it works."] };
    case "prompt": return { title: "Go on in the prompt", text: ["This browser asks for your finger, your face or the code of this device."] };
    case "checking": return { title: "Checking", text: ["The machine looks at what this browser sent."] };
    case "confirm": return { title: "Compare this at your machine", text: ["Compare all five groups, not only the two that you type. The machine shows the first three, and they have to be the same as here. Then type the last two there.",
      "If a group is different, cancel. Then somebody else’s browser may have used the link."] };
    case "saving": return { title: "Saving", text: ["The machine has added this browser. Keep this page open for a moment."] };
    case "done": return { title: "This browser has been added", text: ["The page loads again now."] };
    case "failed": return { title: now.maybeAdded ? "This browser may have been added" : "This browser was not added", text: [failures[now.why].text, ...now.maybeAdded ? [maybeAdded] : []] };
  }
}

export const notAddedTitle = {
  none: "This browser has not been added yet", unreadable: "The entry of this browser cannot be read", elsewhere: "This browser was added for another workspace"
} as const;

export const notAddedText = {
  none: "Make a link at the machine, then open it here or paste it. If you had added this browser before, it has forgotten that. Safari does so after seven days without a visit.",
  unreadable: "This browser keeps an entry that cannot be read, so it makes no connection. Reload the page. If that does not help, make a new link at the machine.",
  elsewhere: "This page belongs to another workspace than the entry of this browser, so it makes no connection. To add this browser here, make a link at the machine of this workspace."
} as const;
export const linkDropped = "Another link was opened here and was dropped, because this one is in use. If you want the other one, cancel first and then open it again.";

export function lockedWords({ why, needs }: Pick<Locked, "why" | "needs">): Words {
  const how = needs === "passkey" ? "Sign in with your passkey. The prompt opens when you press the button." : "Sign in with your password.";
  switch (why) {
    case "signed_out": return { title: "You are signed out", text: [how, "This did not freeze the work."] };
    case "no_proof": return { title: "Sign in", text: [`This browser has been added, but it is not signed in. ${how}`] };
    case "expired": return { title: "Your sign-in has ended", text: [`Prove that it is you to go on. ${how}`, "This did not freeze the work."] };
    case "clock": return { title: "Your sign-in has ended", text: [`The clock of the machine was changed, so an earlier sign-in does not count any more. ${how}`, "This did not freeze the work."] };
  }
}

const noView = "This page shows nothing of the workspace any more.";
const keepOpen = " Keep it open, because this browser cannot remember the sign-out.";
export function signOutWords({ step, kept }: Pick<Extract<RemoteScreen, { at: "sign_out" }>, "step" | "kept">): Words {
  switch (step) {
    case "asked": return { title: "Signing out", text: [`The machine has not confirmed it yet. ${noView}`] };
    case "unconfirmed": return { title: "The sign-out is not confirmed", text: [`The machine has not answered, so this page does not know whether this browser is signed out. ${noView}`,
      `This page sends the sign-out again on each connection until the machine has confirmed it.${kept ? "" : keepOpen} To be sure now, remove this browser at the machine.`] };
    case "not_sent": return { title: "You are not signed out", text: [`The sign-out was not sent yet. ${noView}`,
      `This page sends it as soon as it can.${kept ? "" : keepOpen} You can also remove this browser at the machine.`] };
  }
}

const onlyThere = "It comes back only at the machine. Open Settings there and choose “Let back in”.";
const letBackIn = `${onlyThere} Then try again here.`;
export const endedWords: Record<Extract<RemoteScreen, { at: "ended" }>["reason"], Words & { again: string | null }> = {
  removed: { title: "This browser was removed", text: ["You can add it again only at the machine. Make a new link there."], again: null },
  revoked: { title: "Remote access is revoked", text: ["It has ended for all your remote browsers. The machine shows whether this is saved.", letBackIn], again: "Try again" },
  locked: { title: "Remote access is locked", text: ["There were five wrong passwords, so it has ended for all your remote browsers. If that was not you, somebody else has tried.", letBackIn], again: "Try again" },
  off: { title: "Remote access is switched off", text: ["It was switched off at the machine. That does not freeze the work. Switch it on again there, then try again here."], again: "Try again" },
  idle: { title: "This page has waited too long", text: ["Nobody signed in for ten minutes, so the connection was closed. Nothing was changed."], again: "Continue" }
};

// "Revoke all" on this page. The words of the machine's page are in features/settings.
export const revokeText = {
  title: "Revoke all remote access",
  text: ["Remote access ends at once for every browser, also for this one.", onlyThere],
  ask: "What about the work?",
  only: "End remote access only",
  onlyHint: "This does not freeze the work.",
  freeze: "End remote access and freeze all work",
  freezeHint: "No new work starts, and no message is handed over, until you resume at the machine. Work in flight is not interrupted.",
  notNow: "This page cannot ask for that now. Nothing was sent. Use “Revoke all” at the machine."
} as const;
// Without a sign-in this browser can use neither of them.
export const stopsAfterSignIn = "“Freeze all” and “Revoke all” are here again once you have signed in.";
// After another view was chosen he is still signed in.
export const stopsAgain = "“Freeze all” and “Revoke all” are here again once this page is connected again.";
// "Freeze all" and "Revoke all" while the page has no view.
export const earlyText = {
  offer: "You can use these before the view is here.",
  noFreeze: "This works once the page is connected and you are signed in.",
  later: "“Freeze all” and “Revoke all” are here once the machine has told this page that you are signed in.",
  freeze: ["No new work starts, and no message is handed over, until you resume. Work in flight is not interrupted.",
    "This page has no view yet, so it does not know whether everything is frozen already. You can freeze in any case."],
  frozen: "The machine has confirmed it. All work is frozen until you resume."
} as const;
export const stopText = (freeze: boolean) => `If you stop sending it, the machine may still end remote access${freeze ? " and freeze all work" : ""}.`;
const useMachine = "Use “Revoke all” in Settings at the machine, or in another browser that is signed in.";
const frozenUnknown = "Nobody here knows whether all work is frozen. The machine shows it.";
export function revokeWords(now: RevokeState): Words {
  switch (now.step) {
    case "sent": return { title: "Sent, not confirmed yet", text: [`This page asked the machine to end all remote access${now.freeze ? " and to freeze all work" : ""}. It waits for the answer.`,
      `Without one it keeps sending this until ${clock(now.until)}.`] };
    case "unconfirmed": return { title: "Not confirmed", text: [
      `Remote access may still be open${now.freeze ? ", and work may not be frozen" : ""}. ${now.left ? "No answer has come from the machine." : now.connected ? "Nothing has left this page yet." : "This page is not connected, so nothing has left it yet."}`,
      `This page is still trying. It sends the request again each time it is connected and you are signed in, until ${clock(now.until)}.${now.kept ? "" : " Keep it open, because this browser cannot remember the request."}`,
      useMachine] };
    case "over": return { title: "Not confirmed", text: [`Your “Revoke all” of ${moment(now.asked)} was never confirmed. Remote access may still be open${now.freeze ? ", and work may not be frozen" : ""}.`,
      "This page does not send it any more. The machine shows whether access has ended and whether this is saved. If it has not ended, choose “Revoke all” there, or here once you are signed in."] };
    case "old": return { title: "Remote access was opened again", text: ["It has ended and was let back in, so the machine does not carry out this request now. An earlier try may have ended it.",
      ...now.freeze ? [frozenUnknown] : [], "If you want to end it now, choose “Revoke all” once more."] };
    case "done": return { title: now.saved ? now.frozen === false ? "Remote access has ended, but work is not frozen" : "Done. Remote access has ended" : "Ended for now, but not saved", text: [
      now.saved ? "It has ended for all your remote browsers, and the machine has saved this." : "It has ended for all your remote browsers. If the machine restarts, access could come back. The machine keeps trying to save it. Look there when you can.",
      ...now.saved ? [letBackIn] : [],
      now.frozen === null ? "This did not freeze the work." : now.frozen ? "All work is frozen until you resume it at the machine." : "The machine could not confirm the freeze, so agents may still be working. Choose “Freeze all” at the machine."] };
  }
}
// On the page of the sign-in, which never sends it.
export const waitingText = ({ freeze, until, kept }: WaitingRevoke) => `Your “Revoke all” is not confirmed. Remote access may still be open${freeze ? ", and work may not be frozen" : ""}. ${until === null
  ? "This page does not send it any more." : `This page sends it right after you have signed in, until ${clock(until)}. Access then ends for every browser.${kept ? "" : " Keep the page open, because this browser cannot remember the request."}`} ${useMachine}`;
// On the screen of a goodbye that came without an answer to it.
export const unansweredText = ({ freeze, until }: UnansweredRevoke, reason: keyof typeof endedWords) => reason === "revoked" || reason === "locked"
  ? `Your own “Revoke all” got no answer before that.${freeze ? ` ${frozenUnknown}` : ""}`
  : `Your “Revoke all” is not confirmed.${until === null ? "" : ` If you are signed in here again before ${clock(until)}, this page sends it again.`} ${reason === "off" ? "Once access is switched on again, your browsers get back in." : "Other browsers may still get in."} Use “Revoke all” in Settings at the machine.${freeze ? ` ${frozenUnknown}` : ""}`;
