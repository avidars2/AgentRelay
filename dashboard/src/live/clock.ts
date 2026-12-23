import type { WorkspaceView } from "../contracts";
import type { ViewStore } from "./state";

export const tickMs = 15_000;

// Between frames the view keeps its own time, so a session is seen to end and
// "3 min ago" stays true without any traffic, also while disconnected. Only the
// time since the last frame comes from this computer. Every frame corrects it.
export function ticking(store: ViewStore): ViewStore & { stop(): void } {
  let at = Date.now();
  const listeners = new Set<(view: WorkspaceView) => void>();
  const show = (view: WorkspaceView) => { for (const call of [...listeners]) call(view); };
  // The store tells only about frames that it applied. Those carry a new time.
  const off = store.subscribe(view => {
    at = Date.now();
    show(view);
  });
  const current = () => {
    const view = store.current();
    return view && { ...view, now: view.now + Math.max(0, Date.now() - at) };
  };
  const timer = setInterval(() => {
    const view = current();
    if (view) show(view);
  }, tickMs);
  return {
    receive: frame => store.receive(frame),
    current,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    clear: () => store.clear(),
    stop() {
      clearInterval(timer);
      off();
      listeners.clear();
    }
  };
}
