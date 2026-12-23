import { useEffect, useLayoutEffect, useRef } from "react";
import { Button } from "../components/ui";
import { useWorkspace } from "../shared/workspace";

// Confirmations leave on their own. Refusals and lost answers stay.
// Signed out, only an action without a known outcome may stay readable. Its
// retry is here. The others can name parts of the workspace.
export function Notices({ unresolvedOnly = false }: { unresolvedOnly?: boolean }) {
  const { notices, dismiss, retry, connection } = useWorkspace();
  useEffect(() => {
    const quiet = notices.filter(item => item.tone === "ok");
    if (!quiet.length) return;
    const timer = setTimeout(() => quiet.forEach(item => dismiss(item.id)), 6000);
    return () => clearTimeout(timer);
  }, [notices, dismiss]);
  // The page gets as much room at its end as the notices cover, see shell.css.
  const box = useRef<HTMLElement>(null), room = useRef(0);
  const measure = () => {
    const own = box.current!;
    const before = room.current;
    room.current = own.childElementCount ? own.offsetHeight : 0;
    own.closest<HTMLElement>(".frame")?.style.setProperty("--notice-room", `${room.current}px`);
    if (room.current <= before) return;
    // The newest is the last one, also when there are more than fit.
    own.scrollTop = own.scrollHeight;
    // The control that caused it often has the focus. It must not lie under its own result.
    const at = document.activeElement;
    if (!at?.closest("#content") || at.id === "content") return;
    const cause = at.getBoundingClientRect(), notice = own.getBoundingClientRect();
    if (cause.bottom > notice.top && cause.right > notice.left) at.scrollIntoView?.({ block: "nearest" });
  };
  // Another design or another text can change the height, so every drawing counts.
  useLayoutEffect(measure);
  useEffect(() => {
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, []);
  return <section ref={box} className="notices" aria-label="Results of your actions" aria-live="polite">
    {notices.filter(notice => !unresolvedOnly || notice.intent).map(notice => <article key={notice.id} className="notice" data-tone={notice.tone}>
      <div><strong>{notice.title}</strong><p>{notice.text}</p>
        {notice.intent && <p>Check the current state first. Retrying repeats the same request,
          so it cannot run twice.</p>}</div>
      <div className="notice-actions">
        {notice.intent && <Button onClick={() => void retry(notice)}
          gate={connection.state === "online" ? undefined
            : { available: false, reason: "Reconnect to the workspace service first." }}>
          Retry same request</Button>}
        <Button tone="quiet" onClick={() => dismiss(notice.id)}
          aria-label={`Dismiss: ${notice.title}`}>Dismiss</Button>
      </div>
    </article>)}
  </section>;
}
