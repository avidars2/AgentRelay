import type { Low } from "./audit";
import type { Section, Variation } from "./cells";

// Presentation failures that are recorded in docs/ar4/evidence/README.md and
// belong to the owner of the component. The matrix goes on without them and
// fails on every other one. Remove an entry together with its fix. R3, a notice
// over a control, is counted by controls.spec.ts. R4, a dialog that is too high,
// is measured by workflows.spec.ts.
export const known: { id: string; designs: Variation[]; section: Section; text: string; class: string }[] = [
  { id: "R1", designs: ["B", "C", "D"], section: "Tasks", text: "Title, instruction or name", class: "input.control" },
  { id: "R2", designs: ["C"], section: "Overview", text: "React Flow", class: "react-flow__attribution" }
];
export const knownContrast = (design: Variation, section: Section, low: Low) => known.find(item =>
  item.designs.includes(design) && item.section === section && item.text === low.text && low.where.includes(item.class))?.id;
