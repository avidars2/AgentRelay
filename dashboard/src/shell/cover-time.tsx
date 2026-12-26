import { Button } from "../components/ui";
import { useCover } from "../components/use-cover";
import { clock, span } from "../shared/format";
import { useWorkspace } from "../shared/workspace";

// Above every page for as long as the service says that the time runs, also when only another tab can
// use it. Without such a time nothing of it is drawn.
export function CoverStrip() {
  const { view, connection } = useWorkspace();
  const { time, held, end, cover } = useCover();
  if (!time || !cover) return null;
  // Whole minutes that are certainly left, so it never says more than the service.
  const left = Math.floor((time.until - view.now) / 60_000), until = clock(time.until);
  return <div className="cover-time" role="group" aria-label="Time of your last proof">
    <div>
      <p>{end === "asked" ? "Ending the time of your last proof."
        : end === "open" ? <><strong>The end is not confirmed.</strong> Other tabs may need no touch until {until}. {connection.state === "online" ? "Press End now again." : "This page asks again when it connects."}</>
        : <><strong>{held ? `No touch for most actions until ${until}.` : `This page asks for a touch. Another tab may need none until ${until}.`}</strong>
          {" "}{time.until <= view.now ? "It ends now." : left > 0 ? `${span(left * 60_000)} left.` : "Under a minute left."}
          {time.count > 0 && ` ${time.count} ${time.count === 1 ? "action" : "actions"} so far.`}</>}</p>
      <Button onClick={() => void cover.end()} gate={connection.state !== "online" ? { available: false, reason: "Reconnect to the workspace service first." }
        : end === "asked" ? { available: false, reason: "Wait for the answer." } : undefined}>End now</Button>
    </div>
  </div>;
}
