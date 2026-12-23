import { useEffect, useState } from "react";
import type { Connection, WorkspaceSource, WorkspaceView } from "../contracts";
import { OverlayRoot } from "../components/overlay";
import { findDesign } from "../shared/registry";
import { useWorkspace, WorkspaceProvider } from "../shared/workspace";
import { ShellBar } from "./bar";
import { Boundary } from "./boundary";
import { Notices } from "./notices";
import { PlainLayout } from "./plain";

export function App({ source }: { source: WorkspaceSource }) {
  const [view, setView] = useState<WorkspaceView>();
  const [connection, setConnection] = useState<Connection>({ state: "connecting" });
  const [failure, setFailure] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setFailure(undefined);
    const offView = source.subscribe(next => { if (current) setView(next); });
    const offConnection = source.watchConnection(next => { if (current) setConnection(next); });
    source.snapshot().then(next => { if (current) setView(old => old ?? next); },
      () => { if (current) setFailure("The workspace could not be read."); });
    return () => { current = false; offView(); offConnection(); };
  }, [source, attempt]);

  if (view) {
    return <WorkspaceProvider source={source} view={view} connection={connection}><Frame /></WorkspaceProvider>;
  }
  const reason = failure ?? ("reason" in connection ? connection.reason : undefined);
  return <div className="theme-plain gate"><main>
    <h1>AgentRelay</h1>
    {reason
      ? <div role="alert"><p>{reason}</p>
          <button type="button" className="btn btn-primary" onClick={() => setAttempt(n => n + 1)}>
            Try again</button></div>
      : <p role="status">Opening the workspace</p>}
  </main></div>;
}

function Frame() {
  const { variation, section, view } = useWorkspace();
  const design = findDesign(variation);
  const Layout = design?.Layout ?? PlainLayout;
  useEffect(() => {
    document.title = `${section} · ${view.name}${view.mode === "preview" ? " · Preview" : ""}`;
  }, [section, view.name, view.mode]);
  return <div className={`frame ${design?.theme ?? "theme-plain"}`} data-design={variation}>
    <a className="skip" href="#content" onClick={event => {
      event.preventDefault();
      document.getElementById("content")?.focus();
    }}>Skip to {section}</a>
    <OverlayRoot>
      <ShellBar />
      <Boundary key={variation}><Layout /></Boundary>
      <Notices />
    </OverlayRoot>
  </div>;
}
