import { useEffect } from "react";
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
  return <section className="notices" aria-label="Results of your actions" aria-live="polite">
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
