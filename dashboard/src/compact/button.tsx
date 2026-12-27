// The way back into the view "Needs you" from the bar of the full pages. Only a remote browser with a narrow
// window has it.
import { useNarrow, useWorkspace } from "../shared/workspace";
import { compactTitle } from "./model";
import { useCompact } from "./view";

export function CompactButton() {
  const { view } = useWorkspace(), narrow = useNarrow();
  return view.remote && narrow ? <WithCount /> : null;
}

function WithCount() {
  const { openCompact } = useWorkspace(), { count, heading, leftOut } = useCompact();
  // Never a zero: that nothing needs him is said only where the view says it and knows it.
  const told = count > 0 || !leftOut ? heading?.text : undefined;
  const said = !leftOut ? told : `${told ? `${told}. ` : ""}Older rows are left out.`;
  return <button type="button" className="bar-button" aria-label={said ? `${compactTitle}: ${said}` : undefined} onClick={openCompact}>
    {compactTitle}{count > 0 && <span className="count">{count}</span>}</button>;
}
