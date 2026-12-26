// What the page at the machine and the service say to each other about remote access, over
// paths.remote. GET gives RemoteAccess, POST takes one RemoteRequest and gives RemoteReply.
// Only the page at the machine has this way. A remote browser cannot name any of these.
// Shared by both sides. Keep free of browser, Node and bundler imports.

export type RemoteAddresses = {
  // https://agents.example.com, written as a browser writes an origin.
  page: string;
  // wss://agents.example.com. The service stores one form of it, so take it from RemoteAccess.
  relayAddress: string;
  way: "attached" | "alone" | "apart";
};
// Why nothing was done. "changed": something else happened meanwhile, so look again. "database"
// and "permit" can mean that access has ended already and only the rest failed. "removal": access stays closed,
// because a removed browser could be back after a power cut.
export type RemoteWhy =
  | "stopped" | "not_now" | "not_set_up" | "changed" | "no_store" | "store_locked" | "damaged" | "no_pin" | "altered"
  | "database" | "permit" | "removal" | "address" | "relay" | "revoked" | "refused" | "no_password" | "busy"
  | "full" | "known" | "name" | "name_taken" | "weak" | "fingerprint" | "not_connected";
export type WeakPassword = "short" | "long" | "common" | "pattern" | "address";

// How the connection to the relay stands. "none": there is no link, because access is closed.
// "refused": the relay does not know this computer yet. "replaced": another copy of this
// service has its place. "bad_address": access is on, but the stored addresses may not be used,
// so there is no link. Other addresses lead out of it. "broken": over until the next start.
export type RemoteLink = "none" | "connecting" | "connected" | "waiting" | "replaced" | "refused" | "bad_address" | "broken";

export type ManagedBrowser = {
  id: string;
  // Chosen by whoever enrolled it. Show it as isolated plain text.
  name: string;
  method: "passkey" | "password";
  // An account may copy this passkey to other devices.
  synchronised: boolean;
  state: "active" | "suspended" | "removed";
  // Its stored entry is not the one that was enrolled, so its name and its date can be made up. It can
  // only be removed. False does not say that somebody looked. For the suspended ones "check" does.
  altered: boolean;
  enrolledAt: number; connectedAt: number | null; usedAt: number | null; removedAt: number | null;
  // Wrong passwords since its last good proof. The fifth suspends it.
  tries: number;
};
export type RemoteAccessEvent = {
  at: number;
  // "locked": five wrong passwords, so this one browser is out.
  event: "enrolled" | "removed" | "revoked" | "locked" | "returned" | "wrong_password" | "link_used_twice" | "counter_went_back" |
    "unchecked_password" | "session_not_ended" | "watcher_failed" | "altered";
  browser: string | null;
};
export type OldRemoteEntry = "access" | "browser" | "password" | "service";
// Everything that the page shows. Without a secret, a key, a link or the id of an enrolment.
export type RemoteAccess = {
  mode: "off" | "on" | "revoked";
  // Whether a browser can get in now. False with the mode "on": the store did not answer at the
  // start, or something is damaged.
  open: boolean;
  // Rises at each revoke, return of access and change of the addresses. "Let back in" has to name the one that was shown.
  epoch: number;
  // "numbers": only "Start over" helps. Without stored addresses that would be taken today it
  // needs new ones.
  // "rows": "Off", a revoke or "Start over" comes first.
  damaged: "numbers" | "rows" | null;
  // Something is not sure to outlive a restart. No cause is known here.
  unsaved: boolean;
  // False: the folder of the service did not confirm the last change. It can be the reason.
  folderSyncs: boolean;
  // What the credential store has not deleted yet. An old copy of the files could use it.
  // "access" is the old key of a revoke. "Try again" is delete_old.
  undeleted: OldRemoteEntry[];
  // The same, but the store is being asked right now. No reason to warn, and not gone yet either.
  deleting: OldRemoteEntry[];
  // Whether this computer has a credential store that can be used.
  store: boolean;
  // Null until it is set up.
  addresses: RemoteAddresses | null;
  // Only in a practice try on one computer: a page at http://localhost and a relay at ws://localhost may
  // be entered. It is for the form. The service decides by itself what it takes, whatever a page believes.
  localAddresses?: true;
  link: RemoteLink;
  // For the configuration of the relay. Public. Null while access is closed.
  workspace: string | null;
  // works: a password could be right now.
  password: { set: boolean; works: boolean };
  browsers: ManagedBrowser[];
  mostBrowsers: number;
  // Oldest first. Null: they cannot be read.
  events: RemoteAccessEvent[] | null;
};

