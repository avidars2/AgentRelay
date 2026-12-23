import { useEffect, useLayoutEffect, useRef } from "react";
import { Button } from "../components/ui";
import { useWorkspace, type Notice } from "../shared/workspace";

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
  const shown = notices.filter(notice => !unresolvedOnly || notice.intent);
  const kept = shown.filter(notice => notice.tone !== "ok");
  // Nothing that comes or goes by itself may move a control on the screen. A
  // confirmation leaves by itself, so it takes no room. For the others the page
  // can be scrolled further, by their height. See shell.css.
  const box = useRef<HTMLDivElement>(null), region = useRef<HTMLElement>(null), room = useRef(0), count = useRef(0);
  const measure = () => {
    const frame = region.current?.closest<HTMLElement>(".frame");
    if (!frame) return;
    const page = document.getElementById("content");
    const needed = box.current?.offsetHeight ?? 0;
    // Room that is on the screen stays until it is scrolled away. Without it the page would jump.
    const below = page?.scrollTop ? page.scrollHeight - page.clientHeight - page.scrollTop : Infinity;
    const next = Math.max(needed, Math.ceil(room.current - Math.max(0, below)));
    // A page that needs no scroll bar without the room must not get one, because a bar can take width.
    const bare = !page || page.scrollHeight - room.current <= page.clientHeight;
    room.current = next;
    frame.style.setProperty("--notice-room", `${next}px`);
    if (next) frame.dataset.noticeRoom = bare ? "bare" : "";
    else delete frame.dataset.noticeRoom;
  };
  // Another section, design or text can change the heights, so every drawing counts.
  useLayoutEffect(() => {
    measure();
    // The newest is the first one, also when there are more than fit.
    if (box.current && kept.length > count.current) box.current.scrollTop = 0;
    count.current = kept.length;
  });
  useEffect(() => {
    addEventListener("resize", measure);
    // A scroll does not bubble.
    const scrolled = (event: Event) => {
      if ((event.target as Element).id === "content" && room.current > (box.current?.offsetHeight ?? 0)) measure();
    };
    document.addEventListener("scroll", scrolled, true);
    return () => {
      removeEventListener("resize", measure);
      document.removeEventListener("scroll", scrolled, true);
    };
  }, []);
  const card = (notice: Notice) => <article key={notice.id} className="notice" data-tone={notice.tone}>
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
    </article>;
  // The confirmation is above the others, so they stay where they are when it leaves.
  return <section ref={region} className="notices" aria-label="Results of your actions" aria-live="polite">
    {shown.filter(notice => notice.tone === "ok").map(card)}
    {kept.length > 0 && <div ref={box} className="notices-kept">{kept.map(card)}</div>}
  </section>;
}
