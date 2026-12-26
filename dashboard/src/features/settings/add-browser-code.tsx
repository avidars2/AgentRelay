import { useMemo } from "react";
import { qrOf } from "../../shared/qr";

// The light border that a scanner needs, in modules.
const quiet = 4;

// Drawn in this page and nowhere else. Its text alternative does not have what is in it.
export function QrCode({ text }: { text: string }) {
  const modules = useMemo(() => qrOf(text), [text]);
  if (!modules) return <p>The address is too long for a QR code. Copy the link instead.</p>;
  const size = modules.length + 2 * quiet;
  const path = modules.flatMap((row, down) => [...row.map(Number).join("").matchAll(/1+/g)]
    .map(({ index, 0: run }) => `M${index + quiet} ${down + quiet}h${run.length}v1h-${run.length}z`)).join("");
  return <div className="add-browser-code">
    <svg role="img" aria-label="QR code with the link" viewBox={`0 0 ${size} ${size}`} width={size * 4} height={size * 4} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#ffffff" /><path d={path} fill="#000000" /></svg></div>;
}
