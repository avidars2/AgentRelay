import type { ComponentType } from "react";
import type { Section, Variation } from "../contracts";

// Slots for sibling work. A feature or design appears when its folder has an
// index.tsx, so each issue branch builds and runs without the others.
//   features/<name>/index.tsx  exports sections and optional globals
//   variants/<a|b|c|d>/index.tsx  exports design
export type FeatureModule = {
  sections?: Partial<Record<Section, ComponentType>>;
  // Always reachable in the shell bar, whatever the design.
  globals?: ComponentType[];
};
export type Design = {
  name: string;
  summary: string;
  // Class that sets the theme tokens. See styles/tokens.css.
  theme: string;
  // Owns navigation and layout. Renders <SectionView/> for shared sections.
  Layout: ComponentType;
};

const features = Object.values(
  import.meta.glob<FeatureModule>("../features/*/index.tsx", { eager: true })
);
const designs = import.meta.glob<{ design: Design }>("../variants/*/index.tsx", { eager: true });

export function sectionComponent(section: Section) {
  for (const feature of features) {
    const match = feature.sections?.[section];
    if (match) return match;
  }
  return undefined;
}

export const globalControls = features.flatMap(feature => feature.globals ?? []);

export function findDesign(variation: Variation) {
  return designs[`../variants/${variation.toLowerCase()}/index.tsx`]?.design;
}
