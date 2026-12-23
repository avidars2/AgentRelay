import {
  Ban, CircleQuestionMark, CircleX, Clock3, Inbox, ListChecks, Play, Split, Stamp, type LucideIcon
} from "lucide-react";
import { markerText, type Marker, type Tally } from "./model";

// One shape per state, so a mark never depends on its color.
const icons: Record<Marker, LucideIcon> = {
  conflict: Split, blocked: Ban, failed: CircleX, unknown: CircleQuestionMark, approval: Stamp, running: Play,
  checking: ListChecks, waiting: Clock3, unassigned: Inbox
};
export function MarkIcon({ marker, size = 14 }: { marker: Marker; size?: number }) {
  const Icon = icons[marker];
  return <Icon aria-hidden="true" size={size} strokeWidth={2.25} />;
}

export function Marks({ items }: { items: Tally }) {
  return <span className="c-marks">{items.map(({ marker, count }) =>
    <span key={marker} className="c-mark" data-tone={markerText[marker].tone} title={`${count} ${markerText[marker].label.toLowerCase()}`}>
      <MarkIcon marker={marker} /><span aria-hidden="true">{count}</span>
      <span className="sr-only">{`, ${count} ${markerText[marker].label.toLowerCase()}`}</span></span>)}</span>;
}
