import { useState } from "react";
import { remoteProblems, useRemoteAccess } from "../shared/remote-access";
import { useWorkspace } from "../shared/workspace";

// One line above every page at the machine, until the operator closes it. What he closed comes again
// only when it was over in between, or after a reload.
export function RemoteLine() {
  const { go } = useWorkspace(), now = useRemoteAccess()?.now;
  const [closed, setClosed] = useState<readonly string[]>([]);
  const problems = now ? remoteProblems(now) : [];
  // A relay that refuses is asked again every minute. Until it takes this computer, that is no end of the problem.
  const lasts = (key: string) => problems.some(item => item.key === key) || (key === "link" && now?.link !== "connected" && now?.link !== "none");
  if (now && !closed.every(lasts)) setClosed(closed.filter(lasts));
  const open = problems.filter(item => !closed.includes(item.key));
  if (!open.length) return null;
  return <div role="status" className="remote-line"><div>
    <p><strong>Remote access.</strong> {open.map(item => item.text).join(" ")}</p>
    <button type="button" className="bar-button" onClick={() => go("Settings")}>Show in Settings</button>
    <button type="button" className="bar-button" aria-label="Close this line about remote access"
      onClick={() => setClosed([...new Set([...closed, ...problems.map(item => item.key)])])}>Close</button>
  </div></div>;
}
