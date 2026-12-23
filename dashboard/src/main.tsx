// First, so its layer order also holds for the stylesheets of the designs.
import "./style.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { WorkspaceSource } from "./contracts";
import { App } from "./shell/app";

// The local service rewrites this tag when it serves the page. A preview
// never loads the live client, and a live page never loads the fixtures.
const mode = document.querySelector<HTMLMetaElement>("meta[name=agentrelay-mode]")?.content;
const live = import.meta.glob<{ connectWorkspace: () => WorkspaceSource }>("./live/transport.ts");
const synthetic = import.meta.glob<{ createPreview: (hash: string) => WorkspaceSource }>("./preview/index.ts");

async function open(): Promise<WorkspaceSource> {
  if (mode === "live") {
    const load = live["./live/transport.ts"];
    if (load) return (await load()).connectWorkspace();
  } else {
    const load = synthetic["./preview/index.ts"];
    if (load) return (await load()).createPreview(location.hash);
  }
  throw Error("This build has no workspace source");
}

const root = createRoot(document.getElementById("root")!);
open().then(
  source => root.render(<StrictMode><App source={source} /></StrictMode>),
  () => root.render(<div className="theme-plain gate"><main role="alert">
    <h1>AgentRelay</h1><p>The workspace could not be opened. Reload the page to try again.</p>
  </main></div>)
);
