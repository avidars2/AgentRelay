// Machines section (#32). Building blocks for the four designs:
//   <MachineList current?/>     table with one column each for discovery, trust,
//                               connection and working sessions. A row writes
//                               selection.machine.
//   <MachineDetail machineId/>  the four facts, fingerprints, device actions
//                               (trust, accept change, revoke, forget) and the
//                               sessions of the agents on that machine.
//   <SessionClock agent/>       time left by the view clock, paused or expired.
//   <SessionList agents/>       session rows with extend and revoke.
//   <ExtendSession agent/>      the button of such a row and its dialog.
//   <ClientList machineId?/>    connected clients without a session.
//   <DeviceActions machine/>, <Fingerprints machine/>
//   <OwnComputer machine/>      whether it is the operator's own computer too.
//   useMachineFocus()           the machine that selection.agent or
//                               selection.machine points at, latest wins.
//   useMachineChoice()          show(id) chooses a machine in place, open(id)
//                               comes to this section for it.
//   status.ts                   the wording of every state as plain functions.
import "./machines.css";
import { useEffect, useRef } from "react";
import type { FeatureModule } from "../../shared/registry";
import { useWorkspace } from "../../shared/workspace";
import { MachineDetail } from "./detail";
import { useMachineFocus } from "./focus";
import { MachineList } from "./list";
import { ClientList, SessionList } from "./sessions";

export { MachineDetail } from "./detail";
export { DeviceActions, Fingerprints } from "./device";
export { useMachineChoice, useMachineFocus } from "./focus";
export { MachineList } from "./list";
export { ClientList, ExtendSession, SessionClock, SessionList } from "./sessions";
export * from "./status";

export function Machines() {
  const { view, selection } = useWorkspace();
  const machine = useMachineFocus();
  const root = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLElement>(null);
  const unplaced = view.agents.filter(agent => !view.machines.some(item => item.id === agent.machine));

  // Arriving with a selection lands on it. Focus moves only when nothing
  // else holds it, so choosing a row or a design keeps the keyboard there.
  useEffect(() => {
    if (!selection.agent && !selection.machine) return;
    const row = [...root.current?.querySelectorAll<HTMLElement>("[data-agent]") ?? []]
      .find(item => item.dataset.agent === selection.agent);
    const target = row ?? detail.current;
    target?.scrollIntoView?.({ block: "nearest" });
    if (document.activeElement === document.body) target?.focus();
  }, [selection.agent, selection.machine, machine?.id]);

  return <div ref={root} className="machines">
    <header>
      <h1>Machines</h1>
      <p className="text-muted">Discovered, paired, connected and authorized are four separate facts.
        A paired machine may connect. Only a working session lets an agent on it take work.</p>
    </header>
    <MachineList current={machine?.id} />
    {machine && <MachineDetail ref={detail} machineId={machine.id} />}
    {unplaced.length > 0 && <section aria-labelledby="sessions-unplaced">
      <h2 id="sessions-unplaced">Working sessions without a listed machine</h2>
      <SessionList agents={unplaced} />
    </section>}
    <section aria-labelledby="clients-waiting">
      <h2 id="clients-waiting">Connected without a working session</h2>
      <p className="text-muted">These clients are connected, but connection is not permission. They have no
        role, tier or work until you grant a working session in Agents. A client leaves this list when its chat closes.</p>
      <ClientList />
    </section>
  </div>;
}

export const sections: FeatureModule["sections"] = { Machines };
