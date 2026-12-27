import { useState } from "react";
import { capability, defaultSession, readsAsOperator, type Agent, type Capability, type Client, type SessionLength, type WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Facts, Unknown } from "../../components/ui";
import { useFollowUps, type After, type FollowUp } from "../../shared/follow-up";
import { elsewhere } from "../../shared/elsewhere";
import { span, tierText } from "../../shared/format";
import { noEndBar, noEndPledge, noEndText } from "../../shared/no-end";
import { operatorName } from "../../shared/own";
import { asWritten } from "../../shared/plain-text";
import { useWorkspace } from "../../shared/workspace";
import { approvalsEnd } from "../approvals/parts";
import { EndedWork } from "../machines/sessions";
import { useAgentActions, type FlowOf } from "./actions";
import { ClaimFacts } from "./chats";
import { count, findAgent, position, startPosition, stillDirects } from "./model";
import { Gone, LengthField, Outdated } from "./parts";
import { waitingCount } from "./reach";
import { isAway, namesakes, returning, returnMs } from "./returning";

const clientOf = (view: WorkspaceView, id: string) => view.clients.find(item => item.id === id);
// The setting that the old chat had, within what the service takes now.
function wakeOf(view: WorkspaceView, old: Agent) {
  if (!view.waking || !capability(view, "wake").available) return undefined;
  const { enabled, perHour } = old.wake ?? { enabled: true, perHour: view.waking.perHour };
  return { enabled, perHour: Math.min(perHour, view.waking.mostPerHour) };
}
// It takes the primary position of the old agent, if starting does not do so already.
const takesOver = (view: WorkspaceView, old: Agent) =>
  old.primary && !startPosition(view, old.role).becomesPrimary;

// Next to a waiting client: what the page can do with the name that it says.
export function ReturnOffer({ client }: { client: Client }) {
  const { view } = useWorkspace();
  const found = returning(view, client);
  if (!found) return null;
  if (found.is === "taken") return <p className="agent-why agent-return">It says the name of {found.agent.name}, whose chat is still
    connected. Two chats say one name, and only one of them has that working session. Nothing is offered here.</p>;
  if (found.is === "several") return <p className="agent-return">It says the name of {count(found.agents.length, "agent")} whose
    chats are not connected now. This page cannot tell which one you mean. Start a working session with the form.</p>;
  const { name, awaySince } = found.agent;
  return <p className="agent-return">It says the name of <strong>{name}</strong>, whose chat is not connected now. It is another
    conversation, so it has no working session yet.{found.is === "early" && ` The chat of ${name} may come back by itself. When it has been ` +
      `away for six minutes${awaySince === undefined ? "" : `, about ${span(Math.max(60_000, awaySince + returnMs - view.now))} from now`}, ` +
      "this page offers to give its working session to this chat."}</p>;
}
export function ReturnButton({ client, gate }: { client: Client; gate: Capability }) {
  const { view } = useWorkspace();
  const { start } = useAgentActions();
  const found = returning(view, client);
  return found?.is === "offer" ? <Button gate={gate} told="group" aria-haspopup="dialog"
    aria-label={`Give it the working session of ${found.agent.name}, client ${client.fingerprint}`}
    onClick={() => start({ kind: "return", clientId: client.id, agentId: found.agent.id })}>
    Give it the working session of {found.agent.name}</Button> : null;
}

// Everything after the start, each as the action that it is elsewhere on this page.
// The old chat can come back at any moment. Then it keeps what it has.
function steps(old: Agent, client: Client, seen: WorkspaceView, revoke: boolean): FollowUp[] {
  const place = `primary ${old.role}`;
  const fresh = (view: WorkspaceView) => view.agents.find(agent => agent.id !== old.id && agent.fingerprint === client.fingerprint);
  const two = `Now two agents have the name ${old.name}. You can revoke one of them in Machines.`;
  const hidden = "This page does not show its working session yet.";
  return [
    ...old.session?.paused ? [{
      undone: `The new working session of ${old.name} was not paused.`,
      unsure: `No answer about the pause of ${old.name}. It may be paused. Check it in Agents.`,
      body: (view: WorkspaceView) => {
        const agent = fresh(view);
        return agent ? { kind: "pause" as const, agentId: agent.id, paused: true, policyVersion: view.policyVersion } : hidden;
      }
    }] : [],
    ...takesOver(seen, old) ? [{
      undone: `The new chat did not become ${place}.`,
      unsure: `No answer about the place of ${place}. The new chat may have it. Check it in Agents.`,
      body: (view: WorkspaceView) => {
        const agent = fresh(view);
        if (agent?.primary) return null;
        const holder = findAgent(view, old.id);
        return !agent ? hidden : !holder?.primary ? `The old ${old.name} does not hold that place any more.`
          : !isAway(holder) ? `The old chat is connected again and keeps that place. ${two}`
          : { kind: "role" as const, agentId: agent.id, role: old.role, primary: true, policyVersion: view.policyVersion };
      }
    }] : [],
    ...revoke ? [{
      undone: `The old ${old.name} was not revoked.`,
      unsure: `No answer about revoking the old ${old.name}. Check it in Machines.`,
      body: (view: WorkspaceView) => {
        const agent = findAgent(view, old.id);
        return !agent?.session ? null : !isAway(agent) ? `Its chat is connected again. ${two}`
          : agent.primary ? `It is ${position(agent.role, true)} now, and nobody would hold that place.`
          : { kind: "revoke" as const, agentId: old.id, policyVersion: view.policyVersion };
      }
    }] : []
  ];
}

