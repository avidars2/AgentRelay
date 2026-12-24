import type { WorkspaceSource } from "../contracts";

// Extra controls that only the live source has. The preview never does.
export interface LiveSource extends WorkspaceSource {
  // True once the service confirmed that the session is gone.
  signOut(): Promise<boolean>;
  // Tries now instead of waiting for the next attempt. Does nothing online.
  reconnect(): void;
}

export function isLive(source: WorkspaceSource): source is LiveSource {
  return "signOut" in source;
}
