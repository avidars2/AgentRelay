import type { ReactNode } from "react";
import type { Section, WorkspaceView } from "../contracts";
import { needsAttention } from "../shared/attention";
import { useWorkspace } from "../shared/workspace";

// Only counts that ask something of the operator.
export function waiting(view: WorkspaceView, section: Section) {
  switch (section) {
    case "Approvals": return view.approvals.length;
    case "Tasks": return view.tasks.filter(needsAttention).length;
    case "Machines": return view.machines.filter(machine => machine.trust === "changed").length;
    case "Messages": return view.messages.filter(message =>
      message.deliveries.some(item => item.state === "failed" || item.state === "unknown")).length;
    default: return 0;
  }
}

export function NavItem({ section, icon, className = "nav-item" }: {
  section: Section; icon?: ReactNode; className?: string;
}) {
  const { section: current, go, view } = useWorkspace();
  const count = waiting(view, section);
  return <button type="button" className={className} onClick={() => go(section)}
    aria-current={current === section ? "page" : undefined}>
    {icon}<span>{section}</span>
    {count > 0 && <span className="count"><span aria-hidden="true">{count}</span>
      <span className="sr-only">, {count} need attention</span></span>}
  </button>;
}
