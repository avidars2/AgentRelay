import { DropdownMenu } from "radix-ui";
import { useRef, type ReactNode } from "react";
import type { Capability } from "../contracts";
import { useOverlay } from "./overlay";
import { Button } from "./ui";

export type MenuItem = { label: string; onSelect: () => void; gate?: Capability; danger?: boolean };
// Keyboard alternative to dragging. Unavailable items show their reason.
export function Menu({ label, trigger, items }: {
  label: string; trigger: ReactNode; items: (MenuItem | "separator")[];
}) {
  const overlay = useOverlay();
  // Run after focus is back on the trigger, so a dialog can return it there.
  const chosen = useRef<() => void>(undefined);
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild><Button tone="quiet" aria-label={label}>{trigger}</Button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal container={overlay}>
      <DropdownMenu.Content className="menu" align="end" sideOffset={4}
        onCloseAutoFocus={() => {
          const run = chosen.current;
          chosen.current = undefined;
          if (run) setTimeout(run);
        }}>
        {items.map((item, index) => item === "separator"
          ? <DropdownMenu.Separator key={index} className="menu-line" />
          : <DropdownMenu.Item key={index} className="menu-item" data-danger={item.danger || undefined}
              aria-disabled={item.gate && !item.gate.available || undefined}
              onSelect={event => {
                if (item.gate && !item.gate.available) event.preventDefault();
                else chosen.current = item.onSelect;
              }}>{item.label}
              {item.gate && !item.gate.available && <small>{item.gate.reason}</small>}
            </DropdownMenu.Item>)}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
