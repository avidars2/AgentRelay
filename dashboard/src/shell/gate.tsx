import { useEffect, useId, useRef } from "react";
import type { Connection } from "../contracts";
import type { LiveSource } from "../shared/live";
import { OverlayRoot } from "../components/overlay";
import type { Actions } from "../shared/actions";
import type { RemotePage } from "../shared/remote-page";
import { reloadPage } from "./reload";
import { Chooser, Stops } from "./remote-stops";

const signedOut = {
  link: "Sign in from the terminal", expired: "Your session has ended", operator: "You are signed out",
  locked: "Your sign-in has ended", removed: "This browser was removed", revoked: "Remote access is revoked",
  off: "Remote access is switched off", idle: "This page has waited too long", changed: "The view was changed"
};
// What went with the view: texts that were not sent, and actions that had no answer.
export type Gone = { texts: boolean; actions: boolean };
function heading(connection: Connection) {
  const cause = "cause" in connection ? connection.cause : undefined;
  if (cause === "tabs") return "Too many open tabs";
  if (cause === "view") return "No current view";
  switch (connection.state) {
    case "signed_out": return signedOut[connection.cause ?? "link"];
    case "reconnecting": return "Reconnecting";
    case "offline": return "Service offline";
    case "error": return "Connection problem";
    default: return connection.state === "connecting" && connection.signingIn ? "Signing in" : "Opening the workspace";
  }
}

// What a live page shows while it has no view that it may show: before the
// first one, and after the session is gone. It never shows workspace data.
export function LiveGate({ source, connection, gone, theme = "theme-plain", page, actions }: {
  source: Pick<LiveSource, "remote" | "reconnect" | "submit">; connection: Connection; gone?: Gone | undefined; theme?: string;
  // Only of a remote page: what it can do, and where an action from here is kept.
  page?: RemotePage | null; actions?: Actions;
}) {
  const title = heading(connection), id = useId();
  const main = useRef<HTMLElement>(null);
  useEffect(() => { document.title = `${title} · AgentRelay`; }, [title]);
  // The control that had the focus is gone together with the workspace.
  useEffect(() => { if (document.activeElement === document.body) main.current?.focus(); }, []);
  const out = connection.state === "signed_out";
  return <div className={`${theme} gate`}><OverlayRoot>{page && <Chooser page={page} />}<main ref={main} tabIndex={-1} className={page ? "live-gate remote-gate" : "live-gate"} aria-labelledby={id}>
    <h1 id={id}>{title}</h1>
    <div role={"reason" in connection ? "alert" : "status"}>
      <p>{"reason" in connection ? connection.reason
        : connection.state === "connecting" && connection.signingIn ? "Checking the link from the terminal."
        : source.remote ? "Connecting to the computer through the relay." : "Connecting to the workspace service on this computer."}</p>
      {out && gone?.texts && <p>This did not freeze the work. Texts that you had not sent are gone.</p>}
      {out && gone?.actions && <p>An action that you sent had no answer. It may have happened. Check it at the
        machine.</p>}
      {out && !source.remote && <p>Open a new link from the terminal. Run the dashboard command there again, with --link if the
        service is still running. Then open the link that it prints in this browser, also in this tab.</p>}
    </div>
    {connection.state === "error"
      ? <button type="button" className="btn btn-primary" onClick={reloadPage}>Reload the page</button>
      : "reason" in connection && !("connected" in connection) && <button type="button" className="btn btn-primary"
          // Another tab may have signed in, or the service may be back.
          onClick={() => source.reconnect()}>{out ? "Check again" : "Try now"}</button>}
    {page && actions && connection.state !== "error" && <Stops page={page} source={source} actions={actions} out={!out ? null : connection.cause === "changed" ? "view" : "sign_in"} />}
  </main></OverlayRoot></div>;
}