// What the dialog shows of one enrolment. Never the link.
export type ShownEnrolment = { id: string; replaces: string | null } & (
  | { step: "link"; expires: number }
  | { step: "browser"; expires: number; connected: boolean }
  // The operator types the last toType groups, which are not among groups.
  | { step: "confirm"; expires: number; connected: boolean; groups: string[]; toType: number; left: number; name: string;
    method: "passkey" | "password"; synchronised: boolean }
  | { step: "adding" }
  | { step: "ended"; browser: string | null; failed: RemoteWhy | null;
    why: "added" | "cancelled" | "another" | "unwatched" | "over" | "left" | "used_twice" | "refused" | "wrong_fingerprint" |
      "not_added" | "revoked" | "off" | "changed" | "stopped" });

export type RemoteRequest =
  // Both take the addresses as one. Another one of them removes every browser and ends access.
  | { do: "set_up" | "change_addresses"; addresses: RemoteAddresses & { way: "alone" | "apart" } }
  | { do: "on" | "off" | "revoke" | "remove_password" }
  // Every browser is removed and the keys are new. addresses: only when none are stored or the
  // stored ones would not be taken today. When they are good, it is "not_now" and does nothing.
  | { do: "start_over"; addresses?: (RemoteAddresses & { way: "alone" | "apart" }) | undefined }
  // "Try again" when the mode is "on" and the store did not answer at the start. "not_now" in
  // any other mode. ok only when access is open.
  | { do: "start" }
  // One attempt to delete what the store did not. ok only when the store has confirmed all of it.
  | { do: "delete_old" }
  // Holds each suspended browser against its key in the credential store. Ask before you show anybody
  // whom the operator can let back in.
  | { do: "check" }
  | { do: "set_password"; password: string }
  // An empty list opens access for nobody, so that a browser can be added.
  | { do: "let_back_in"; epoch: number; browsers: string[] }
  | { do: "let_back_one"; epoch: number; browser: string }
  | { do: "remove"; browser: string }
  | { do: "rename"; browser: string; name: string }
  | { do: "enrol"; replaces: string | null }
  // Once a second while the dialog is open. Without it the link ends.
  | { do: "enrol_show" | "enrol_cancel"; enrolment: string }
  | { do: "enrol_confirm"; enrolment: string; typed: string; name: string };
export type RemoteDo = RemoteRequest["do"];
// The request with this name. A page can write ask<K extends RemoteDo>(wanted: RemoteAsk<K>).
export type RemoteAsk<K extends RemoteDo> = RemoteRequest & { do: K };

type Refused = { ok: false; why: RemoteWhy;
  // The browser that it is about.
  browser?: string; weak?: WeakPassword;
  // Tries that are left after wrong groups.
  left?: number };
type More = {
  // Access has ended in any case. saved: it stays so after a restart.
  off: { saved: boolean }; revoke: { saved: boolean };
  // The browser is out in any case. saved: it stays out after a restart, or it has to be
  // removed again. database and store: where. permit "destroyed": after a restart all have to
  // be let back in. "failed": it is still there, or access is off, and then it says nothing.
  remove: { saved: boolean; database: boolean; store: boolean; permit: "kept" | "destroyed" | "failed" };
  // right: their entries are the enrolled ones. missing: no key, so they have to be added again. One in
  // neither list is altered, which now says, or was not checked.
  check: { right: string[]; missing: string[] };
  // The only answer that ever has the link, and only once.
  enrol: { enrolment: string; link: string; expires: number };
  enrol_show: { shown: ShownEnrolment };
  // permit: a replaced browser may not stay out, so a restart ends access for everybody.
  enrol_confirm: { browser: string; permit?: "destroyed" | "failed" };
};
export type RemoteAnswer<K extends RemoteDo = RemoteDo> = Refused | ({ ok: true } & (K extends keyof More ? More[K] : unknown));
// now is how it stands after the answer, whatever the answer is.
export type RemoteReply<K extends RemoteDo = RemoteDo> = { answer: RemoteAnswer<K>; now: RemoteAccess };

// The service's side. Null: that was no request.
export type LocalRemote = { read(): RemoteAccess; ask(input: unknown): Promise<RemoteReply | null> };
