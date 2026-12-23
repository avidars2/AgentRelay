import { useState } from "react";
import { defaultSession, roles, sessionPresets, type Role, type Tier, type WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Facts, Field, Unknown } from "../../components/ui";
import { span, tierText } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import type { FlowOf } from "./actions";
import { capital, position, promotion } from "./model";
import { Expiring, Gone, MessageLine, Outdated } from "./parts";

const tiers: Tier[] = ["A", "B", "C"];
const nameLimit = 40;

// Starts a working session for a connected client. Trust in its machine is a
// separate decision, and tier C needs its own explicit confirmation.
export function GrantFlow({ action, ...flow }: FlowOf<"grant">) {
  const { nameOf } = useWorkspace();
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("builder");
  const [tier, setTier] = useState<Tier>("B");
  const [durationMs, setDurationMs] = useState<typeof sessionPresets[number]>(defaultSession);
  // The exact choice that the operator confirmed for tier C. Any other
  // name, role, position, length or state of the rules needs a new tick.
  const [agreedTo, setAgreedTo] = useState<string>();
  const shown = name.trim() || "This client";
  const pledge = (seen: WorkspaceView) => `I confirm tier C for ${name.trim() || "this agent"} as ` +
    `${position(role, promotion(seen, role, null, null).becomesPrimary)}: ` +
    "it asks only before deploy or destructive work.";
  const choice = (seen: WorkspaceView) => [pledge(seen), durationMs, seen.policyVersion].join("|");
  return <ActionDialog kind="grant" title="Start a working session" confirm="Start working session" {...flow}
    impact={seen => {
      const client = seen.clients.find(item => item.id === action.clientId);
      if (!client) return <Gone what="client" />;
      const { becomesPrimary, demoted, stays } = promotion(seen, role, null, null);
      return <>
        <Facts rows={[
          ["Client", <code>{client.fingerprint}</code>],
          ["Machine", client.machine === null ? <Unknown /> : nameOf(client.machine)]
        ]} />
        <div className="agent-fields">
          <Field label="Name">
            <input value={name} maxLength={nameLimit} required autoComplete="off"
              onChange={event => setName(event.target.value)} /></Field>
          <Field label="Role">
            <select value={role} onChange={event => setRole(event.target.value as Role)}>
              {roles.map(item => <option key={item} value={item}>{capital(item)}</option>)}
            </select></Field>
          <Field label="Permission tier">
            <select value={tier} onChange={event => {
              setTier(event.target.value as Tier);
              // Leaving tier C withdraws the confirmation, also when C is chosen again.
              setAgreedTo(undefined);
            }}>
              {tiers.map(item => <option key={item} value={item}>Tier {item}</option>)}
            </select></Field>
          <Field label="Session length">
            <select value={durationMs}
              onChange={event => setDurationMs(Number(event.target.value) as typeof durationMs)}>
              {sessionPresets.map(item => <option key={item} value={item}>{span(item)}</option>)}
            </select></Field>
        </div>
        <section className="agent-preview" aria-label="What changes">
          <p><strong>{shown} starts as {position(role, becomesPrimary)}.</strong>{" "}
            {becomesPrimary
              ? `No ${role} is primary with an active working session, so it becomes primary at once.` +
                (demoted ? ` ${demoted.name} stops being primary and becomes supporting.` : "")
              : `${stays?.name} stays primary ${role}.`}</p>
          <ul>
            <li>Tier {tier}: {tierText[tier].toLowerCase()}.</li>
            <li>The session ends by itself after {span(durationMs)}. Being connected never extends it.</li>
            {becomesPrimary && <MessageLine seen={seen} role={role} next={null}
              name={shown === "This client" ? "this client" : shown} />}
            <li>No task is assigned and trust in the machine does not change.</li>
          </ul>
          <Expiring seen={seen} primary={stays} instead={shown === "This client" ? "this client" : shown} />
        </section>
        {tier === "C" && <label className="check">
          <input type="checkbox" checked={agreedTo === choice(seen)}
            onChange={event => setAgreedTo(event.target.checked ? choice(seen) : undefined)} />
          {pledge(seen)}</label>}
        <Outdated seen={seen} />
      </>;
    }}
    body={seen => {
      const client = seen.clients.find(item => item.id === action.clientId);
      if (!client || !name.trim() || (tier === "C" && agreedTo !== choice(seen))) return null;
      return {
        kind: "grant", clientId: client.id, name: name.trim(), role, tier, durationMs,
        confirmed: tier === "C", policyVersion: seen.policyVersion
      };
    }} />;
}
