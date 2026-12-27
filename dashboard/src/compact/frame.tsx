// The place of the view "Needs you": one main region that scrolls, below a bar that never does. See
// CompactBar in shell/bar.tsx.
import "./compact.css";
import { Stale } from "../shell/bar";
import { CoverStrip } from "../shell/cover-time";

export const compactTitle = "Needs you";

// The id is where the focus goes when a control is gone, and the class gives the notices their room.
export function CompactMain() {
  return <main id="content" tabIndex={-1} className="section compact" aria-label={compactTitle}>
    <div className="compact-notes"><Stale /><CoverStrip /></div>
    <h1>{compactTitle}</h1>
  </main>;
}
