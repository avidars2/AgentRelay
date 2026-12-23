// Shared view data. Never accept a client snapshot as proof of authority.
export const variations = ["A", "B", "C", "D"] as const;
export const scenarios = [
  "Normal day", "Overnight", "Build failure", "Quota exhausted",
  "Laptop offline", "Approvals pending", "Conflicting instructions", "Completed"
] as const;
export type Scenario = typeof scenarios[number];
export type Tier = "A" | "B" | "C";
export type Agent = {
  id: string;
  machine: string;
  role: string;
  primary: boolean;
  tier: Tier;
  state: "waiting" | "working" | "offline" | "usage limited" | "unknown";
};
export type TaskView = {
  id: string;
  revision: number;
  owner: string | null;
  title: string;
  phase: string;
  progress: number | null;
};
export type WorkspaceView = {
  id: string;
  version: number;
  mode: "preview" | "live";
  frozen: boolean;
  machines: { id: string; name: string; connected: boolean | null }[];
  agents: Agent[];
  tasks: TaskView[];
  approvals: { id: string; taskId: string; action: string }[];
  messages: { id: string; sender: string; text: string }[];
};

// Initial UI seam. Extend with validated variants in the relevant issues.
// Do not add a generic command string or a client-supplied actor.
export type Intent = {
  operationId: string;
  expectedVersion: number;
} & (
  | { kind: "freeze"; enabled: boolean }
  | { kind: "decide"; approvalId: string; approved: boolean }
  | { kind: "message"; recipient: string; text: string }
);

export interface WorkspaceSource {
  snapshot(): Promise<WorkspaceView>;
  subscribe(onChange: (snapshot: WorkspaceView) => void): () => void;
  submit(intent: Intent): Promise<WorkspaceView>;
  close(): void;
}
