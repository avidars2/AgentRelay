import { useDraft, useWorkspace } from "../../shared/workspace";
import { AgentActions } from "./actions";
import { AddAgent } from "./add-agent-dialog";
import { AgentWaking } from "./chats";
import { AgentDetail } from "./detail";
import { count, describe, hierarchy, spread } from "./model";
import { RolePrompts } from "./role-prompts";
import { StoppedAbove } from "./transfer-limit";
import { AgentClients, AgentHierarchy, AgentList, AgentRoles } from "./views";

const layouts = ["Hierarchy", "List"] as const;

// An action without an answer may or may not show in these views. Say which.
function Unconfirmed() {
  const { view, notices } = useWorkspace();
  const open = notices.flatMap(notice => {
    const text = notice.intent && describe(view, notice.intent);
    return text ? [{ id: notice.id, text }] : [];
  });
  if (!open.length) return null;
  return <div className="callout" data-tone="unknown" role="status">
    <strong>No answer arrived for {count(open.length, "action")}.</strong> What you see here may or may
    not include {open.length === 1 ? "it" : "them"}. Compare the agents below with what you intended, then
    retry the same request from the results of your actions.
    <ul className="agent-plain">{open.map(item => <li key={item.id}>{item.text}</li>)}</ul>
  </div>;
}

export function Agents() {
  const { view } = useWorkspace();
  const [layout, setLayout] = useDraft<typeof layouts[number]>("agents.layout", "Hierarchy");
  const waiting = view.clients.length;
  return <AgentActions fallback={hierarchy(view)[0]?.agent.id}>
    <div className="agents">
      <div className="agent-row">
        <h1>Agents</h1>
        <p className="text-muted">{spread(view)}
          {waiting > 0 && `. ${count(waiting, "connected client")} without a working session`}</p>
        <fieldset className="agent-toggle">
          <legend className="sr-only">Show agents as</legend>
          {layouts.map(item => <label key={item}>
            <input type="radio" name="agents-layout" className="sr-only" checked={layout === item}
              onChange={() => setLayout(item)} />{item}</label>)}
        </fieldset>
        <AddAgent />
      </div>
      <Unconfirmed />
      <StoppedAbove />
      <div className="agents-main">
        <div className="agents-side">
          <AgentRoles />
          {layout === "List" ? <AgentList /> : <AgentHierarchy />}
          <AgentClients />
          <RolePrompts />
          <AgentWaking />
        </div>
        <AgentDetail />
      </div>
    </div>
  </AgentActions>;
}
