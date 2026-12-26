import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { returnFocus } from "../components/focus";
import { RetryButton } from "../components/retry";
import { Button } from "../components/ui";
import { noAnswer, type Actions } from "../shared/actions";
import { describeIntent } from "../shared/describe";
import { useWorkspace, type Notice } from "../shared/workspace";

// id: null once its notice is gone. Nothing comes into an empty slot again.
type Slot = { key: number; id: string | null };

function arrange(slots: Slot[], shown: Notice[]) {
  const gone = slots.some(slot => slot.id && !shown.some(item => item.id === slot.id));
  const added = shown.filter(item => !slots.some(slot => slot.id === item.id));
  if (!shown.length) return slots.length ? [] : slots;
  if (!gone && !added.length) return slots;
  const top = (slots[0]?.key ?? 0) + added.length;
  return [...added.map((item, index) => ({ key: top - index, id: item.id })),
    ...slots.map(slot => shown.some(item => item.id === slot.id) ? slot : { ...slot, id: null })];
}
const close = (slots: Slot[]) => slots.some(slot => !slot.id) ? slots.filter(slot => slot.id) : slots;
const more = (count: number) => count ? `${count} more` : "No more";
const cards = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>(".notice")];
const above = (box: HTMLElement) => cards(box).filter(item => item.offsetTop < box.scrollTop - 1);
const below = (box: HTMLElement) => cards(box).filter(item => item.offsetTop >= box.scrollTop - 1
  && item.offsetTop + item.offsetHeight > box.scrollTop + box.clientHeight + 1);

