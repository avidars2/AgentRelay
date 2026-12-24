import type { KeyboardEvent } from "react";

const rowsIn = (list: Element) => [...list.querySelectorAll<HTMLElement>("[data-row]")];
const level = (row: HTMLElement) => Number(row.getAttribute("aria-level") ?? 1);

// Arrow keys, Home and End for a list of [data-row] elements. In a tree, Left
// goes to the directing agent and Right to the first one it directs.
export function moveCursor(event: KeyboardEvent<HTMLElement>, onMove?: (id: string) => void) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const rows = rowsIn(event.currentTarget);
  const at = rows.findIndex(row => row === event.target);
  const row = rows[at];
  if (!row) return;
  const tree = event.currentTarget.getAttribute("role") === "tree";
  let next: HTMLElement | undefined;
  switch (event.key) {
    case "ArrowDown": next = rows[at + 1]; break;
    case "ArrowUp": next = rows[at - 1]; break;
    case "Home": next = rows[0]; break;
    case "End": next = rows.at(-1); break;
    case "ArrowLeft": if (!tree) return;
      next = rows.slice(0, at).findLast(item => level(item) < level(row)); break;
    case "ArrowRight": if (!tree) return;
      next = rows[at + 1] && level(rows[at + 1]!) > level(row) ? rows[at + 1] : undefined; break;
    default: return;
  }
  // Also at either end, so the panel does not scroll away under the cursor.
  event.preventDefault();
  if (!next || next === row) return;
  next.focus();
  onMove?.(next.dataset.row!);
}

// Enter and Space, for rows that are not native buttons.
export function onActivate(event: KeyboardEvent<HTMLElement>, run: () => void) {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  run();
}
