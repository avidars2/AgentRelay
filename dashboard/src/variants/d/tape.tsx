import { Check, Undo2, UserRound } from "lucide-react";
import { useId, type CSSProperties } from "react";
import { Menu } from "../../components/menu";
import { Button } from "../../components/ui";
import { useWorkspace } from "../../shared/workspace";
import { useMark } from "./mark";
import { age, count, gapText, isMine, least, monthAgo, spans, tapeSpan, when } from "./model";

const actionsShown = 8;
const at = (share: number) => ({ "--at": share }) as CSSProperties;

// The one new interaction. The operator slides a mark to the moment they left
// off, and the briefing below is written again from the entries after it.
export function Tape() {
  const { view } = useWorkspace();
  const { mark, setMark, move, catchUp, entries, since, gap, briefing, loadedFrom, wholeRecord, problem, reload } = useMark();
  const title = useId();
  if (!mark || !entries) {
    return <section className="d-tape" aria-labelledby={title}>
      <h2 id={title}>Where you left off</h2>
      {problem === null ? <p role="status" className="text-muted">Reading the recorded activity</p>
        : <div role="alert" className="callout d-problem" data-tone="unknown">
            <p><strong>It is not known what changed.</strong> {problem} What is reported as waiting is
              still shown below.</p>
            <Button onClick={reload}>Try again</Button></div>}
    </section>;
  }
  const { now } = view;
  const { ms: span, step } = tapeSpan(mark, now);
  const start = now - span;
  const share = (time: number) => Math.min(1, Math.max(0, (time - start) / span));
  const mine = entries.filter(isMine);
  const own = mark.reason === "action" ? mine.find(entry => entry.id === mark.seen) : undefined;
  const changes = since?.length ?? 0;
  const known = `${least(gap)}${count(changes, "change")} recorded since`;
  const { waits, unknown } = briefing;
  const news = changes > 0 || !!briefing.changes?.length || [...waits, ...unknown].some(strip => strip.fresh);
  // The steps are counted from the mark, so one key press is one full step. The
  // last step can end after now, and the mark then goes to now.
  const first = mark.at - Math.floor((mark.at - start) / step) * step;
  const last = mark.at + Math.ceil((now - mark.at) / step) * step;
  // Nothing is drawn for a time that is not loaded, so that time is hatched.
  const unloaded = loadedFrom === null ? 1 : share(loadedFrom);
  // A tape that is too short to show the mark is not offered.
  const fits = spans.filter(item => item.ms >= Math.min(now - mark.at, span));

  return <section className="d-tape" aria-labelledby={title}>
    <div className="d-tape-head">
      <h2 id={title}>Where you left off</h2>
      <p>{mark.reason === "action"
        ? <>Set to your last recorded action from before you opened this page{own ? <>: <b>{own.summary}</b></> : "."} Move it if you left later.</>
        : mark.reason === "none"
          ? <>{wholeRecord || (loadedFrom !== null && loadedFrom < monthAgo(now))
            ? "No action of yours was recorded in the 30 days before you opened this page"
            : "None of your actions from before you opened this page is in the loaded activity"}, so this starts 12 hours
            back. Move it to when you left.</>
          : "Set by you, until this page is reloaded. Everything after it is marked below."}</p>
      <div className="d-tape-tools">
        <Menu label="Move the mark to one of your actions" trigger={<><UserRound aria-hidden="true" size={15} />
          Your actions</>} items={mine.length ? mine.slice(0, actionsShown).map(entry => ({
            label: `${when(now, entry.at)} · ${entry.summary}`,
            onSelect: () => move(entry.at, entry.id)
          })) : [{ label: wholeRecord ? "None recorded" : "None in the loaded activity", onSelect: () => {},
            gate: { available: false, reason: wholeRecord ? "The record holds no action of yours." : "Older activity is not loaded here." } }]} />
        <label className="d-span"><span>Tape</span>
          <select className="control" value={span}
            onChange={event => setMark({ ...mark, span: Number(event.target.value) })}>
            {fits.map(item => <option key={item.ms} value={item.ms}>{item.label}</option>)}
          </select></label>
        {mark.before !== null && <Button tone="quiet"
          onClick={() => move(mark.before!.at, mark.before!.seen)}>
          <Undo2 aria-hidden="true" size={15} /> Back to {when(now, mark.before.at)}</Button>}
        <Button onClick={catchUp}
          gate={news ? undefined : { available: false, reason: gap === null ? "Nothing is recorded after your mark."
            : "Nothing after your mark is loaded." }}>
          <Check aria-hidden="true" size={15} /> Caught up</Button>
      </div>
    </div>
    <div className="d-track">
      <div className="d-track-lines" aria-hidden="true">
        {unloaded > 0 && <span className="d-gap" style={at(unloaded)}>
          {unloaded > .14 && (wholeRecord ? "Before the first record" : "Not loaded")}</span>}
        <span className="d-after" style={at(share(mark.at))} />
        {entries.filter(entry => entry.at >= start).map(entry => <span key={entry.id} className="d-tick"
          data-who={entry.actor === "operator" ? "you" : entry.important ? "important" : undefined}
          style={at(share(entry.at))} />)}
        <span className="d-bar" style={at(share(mark.at))} />
        <span className="d-flag" style={at(share(mark.at))}>{when(now, mark.at)}</span>
      </div>
      {/* The browser rounds its thumb to a step, so the bar above is what shows. */}
      <input type="range" min={first} max={last} step={step} value={mark.at}
        aria-label="Where you left off" aria-valuetext={`${when(now, mark.at)}, ${age(view, mark.at)}, ${known}`}
        onChange={event => move(Number(event.target.value))} />
    </div>
    <div className="d-scale" aria-hidden="true">
      <span>{when(now, start)}</span>
      <span className="d-key"><i data-who="you" /> You <i data-who="important" /> Decision or interruption <i /> Routine</span>
      <span>{when(now, now)}, now</span>
    </div>
    {problem !== null ? <div role="alert" className="callout d-problem" data-tone="unknown">
        <p><strong>Part of the recorded activity could not be loaded.</strong> {problem} Changes can be missing here.</p>
        <Button onClick={reload}>Try again</Button></div>
      : gap === "short" && <p className="d-note">Only the newest {count(entries.length, "entry", "entries")} are loaded, so
          earlier changes after your mark can be missing here. History can load more.</p>}
  </section>;
}
