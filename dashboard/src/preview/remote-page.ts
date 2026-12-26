// The double of a remote page's screens. Every one can be looked at with invented data, and the buttons
// lead on as in a good run. Nothing here connects, opens a prompt or keeps what is typed.
import type { EnrolFailure, EnrolStep, RemotePage, RemoteScreen } from "../shared/remote-page";

type Locked = Extract<RemoteScreen, { at: "locked" }>;
const workspace = "The workspace";
const wrong = "This was not proved. Try again.";
const groups = ["3f0a", "91c7", "d24e", "7b58", "06ea"];
const enrol = (now: EnrolStep, back = false): RemoteScreen => ({ at: "enrol", now, back });
const locked = (more: Partial<Locked> = {}): Locked => ({ at: "locked", why: "expired", needs: "passkey", unsaved: false, signIn: { step: "ready", message: null }, ...more });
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
  "Waited too long": { at: "ended", reason: "idle" }
};
const slug = (text: string) => text.toLowerCase().replace(/[^a-z_]+/g, "-");

// wanted: a name as in the address, "?remote&screen=not-added".
export function previewPage(wanted: string): RemotePage {
  const names = Object.keys(screens), watchers = new Set<() => void>();
  let name = names.find(item => slug(item) === slug(wanted)) ?? workspace;
  const show = (next: string) => {
    name = next;
    for (const call of [...watchers]) call();
  };
  const to = (next: string) => () => show(next);
  return {
    screen: () => screens[name] ?? null,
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
    reconnect: to("Sign in"),
    double: { names, get name() { return name; }, show }
  };
}
