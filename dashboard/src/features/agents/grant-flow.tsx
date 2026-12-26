import { useState, type ReactNode } from "react";
import { capability, defaultSession, readsAsOperator, roles, type Role, type SessionLength, type Tier, type WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Facts, Field, Unknown } from "../../components/ui";
import { aboutTasks, elsewhere, noTasks, onlySupporting, roleTexts, startsAs, unsure } from "../../shared/elsewhere";
import { span, tierText } from "../../shared/format";
import { noEndBar, noEndPledge, noEndText } from "../../shared/no-end";
import { onOwn, operatorName } from "../../shared/own";
import { plainText } from "../../shared/plain-text";
import { useWorkspace } from "../../shared/workspace";
import { approvalsEnd } from "../approvals/parts";
import type { FlowOf } from "./actions";
import { ClaimFacts, Elsewhere, settingOf, WakeFields, type WakeDraft } from "./chats";
import { LimitsOffer, useLimits } from "./limits-offer";
import { capital, position, startPosition } from "./model";
import { KeepHere, mayKeep } from "./own";
import { Expiring, Gone, LengthField, MessageLine, Outdated } from "./parts";

const tiers: Tier[] = ["A", "B", "C"];
const nameLimit = 40;

// Starts a working session for a connected client. Trust in its machine is a
// separate decision, and tier C needs its own explicit confirmation.
export function GrantFlow({ action, ...flow }: FlowOf<"grant">) {
  const { view, nameOf } = useWorkspace();
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("builder");
  const [tier, setTier] = useState<Tier>("B");
  const [durationMs, setDurationMs] = useState<SessionLength>(defaultSession);
  // Only for a chat that joined, and only while the service can wake chats.
  // Read from the view that the dialog shows. A choice that the service cannot
  // take any more goes along and is refused, never dropped.
  // Its own computer alone wakes a chat of another one.
  const waiting = (from: WorkspaceView) => from.clients.find(item => item.id === action.clientId);
  const placeOf = (from: WorkspaceView) => {
    const client = waiting(from);
    return client ? elsewhere(from, client) : null;
  };
  const wakes = (from: WorkspaceView) => !!from.waking && capability(from, "wake").available &&
    !!waiting(from)?.claims && placeOf(from) === null && !unsure(from, waiting(from)!);
  // A chat of this computer that no other one is told of.
  const [keepHere, setKeepHere] = useState(!!waiting(view)?.keptBefore);
  const keeps = (from: WorkspaceView) => mayKeep(from, waiting(from));
  const cameLater = (seen: WorkspaceView) => wakes(view) && !wakes(seen);
  const [draft, setDraft] = useState<WakeDraft>({ enabled: true, perHour: String(view.waking?.perHour ?? "") });
  const [others, setOthers] = useState<Role[]>([]);
  const after = useLimits(role, others);
  // The exact choice that the operator confirmed for tier C. Any other
  // name, role, position, length or state of the rules needs a new tick.
  const [agreedTo, setAgreedTo] = useState<string>();
  // The same for tier C without an end, which the first tick does not say.
  const [endless, setEndless] = useState<string>();
  // The name as the dialog shows it. It is sent as it was typed.
  const typed = plainText(name.trim());
  const shown = typed || "This client";
  const pledge = (seen: WorkspaceView) => `I confirm tier C for ${typed || "this agent"} as ` +
    `${position(role, startPosition(seen, role, placeOf(seen) !== null).becomesPrimary)}: ` +
    "it asks only before upload, spend, deploy or destructive work.";
  const choice = (seen: WorkspaceView) => [pledge(seen), name.trim(), durationMs, seen.policyVersion].join("|");
  return <ActionDialog kind="grant" title="Start a working session" confirm="Start working session" after={after} {...flow}
    impact={(seen, acted) => {
      const client = waiting(seen);
      if (!client) return <Gone what="client" />;
      const place = placeOf(seen);
      const mine = onOwn(seen, client);
      const { becomesPrimary, demoted, stays } = startPosition(seen, role, place !== null);
      return <>
        <Facts rows={[
          ["Client", <code>{client.fingerprint}</code>],
          ["Machine", place !== null ? <Elsewhere place={place} mine={mine} /> : client.machine === null ? <Unknown /> : nameOf(client.machine)],
          ...client.claims !== undefined ? [["Claims", <ClaimFacts claims={client.claims} from={place} />] as [string, ReactNode]] : []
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
              setEndless(undefined);
            }}>
              {tiers.map(item => <option key={item} value={item}>Tier {item}</option>)}
            </select></Field>
          <LengthField length={durationMs} bar={noEndBar(seen, client)} change={next => { setDurationMs(next); setEndless(undefined); }} />
        </div>
        {seen.noEnd && noEndBar(seen, client) && <p className="text-muted">{noEndBar(seen, client)}</p>}
        {readsAsOperator(name) && <p className="callout" data-tone="warn" role="status">{operatorName}</p>}
        {wakes(seen) && <WakeFields draft={draft} change={setDraft} most={seen.waking?.mostPerHour ?? null} claims={client.claims} total={seen.waking?.total.perHour ?? null} />}
        {keeps(seen) && <KeepHere seen={seen} client={client} keep={keepHere} change={setKeepHere} />}
        {cameLater(seen) && <p className="callout" data-tone="warn" role="status">This client can be woken now, and you have not
          chosen whether it may be. Close this and open it again.</p>}
        {(client.kind || client.claims) && <LimitsOffer seen={seen} others={others} change={setOthers}
          self={{ name: typed || "this chat", role, tier, place, mine }} />}
        <section className="agent-preview" aria-label="What changes">
          <p><strong>{shown} starts as {position(role, becomesPrimary)}.</strong>{" "}
            {becomesPrimary
              ? `No ${role} is primary with an active working session, so it becomes primary at once.` +
                (demoted ? ` ${demoted.name} stops being primary and becomes supporting.` : "")
              : stays ? `${stays.name} stays primary ${role}.` : `No ${role} is primary, and this does not change that.`}
            {place !== null && onlySupporting[role] && ` ${startsAs(seen, client, role)}`}</p>
          <ul>
            <li>Tier {tier}: {tierText[tier].toLowerCase()}.</li>
            <li>{durationMs === null ? noEndText(place) : `The working session ends by itself after ${span(durationMs)}. Being connected never extends it.`}</li>
            {becomesPrimary && <MessageLine seen={seen} role={role} next={null}
              name={shown === "This client" ? "this client" : shown} />}
            {client.pausedBefore && <li>You had paused this chat before. The pause ends with this start.</li>}
            <li>No task is assigned and trust in the machine does not change.</li>
            <li>{approvalsEnd}</li>
            {place !== null && mine && <>
              <li><strong>{place} is your own computer.</strong> A chat with a working session there is an agent here by itself. Start one
                here only if you want this chat here with a working session of its own, for example after you revoked it.</li>
              <li>You can write to it from this page. A role communication limit on either computer is enough for a message between agents.</li>
              <li>{aboutTasks(seen, client)}</li>
              {becomesPrimary && <li>{roleTexts(role, place, true)}</li>}
              <li>Only {place} can wake it, so there is nothing to choose here.</li>
            </>}
            {place !== null && !mine && <>
              <li><strong>Messages need a yes on both computers.</strong> Approvals here needs a role communication limit from the
                role of the writer to the role of the reader with tier B or C. The operator of {place} must also start a working session
                there for your own chat, and set the limits there.</li>
              <li>{noTasks}</li>
              <li>{becomesPrimary ? roleTexts(role, place) : "You cannot write to it yourself."} Its own operator does.</li>
              <li>Only {place} can wake it, so there is nothing to choose here.</li>
            </>}
            {client.claims && place === null && <li>It may write to another agent only where Approvals has a role communication limit from its role to the
              other role with tier B or C. Without one no message goes, and an answer needs one of its own.</li>}
          </ul>
          <Expiring seen={seen} primary={place !== null && onlySupporting[role] ? null : stays} instead={shown === "This client" ? "this client" : shown} />
        </section>
        {tier === "C" && <label className="check">
          <input type="checkbox" checked={agreedTo === choice(seen)}
            onChange={event => setAgreedTo(event.target.checked ? choice(seen) : undefined)} />
          {pledge(seen)}</label>}
        {tier === "C" && durationMs === null && <label className="check">
          <input type="checkbox" checked={endless === choice(seen)}
            onChange={event => setEndless(event.target.checked ? choice(seen) : undefined)} />
          {noEndPledge(typed || "this agent")}</label>}
        {/* The limits that this dialog adds after the start change the rules too. */}
        {!acted && <Outdated seen={seen} />}
      </>;
    }}
    body={seen => {
      const client = waiting(seen);
      if (!client || !name.trim() || readsAsOperator(name) || (tier === "C" && agreedTo !== choice(seen))) return null;
      const both = tier === "C" && durationMs === null;
      if ((durationMs === null && noEndBar(seen, client)) || (both && endless !== choice(seen))) return null;
      const wake = wakes(seen) ? settingOf(draft, seen.waking!.perHour) : undefined;
      if (wake === null || cameLater(seen)) return null;
      return {
        kind: "grant", clientId: client.id, name: name.trim(), role, tier, durationMs,
        confirmed: tier === "C", ...both && { noEndConfirmed: true as const }, ...wake && { wake }, ...(keepHere || client.keptBefore) && { keepHere }, policyVersion: seen.policyVersion
      };
    }} />;
}
