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
  const left = time.until - view.now, until = clock(time.until);
  return <div className="cover-time" role="group" aria-label="Time of your last proof">
    <div>
      <p>{end === "asked" ? "Ending the time of your last proof."
        : end === "open" ? <><strong>The end is not confirmed.</strong> Other tabs may need no touch until {until}. This page asks again when it connects.</>
        : <><strong>{held ? "No touch for most actions" : "Another tab needs no touch for most actions"} until {until}.</strong>
          {" "}{left > 0 ? `${span(left)} left.` : "It ends now."}{!held && " This page asks for one."}
          {time.count > 0 && ` ${time.count} ${time.count === 1 ? "action" : "actions"} so far.`}</>}</p>
      <Button onClick={() => void cover.end()} gate={connection.state !== "online" ? { available: false, reason: "Reconnect to the workspace service first." }
        : end === "asked" ? { available: false, reason: "Wait for the answer." } : undefined}>End now</Button>
    </div>
  </div>;
}
