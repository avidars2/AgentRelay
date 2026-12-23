import { Check, Undo2, UserRound } from "lucide-react";
import { useId, type CSSProperties } from "react";
import { Menu } from "../../components/menu";
import { Button } from "../../components/ui";
import { ago } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { useMark } from "./mark";
import { count, spans, tapeSpan, when } from "./model";

const actionsShown = 8;
const at = (share: number) => ({ "--at": share }) as CSSProperties;

// The one new interaction. The operator slides a mark to the moment they left
// off, and the briefing below is written again from the entries after it.
export function Tape() {
  const { view } = useWorkspace();
  const { mark, setMark, entries, since, loadedFrom, wholeRecord, complete, problem, reload } = useMark();
  const title = useId();
  if (!mark || !entries) {
    return <section className="d-tape" aria-labelledby={title}>
      <h2 id={title}>Where you left off</h2>
      {problem === null ? <p role="status" className="text-muted">Reading the recorded activity</p>
        : <div role="alert" className="callout d-problem" data-tone="unknown">
            <p><strong>It is not known what changed.</strong> {problem} What waits for you is still
              shown below.</p>
            <Button onClick={reload}>Try again</Button></div>}
    </section>;
  }
  const { now } = view;
  const { ms: span, step } = tapeSpan(mark, now);
  const start = now - span;
  const share = (time: number) => Math.min(1, Math.max(0, (time - start) / span));
  const move = (next: number) => setMark({ ...mark, at: next, reason: "moved", before: null });
  const mine = entries.filter(entry => entry.actor === "operator");
  const own = mark.reason === "action" ? mine.find(entry => entry.at === mark.at) : undefined;
  const changes = since?.length ?? 0;
  const known = `${complete ? "" : "at least "}${count(changes, "change")} recorded since`;
  // Nothing is drawn for a time that is not loaded, so that time is hatched.
  const gap = loadedFrom === null ? 1 : share(loadedFrom);
  // A tape that is too short to show the mark is not offered.
  const fits = spans.filter(item => item.ms >= Math.min(now - mark.at, span));

  return <section className="d-tape" aria-labelledby={title}>
    <div className="d-tape-head">
      <h2 id={title}>Where you left off</h2>
      <p>{mark.reason === "action"
        ? <>Set to your last recorded action{own ? <>: <b>{own.summary}</b></> : "."} Move it if you left later.</>
        : mark.reason === "none"
          ? "None of your actions is in the loaded activity, so this starts 12 hours back. Move it to when you left."
          : "Set by you. Everything after it is marked below."}</p>
      <div className="d-tape-tools">
        <Menu label="Move the mark to one of your actions" trigger={<><UserRound aria-hidden="true" size={15} />
          Your actions</>} items={mine.length ? mine.slice(0, actionsShown).map(entry => ({
            label: `${when(now, entry.at)} · ${entry.summary}`,
            onSelect: () => move(entry.at)
          })) : [{ label: "None in the loaded activity", onSelect: () => {},
            gate: { available: false, reason: "The service recorded no action of yours here." } }]} />
        <label className="d-span"><span>Tape</span>
          <select className="control" value={span}
            onChange={event => setMark({ ...mark, span: Number(event.target.value) })}>
            {fits.map(item => <option key={item.ms} value={item.ms}>{item.label}</option>)}
          </select></label>
        {mark.before !== null && <Button tone="quiet"
          onClick={() => setMark({ ...mark, at: mark.before!, reason: "moved", before: null })}>
          <Undo2 aria-hidden="true" size={15} /> Back to {when(now, mark.before)}</Button>}
        <Button onClick={() => setMark({ ...mark, at: now, reason: "moved", before: mark.at })}
          gate={changes ? undefined : { available: false, reason: "Nothing is recorded after your mark." }}>
          <Check aria-hidden="true" size={15} /> Caught up</Button>
      </div>
    </div>
    <div className="d-track">
      <div className="d-track-lines" aria-hidden="true">
        {gap > 0 && <span className="d-gap" style={at(gap)}>
          {gap > .14 && (wholeRecord ? "Before the first record" : "Not loaded")}</span>}
        <span className="d-after" style={at(share(mark.at))} />
        {entries.filter(entry => entry.at >= start).map(entry => <span key={entry.id} className="d-tick"
          data-who={entry.actor === "operator" ? "you" : entry.important ? "important" : undefined}
          style={at(share(entry.at))} />)}
        <span className="d-bar" style={at(share(mark.at))} />
        <span className="d-flag" style={at(share(mark.at))}>{when(now, mark.at)}</span>
      </div>
      {/* The browser rounds its thumb to a step, so the bar above is what shows. */}
      <input type="range" min={start} max={now} step={step} value={mark.at}
        aria-label="Where you left off" aria-valuetext={`${when(now, mark.at)}, ${ago(view, mark.at)}, ${known}`}
        onChange={event => move(Number(event.target.value))} />
    </div>
    <div className="d-scale" aria-hidden="true">
      <span>{when(now, start)}</span>
      <span className="d-key"><i data-who="you" /> You <i data-who="important" /> Decision or interruption <i /> Routine</span>
      <span>{when(now, now)}, now</span>
    </div>
    {!complete && <p className="d-note">Only the newest {count(entries.length, "entry", "entries")} are loaded, so
      earlier changes after your mark are missing here. History has them.</p>}
  </section>;
}
