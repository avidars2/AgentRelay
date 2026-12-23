// The browser's copy of the workspace view. It only applies what the
// service sends. It never repairs a gap by guessing.
import type { WorkspaceView } from "../contracts";
import { applyDelta, protocolVersion, type ServerFrame } from "./contracts/wire";

export type ViewStore = {
  // Feed frames in arrival order. "resync" means: send { type: "resync" } once
  // and ignore deltas until the next snapshot. "closed" follows a bye frame,
  // or a snapshot of another protocol version. Do not reconnect after that one.
  receive(frame: ServerFrame): "ok" | "resync" | "closed";
  current(): WorkspaceView | null;
  subscribe(listener: (view: WorkspaceView) => void): () => void;
  clear(): void;
};

export function createViewStore(): ViewStore {
  let view: WorkspaceView | null = null;
  // Deltas cannot be applied until a snapshot arrives.
  let waiting = false;
  const listeners = new Set<(view: WorkspaceView) => void>();

  function show(next: WorkspaceView) {
    view = next;
    for (const listener of [...listeners]) listener(next);
  }

  return {
    receive(frame) {
      if (frame.type === "bye") {
        waiting = true;
        return "closed";
      }
      if (frame.type === "snapshot") {
        // A service that speaks another protocol cannot be followed.
        if (frame.protocol !== protocolVersion) {
          waiting = true;
          return "closed";
        }
        waiting = false;
        // A snapshot always replaces the view, whatever its version.
        show({ ...frame.view, now: frame.now });
        return "ok";
      }
      if (waiting) return "ok";
      const next = view && applyDelta(view, frame.delta, frame.now);
      if (!next) {
        waiting = true;
        return "resync";
      }
      show(next);
      return "ok";
    },
    current: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    clear() {
      view = null;
      waiting = false;
    }
  };
}