// A shortcut for the form, with what the old agent had. It is a normal start of a
// session for a new key. Nothing moves from the old agent to it.
export function ReturnFlow({ action, ...flow }: FlowOf<"return">) {
  const { view } = useWorkspace();
  const follow = useFollowUps();
  const [durationMs, setDurationMs] = useState<SessionLength>(defaultSession);
  const [revoke, setRevoke] = useState(true);
  // Both hold for exactly what was shown when the operator ticked them.
  const [compared, setCompared] = useState<string>();
  const [agreedTo, setAgreedTo] = useState<string>();
  const [endless, setEndless] = useState<string>();
  const name = findAgent(view, action.agentId)?.name ?? "this agent";
  // Read from the newest view: the old chat can come back while this is open.
  const now = returning(view, clientOf(view, action.clientId));
  const still = now?.is === "offer" && now.agent.id === action.agentId;
  const pledge = (seen: WorkspaceView, old: Agent) => `I confirm tier C for ${old.name} as ` +
    `${position(old.role, startPosition(seen, old.role).becomesPrimary || takesOver(seen, old))}: ` +
    "it asks only before upload, spend, deploy or destructive work.";
  const choice = (seen: WorkspaceView, old: Agent) => [pledge(seen, old), durationMs, seen.policyVersion].join("|");
  const after: After = {
    pending: "If you close this, the rest is still done.",
    lost: `Nothing after the start was done: the old ${name} was not revoked${findAgent(view, action.agentId)?.primary
      ? ", and its position did not move" : ""}. Look in Agents whether the working session has started.`,
    async run(seen, version) {
      const old = findAgent(seen, action.agentId), client = clientOf(seen, action.clientId);
      return old && client ? follow(steps(old, client, seen, revoke), version, { stop: true }) : [];
    }
  };
  return <ActionDialog kind="grant" title={`Give it the working session of ${name}`} confirm="Start working session" after={after} {...flow}
    impact={(seen, acted) => {
      const client = clientOf(seen, action.clientId), old = findAgent(seen, action.agentId);
      if (!client || !old) return <Gone what={client ? "agent" : "client"} />;
      const wake = wakeOf(seen, old);
      const { becomesPrimary, demoted } = startPosition(seen, old.role);
      const primary = becomesPrimary || takesOver(seen, old);
      const texts = waitingCount(seen, old);
      const others = namesakes(view, client);
      // Another window or a terminal was faster.
      const started = view.agents.find(agent => agent.session && agent.fingerprint === client.fingerprint);
      return <>
        <Facts rows={[
          ["This chat", <code>{client.fingerprint}</code>],
          [`The old ${old.name}`, <span className="agent-stack">{old.fingerprint ? <code>{old.fingerprint}</code> : <Unknown />}
            {old.awaySince !== undefined && <span>Not connected for {span(view.now - old.awaySince)}</span>}</span>],
          ["Claims", <ClaimFacts claims={client.claims} />]
        ]} />
        <p><strong>The two fingerprints differ, and that is right.</strong> The key of a chat belongs to its name and its conversation. This
          is another conversation, so it has a new key. Any chat can say this name, so only the fingerprint tells you which chat
          this is.</p>
        {readsAsOperator(asWritten(old).name) && <p className="callout" data-tone="warn">{operatorName} Close this and start a working session with the form.</p>}
        {others.length > 0 && <p className="callout" data-tone="warn">{count(others.length, "other chat")}{" "}
          {others.length === 1 ? "waits and says" : "wait and say"} the same name. Compare the fingerprint with care.</p>}
        {!still && !acted && <p className="callout" data-tone="warn" role="status"><strong>This changed after you opened it.</strong>{" "}
          {started ? `A working session was already started for this chat elsewhere, as ${started.name}.`
            : now?.is === "taken" ? `The chat of ${now.agent.name} is connected again, so two chats say one name.`
            : now?.is === "early" ? `The old chat of ${now.agent.name} was connected again in between.`
            : `This chat or the old ${old.name} is not there any more, or another agent has that name.`} Close this and look again.</p>}
        <label className="check"><input type="checkbox" checked={compared === client.fingerprint}
          onChange={event => setCompared(event.target.checked ? client.fingerprint : undefined)} />
          <span>The chat shows the fingerprint <code>{client.fingerprint}</code>.</span></label>
        <p className="callout" data-tone="warn">The old chat may come back by itself, for example after the computer slept, and if you
          revoke it, it then needs a new working session.</p>
        <label className="check"><input type="checkbox" checked={revoke} onChange={event => setRevoke(event.target.checked)} />
          <span>Revoke the old {old.name} in the same step. The old chat cannot come back as that agent.</span></label>
        <ul className="agent-plain" aria-label={`What happens to the old ${old.name}`}>{revoke
          ? <><EndedWork seen={seen} agents={[{ ...old, primary: false }]} />
            {texts > 0 && <li>Messages that wait for it fail.</li>}</>
          : <li>There are then two agents with the name {old.name}. If the old conversation opens and joins again, it is the old one again.{old.session?.expires === null &&
            ` The old ${old.name} has no end, so it stays until you revoke it.`}</li>}</ul>
        <LengthField length={durationMs} bar={noEndBar(seen, client)} change={next => { setDurationMs(next); setEndless(undefined); }} />
        {seen.noEnd && noEndBar(seen, client) && <p className="text-muted">{noEndBar(seen, client)}</p>}
        <section className="agent-preview" aria-label="What changes">
          <p><strong>This chat starts a new working session as {old.name}, {position(old.role, primary)}, tier {old.tier}.</strong></p>
          <ul>
            <li>Tier {old.tier}: {tierText[old.tier].toLowerCase()}.</li>
            {takesOver(seen, old) && <li>The old {old.name} is {position(old.role, true)} now. The new one takes that position from it. {!revoke && stillDirects(seen, old, old.role)}</li>}
            {becomesPrimary && !old.primary && <li>The old {old.name} was {position(old.role, false)}. No {old.role} is primary with
              an active working session, so the new one becomes primary.{demoted && ` ${demoted.name} becomes supporting.`}</li>}
            {wake && <li>{wake.enabled ? `It may be woken up to ${count(wake.perHour, "time")} an hour.` : "It is not woken, as the old one was not."}</li>}
            {(old.keptHere || client.keptBefore) && <li>You keep the old {old.name} on this computer only, and the new one as well. No other computer is told of it.</li>}
            {old.session?.paused && <li>The old {old.name} is paused, so the new one is paused as soon as it has started.</li>}
            <li>{durationMs === null ? noEndText(elsewhere(seen, client)) : `The working session ends by itself after ${span(durationMs)}.`}{" "}
              {old.session?.expires !== null ? "How long the old one was is not known."
                : durationMs !== null && `The old ${old.name} had no end. This one has one unless you choose No end.`}</li>
            <li>Nothing moves to the new chat. Tasks stay with the old {old.name}.{texts > 0 &&
              ` ${count(texts, "message")} that ${texts === 1 ? "waits" : "wait"} for it ${texts === 1 ? "does" : "do"} not go to the new one.`}</li>
            <li>{approvalsEnd}</li>
          </ul>
        </section>
        {old.tier === "C" && <label className="check">
          <input type="checkbox" checked={agreedTo === choice(seen, old)}
            onChange={event => setAgreedTo(event.target.checked ? choice(seen, old) : undefined)} />
          {pledge(seen, old)}</label>}
        {old.tier === "C" && durationMs === null && <label className="check">
          <input type="checkbox" checked={endless === choice(seen, old)}
            onChange={event => setEndless(event.target.checked ? choice(seen, old) : undefined)} />
          {noEndPledge(old.name)}</label>}
        {!acted && <Outdated seen={seen} />}
      </>;
    }}
    body={seen => {
      const client = clientOf(seen, action.clientId), old = findAgent(seen, action.agentId);
      if (!client || !old || readsAsOperator(asWritten(old).name) || !still || compared !== client.fingerprint) return null;
      if (old.tier === "C" && agreedTo !== choice(seen, old)) return null;
      const both = old.tier === "C" && durationMs === null;
      if ((durationMs === null && noEndBar(seen, client)) || (both && endless !== choice(seen, old))) return null;
      const wake = wakeOf(seen, old);
      return { kind: "grant", clientId: client.id, name: asWritten(old).name, role: old.role, tier: old.tier, durationMs,
        confirmed: old.tier === "C", ...both && { noEndConfirmed: true as const }, ...wake && { wake }, ...(old.keptHere || client.keptBefore) && { keepHere: true }, policyVersion: seen.policyVersion };
    }} />;
}
