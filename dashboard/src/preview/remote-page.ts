// The double of a remote page's screens. Every one can be looked at with invented data, and the buttons
// lead on as in a good run. Nothing here connects, opens a prompt or keeps what is typed.
import type { Connection } from "../contracts";
import type { EnrolFailure, EnrolStep, RemotePage, RemoteScreen, RevokeState, Stops } from "../shared/remote-page";

type Locked = Extract<RemoteScreen, { at: "locked" }>;
const workspace = "The workspace";
const wrong = "This was not proved. Try again.";
const groups = ["3f0a", "91c7", "d24e", "7b58", "06ea"];
const enrol = (now: EnrolStep, back = false): RemoteScreen => ({ at: "enrol", now, back });
const locked = (more: Partial<Locked> = {}): Locked => ({ at: "locked", why: "expired", needs: "passkey", unsaved: false, signIn: { step: "ready", message: null }, ...more });
const asked = Date.UTC(2026, 11, 22, 14, 3), until = asked + 600_000;
const revoke = (now: RevokeState): RemoteScreen => ({ at: "revoke", now });
const trying = { freeze: false, until, left: true, kept: true, connected: false };
// As a record, so that a new reason cannot be forgotten.
const failures: Record<EnrolFailure, boolean> = {
  damaged: false, version: false, elsewhere: false, framed: false, too_old: false, tags: false, no_storage: false, unreachable: false, lost: true, late: false,
  no_passkey: false, left: false, not_saved: true, mismatch: false, failed: false, cancelled: false, over: false, used_twice: false, refused: false, not_added: false, ended: false
};

