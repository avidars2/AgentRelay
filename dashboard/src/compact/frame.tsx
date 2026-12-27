// The place of the view "Needs you": one main region that scrolls, below a bar that never does. See
// CompactBar in shell/bar.tsx.
import "./compact.css";
import { Button } from "../components/ui";
import { Stale, Where } from "../shell/bar";
import { Boundary } from "../shell/boundary";
import { CoverStrip } from "../shell/cover-time";
import { useWorkspace } from "../shared/workspace";
import { compactTitle } from "./model";
import { NeedsYou } from "./view";

export { compactTitle };

// The id is where the focus goes when a control is gone, and the class gives the notices their room.
export function CompactMain() {
  const { preview } = useWorkspace();
  return <main id="content" tabIndex={-1} className="section compact" aria-label={compactTitle}>
    {/* First in what scrolls, so that with large letters it takes no room from "Freeze all". The bar of the preview says its own. */}
    {!preview && <div className="compact-where"><Where /></div>}
    <div className="compact-notes"><Stale /><CoverStrip /></div>
    <Boundary fallback={again => <Broken again={again} />}><NeedsYou /></Boundary>
  </main>;
}

function Broken({ again }: { again(): void }) {
  const { go } = useWorkspace();
  return <div role="alert" className="callout" data-tone="danger">
    <p><strong>This view failed to draw.</strong> Your workspace is unaffected. The controls above still work.</p>
    <div className="compact-acts"><Button onClick={again}>Draw it again</Button><Button onClick={() => go("Overview")}>Open Overview</Button></div>
  </div>;
}
