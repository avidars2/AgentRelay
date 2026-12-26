import type { Scenario, WorkspaceSource } from "../contracts";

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
  // A transfer that is not over arrives, or breaks off.
  endTransfer?(machineId: string, id: string, arrives: boolean): void;
  // Something happens to the received folder, by the name that the source gives it.
  changeReceived?(event: string): void;
  reachLimit?(where: "here" | "there"): void;
  readonly receivedEvents?: Readonly<Record<string, string>>;
  // Affects only the next submitted action.
  failNext(failure: "lost_reply" | "version_conflict" | null): void;
  // The failure that still waits for an action. Absent when a source cannot say.
  readonly failure?: "lost_reply" | "version_conflict" | null;
  setService(online: boolean): void;
}

export function isPreview(source: WorkspaceSource): source is PreviewSource {
  return "failNext" in source;
}
