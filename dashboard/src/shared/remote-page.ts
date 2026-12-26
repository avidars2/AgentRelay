// What the page of a remote browser shows instead of the workspace: this browser is added with a
// one-time link, the operator signs in, or access has ended. The source says which screen it is, and
// shell/remote-gate.tsx draws it. The page of a relay gets it from its account and its enrolment
// (#49), the preview has a double. Types and one text, so neither side loads the other.
import type { Connection, WorkspaceSource } from "../contracts.js";

// Said at the sign-out itself and again at the sign-in after it.
export const signOutUnsaved = "The machine could not save this sign-out. After a restart of AgentRelay this browser could be signed in again. " +
  "Sign in and sign out to try again, or remove this browser at the machine.";

export type BadLink = "damaged" | "version" | "elsewhere";
// What the service says in a sealed enrol_refused.
export type EnrolRefusal = "cancelled" | "over" | "used_twice" | "refused" | "not_added" | "ended";
export type EnrolFailure = BadLink | EnrolRefusal
  // This page or this browser cannot do it. Nothing was sent.
  | "framed" | "too_old" | "tags" | "no_storage"
  // The relay did not let it in, also not at the tries of the six seconds after. The link may be old, or the computer is off.
  | "unreachable"
  // The connection ended without a word of the service that counts.
  | "lost"
  // The question for the passkey was older than two minutes.
  | "late"
  // This browser cannot make a passkey that can be used here, and there is no password to choose.
  | "no_passkey"
  // The operator stopped it in this browser.
  | "left"
  // The computer has added this browser, and this browser could not keep its record.
  | "not_saved"
  // The service said something that does not belong here, or something in this page threw.
  | "mismatch" | "failed";

export type EnrolState =
  // There is no link. Whether this browser is enrolled is for its record to say, see readRecord().
  | { step: "none" }
  // A right link was taken, and nothing was sent. begin() goes on. replaces: this browser has a
  // record already, so the operator is asked first, and only begin(true) goes on.
  | { step: "link"; replaces: boolean }
  // Until the service has said over the sealed channel that this browser owns the link.
  | { step: "connecting" }
  // For a tap: makePasskey() or usePassword(). again: the last prompt gave no passkey.
  | { step: "make"; passkey: boolean; password: boolean; again: boolean }
  // For a tap: usePasskey().
  | { step: "use"; again: boolean }
  // The prompt of the browser is open.
  | { step: "prompt" }
  // The service looks at what it got.
  | { step: "checking" }
  // Key and passkey are fixed. The operator compares this at the machine. groups are nowhere else.
  | { step: "confirm"; groups: readonly string[]; method: "passkey" | "password" }
  // The machine has added this browser, and the record is being written.
  | { step: "saving" }
  // The record is written, and the page is loading itself again.
  | { step: "done"; computer: string }
  // maybeAdded: the list at the machine can have this browser, which cannot use that. Look there and remove it.
  | { step: "failed"; why: EnrolFailure; maybeAdded: boolean };
export type EnrolStep = Exclude<EnrolState, { step: "none" }>;

// freeze: all work was to be frozen too. until: how long the page sends it by itself, on the clock of this browser.
// Null: it is not sent any more.
export type UnansweredRevoke = { freeze: boolean; until: number | null };
// The same on the page of the sign-in, which never sends it. left, kept: as below.
export type WaitingRevoke = UnansweredRevoke & { left: boolean; kept: boolean };
export type RevokeState =
  // sent: it left a moment ago, and an answer can still come in time. unconfirmed: nobody here knows whether it
  // was done. The page sends it again on each new connection on which it is signed in. left: it left this page at least once. kept: it is
  // still there after a reload. connected: a connection stands, so there is nothing to try.
  | { step: "sent" | "unconfirmed"; freeze: boolean; until: number; left: boolean; kept: boolean; connected: boolean }
  // Ten minutes without an answer. The request is gone, and the page sends nothing more. asked: when he asked.
  | { step: "over"; freeze: boolean; asked: number }
  // Only by the sealed answer of the service. frozen: null when it was not asked for.
  | { step: "done"; saved: boolean; frozen: boolean | null }
  // The service has a later epoch: access has ended and was let back in, and it does not carry this one out now.
  // Whether an earlier try of it had ended access is not known here.
  | { step: "old"; freeze: boolean };