export const screens: Readonly<Record<string, RemoteScreen | null>> = {
  [workspace]: null,
  "Not added": { at: "not_added", why: "none" },
  "Not added, entry unreadable": { at: "not_added", why: "unreadable" },
  "Not added, other workspace": { at: "not_added", why: "elsewhere" },
  "Link": enrol({ step: "link", replaces: false }),
  "Link, added before": enrol({ step: "link", replaces: true }, true),
  "Connecting": enrol({ step: "connecting" }),
  "Connecting, another link opened": { at: "enrol", now: { step: "connecting" }, back: false, dropped: true },
  "Make a passkey": enrol({ step: "make", passkey: true, password: true, again: false }),
  "Make a passkey, again": enrol({ step: "make", passkey: true, password: false, again: true }),
  "Only the password": enrol({ step: "make", passkey: false, password: true, again: false }),
  "Use the passkey": enrol({ step: "use", again: false }),
  "Use the passkey, again": enrol({ step: "use", again: true }),
  "Prompt": enrol({ step: "prompt" }),
  "Checking": enrol({ step: "checking" }),
  "Compare": enrol({ step: "confirm", groups, method: "passkey" }),
  "Saving": enrol({ step: "saving" }),
  "Added": enrol({ step: "done", computer: "Studio Mac" }),
  ...Object.fromEntries(Object.entries(failures).map(([why, maybeAdded]) => [`Failed, ${why}`, enrol({ step: "failed", why: why as EnrolFailure, maybeAdded })])),
  "Failed, added before": enrol({ step: "failed", why: "lost", maybeAdded: true }, true),
  "Sign in": locked({ why: "no_proof" }),
  "Sign-in ended": locked(),
  "Sign-in ended, clock": locked({ why: "clock" }),
  "Signed out": locked({ why: "signed_out" }),
  "Signed out, not saved": locked({ why: "signed_out", unsaved: true }),
  "Sign-in ended, revoke not confirmed": locked({ revoke: { freeze: false, until, left: true, kept: true } }),
  "Sign-in ended, revoke with a freeze not sent": locked({ revoke: { freeze: true, until, left: false, kept: false } }),
  "Sign-in ended, revoke never confirmed": locked({ revoke: { freeze: true, until: null, left: true, kept: true } }),
  "Sign in, asking": locked({ signIn: { step: "asking", message: null } }),
  "Sign in, proving": locked({ signIn: { step: "proving", message: null } }),
  "Sign in, refused": locked({ signIn: { step: "refused", message: "The service did not answer." } }),
  "Password": locked({ needs: "password" }),
  "Password, wrong": locked({ needs: "password", signIn: { step: "ready", message: wrong } }),
  "Password, proving": locked({ needs: "password", signIn: { step: "proving", message: null } }),
  "Removed": { at: "ended", reason: "removed" },
  "Revoked": { at: "ended", reason: "revoked" },
  "Five wrong passwords": { at: "ended", reason: "locked" },
  "Switched off": { at: "ended", reason: "off" },
  "Waited too long": { at: "ended", reason: "idle" },
  "Signing out": { at: "sign_out", step: "asked", connected: true, kept: true },
  "Sign-out not confirmed": { at: "sign_out", step: "unconfirmed", connected: false, kept: true },
  "Sign-out not confirmed, connected": { at: "sign_out", step: "unconfirmed", connected: true, kept: true },
  "Sign-out not confirmed, not kept": { at: "sign_out", step: "unconfirmed", connected: false, kept: false },
  "Sign-out not sent": { at: "sign_out", step: "not_sent", connected: false, kept: true },
  "Revoke all, sent": revoke({ ...trying, step: "sent" }),
  "Revoke all with a freeze, sent": revoke({ ...trying, step: "sent", freeze: true }),
  "Revoke all, not confirmed": revoke({ ...trying, step: "unconfirmed" }),
  "Revoke all with a freeze, not confirmed": revoke({ ...trying, step: "unconfirmed", freeze: true }),
  "Revoke all, not confirmed, connected": revoke({ ...trying, step: "unconfirmed", connected: true }),
  "Revoke all, connected, not sent": revoke({ ...trying, step: "unconfirmed", connected: true, left: false }),
  "Revoke all, not connected": revoke({ ...trying, step: "unconfirmed", left: false, kept: false }),
  "Revoke all, never confirmed": revoke({ step: "over", freeze: false, asked }),
  "Revoke all with a freeze, never confirmed": revoke({ step: "over", freeze: true, asked }),
  "Revoke all, done": revoke({ step: "done", saved: true, frozen: null }),
  "Revoke all, done and frozen": revoke({ step: "done", saved: true, frozen: true }),
  "Revoke all, done and not frozen": revoke({ step: "done", saved: true, frozen: false }),
  "Revoke all, not saved": revoke({ step: "done", saved: false, frozen: null }),
  "Revoke all, not saved and not frozen": revoke({ step: "done", saved: false, frozen: false }),
  "Revoke all, let back in since": revoke({ step: "old", freeze: false }),
  "Revoke all with a freeze, let back in since": revoke({ step: "old", freeze: true }),
  "Revoked, no answer": { at: "ended", reason: "revoked", revoke: { freeze: false, until: null } },
  "Revoked, no answer about the freeze": { at: "ended", reason: "revoked", revoke: { freeze: true, until: null } },
  "Switched off, revoke not confirmed": { at: "ended", reason: "off", revoke: { freeze: false, until } },
  "Removed, revoke not confirmed": { at: "ended", reason: "removed", revoke: { freeze: true, until } }
};
// What the page says while it has no view, and what works then. The words are those of the source and of page.ts.
const waits: Readonly<Record<string, [Connection, Stops]>> = {
  "No view, first connection": [{ state: "reconnecting", reason: "Connecting to the computer through the relay." }, { freeze: false, revoke: false }],
  "No view, connected": [{ state: "reconnecting", cause: "view", connected: true, reason: "Connected. Waiting for the view." }, { freeze: true, revoke: true }],
  "No view, connection lost": [{ state: "reconnecting", reason: "The connection to the computer was lost. Connecting again." }, { freeze: false, revoke: false }],
  "No view, another one was chosen": [{ state: "signed_out", cause: "changed", reason: "Another view for remote browsers was chosen at the machine. The page gets it by itself." }, { freeze: false, revoke: false }]
};
const all: Stops = { freeze: true, revoke: true };
const slug = (text: string) => text.toLowerCase().replace(/[^a-z_]+/g, "-");

// wanted: a name as in the address, "?remote&screen=not-added".
export function previewPage(wanted: string): RemotePage {
  const names = [...Object.keys(screens), ...Object.keys(waits)], watchers = new Set<() => void>();
  let name = names.find(item => slug(item) === slug(wanted)) ?? workspace;
  const show = (next: string) => {
    name = next;
    for (const call of [...watchers]) call();
  };
  const to = (next: string) => () => show(next);
  return {
    screen: () => screens[name] ?? null,
    stops: () => waits[name]?.[1] ?? all,
    watch(call) {
      watchers.add(call);
      return () => { watchers.delete(call); };
    },
    enrol: {
      take: () => { show("Link"); return true; }, begin: to("Make a passkey"), makePasskey: to("Use the passkey"), usePasskey: to("Compare"), usePassword: to("Compare"),
      cancel: () => show(name.startsWith("Link") ? "Not added" : "Failed, left"), leave: to(workspace)
    },
    signIn: { open() {}, touch: to(workspace), close() {} },
    signOut: async () => { show("Signed out"); return null; },
    revoke: { ask(freeze) { show(freeze ? "Revoke all with a freeze, sent" : "Revoke all, sent"); return true; }, forget: to("Sign-in ended"), leave: to("Sign-in ended") },
    reconnect: to("Sign in"),
    double: { names, get name() { return name; }, show, get waits() { return waits[name]?.[0] ?? null; } }
  };
}
