import { createContext, useContext, useState, type ReactNode } from "react";

// Dialogs and menus open here, inside the design's theme.
const Context = createContext<HTMLElement | null>(null);
export const useOverlay = () => useContext(Context);

export function OverlayRoot({ children }: { children: ReactNode }) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  return <Context value={root}>{children}<div ref={setRoot} /></Context>;
}
