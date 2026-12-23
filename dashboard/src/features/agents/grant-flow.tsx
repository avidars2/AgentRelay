import { useState } from "react";
import { defaultSession, roles, sessionPresets, type Role, type Tier } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Facts, Field, Unknown } from "../../components/ui";
import { span, tierText } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import type { FlowOf } from "./actions";
import { capital, position, promotion } from "./model";
import { Gone, Outdated } from "./parts";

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
  const shown = name.trim() || "This client";
  return <ActionDialog kind="grant" title="Start a working session" confirm="Start working session" {...flow}
    acknowledge={tier === "C"
      ? `I confirm tier C for ${name.trim() || "this agent"}: it asks only before deploy or destructive work.`
      : undefined}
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
            <select value={tier} onChange={event => setTier(event.target.value as Tier)}>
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
            <li>No task is assigned and trust in the machine does not change.</li>
          </ul>
        </section>
        <Outdated seen={seen} />
      </>;
    }}
    body={(seen, { confirmed }) => {
      const client = seen.clients.find(item => item.id === action.clientId);
      return !client || !name.trim() ? null : {
        kind: "grant", clientId: client.id, name: name.trim(), role, tier, durationMs,
        confirmed: tier === "C" && confirmed, policyVersion: seen.policyVersion
      };
    }} />;
}
