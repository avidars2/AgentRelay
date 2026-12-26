// What the agent views say and ask about other computers of the operator.
import { useId, useState } from "react";
import type { Agent, Client, WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Field } from "../../components/ui";
import { clockFrom } from "../../shared/format";
import { ownComputers } from "../../shared/own";
import { useWorkspace } from "../../shared/workspace";
import { count } from "./model";
import { Outdated } from "./parts";
import { wholeNumber } from "./reach";

// Offered once another computer is paired, because no other one is told of such a
// chat, whoever owns it. One that was kept before is always asked about.
export const mayKeep = (view: WorkspaceView, client: Client | undefined) => !!view.own && client?.kind === "client" &&
  (!!client.keptBefore || view.machines.some(machine => !machine.host && machine.trust === "paired"));

export function KeepHere({ seen, client, keep, change }: { seen: WorkspaceView; client: Client; keep: boolean; change: (keep: boolean) => void }) {
  const own = ownComputers(seen).map(machine => machine.name).join(" and ");
  const hint = useId();
  return <div className="agent-wake-fields">
    <label className="check"><input type="checkbox" checked={keep} aria-describedby={hint} onChange={event => change(event.target.checked)} />
      Keep this chat on this computer only</label>
    <p id={hint} className="agent-hint">{keep ? "No other computer is told of this chat, and it cannot write to a chat on another computer."
      : own ? `It becomes an agent on ${own} too, with tier B at most.`
      : "Paired computers see that this chat exists. On one that you mark as your own it becomes an agent too."}{" "}
      This cannot be changed later, only with a new working session.</p>
    {client.keptBefore && <p className={keep ? "agent-hint" : "agent-why"}>{keep
      ? "It is ticked because you kept this chat, or one with its name, on this computer before."
      : "You kept this chat, or one with its name, on this computer before. Without the tick the new working session is not kept."}</p>}
  </div>;
}

const often = (perHour: number | null) => `Your messages from there let stopped chains go on and wake chats past the limits on wake-ups ${perHour === null ? "every time, without a limit" : `up to ${count(perHour, "time")} an hour together`}`;

export function OwnRestarts() {
  const { view, can } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [always, setAlways] = useState(false);
  const { own } = view;
  if (!own) return null;
  const perHour = always ? null : wholeNumber(text);
  const ready = always || (perHour !== null && perHour <= own.mostRestarts);
  return <span className="agent-stack">
    <span>{often(own.restarts)}</span>
    {own.roomAt !== null && <span className="agent-why">That is used up now. The next one can at {clockFrom(own.roomAt)}. Until then your messages from there wait at a limit like any other.</span>}
    <Button tone="quiet" gate={can("own_restarts")} aria-haspopup="dialog" onClick={() => {
      setAlways(own.restarts === null);
      setText(own.restarts === null ? "" : String(own.restarts));
      setOpen(true);
    }}>Change how often</Button>
    <ActionDialog kind="own_restarts" title="Your messages from your other computers" confirm="Save" open={open} onOpenChange={setOpen}
      impact={seen => <>
        <p>Agents that answer each other stop after {seen.chains ? count(seen.chains.limit, "message") : "some messages"} in a row until you take part, and
          chats are not woken any more when the wake-ups of an hour are used up. A message that you write on this page lifts both every
          time. One that you write on another computer of yours does so only this often. A message that does both counts once. Above
          that it still arrives, but it restarts no chain, and at a limit on wake-ups it waits.</p>
        {seen.transferLimit && <p>A message that you write on this page also starts the count of transfers again. One from another computer of yours does so only
          when the limit here had stopped a transfer, and that counts in this number too.</p>}
        <label className="check"><input type="checkbox" checked={always} onChange={event => setAlways(event.target.checked)} />
          No limit</label>
        {always ? <p className="callout" data-tone="warn">Without a limit, whoever takes over your other computer can keep the agents
          here running in a loop and wake your chats without end, whatever the limits on wake-ups say. Each wake-up costs turns of your
          subscription. Then only a pause, turning waking off, removing the mark, or Freeze stop that.</p>
          : <Field label="Most times in one hour" hint={`From 1 to ${own.mostRestarts}. A new workspace starts with 15.`}>
            <input inputMode="numeric" value={text} maxLength={4} required autoComplete="off"
              onChange={event => setText(event.target.value)} /></Field>}
        <Outdated seen={seen} />
      </>}
      body={seen => ready && seen.own?.restarts !== perHour ? { kind: "own_restarts", perHour, policyVersion: seen.policyVersion } : null} />
  </span>;
}

// What home says about a session that comes from there.
export function HomeSession({ agent, place }: { agent: Agent; place: string }) {
  const { home } = agent;
  if (!home) return null;
  return <span className="agent-stack">
    <span>It comes from {place}. Its role and its end are decided there.</span>
    <span>It has tier {home.tier} there{home.tier === "C" && agent.tier !== "C" && ". For tier C here you confirm it here too"}.</span>
    {home.paused && <span className="agent-why">Paused on {place}, so it reads nothing until you resume it there.</span>}
  </span>;
}
