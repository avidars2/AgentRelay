import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Connection, WorkspaceSource, WorkspaceView } from "../contracts";
import { CompactMain, compactTitle } from "../compact/frame";
import { OverlayRoot } from "../components/overlay";
import { createActions, type Actions } from "../shared/actions";
import { isLive } from "../shared/live";
import { findDesign } from "../shared/registry";
import { pageOf } from "../shared/remote-page";
import { readHash, useWorkspace, WorkspaceProvider } from "../shared/workspace";
import { CompactBar, ShellBar } from "./bar";
import { Boundary } from "./boundary";
import { LiveGate, type Gone } from "./gate";
import { Notices, Unresolved } from "./notices";
import { PlainLayout } from "./plain";
import { reloadPage } from "./reload";
import { RemoteGate } from "./remote-gate";

const unwatched = () => () => {};
const nothing = () => null;

export function App({ source }: { source: WorkspaceSource }) {
  const [view, setView] = useState<WorkspaceView>();
  const [connection, setConnection] = useState<Connection>({ state: "connecting" });
  const [failure, setFailure] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  // The session is gone, so what it could see is covered until a new view comes.
  const [covered, setCovered] = useState(false);
  // What the operator sent outlives the view, and belongs to the workspace with this id.
  const kept = useRef<{ id: string | null; actions: Actions }>(null);
  kept.current ??= { id: null, actions: createActions() };
  const [gone, setGone] = useState<Gone>();
  // What a remote page shows instead of the workspace, in the design of its address.
  const page = pageOf(source), screen = useSyncExternalStore(page?.watch ?? unwatched, page?.screen ?? nothing);
  const theme = page && findDesign(readHash(location.hash).variation)?.theme || "theme-plain";
  const shown = useSyncExternalStore(page?.watch ?? unwatched, () => page?.double?.waits ?? null);
  const instead = page && (screen ? <RemoteGate page={page} screen={screen} gone={gone} theme={theme} />
    // Only in the preview, which always has a view.
    : shown && <LiveGate source={{ remote: true, reconnect: () => page.reconnect(), submit: intent => source.submit(intent) }} connection={shown} theme={theme} page={page} actions={kept.current.actions} />);
  useEffect(() => {
    let current = true;
    // A snapshot that was asked for before a goodbye must not bring the view back.
    let dropped = false;
    // And no later one before the source says that something else holds than this goodbye.
    let over = false;
    const own = kept.current!;
    setFailure(undefined);
    const take = (next: WorkspaceView) => {
      if (own.id !== null && own.id !== next.id) own.actions = createActions();
      own.id = next.id;
    };
    const offView = source.subscribe(next => {
      if (!current || over) return;
      take(next);
      setView(next);
      setCovered(false);
      setGone(undefined);
    });
    const offConnection = source.watchConnection(next => {
      if (!current) return;
      setConnection(next);
      over = next.state === "signed_out" && isLive(source) && !!source.remote;
      if (next.state !== "signed_out" || !isLive(source)) return;
      if (!source.remote) return setCovered(true);
      // Drafts and the selection go with the view.
      dropped = true;
      const ended = next.cause === "removed" || next.cause === "revoked";
      const lost = ended && own.actions.unresolved();
      if (ended) own.actions = createActions();
      else own.actions.keepUnresolved();
      const texts = own.id !== null;
      setGone(old => ({ texts: texts || !!old?.texts, actions: lost || !!old?.actions }));
      setView(undefined);
    });
    source.snapshot().then(next => {
      if (!current || dropped) return;
      if (own.id === null) take(next);
      setView(old => old ?? next);
    },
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
      <WorkspaceProvider key={view.id} source={source} view={view} connection={connection} actions={kept.current.actions}>
        {instead ? <>{instead}<div className={theme}><Notices unresolvedOnly /></div></> : covered && isLive(source)
          ? <><LiveGate source={source} connection={connection} /><div className="theme-plain"><Notices unresolvedOnly /></div></>
          : <Frame />}
      </WorkspaceProvider>
    </Boundary>;
  }
  if (isLive(source)) return <>{instead ?? <LiveGate source={source} connection={connection} gone={gone} theme={theme} page={page} actions={kept.current.actions} />}
    <div className={theme}><Unresolved actions={kept.current.actions} signedOut={connection.state === "signed_out"} /></div></>;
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
  const { variation, section, compact, view } = useWorkspace(), title = compact ? compactTitle : section;
  const design = findDesign(variation);
  const Layout = design?.Layout ?? PlainLayout;
  useEffect(() => {
    document.title = `${title} · ${view.name}${view.mode === "preview" ? " · Preview" : ""}`;
  }, [title, view.name, view.mode]);
  return <div className={`frame ${design?.theme ?? "theme-plain"}`} data-design={variation} data-remote={view.remote ? "" : undefined} data-compact={compact ? "" : undefined}>
    <a className="skip" href="#content" onClick={event => {
      event.preventDefault();
      document.getElementById("content")?.focus();
    }}>Skip to {title}</a>
    <OverlayRoot>
      {compact ? <><CompactBar /><CompactMain /></> : <><ShellBar /><Boundary key={variation}><Layout /></Boundary></>}
      <Notices />
    </OverlayRoot>
  </div>;
}
