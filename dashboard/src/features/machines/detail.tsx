import { useId, type ReactNode, type Ref } from "react";
import { Chip, Empty, Facts, Unknown } from "../../components/ui";
import { identityOpen } from "../../shared/attention";
import { ago } from "../../shared/format";
import { ownStatus } from "../../shared/own";
import { useWorkspace } from "../../shared/workspace";
import { DeviceActions, Fingerprints, Shown } from "./device";
import { Platform } from "./list";
import { OwnComputer } from "./own";
import { ReceiveFiles } from "./receiving";
import { SessionList } from "./sessions";
import { agentsOn, authorization, connection, discovery, identityCase, trust, trustStop, type Status } from "./status";

const state = ({ label, tone, detail }: Status) =>
  <><Chip tone={tone}>{label}</Chip> <span className="text-muted">{detail}</span></>;

// Everything about one machine: the four facts, its identity, the device
// actions and the working session of every agent on it.
export function MachineDetail({ machineId, ref }: { machineId: string; ref?: Ref<HTMLElement> }) {
  const { view } = useWorkspace();
  const heading = useId();
  const machine = view.machines.find(item => item.id === machineId);
  if (!machine) return <Empty>That machine is not in this workspace any more.</Empty>;
  const own = ownStatus(machine);
  const waiting = view.clients.filter(client => client.machine === machine.id).length;
  return <section ref={ref} tabIndex={-1} className="machine-detail" aria-labelledby={heading}>
    <header className="machine-head"><h2 id={heading}>{machine.name}</h2><Platform machine={machine} /></header>
    {identityOpen(machine) && <div className="callout" data-tone="warn">
      {identityCase(machine) === "again"
        ? <><strong>The approval of {machine.name} needs to be given again.</strong> This computer could not confirm
            the approval that it stored, and no other key was reported. {machine.name} cannot connect until you compare its
            fingerprint and approve it. {machine.presentedFingerprint ? "It shows the same fingerprint that you trusted."
              : "It has not shown a key yet."}</>
        : identityCase(machine) === "returned"
        ? <><strong>Another key was shown for {machine.name}.</strong> It was refused. Now {machine.name} shows the
            fingerprint that you trusted, but this computer could not confirm the approval that it stored. Keep the
            current identity to end this warning, then compare the fingerprint and approve it again. The other key can be accepted only while it is shown.</>
        : identityCase(machine) === "different"
        ? <><strong>The identity of {machine.name} changed.</strong> It presents a different fingerprint than the
            one you trusted. Compare both, then accept the new one or remove trust.</>
        : machine.trust === "changed"
        ? <><strong>The identity of {machine.name} changed.</strong> It presents a different fingerprint than the
            one you trusted. Compare both, then keep the current identity or accept the new one.</>
        : <><strong>Another key was shown for {machine.name}.</strong> It is not the one you trusted, so it was
            refused. The approved connection and its working sessions go on. Compare both, then keep the current
            identity or accept the new one.</>}
      <Shown machine={machine} />
      <Fingerprints machine={machine} />
    </div>}
    <Facts rows={[
      ["Discovery", state(discovery(machine))],
      ["Trust", state(trust(machine))],
      ["Connection", state(connection(machine))],
      ...own ? [["Your own computer", state(own)] as [string, ReactNode]] : [],
      ["Working sessions", state(authorization(view, machine))],
      ["Route", machine.route ?? <Unknown />],
      ["Last contact", machine.lastContact === null ? <Unknown /> : ago(view, machine.lastContact)],
      ["Fingerprint", <>
        {machine.fingerprint && <><code>{machine.fingerprint}</code> {machine.host ? "is its own." : "stored when you trusted it."} </>}
        {machine.identityWarning && <><code>{machine.identityWarning.fingerprint}</code> is the other key that was shown. </>}
        {machine.presentedFingerprint && machine.presentedFingerprint !== machine.identityWarning?.fingerprint
          && <><code>{machine.presentedFingerprint}</code> presented now. </>}
        {!machine.fingerprint && !machine.presentedFingerprint && !machine.identityWarning && <Unknown />}
        {machine.host && !machine.fingerprint && trustStop(view) !== null && " The reason is below."}
      </>]
    ]} />
    <DeviceActions machine={machine} />
    <OwnComputer machine={machine} />
    <ReceiveFiles machine={machine} />
    <h3>Working sessions on {machine.name}</h3>
    <SessionList agents={agentsOn(view, machine.id)} />
    {waiting > 0 && <p className="text-muted">{waiting === 1 ? "1 client here is" : `${waiting} clients here are`}
      {" "}connected without a working session.</p>}
  </section>;
}
