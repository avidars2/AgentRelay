import { useLayoutEffect, useRef, type ReactNode } from "react";

// Some controls here go away once they are used. The keyboard user then
// continues in this group instead of at the top of the page. Focus that is
// somewhere else is never moved.
export function KeepFocus({ label, className, children }: { label: string; className: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<Element>(null);
  useLayoutEffect(() => {
    if (!last.current || last.current.isConnected) return;
    last.current = null;
    if ((document.activeElement ?? document.body) === document.body) box.current?.focus({ preventScroll: true });
  });
  return <div ref={box} role="group" aria-label={label} tabIndex={-1} className={className}
    onFocus={event => { last.current = event.target; }}
    // Another window taking the focus leaves this element the active one.
    onBlur={event => { if (document.activeElement !== event.target) last.current = null; }}>{children}</div>;
}
