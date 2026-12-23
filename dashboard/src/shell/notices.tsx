import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../components/ui";
import { useWorkspace, type Notice } from "../shared/workspace";

// first: what the slot was measured with. Anything else in it keeps that height.
// id: null once its notice is gone. Nothing comes into an empty slot again.
type Slot = { key: number; id: string | null; first: Notice };

function arrange(slots: Slot[], shown: Notice[]) {
  const gone = slots.some(slot => slot.id && !shown.some(item => item.id === slot.id));
  const added = shown.filter(item => !slots.some(slot => slot.id === item.id));
  if (!shown.length) return slots.length ? [] : slots;
  if (!gone && !added.length) return slots;
  const top = (slots[0]?.key ?? 0) + added.length;
  return [...added.map((item, index) => ({ key: top - index, id: item.id, first: item })),
    ...slots.map(slot => shown.some(item => item.id === slot.id) ? slot : { ...slot, id: null })];
}
const close = (slots: Slot[]) => slots.some(slot => !slot.id) ? slots.filter(slot => slot.id) : slots;
const more = (count: number) => `${count} more ${count === 1 ? "result" : "results"}`;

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
  // Nothing that comes or goes by itself may move a control on the screen: a
  // second click would answer another notice, and Retry asks nothing first. So
  // every notice has a slot. A new one goes on top, the answer to a retry stays
  // in its slot, and one that leaves keeps its slot empty until the operator acts.
  const [slots, setSlots] = useState<Slot[]>([]);
  const next = arrange(slots, shown);
  if (next !== slots) setSlots(next);
  const region = useRef<HTMLElement>(null), box = useRef<HTMLDivElement>(null);
  const heights = useRef(new Map<number, number>());
  const room = useRef(0), end = useRef(0);
  const [hidden, setHidden] = useState({ above: 0, below: 0 });
  const count = () => {
    const own = box.current;
    let above = 0, below = 0;
    if (own) for (const item of own.querySelectorAll<HTMLElement>(".notice")) {
      if (item.offsetTop < own.scrollTop - 1) above++;
      else if (item.offsetTop + item.offsetHeight > own.scrollTop + own.clientHeight + 1) below++;
    }
    setHidden(old => old.above === above && old.below === below ? old : { above, below });
  };
  const measure = () => {
    const own = box.current;
    if (own) {
      // The stack grows at its top, so its distance to the end is what must not change.
      const last = own.scrollHeight - own.clientHeight;
      if (last !== end.current) own.scrollTop += last - end.current;
      end.current = last;
    } else end.current = 0;
    count();
    const frame = region.current?.closest<HTMLElement>(".frame");
    if (!frame) return;
    const page = document.getElementById("content");
    // A confirmation leaves by itself, so it takes no room. For the others the
    // page can be scrolled further, by their height. See shell.css.
    const highest = own?.querySelector<HTMLElement>(".notice:not([data-tone=ok])");
    const line = own?.previousElementSibling as HTMLElement | null | undefined;
    const needed = own && highest
      ? Math.min(own.offsetHeight, own.scrollHeight - highest.offsetTop + 16) + (line?.offsetHeight ?? 0) : 0;
    // Room that is on the screen stays until it is scrolled away. Without it the page would jump.
    const below = page?.scrollTop ? page.scrollHeight - page.clientHeight - page.scrollTop : Infinity;
    const size = Math.max(needed, Math.ceil(room.current - Math.max(0, below)));
    // A page that needs no scroll bar without the room must not get one, because a bar can take width.
    const bare = !page || page.scrollHeight - room.current <= page.clientHeight;
    room.current = size;
    frame.style.setProperty("--notice-room", `${size}px`);
    if (size) frame.dataset.noticeRoom = bare ? "bare" : "";
    else delete frame.dataset.noticeRoom;
  };
  // Another section, design or text can change the heights, so every drawing counts.
  useLayoutEffect(() => {
    for (const item of box.current?.querySelectorAll<HTMLElement>("[data-slot]") ?? [])
      heights.current.set(Number(item.dataset.slot), item.getBoundingClientRect().height);
    measure();
  });
  useEffect(() => {
    addEventListener("resize", measure);
    // A scroll does not bubble. Only room that is left over can go.
    const scrolled = (event: Event) => {
      if ((event.target as Element).id === "content" && room.current) measure();
    };
    // The empty slots close when the operator acts elsewhere, never under the pointer.
    const acted = (event: Event) => {
      if (event instanceof MouseEvent) {
        const at = region.current!.getBoundingClientRect();
        if (region.current!.contains(event.target as Node)
          || event.clientX > at.left && event.clientY > at.top) return;
      }
      setSlots(close);
    };
    document.addEventListener("scroll", scrolled, true);
    document.addEventListener("pointerdown", acted, true);
    document.addEventListener("keydown", acted, true);
    return () => {
      removeEventListener("resize", measure);
      document.removeEventListener("scroll", scrolled, true);
      document.removeEventListener("pointerdown", acted, true);
      document.removeEventListener("keydown", acted, true);
    };
  }, []);
  const card = (notice: Notice, slot: Slot) => <article key={slot.key} className="notice" data-tone={notice.tone}
      data-slot={slot.key} style={notice === slot.first ? undefined : { height: heights.current.get(slot.key) }}>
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
  return <section ref={region} className="notices" aria-label="Results of your actions" aria-live="polite">
    {(hidden.above > 0 || hidden.below > 0) && <div className="notices-more" aria-live="off">
      <Button onClick={() => box.current!.scrollTo({ top: hidden.above ? 0 : box.current!.scrollHeight })}>
        {hidden.above ? `${more(hidden.above)} above` : `${more(hidden.below)} below`}</Button></div>}
    {next.length > 0 && <div ref={box} className="notices-stack" onScroll={count}>
      {next.map(slot => {
        const notice = shown.find(item => item.id === slot.id);
        return notice ? card(notice, slot)
          : <div key={slot.key} data-slot={slot.key} style={{ height: heights.current.get(slot.key) }} />;
      })}</div>}
  </section>;
}
