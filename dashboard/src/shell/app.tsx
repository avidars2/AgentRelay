import { useEffect, useState } from "react";
import type { Connection, WorkspaceSource, WorkspaceView } from "../contracts";
import { OverlayRoot } from "../components/overlay";
import { isLive } from "../shared/live";
import { findDesign } from "../shared/registry";
import { useWorkspace, WorkspaceProvider } from "../shared/workspace";
import { ShellBar } from "./bar";
import { Boundary } from "./boundary";
import { LiveGate } from "./gate";
import { Notices } from "./notices";
import { PlainLayout } from "./plain";
import { reloadPage } from "./reload";

export function App({ source }: { source: WorkspaceSource }) {
  const [view, setView] = useState<WorkspaceView>();
  const [connection, setConnection] = useState<Connection>({ state: "connecting" });
  const [failure, setFailure] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  // The session is gone, so what it could see is covered until a new view comes.
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    let current = true;
    setFailure(undefined);
    const offView = source.subscribe(next => {
      if (!current) return;
      setView(next);
      setCovered(false);
    });
    const offConnection = source.watchConnection(next => {
      if (!current) return;
      setConnection(next);
      if (next.state === "signed_out" && isLive(source)) setCovered(true);
    });
    source.snapshot().then(next => { if (current) setView(old => old ?? next); },
      () => { if (current) setFailure("The workspace could not be read."); });
    return () => { current = false; offView(); offConnection(); };
  }, [source, attempt]);

  if (view) {
    // Last resort for an error outside every view, so the page is never blank.
    return <Boundary fallback={() => <div className="theme-plain gate"><main role="alert">
      <h1>AgentRelay</h1>
      <p>The dashboard failed to draw. Your workspace is unaffected.</p>
      <button type="button" className="btn btn-primary" onClick={reloadPage}>Reload the page</button>
    </main></div>}>
      {/* Another workspace on the same address starts clean. The same one keeps
          drafts and unanswered actions, also through a new sign-in. */}
      <WorkspaceProvider key={view.id} source={source} view={view} connection={connection}>
        {covered && isLive(source)
          ? <><LiveGate source={source} connection={connection} /><div className="theme-plain"><Notices unresolvedOnly /></div></>
          : <Frame />}
      </WorkspaceProvider>
    </Boundary>;
  }
  if (isLive(source)) return <LiveGate source={source} connection={connection} />;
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
