// Seams between the server modules for #34 to #39. Types only, so each
// module can be built and tested alone with a small double for the others.
import type {
  Capability, Delivery, HistoryEntry, HistoryPage, HistoryQuery, Intent, IntentKind, Machine,
  Message, Outcome, WorkspaceView
} from "../../contracts.js";
import type { Delta } from "./wire.js";

// #35. One shared cached view. Zero view SQL on a hit. invalidate() is
// called once after a commit, rebuilds once and fans out one delta.
export interface StateProvider {
  snapshot(): WorkspaceView;
  history(query: HistoryQuery): HistoryPage;
  invalidate(): void;
  onDelta(listener: (delta: Delta, view: WorkspaceView) => void): () => void;
}

// #36. Input is untrusted. The actor is the authenticated local operator.
export interface ActionProvider {
  submit(input: unknown): Promise<Outcome>;
  capabilities(): Partial<Record<IntentKind, Capability>>;
}

// #39. deliver() returns per-recipient results. It never runs text.
export interface MessageProvider {
  list(limit: number): Message[];
  capability(agentId: string): Capability;
  send(intent: Extract<Intent, { kind: "message" }>, recipients: string[]): Promise<Delivery[]>;
  history(limit: number, before?: number): HistoryEntry[];
  freeze(enabled: boolean): void;
  onChange(listener: () => void): () => void;
}

// #37. Device trust never grants or renews a working session.
export interface DeviceProvider {
  list(): Machine[];
  act(intent: Extract<Intent, { kind: "device" }>): Promise<Outcome>;
  capability(): Capability;
  onChange(listener: () => void): () => void;
}
