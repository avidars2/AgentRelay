import type { Scenario, WorkspaceSource } from "../contracts";
import type { SendRemote } from "./remote-access";

// Extra controls that only the synthetic source has. Live sources never do.
export interface PreviewSource extends WorkspaceSource {
  readonly scenario: Scenario;
  // Both restore the exact seeded state and drop queued effects.
  load(scenario: Scenario): void;
  reset(): void;
  setMachineConnected(machineId: string, connected: boolean): void;
  // Another device shows its own key for this machine. Absent when a source cannot.
  presentOtherKey?(machineId: string): void;
  // Events of chats that joined. Absent when a source has none.
  textBetween?(from: string, to: string): void;
  spendWakes?(agentId: string): void;
  spendTotal?(): void;
  readWaiting?(agentId: string): void;
  writeToOperator?(agentId: string): void;
  fillCopies?(agentId: string): void;
  comeBack?(agentId: string): void;
  // Affects only the next submitted action.
  failNext(failure: "lost_reply" | "version_conflict" | null): void;
  // The failure that still waits for an action. Absent when a source cannot say.
  readonly failure?: "lost_reply" | "version_conflict" | null;
  setService(online: boolean): void;
  // Shown as a remote browser gets it, in one of its two views. Absent when a source cannot.
  readonly remote?: "full" | "stricter" | null;
  setRemote?(next: "full" | "stricter" | null): void;
  // Remote access with invented data, and the situations that it can be shown in.
  readonly remoteAccess?: SendRemote;
  readonly remoteSituations?: RemoteSituations;
  // The time of a proof runs out, and the page of the remote browser is loaded again.
  endProofTime?(): void;
  loadAgain?(): void;
}

export type RemoteSituations = {
  readonly names: readonly string[];
  readonly name: string;
  show(name: string): void;
  // What the invented phone shows when it is added, for the operator to type.
  readonly phone?: string;
  watch(changed: () => void): () => void;
};

export function isPreview(source: WorkspaceSource): source is PreviewSource {
  return "failNext" in source;
}