export type SignInStep = { step: "asking" | "ready" | "proving" | "refused"; message: string | null };
export type RemoteScreen =
  // back: the page has something else to show once the operator leaves this.
  // dropped: another link was opened meanwhile, and it was not taken.
  | { at: "enrol"; now: EnrolStep; back: boolean; dropped?: boolean }
  // No record that this page can use. Only a new link helps.
  | { at: "not_added"; why: "none" | "unreadable" | "elsewhere" }
  // why: signed_out is the operator's own sign-out. unsaved: it holds only until the service starts again.
  | { at: "locked"; why: "signed_out" | "no_proof" | "expired" | "clock"; needs: "passkey" | "password"; unsaved: boolean; signIn: SignInStep | null;
      // His "Revoke all" from before got no answer. It waits for the sign-in.
      revoke?: WaitingRevoke }
  // The page connects again only when the operator asks for it. revoke: his "Revoke all" from here got no
  // answer before that.
  | { at: "ended"; reason: "removed" | "revoked" | "locked" | "off" | "idle"; revoke?: UnansweredRevoke }
  // He has pressed "Sign out", and the machine has not confirmed it. The view went with the press.
  // asked: it is on its way. unconfirmed: nobody here knows. not_sent: it never left. still_in: the
  // machine has said since that this browser is signed in. connected: a connection stands.
  | { at: "sign_out"; step: "asked" | "unconfirmed" | "not_sent" | "still_in"; connected: boolean }
  // "Revoke all" from this page, in front of everything that it could end.
  | { at: "revoke"; now: RevokeState };

// Which of the two can be asked for while the page has no view. Both need a connection on which the
// machine has said that this browser is signed in.
export type Stops = { readonly freeze: boolean; readonly revoke: boolean };

export type RemotePage = {
  // Null: the workspace, or what the page says while it connects. The same object until something changes.
  screen(): RemoteScreen | null;
  // Watched together with the screen. The same object until something changes.
  stops(): Stops;
  watch(call: () => void): () => void;
  readonly enrol: {
    take(text: string): boolean;
    begin(replace?: boolean): void;
    // Each only in the tap itself, because the prompt opens in this turn.
    makePasskey(): void;
    usePasskey(): void;
    usePassword(): void;
    cancel(): void;
    // Puts one that failed away.
    leave(): void;
  };
  readonly signIn: {
    // Asks for the request. It opens no prompt. The screen of the sign-in holds it until close().
    open(): void;
    // Only in the tap. What comes of it is in the screen.
    touch(password?: string): void;
    close(): void;
  };
  readonly revoke: {
    // Only after the operator has confirmed it. False: this page cannot ask now, and nothing was sent or kept.
    ask(freeze: boolean): boolean;
    // Takes the request away. What has left can still be done.
    forget(): void;
    // Puts away what is told about one that is settled or over.
    leave(): void;
  };
  // Puts the view away in this turn. Null once the service has confirmed it. Else what became of it.
  signOut(): Promise<string | null>;
  // After a sign-out that did not count: he goes on, with a view that comes anew.
  stay(): void;
  reconnect(): void;
  // Only in the preview: every screen with invented data.
  readonly double?: { readonly names: readonly string[]; readonly name: string; show(name: string): void;
    // What the page would say while it has no view. Null: this screen is not about that.
    readonly waits: Connection | null };
};
export type PagedSource = WorkspaceSource & { readonly page: RemotePage };
export const pageOf = (source: WorkspaceSource): RemotePage | null => "page" in source ? (source as PagedSource).page : null;
