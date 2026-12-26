import "./notifications.css";
import { Bell, BellOff } from "lucide-react";
import { Popover } from "radix-ui";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Section } from "../../contracts";
import { useOverlay } from "../../components/overlay";
import { Button, Chip, Empty, GivenName } from "../../components/ui";
import { ago } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { useMachineChoice } from "../machines/focus";
import { deriveAlerts, deriveCompletions, type Alert } from "./alerts";
import { newsText, showDesktop, useNewAlerts, useQuietHours, wallClock, type Clock } from "./desktop";
import { usePreferences } from "./settings";

const finishedShown = 3;

export function useAlerts() {
  const { view } = useWorkspace();
  return useMemo(() => ({ alerts: deriveAlerts(view), completions: deriveCompletions(view) }), [view]);
}

type ListProps = {
  // Shows only the first alerts and says how many more there are.
  limit?: number;
  // Runs after an alert took the operator to its cause.
  onNavigate?: () => void;
  // The operator's wall clock, for quiet hours only. Alert times use the view clock.
  clock?: Clock;
};

// Alerts of the current view, most urgent first. Each one opens its cause.
// In quiet hours only urgent alerts stay on top. The others wait below.
export function AlertList({ limit, onNavigate, clock = wallClock }: ListProps) {
  const { view, go } = useWorkspace();
  const { alerts, completions } = useAlerts();
  const quiet = useQuietHours(clock);
  const current = quiet.active ? alerts.filter(alert => alert.urgent) : alerts;
  const shown = current.slice(0, limit);
  const held = quiet.active ? alerts.filter(alert => !alert.urgent) : [];
  const machines = useMachineChoice();
  const open = ({ section, selection }: Alert["target"]) => {
    // Machines keeps its own choice, which a plain selection may not replace.
    if (section === "Machines" && selection.machine) machines.open(selection.machine);
    else go(section, selection);
    onNavigate?.();
  };
  // The spaces keep the parts apart in the name that a screen reader speaks.
  const row = (alert: Alert) => <li key={alert.key}>
    <button type="button" className="alert-item" data-tone={alert.tone} onClick={() => open(alert.target)}>
      <span className="alert-top"><Chip tone={alert.tone}>{alert.label}</Chip>{" "}
        {alert.at !== null && <span className="text-muted">{ago(view, alert.at)}</span>}</span>{" "}
      <strong>{alert.title}</strong>{" "}
      {alert.given && <GivenName name={alert.given} />}{" "}
      {alert.detail && <span className="alert-detail">{alert.detail}</span>}{" "}
      <span className="sr-only">Open in {alert.target.section}</span>
    </button>
  </li>;
  return <div className="alerts">
    {quiet.active && <p className="alerts-note">Quiet hours until {quiet.until}. Urgent alerts stay
      here. No desktop notification is sent.</p>}
    {shown.length > 0
      ? <ul className="alert-list" aria-label="Alerts, most urgent first">{shown.map(row)}</ul>
      : <Empty>Nothing needs your attention.</Empty>}
    {current.length > shown.length && <p className="text-muted">
      {current.length - shown.length} more in the alert list of the top bar.</p>}
    {held.length > 0 && <>
      <p className="alerts-heading">Waiting until quiet hours end</p>
      <ul className="alert-list" aria-label="Waiting until quiet hours end">{held.map(row)}</ul>
    </>}
    {completions.length > 0 && <>
      <p className="alerts-heading">Finished</p>
      <ul className="alerts-finished" aria-label="Finished work">
        {completions.slice(0, finishedShown).map(done => <li key={done.key}>
          <button type="button" className="alerts-done" onClick={() => open(done.target)}>
            <span>{done.title}{done.given && <>{" "}<GivenName name={done.given} /></>}</span>{" "}<span className="text-muted">{ago(view, done.at)}</span></button>
        </li>)}
      </ul>
      {completions.length > finishedShown && <p className="text-muted">
        {completions.length - finishedShown} more finished in {completions.slice(finishedShown).some(done => done.target.section === "Files") ? "Tasks and Files" : "Tasks"}.</p>}
    </>}
  </div>;
}

// Says new alerts to a screen reader. The region is always there and empty at
// first, because only a change inside it is spoken. The key makes the same
// words twice in a row a change. The words go away once they were spoken.
function News({ news }: { news: { id: number; count: number } | undefined }) {
  return <span aria-live="polite" className="sr-only">{news && <span key={news.id}>{newsText(news.count)}</span>}</span>;
}

// The global control. It also sends the opt-in desktop notifications, because
// it is the one part that every design shows all the time.
export function AlertBell({ clock = wallClock }: { clock?: Clock }) {
  const { view, go } = useWorkspace();
  const { alerts } = useAlerts();
  const quiet = useQuietHours(clock);
  const { desktop } = usePreferences();
  useNewAlerts(alerts, () => !quiet.active, count => {
    if (desktop) showDesktop(newsText(count), view.mode === "preview");
  });
  const [news, setNews] = useState<{ id: number; count: number }>();
  useNewAlerts(alerts, alert => alert.urgent || !quiet.active,
    count => setNews(old => ({ id: (old?.id ?? 0) + 1, count })));
  useEffect(() => {
    if (!news) return;
    const timer = setTimeout(() => setNews(undefined), 10_000);
    return () => clearTimeout(timer);
  }, [news]);
  const overlay = useOverlay();
  const title = useId();
  const [open, setOpen] = useState(false);
  // Set when a choice here took the operator to another place.
  const left = useRef(false);
  const leave = () => {
    left.current = true;
    setOpen(false);
  };
  const jump = (section: Section) => {
    go(section);
    leave();
  };
  const count = alerts.filter(alert => alert.urgent || !quiet.active).length;
  return <><News news={news} /><Popover.Root open={open} onOpenChange={setOpen} modal>
    <Popover.Trigger className="bar-button">
      {quiet.active ? <BellOff aria-hidden="true" size={14} /> : <Bell aria-hidden="true" size={14} />}
      <span>Alerts</span>
      {count > 0
        ? <span className="count"><span aria-hidden="true">{count}</span>
            <span className="sr-only">, {count} need attention</span></span>
        : <span className="sr-only">, nothing needs attention</span>}
      {quiet.active && <span className="sr-only">, quiet hours</span>}
    </Popover.Trigger>
    <Popover.Portal container={overlay}>
      <Popover.Content className="menu alerts-panel" align="end" sideOffset={4} aria-labelledby={title}
        onCloseAutoFocus={event => {
          const content = document.getElementById("content");
          const moved = left.current;
          left.current = false;
          if (!moved || !content) return;
          // The bell is far from where the operator went. Continue there.
          event.preventDefault();
          // The page may have taken the keyboard user to a part of it already.
          if (document.activeElement === content || !content.contains(document.activeElement)) content.focus();
        }}>
        <h2 id={title} className="alerts-title">Alerts</h2>
        <AlertList clock={clock} onNavigate={leave} />
        <div className="alerts-links">
          <Button tone="quiet" onClick={() => jump("History")}>Open history</Button>
          <Button tone="quiet" onClick={() => jump("Settings")}>Notification settings</Button>
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root></>;
}
