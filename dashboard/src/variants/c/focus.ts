import { useDraft, useWorkspace, type Selection } from "../../shared/workspace";

// What the side panel shows. Agents, tasks, machines and approvals use the
// shared selection. A link between two agents has no slot there, so its id is
// kept with the drafts, which also survive a change of design and end with a reset.
export type Place = { kind: "agent" | "machine" | "task" | "approval" | "question" | "link"; id: string };
type Shared = Pick<Selection, "task" | "agent" | "machine">;
type Remembered = { place: Place | null; seen: Shared; home: string };

export const chartId = "c-chart", panelId = "c-panel";
export const keyOf = (place: Place) => `${place.kind}:${place.id}`;
const none: Remembered = { place: null, seen: { task: null, agent: null, machine: null }, home: panelId };
const kinds = ["task", "agent", "machine"] as const;

export function useFocus() {
  const { selection, select } = useWorkspace();
  const [held, hold] = useDraft("c.focus", none);
  // A choice made since then, here or in another design, wins over the older one.
  const newer = kinds.find(kind => selection[kind] !== null && selection[kind] !== held.seen[kind]);
  const kept = held.place;
  // The details of an approval always show the shared choice, so the mark follows it.
  const place: Place | null = newer ? { kind: newer, id: selection[newer]! }
    : kept?.kind === "task" && selection.task === null ? null
    : kept?.kind === "approval" && selection.approval !== null ? { kind: "approval", id: selection.approval } : kept;
  const shared = ({ task, agent, machine }: Shared): Shared => ({ task, agent, machine });

  return {
    place,
    // The panel takes the keyboard. Close gives it back to where it came from.
    open(next: Place) {
      const home = document.activeElement?.closest(`#${chartId}`) ? chartId : panelId;
      const change = next.kind === "link" ? {} : { [next.kind]: next.id };
      select(change);
      hold({ place: next, seen: { ...shared(selection), ...change }, home });
      setTimeout(() => document.getElementById(panelId)?.focus());
    },
    close() {
      hold({ place: null, seen: shared(selection), home: panelId });
      const key = place && keyOf(place);
      setTimeout(() => {
        const inside = (id: string) => [...document.querySelectorAll<HTMLElement>(`#${id} [data-place]`)]
          .find(item => item.dataset.place === key);
        (inside(held.home) ?? inside(chartId) ?? document.getElementById(panelId))?.focus();
      });
    }
  };
}
export type Focus = ReturnType<typeof useFocus>;
