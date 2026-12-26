// Test support for Machines and Settings: the real synthetic source, or one
// fixed view, inside the same providers the shell uses.
import { act, render } from "@testing-library/react";
import { useEffect, useState, type ReactNode } from "react";
import type {
  Connection, Intent, Outcome, Scenario, WorkspaceSource, WorkspaceView
} from "../../contracts";
import { OverlayRoot } from "../../components/overlay";
import { previewSource } from "../../preview/source";
import type { PreviewSource } from "../../shared/preview";
import { coverOf, type CoveringSource } from "../../shared/cover";
import { proverOf, type ProvingSource } from "../../shared/proof";
import { useWorkspace, WorkspaceProvider, type Workspace } from "../../shared/workspace";
import { Notices } from "../../shell/notices";

// show() puts another view in its place, as an update of the service does.
function fixed(view: WorkspaceView): WorkspaceSource & { show(next: WorkspaceView): void } {
  const listeners = new Set<(view: WorkspaceView) => void>();
  return {
    show(next) { for (const listener of listeners) listener(next); },
    snapshot: async () => view, subscribe(call) { listeners.add(call); return () => { listeners.delete(call); }; }, close() {},
    watchConnection(call) { call({ state: "online" }); return () => {}; },
    submit: async () => ({ status: "unknown", message: "This test has no service." }),
    history: async () => ({ entries: [], next: null })
  };
}

function Harness({ source, grab, children }: {
  source: WorkspaceSource; grab: (workspace: Workspace) => void; children: ReactNode;
}) {
  const [view, setView] = useState<WorkspaceView>();
  const [connection, setConnection] = useState<Connection>({ state: "connecting" });
  useEffect(() => {
    const offView = source.subscribe(setView);
    const offConnection = source.watchConnection(setConnection);
    void source.snapshot().then(next => setView(old => old ?? next));
    return () => { offView(); offConnection(); };
  }, [source]);
  function Grab() { grab(useWorkspace()); return null; }
  return view ? <WorkspaceProvider source={source} view={view} connection={connection}>
    <OverlayRoot><Grab />{children}<Notices /></OverlayRoot></WorkspaceProvider> : null;
}

const sources: WorkspaceSource[] = [];
export function closeSources() {
  for (const source of sources.splice(0)) source.close();
}

// remote: the page of a remote browser. A fixed view has to be made for one by the caller.
// answers are returned instead of asking the source, oldest first.
export async function open<Start extends Scenario | WorkspaceView>(start: Start, ui: ReactNode, remote: "full" | "stricter" | null = null) {
  const source = (typeof start === "string" ? previewSource(start, remote) : fixed(start)) as
    Start extends Scenario ? PreviewSource & ProvingSource & CoveringSource : ReturnType<typeof fixed>;
  sources.push(source);
  const sent: Intent[] = [];
  const answers: Outcome[] = [];
  const submit = source.submit.bind(source);
  source.submit = async intent => {
    sent.push(intent);
    return answers.shift() ?? submit(intent);
  };
  // With a proof the action goes another way. asked: what a request was made for, also without a touch.
  const asked: Intent[] = [], prover = proverOf(source);
  if (prover) {
    const prepare = prover.prepare.bind(prover);
    prover.prepare = async intent => {
      asked.push(intent);
      const request = await prepare(intent);
      return "refused" in request ? request : { ...request, touch: async password => {
        sent.push(intent);
        return answers.shift() ?? request.touch(password);
      } };
    };
  }
  // Those that went without a touch.
  const covered: Intent[] = [], cover = coverOf(source);
  if (cover) {
    const send = cover.send.bind(cover);
    cover.send = async (intent, policyVersion) => {
      sent.push(intent);
      covered.push(intent);
      return answers.shift() ?? send(intent, policyVersion);
    };
  }
  let workspace!: Workspace;
  render(<Harness source={source} grab={next => { workspace = next; }}>{ui}</Harness>);
  await act(async () => {});
  return { source, sent, asked, covered, answers, workspace: () => workspace };
}
