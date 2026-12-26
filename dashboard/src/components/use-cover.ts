import { useSyncExternalStore } from "react";
import { coverOf, type CoverState } from "../shared/cover";
import { useWorkspace } from "../shared/workspace";

const none: CoverState = { time: null, held: false, end: "no" };
const quiet = () => () => {};

// The time of the last proof, as the service has said it. active: this page can use it now. Its end is
// only read here, so a clock that is wrong can make it shorter and never longer.
export function useCover() {
  const { source, view, connection } = useWorkspace();
  const cover = view.remote ? coverOf(source) : null;
  const state = useSyncExternalStore(cover?.subscribe ?? quiet, cover?.state ?? (() => none));
  return { ...state, cover, active: connection.state === "online" && state.held && state.end === "no" && !!state.time && view.now < state.time.until };
}
