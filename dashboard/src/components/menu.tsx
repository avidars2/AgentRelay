import { DropdownMenu } from "radix-ui";
import type { ReactNode } from "react";
import type { Capability } from "../contracts";
import { Button } from "./ui";

export type MenuItem = { label: string; onSelect: () => void; gate?: Capability; danger?: boolean };
// Keyboard alternative to dragging. Unavailable items show their reason.
export function Menu({ label, trigger, items }: {
  label: string; trigger: ReactNode; items: (MenuItem | "separator")[];
}) {
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild><Button tone="quiet" aria-label={label}>{trigger}</Button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal container={document.getElementById("overlays")}>
      <DropdownMenu.Content className="menu" align="end" sideOffset={4}>
        {items.map((item, index) => item === "separator"
          ? <DropdownMenu.Separator key={index} className="menu-line" />
          : <DropdownMenu.Item key={index} className="menu-item" data-danger={item.danger || undefined}
              aria-disabled={item.gate && !item.gate.available || undefined}
              onSelect={event => {
                if (item.gate && !item.gate.available) event.preventDefault();
                else item.onSelect();
              }}>{item.label}
              {item.gate && !item.gate.available && <small>{item.gate.reason}</small>}
            </DropdownMenu.Item>)}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
