import { useState, type ComponentProps, type ReactNode } from "react";
import type { Capability, IntentKind } from "../../contracts";
import { ActionDialog, openingGate } from "../../components/action-dialog";
import { Button } from "../../components/ui";
import { useWorkspace } from "../../shared/workspace";

type Dialog = Omit<Extract<ComponentProps<typeof ActionDialog>, { open: boolean }>,
  "open" | "onOpenChange" | "trigger" | "triggerTone" | "triggerLabel" | "triggerClass">;

// An action that can also be unavailable because of what it targets, for
// example forgetting a machine that is still trusted. The capability of the
// service is checked first, then the reason given here.
export function GatedAction({ label, triggerTone, triggerLabel, gate, onOpen, offered = true, told, ...dialog }: Dialog & {
  label: ReactNode; triggerTone?: "plain" | "primary" | "danger" | "quiet"; triggerLabel?: string;
  gate?: Capability; onOpen?: () => void;
  // False takes the button away. A dialog that is open stays, so it can say
  // what changed instead of vanishing under the operator.
  offered?: boolean;
  told?: "group" | "row";
}) {
  const workspace = useWorkspace();
  const [open, setOpen] = useState(false);
  const able = openingGate(workspace, dialog);
  return <>
    {offered && <Button tone={triggerTone} gate={able.available ? gate : able} told={told} aria-label={triggerLabel}
      aria-haspopup="dialog" onClick={() => { onOpen?.(); setOpen(true); }}>{label}</Button>}
    <ActionDialog {...dialog} open={open} onOpenChange={setOpen} />
  </>;
}

// A gated button tells its reason only on hover and to screen readers. This
// line says it to everyone, once per group of controls.
export function Reasons({ kinds, except }: { kinds: IntentKind[]; except?: string | undefined }) {
  const { can } = useWorkspace();
  const reasons = new Set(kinds.map(kind => can(kind)).flatMap(able => able.available ? [] : [able.reason]));
  if (!reasons.size) return null;
  return <p className="callout" data-tone="warn">Unavailable now. {[...reasons].join(" ")}{except && ` ${except}`}</p>;
}
