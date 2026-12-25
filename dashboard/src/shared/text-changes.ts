// What changes from one text to another, line by line, for a preview. Lines that stay
// are only counted. Empty lines are left out, so a change of these alone lists nothing.
import { rolePromptBounds } from "./role-prompts";

export type LineChange = { kind: "removed" | "added"; text: string };

// The comparison takes memory for each pair of lines, at each key press. More than this
// is not compared.
export const comparable = { characters: rolePromptBounds.prompt, lines: 1_000 } as const;
export const canCompare = (...texts: string[]) =>
  texts.every(text => text.length <= comparable.characters && text.split("\n").length <= comparable.lines);

export function textChanges(before: string, after: string): { changes: LineChange[]; same: number } {
  const lines = (text: string) => text.split("\n").map(line => line.trim()).filter(Boolean);
  const old = lines(before), next = lines(after);
  // longest[i][j]: how many lines old from i and next from j have in common, in order.
  const longest = Array.from({ length: old.length + 1 }, () => new Array<number>(next.length + 1).fill(0));
  for (let i = old.length - 1; i >= 0; i--) for (let j = next.length - 1; j >= 0; j--) {
    longest[i]![j] = old[i] === next[j] ? longest[i + 1]![j + 1]! + 1 : Math.max(longest[i + 1]![j]!, longest[i]![j + 1]!);
  }
  const changes: LineChange[] = [];
  let i = 0, j = 0;
  while (i < old.length || j < next.length) {
    if (i < old.length && j < next.length && old[i] === next[j]) { i++; j++; }
    else if (j >= next.length || i < old.length && longest[i + 1]![j]! >= longest[i]![j + 1]!) changes.push({ kind: "removed", text: old[i++]! });
    else changes.push({ kind: "added", text: next[j++]! });
  }
  return { changes, same: longest[0]![0]! };
}
