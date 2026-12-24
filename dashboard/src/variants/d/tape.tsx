import { Check, Undo2, UserRound } from "lucide-react";
import { useId, type CSSProperties } from "react";
import { Menu } from "../../components/menu";
import { Button } from "../../components/ui";
import { useWorkspace } from "../../shared/workspace";
import { useMark } from "./mark";
import { age, isMine, isTime, spans, tapeSpan, when } from "./model";
import { words } from "./words";

const actionsShown = 8;
const at = (share: number) => ({ "--at": share }) as CSSProperties;

// The one new interaction. The operator slides a mark to the moment they left
// off, and the briefing below is written again from the entries after it.
export function Tape() {
  const { connection } = useWorkspace();
  const { view, mark, setMark, move, catchUp, entries, since, gap, briefing, loadedFrom, wholeRecord, problem, reload } = useMark();
  const title = useId();
  if (!mark || !entries) {
    return <section className="d-tape" aria-labelledby={title}>
      <h2 id={title}>{words.tape}</h2>
      {problem === null ? <p role="status" className="text-muted">{words.tapeReading}</p>
        : <div role="alert" className="callout d-problem" data-tone="unknown">
            <p><strong>{words.tapeUnknown}</strong> {problem}</p>
            <Button onClick={reload}>{words.tryAgain}</Button></div>}
    </section>;
  }
  const { now } = view;
  const current = connection.state === "online";
  const { ms: span, step } = tapeSpan(mark, now);
  const start = now - span;
  const share = (time: number) => Math.min(1, Math.max(0, (time - start) / span));
  const mine = entries.filter(isMine);
  const own = mark.reason === "action" ? mine.find(entry => entry.id === mark.seen) : undefined;
  const changes = since?.length ?? 0;
  // Only a complete record can say that there is nothing.
  const whole = gap === null;
  const { waits, unknown } = briefing;
  const news = changes > 0 || !!briefing.changes?.length || [...waits, ...unknown].some(strip => strip.fresh);
  // The steps are counted from the mark, so one key press is one full step. The
  // last step can end after now, and the mark then goes to now. A
  // mark that was put after the last view arrived is later than now offline.
  const first = mark.at - Math.floor((mark.at - start) / step) * step;
  const last = mark.at + Math.max(0, Math.ceil((now - mark.at) / step)) * step;
  // Nothing is drawn for a time that is not loaded, so that time is hatched.
  // A whole record with an unreadable start has no known first time.
  const oldest = entries.at(-1);
  const unloaded = wholeRecord && oldest && !isTime(oldest.at) ? 0 : loadedFrom === null ? 1 : share(loadedFrom);
  const empty = whole && !oldest ? words.noRecord : wholeRecord && oldest ? words.beforeFirst : words.notLoaded;
  // A tape that is too short to show the mark is not offered.
  const fits = spans.filter(item => item.ms >= Math.min(now - mark.at, span));

  return <section className="d-tape" aria-labelledby={title}>
    <div className="d-tape-head">
      <h2 id={title}>{words.tape}</h2>
      <p>{mark.reason === "action"
        ? <>{own ? <>{words.setToAction} <b>{own.summary}</b></> : words.setToUnloadedAction} {words.ifLater}</>
        : mark.reason === "none"
          ? <>{!mine.length && (whole && wholeRecord ? words.noAction : words.noActionLoaded)} {words.startedBack}</>
          : words.setByYou}</p>
      <div className="d-tape-tools">
        <Menu label={words.yourActionsLabel} trigger={<><UserRound aria-hidden="true" size={15} />
          {words.yourActions}</>} items={mine.length ? mine.slice(0, actionsShown).map(entry => ({
            label: `${when(now, entry.at)} · ${entry.summary}`,
            onSelect: () => move(entry.at, entry.id)
          })) : [{ label: whole && wholeRecord ? words.noneRecorded : words.noneLoaded, onSelect: () => {},
            gate: { available: false, reason: whole && wholeRecord ? words.noneRecordedWhy : words.noneLoadedWhy } }]} />
        <label className="d-span"><span>{words.span}</span>
          <select className="control" value={span}
            onChange={event => setMark({ ...mark, span: Number(event.target.value) })}>
            {fits.map(item => <option key={item.ms} value={item.ms}>{words.spanLength(item.label)}</option>)}
          </select></label>
        {mark.before !== null && <Button tone="quiet"
          onClick={() => move(mark.before!.at, mark.before!.seen)}>
          <Undo2 aria-hidden="true" size={15} /> {words.back(when(now, mark.before.at))}</Button>}
        <Button onClick={catchUp}
          gate={news ? undefined : { available: false, reason: whole ? words.nothingAfter : words.nothingAfterLoaded }}>
          <Check aria-hidden="true" size={15} /> {words.caughtUp}</Button>
      </div>
    </div>
    <div className="d-track">
      <div className="d-track-lines" aria-hidden="true">
        {unloaded > 0 && <span className="d-gap" style={at(unloaded)}>
          {unloaded > .14 && empty}</span>}
        <span className="d-after" style={at(share(mark.at))} />
        {entries.filter(entry => entry.at >= start && entry.at <= now).map(entry => <span key={entry.id} className="d-tick"
          data-who={entry.actor === "operator" ? "you" : entry.important ? "important" : undefined}
          style={at(share(entry.at))} />)}
        <span className="d-bar" style={at(share(mark.at))} />
        <span className="d-flag" style={at(share(mark.at))}>{when(now, mark.at)}</span>
      </div>
      {/* The browser rounds its thumb to a step, so the bar above is what shows. */}
      <input type="range" min={first} max={last} step={step} value={mark.at}
        aria-label={words.tape} aria-valuetext={words.position(when(now, mark.at), current ? age(view, mark.at, true) : null, whole, changes)}
        onChange={event => move(Number(event.target.value))} />
    </div>
    <div className="d-scale" aria-hidden="true">
      <span>{when(now, start)}</span>
      <span className="d-key"><i data-who="you" /> {words.keyYou} <i data-who="important" /> {words.keyImportant} <i /> {words.keyOther}</span>
      <span>{words.viewEnd(when(now, now))}</span>
    </div>
    {problem !== null ? <div role="alert" className="callout d-problem" data-tone="unknown">
        <p><strong>{words.partLost}</strong> {problem} {words.canBeMissing}</p>
        <Button onClick={reload}>{words.tryAgain}</Button></div>
      : gap === "short" && <p className="d-note">{words.onlyNewest(entries.length)}</p>}
  </section>;
}
