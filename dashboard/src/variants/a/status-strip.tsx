import { Chip } from "../../components/ui";
import { count } from "../../features/agents/model";
import { agentsOn, connection, identity, useMachineChoice } from "../../features/machines";
import { useWorkspace } from "../../shared/workspace";
import { isUnsettled, live, needs } from "./model";

function Readout({ value, label, tone }: { value: number | string; label: string; tone?: string }) {
  return <div className="cc-readout" data-tone={tone}><dt>{label}</dt><dd>{value}</dd></div>;
}

// The state of the whole workspace in one line, on every section.
export function StatusStrip() {
  const { view, connection: service, go } = useWorkspace();
  const { open } = useMachineChoice();
  const found = needs(view);
  const work = live(view);
  const unknown = view.tasks.filter(isUnsettled).length;
  const deciding = found.first.length + found.stopped.length + found.held.length;
  // Machines that do work here or that need a decision. The others are a count.
  const listed = view.machines.filter(machine => machine.trust === "paired" || machine.trust === "changed");
  const rest = view.machines.length - listed.length;
  return <section className="cc-strip" aria-label="Workspace status">
    <ul className="cc-machines">
      {listed.map(machine => {
        const waits = identity(machine);
        const state = waits ?? connection(machine);
        return <li key={machine.id}><button type="button" onClick={() => open(machine.id)}
          title={`${machine.name}. ${state.detail}${waits ? ` ${connection(machine).label}.` : ""}`}>
          <b><span className="sr-only">Machine: </span>{machine.name}</b><Chip tone={state.tone}>
            {`${state.label}, ${count(agentsOn(view, machine.id).length, "agent")}`}</Chip></button></li>;
      })}
      {rest > 0 && <li className="cc-rest"><button type="button" onClick={() => go("Machines")}><b>{rest} more</b>
        <span className="text-muted">Not trusted</span></button></li>}
    </ul>
    <dl className="cc-readouts">
      {service.state !== "online" && <Readout label="This view" value="May be old" tone="danger" />}
      <Readout label="Dispatch" value={view.frozen ? "Frozen" : "On"} tone={view.frozen ? "warn" : undefined} />
      <Readout label="Running" value={work.running.length} tone={work.running.length ? "active" : undefined} />
      <Readout label="Waiting" value={work.waiting.length} />
      <Readout label="Unknown" value={unknown} tone={unknown ? "unknown" : undefined} />
      <Readout label="To decide" value={deciding} tone={deciding ? "warn" : undefined} />
    </dl>
  </section>;
}
