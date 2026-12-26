// Seams between the server modules for #34 to #39. Types only, so each
// module can be built and tested alone with a small double for the others.
import type {
  Capability, Delivery, HistoryPage, HistoryQuery, Intent, IntentKind, Machine,
  Message, Outcome, WorkspaceView
} from "../../contracts.js";
import type { Delta } from "./wire.js";

// #35. One shared cached view. Zero view SQL on a hit. invalidate() is
// called once after a commit, rebuilds once and fans out one delta.
// snapshot() stamps the current time on the cached view. Expiry and overdue
// change without a commit, so the provider also invalidates itself with one
// timer set for the next such deadline. It never polls.
export interface StateProvider {
  snapshot(): WorkspaceView;
  history(query: HistoryQuery): HistoryPage;
  invalidate(): void;
  close(): void;
  onDelta(listener: (delta: Delta, view: WorkspaceView) => void): () => void;
}

// How an action reached the service. "relay" is the transport that AR11 adds.
export type Transport = "local" | "relay";
// Set by the service from the connection. Nothing that a browser sends can name it.
// session is the id of the operator session, never its proof. The operation id of an
// action from another transport than "local" begins with the transport and a colon, as in
// "relay:1", and that of a local one must not. So no transport can name what another did.
// proven is there when the operator proved for this one action who is at the browser. covered is
// there when a proof that he gave for another action some minutes ago was enough. Never both, and
// whoever needs a touch for this very action asks for proven alone.
export type ActionOrigin = { readonly transport: Transport; readonly session: string } &
  ({ readonly proven?: ProofNote; readonly covered?: never } | { readonly proven?: never; readonly covered?: ProofNote });
// Beside a message and never in it. Only the action service makes one: the operator confirmed this
// very text and these very readers from a remote browser, with a proof for it.
export type SecretProof = { readonly secretProven: true };
// How the operator proved it, and when. It opens nothing.
export type ProofNote = { readonly method: "passkey" | "password"; readonly at: number };

// #36. Input is untrusted. The actor is the authenticated operator.
export interface ActionProvider {
  submit(input: unknown, origin: ActionOrigin): Promise<Outcome>;
  capabilities(): Partial<Record<IntentKind, Capability>>;
}

// #39. deliver() returns per-recipient results. It never runs text.
export interface MessageProvider {
  list(limit: number): Message[];
  capability(agentId: string): Capability;
  // proof: without it a confirmed text from a remote browser is refused.
  send(intent: Extract<Intent, { kind: "message" }>, recipients: string[], proof?: SecretProof): Promise<Delivery[]>;
  // Same bounds, filters and opaque cursor as the workspace history.
  history(query: HistoryQuery): HistoryPage;
  // keepChains: a resume leaves the chains stopped that a limit has stopped.
  freeze(enabled: boolean, keepChains?: boolean): void;
  onChange(listener: () => void): () => void;
}

// #37. Device trust never grants or renews a working session.
export interface DeviceProvider {
  list(): Machine[];
  act(intent: Extract<Intent, { kind: "device" }>): Promise<Outcome>;
  capability(): Capability;
  onChange(listener: () => void): () => void;
}
