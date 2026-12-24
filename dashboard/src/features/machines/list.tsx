import type { Machine } from "../../contracts";
import { Chip, Empty, Unknown } from "../../components/ui";
import { ago } from "../../shared/format";
import { ownStatus } from "../../shared/own";
import { useWorkspace } from "../../shared/workspace";
import { useMachineChoice } from "./focus";
import { authorization, connection, discovery, identity, trust, type Status } from "./status";

const state = ({ label, tone }: Status) => <Chip tone={tone}>{label}</Chip>;

export function Platform({ machine }: { machine: Machine }) {
  return <>
    <span className="text-muted">{machine.platform ?? <Unknown>Platform not reported</Unknown>}</span>
    {machine.host && <span className="host-flag">Hosts this workspace</span>}
  </>;
}

// One column per fact, so paired never reads as connected or authorized.
// Choosing a row writes the shared selection and shows that machine. current
// overrides which row is marked, for a layout that shows a machine before
// anything is chosen.
export function MachineList({ current }: { current?: string }) {
  const { view, selection } = useWorkspace();
  const { show } = useMachineChoice();
  const marked = current ?? selection.machine;
  if (!view.machines.length) return <Empty>No machine is known to this workspace.</Empty>;
  // Focusable, so the keyboard can scroll it sideways in a narrow layout.
  return <div className="machines-scroll" role="region" aria-label="Machine list" tabIndex={0}>
    <table className="machines-table">
    <caption className="sr-only">Machines. Discovery, trust, connection and working sessions are separate.</caption>
    <thead><tr>
      <th scope="col">Machine</th><th scope="col">Discovery</th><th scope="col">Trust</th>
      <th scope="col">Connection</th><th scope="col">Working sessions</th><th scope="col">Route</th>
      <th scope="col">Last contact</th>
    </tr></thead>
    <tbody>{view.machines.map(machine => ({ machine, extra: identity(machine), own: ownStatus(machine) })).map(({ machine, extra, own }) => <tr key={machine.id} data-current={machine.id === marked || undefined}>
      <th scope="row"><div className="machine-cell">
        <button type="button" className="machine-pick" aria-current={machine.id === marked ? "true" : undefined}
          onClick={() => show(machine.id)}>{machine.name}</button>
        <Platform machine={machine} />
        {own && <span><Chip tone={own.tone}>{own.label}</Chip></span>}
      </div></th>
      <td>{state(discovery(machine))}</td>
      <td>{state(trust(machine))}
        {extra && extra.label !== trust(machine).label && <div><Chip tone={extra.tone}>{extra.label}</Chip></div>}</td>
      <td>{state(connection(machine))}</td>
      <td>{state(authorization(view, machine))}</td>
      <td>{machine.route ?? <Unknown />}</td>
      <td>{machine.lastContact === null ? <Unknown /> : ago(view, machine.lastContact)}</td>
    </tr>)}</tbody>
  </table></div>;
}