// Confirmations leave on their own. Refusals and lost answers stay.
// Signed out, only an action without a known outcome may stay readable. Its
// retry is here. The others can name parts of the workspace.
export function Notices({ unresolvedOnly = false }: { unresolvedOnly?: boolean }) {
  const { view, notices, dismiss, connection } = useWorkspace();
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
  const room = useRef(0), seen = useRef({ last: 0, top: 0 });
  // Where the focus is in here, where it was last outside, and which control each slot came from.
  const inside = useRef<{ control: Element; slot: string | undefined }>(null), outside = useRef<Element>(null);
  const causes = useRef(new Map<string, Element | null>()), keys = useRef(false);
  const [hidden, setHidden] = useState({ above: 0, below: 0 });
  const count = () => {
    const own = box.current;
    if (own) seen.current.top = own.scrollTop;
    const next = { above: own ? above(own).length : 0, below: own ? below(own).length : 0 };
    setHidden(old => old.above === next.above && old.below === next.below ? old : next);
  };
  // One step brings the nearest hidden notice in, with as many more as fit.
  const step = (up: boolean) => {
    const own = box.current!, item = up ? above(own).at(-1) : below(own)[0];
    if (!item) return;
    const first = item.offsetTop - 16, last = item.offsetTop + item.offsetHeight + 16 - own.clientHeight;
    own.scrollTop = up ? Math.min(first, last) : Math.max(first, last);
    count();
  };
  const measure = () => {
    const own = box.current;
    if (own) {
      // The height is set before anything else can come into the slot. Set with
      // the answer it would be late: the browser would cut the scroll position.
      for (const slot of own.children as HTMLCollectionOf<HTMLElement>) {
        if (!slot.style.height) slot.style.height = `${slot.getBoundingClientRect().height}px`;
      }
      // The stack grows at its top, so its distance to the end is what must not change.
      const last = own.scrollHeight - own.clientHeight, before = seen.current;
      const top = own.scrollTop === Math.min(before.top, last) ? before.top : own.scrollTop;
      if (last !== before.last) own.scrollTop = last - (before.last - top);
      seen.current = { last, top: own.scrollTop };
    } else seen.current = { last: 0, top: 0 };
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
    const rest = page?.scrollTop ? page.scrollHeight - page.clientHeight - page.scrollTop : Infinity;
    const size = Math.max(needed, Math.ceil(room.current - Math.max(0, rest)));
    // A page that needs no scroll bar without the room must not get one, because a bar can take width.
    const bare = !page || page.scrollHeight - room.current <= page.clientHeight;
    room.current = size;
    frame.style.setProperty("--notice-room", `${size}px`);
    if (size) frame.dataset.noticeRoom = bare ? "bare" : "";
    else delete frame.dataset.noticeRoom;
  };
  // The button with the focus can go with its answer or its notice. The focus
  // goes to a notice, not to its button: another Enter would act on that one.
  const follow = () => {
    const was = inside.current;
    if (!was || was.control.isConnected) return;
    inside.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const own = box.current, all = own ? [...own.children] as HTMLElement[] : [];
    const at = Math.max(0, all.findIndex(item => item.dataset.slot === was.slot));
    const stay = [...all.slice(at), ...all.slice(0, at).reverse()]
      .flatMap(item => [...item.querySelectorAll<HTMLElement>(".notice:not([data-tone=ok])")]);
    const same = stay.find(item => item.closest("[data-slot]") === all[at] && all[at]?.dataset.slot === was.slot);
    const cut = own ? [...above(own), ...below(own)] : [];
    const to = same ?? stay.find(item => !cut.includes(item)) ?? stay[0];
    // An answer comes by itself, so it never scrolls the stack.
    if (to) to.focus({ preventScroll: true });
    else returnFocus(causes.current.get(was.slot ?? "") ?? null, !keys.current);
  };
  // Another section, design or text can change the room, so every drawing counts.
  useLayoutEffect(() => {
    for (const { key } of next) if (!causes.current.has(`${key}`)) causes.current.set(`${key}`, outside.current);
    measure();
    follow();
    // The key of a slot that closed can come again.
    for (const key of causes.current.keys()) if (!next.some(slot => `${slot.key}` === key)) causes.current.delete(key);
  });
  useEffect(() => {
    const resized = () => {
      for (const slot of box.current?.children ?? []) if (slot.firstChild) (slot as HTMLElement).style.height = "";
      measure();
    };
    addEventListener("resize", resized);
    const entered = (event: Event) => {
      const at = event.target as Element;
      if (!region.current!.contains(at) && !at.closest("[role=dialog], [role=menu]")) outside.current = at;
    };
    document.addEventListener("focusin", entered);
    // A scroll does not bubble. Only room that is left over can go.
    const scrolled = (event: Event) => {
      if ((event.target as Element).id === "content" && room.current) measure();
    };
    // The empty slots close when the operator acts elsewhere, never under the pointer.
    const acted = (event: Event) => {
      keys.current = event.type === "keydown";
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
      removeEventListener("resize", resized);
      document.removeEventListener("focusin", entered);
      document.removeEventListener("scroll", scrolled, true);
      document.removeEventListener("pointerdown", acted, true);
      document.removeEventListener("keydown", acted, true);
    };
  }, []);
  const card = (notice: Notice) => <article className="notice" data-tone={notice.tone} tabIndex={-1}
      // Signed out, it must not name parts of the workspace.
      aria-label={notice.intent && !unresolvedOnly ? `${notice.title} ${describeIntent(view, notice.intent)}` : notice.title}>
      <div><strong>{notice.title}</strong><p>{notice.text}</p>
        {/* Shorter once it was tried, because the slot keeps its height. */}
        {notice.intent && <p>{notice.again ? "Retrying cannot run it twice."
          : "Check the current state first. Retrying repeats the same request, so it cannot run twice."}</p>}</div>
      <div className="notice-actions">
        {notice.intent && <RetryButton notice={notice} intent={notice.intent}
          gate={connection.state === "online" ? undefined
            : { available: false, reason: "Reconnect to the workspace service first." }} />}
        <Button tone="quiet" onClick={() => dismiss(notice.id)}
          aria-label={`Dismiss: ${notice.title}`}>Dismiss</Button>
      </div>
    </article>;
  return <section ref={region} className="notices" aria-label="Results of your actions" aria-live="polite"
    onBlur={() => { inside.current = null; }}
    onFocus={({ target }) => { inside.current = { control: target, slot: target.closest<HTMLElement>("[data-slot]")?.dataset.slot }; }}>
    {hidden.above + hidden.below > 0 && <div className="notices-more" aria-live="off">
      {[true, false].map(up => <Button key={`${up}`} onClick={() => step(up)}
        gate={(up ? hidden.above : hidden.below) ? undefined : { available: false, reason: "The last one is in sight." }}>
        {more(up ? hidden.above : hidden.below)} {up ? "above" : "below"}</Button>)}</div>}
    {next.length > 0 && <div ref={box} className="notices-stack" onScroll={count}>
      {next.map(({ key, id }) => {
        const notice = shown.find(item => item.id === id);
        return <div key={key} data-slot={key}>{notice && card(notice)}</div>;
      })}</div>}
  </section>;
}

// Without a view, on the page of a remote browser that has to sign in again. It says what waits and
// names nothing. There is no button: somebody else could take the only safe way to retry away.
// signedOut: false while only the view is missing.
export function Unresolved({ actions, signedOut }: { actions: Actions; signedOut: boolean }) {
  const { notices, awaited } = useSyncExternalStore(actions.subscribe, actions.state);
  // A retry is counted with its notice.
  const open = signedOut ? new Set(awaited.filter(id => !notices.some(item => item.id === id && item.intent))).size : 0;
  const count = notices.filter(item => item.intent).length;
  return <section className="notices" aria-label="Results of your actions" aria-live="polite">
    {count + open > 0 && <div className="notices-stack"><div><article className="notice" data-tone="unknown">
      <div><strong>{count ? noAnswer : "No answer yet."}</strong>
        {count > 0 && <p>{count === 1 ? "This is about one action." : `This is about ${count} actions.`} {signedOut ? "Sign in" : "Wait for the view"} to see more and to retry.</p>}
        {open > 0 && <p>{open === 1 ? "One action still waits" : `${open} actions still wait`} for an answer. It may have happened.</p>}</div>
    </article></div></div>}
  </section>;
}
