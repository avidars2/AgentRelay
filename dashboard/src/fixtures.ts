import type { Scenario, WorkspaceView } from "./contracts";

// Isolated starting states for the contributor. No live store or provider.
export function fixture(scenario: Scenario): WorkspaceView {
  const offline = scenario === "Laptop offline";
  const limited = scenario === "Quota exhausted";
  const phase = {
    "Normal day": "running", "Overnight": "verification",
    "Build failure": "failed", "Quota exhausted": "blocked",
    "Laptop offline": "uncertain", "Approvals pending": "accepted",
    "Conflicting instructions": "conflict", "Completed": "completed"
  }[scenario];
  return {
    id: "studio-demo", version: 1, mode: "preview", frozen: false,
    machines: [
      { id: "studio", name: "Studio Mac", connected: true },
      { id: "mobile", name: "Build laptop", connected: !offline },
      { id: "remote", name: "Design PC", connected: true }
    ],
    agents: [
      { id: "iris", machine: "studio", role: "orchestrator", primary: true,
        tier: "B", state: "waiting" },
      { id: "flint", machine: "mobile", role: "builder", primary: true,
        tier: "B", state: offline ? "offline" : limited ? "usage limited" :
          phase === "running" ? "working" : "waiting" },
      { id: "moss", machine: "remote", role: "builder", primary: false,
        tier: "A", state: "waiting" }
    ],
    tasks: [{
      id: "demo-1", revision: 2, owner: "flint", title: "Package the canyon map",
      phase, progress: phase === "running" ? 62 : phase === "completed" ? 100 : null
    }],
    approvals: scenario === "Approvals pending"
      ? [{ id: "gate-1", taskId: "demo-1", action: "Publish build" }] : [],
    messages: [{ id: "note-1", sender: "iris", text: "Check the merged revision." }]
  };
}
