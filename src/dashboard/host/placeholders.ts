import { z } from "zod";
import type { Outcome, WorkspaceView } from "../../../dashboard/src/contracts.js";
import type { ActionProvider, StateProvider } from "../../../dashboard/src/live/contracts/service.js";
import { diff, type Delta } from "../../../dashboard/src/live/contracts/wire.js";

const freeze = z.strictObject({
  operationId: z.string().min(1).max(100),
  expectedVersion: z.int().nonnegative(),
  kind: z.literal("freeze"),
  enabled: z.boolean(),
  policyVersion: z.int().nonnegative()
});
const maxReceipts = 100;

// NOT the workspace service. An empty in-memory workspace whose only action
// is Freeze, so the host can be started and watched before the real state
// and action providers exist. Holds no agents, tasks, messages or history.
export function createPlaceholderProviders(clock: () => number): { state: StateProvider; actions: ActionProvider } {
  let view: WorkspaceView = {
    id: "placeholder", name: "Placeholder workspace", version: 1, policyVersion: 1, mode: "live",
    now: clock(), frozen: false, machines: [], clients: [], agents: [], tasks: [], approvals: [],
    messages: [], omitted: { tasks: 0, messages: 0 }, routes: [],
    capabilities: { freeze: { available: true } }
  };
  const listeners = new Set<(delta: Delta, view: WorkspaceView) => void>();
  const receipts = new Map<string, { request: string; outcome: Outcome }>();

  const state: StateProvider = {
    snapshot: () => ({ ...view, now: clock() }),
    history: () => ({ entries: [], next: null }),
    invalidate() {},
    close() { listeners.clear(); },
    onDelta(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };

  const actions: ActionProvider = {
    capabilities: () => view.capabilities,
    async submit(input) {
      const parsed = freeze.safeParse(input);
      if (!parsed.success) {
        return { status: "denied", code: "unavailable", message: "The placeholder service only supports Freeze." };
      }
      const intent = parsed.data;
      const request = JSON.stringify(intent);
      const receipt = receipts.get(intent.operationId);
      if (receipt) {
        return receipt.request !== request
          ? { status: "denied", code: "op_conflict", message: "This operation was already used for another action." }
          : receipt.outcome.status === "confirmed" ? { ...receipt.outcome, duplicate: true } : receipt.outcome;
      }
      // Turning freeze on is never refused as stale.
      if (!intent.enabled && intent.policyVersion !== view.policyVersion) {
        return { status: "denied", code: "stale", message: "The workspace changed. Check it and try again." };
      }
      if (view.frozen !== intent.enabled) {
        const next = {
          ...view, frozen: intent.enabled, version: view.version + 1, policyVersion: view.policyVersion + 1, now: clock()
        };
        const delta = diff(view, next);
        view = next;
        for (const listener of [...listeners]) listener(delta, view);
      }
      const outcome: Outcome = {
        status: "confirmed", duplicate: false, version: view.version,
        summary: intent.enabled ? "Dispatch is frozen." : "Dispatch resumed."
      };
      if (receipts.size >= maxReceipts) receipts.delete(receipts.keys().next().value!);
      receipts.set(intent.operationId, { request, outcome });
      return outcome;
    }
  };
  return { state, actions };
}
