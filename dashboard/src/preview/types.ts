import type { Claims, DenialCode, HistoryEntry, Role, Scenario, Tier, WorkspaceSource, WorkspaceView } from "../contracts";
import type { RemoteSituations } from "../shared/preview";
import type { SendRemote } from "../shared/remote-access";

// Extra controls that only the synthetic source has. The shell declares the
// same shape, so neither side has to import the other.
export interface PreviewSource extends WorkspaceSource {
  readonly scenario: Scenario;
  load(scenario: Scenario): void;
  reset(): void;
  setMachineConnected(machineId: string, connected: boolean): void;
  // Somebody else shows another key for this machine, as in a warning.
  presentOtherKey(machineId: string): void;
  failNext(failure: "lost_reply" | "version_conflict" | null): void;
  // What can happen to chats that joined: one writes to another, the client of
  // one refuses to be woken, and one looks at what waits for it.
  textBetween(from: string, to: string): void;
  spendWakes(agentId: string): void;
  spendTotal(): void;
  readWaiting(agentId: string): void;
  // One writes to the operator until the service refuses, and the copies of
  // the orchestrator fill up while it does not look.
  writeToOperator(agentId: string): void;
  fillCopies(agentId: string): void;
  // Its chat is closed, and another conversation joins with the same name.
  comeBack(agentId: string): void;
  // What still waits for an action, so the shell can show that it is armed.
  readonly failure: "lost_reply" | "version_conflict" | null;
  setService(online: boolean): void;
  // Shown as a remote browser gets it. null: as at the machine.
  readonly remote: RemoteShow | null;
  setRemote(next: RemoteShow | null): void;
  readonly remoteAccess: SendRemote;
  readonly remoteSituations: RemoteSituations;
  // The time of a proof runs out, and the page of the remote browser is loaded again.
  endProofTime(): void;
  loadAgain(): void;
}
export type RemoteShow = "full" | "stricter";

// What the real service keeps privately about a task.
export type Meta = {
  lastAction: string;
  // Policy versions that an approval was given under.
  assignmentApproved: number | null;
  workApproved: number | null;
  priorHold: "conflict" | "blocked" | null;
  instructionFrom: "operator" | "origin" | null;
  // Everyone who ever owned or assigned it. They cannot review it independently.
  participants: string[];
  // What the operator was last asked about it, and when. Null once answered.
  asked: { for: string; at: number } | null;
};

export type State = {
  view: WorkspaceView;
  meta: Record<string, Meta>;
  // Oldest first.
  history: HistoryEntry[];
  receipts: Record<string, { request: string; summary: string; version: number }>;
  sequence: number;
  // Who held a primary role when its access was revoked. The service keeps
  // that holder until somebody takes the role, but no view shows it as primary.
  revokedHolders: Partial<Record<Role, string>>;
  // Keys that an accepted new identity replaced, by machine. They never count again.
  replacedKeys: Record<string, string[]>;
  // The Codex thread that each chat names, by agent.
  threads: Record<string, string>;
  // What another computer says about each of its chats that has a session here.
  // The view shows it only while that computer is connected.
  away: Record<string, Claims>;
  // Those that their computer does not list any more.
  unlisted: string[];
  // Computers whose operator marked this one as his own, and the sessions that
  // waiting chats of other computers have at home, by client.
  marked: string[];
  homes: Record<string, { name: string; role: Role; tier: Tier; leftMs: number }>;
  // When each wake of an agent left, and how many in a row a Codex chat left unread.
  woken: Record<string, number[]>;
  ignored: Record<string, number>;
  // When a look of an agent last got texts although a limit was reached.
  looked: Record<string, number>;
  // How deep in a chain each text between agents is, the deepest one that each
  // agent was handed, and how many texts each wrote to agents and to the
  // operator. All of them start again when the operator takes part.
  depths: Record<string, number>;
  handed: Record<string, number>;
  written: Record<string, number>;
  answered: Record<string, number>;
  // Unread copies of texts between other agents that wait for this agent.
  copies: Record<string, number>;
  // Messages that the operator wrote in a remote browser. They pass no limit on wake-ups.
  afar: string[];
  // Those of them that he let go on. They pass such a limit once.
  letGo: string[];
  // Messages whose simulated answers are still to come.
  moving: string[];
  // Tasks the operator touched. Only these move by themselves, so a seed is still.
  following: string[];
};

export class Refused extends Error {
  constructor(readonly code: DenialCode, message: string) { super(message); }
}
export function need(ok: unknown, code: DenialCode, message: string): asserts ok {
  if (!ok) throw new Refused(code, message);
}
