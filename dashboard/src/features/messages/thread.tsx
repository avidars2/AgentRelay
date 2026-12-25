import { Bot, MessageSquare, PencilLine, UserRound, Waypoints } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Address, Delivery, Message, Section } from "../../contracts";
import { AgentChip, Button, Chip, Empty, Unknown } from "../../components/ui";
import { ago, span } from "../../shared/format";
import { plainText } from "../../shared/plain-text";
import { useWorkspace, writeHash, type Selection } from "../../shared/workspace";
import { whyYoursWaits } from "../../shared/own-text";
import { useCompose } from "./compose";
import {
  addressKey, addressLabel, barrier, deliveryText, excerpt, kindText, reach, recipientLabel, roleWait, type Conversation
} from "./model";

// A real link, so it can be copied or opened like any other.
export function SectionLink({ to, selection, children }: {
  to: Section; selection?: Partial<Selection>; children: ReactNode;
}) {
  const { variation, scenario, go } = useWorkspace();
  return <a className="msg-link" href={writeHash(variation, to, scenario)}
    onClick={event => { event.preventDefault(); go(to, selection); }}>{children}</a>;
}

// One row for each recipient. Delivery is never shown as acceptance.
export function DeliveryList({ deliveries, to, ackRequested = false, yours = false, writtenOn, hadWake }: {
  // yours: the operator wrote this text. A limit on wakes does not hold it back.
  deliveries: Delivery[]; to?: Address; ackRequested?: boolean; yours?: boolean;
  // The other computer of his on which he wrote it, and whether it had its wake here.
  writtenOn?: Message["writtenOn"]; hadWake?: Message["hadWake"];
}) {
  const { view, nameOf } = useWorkspace();
  if (!deliveries.length) return <p><Unknown>No result reported for any recipient</Unknown></p>;
  return <ul className="msg-deliveries" aria-label="Result for each recipient">
    {deliveries.map((item, index) => {
      const { label, tone, detail } = deliveryText(item, ackRequested);
      // For a text of an agent: the workspace has had its wakes for this hour, and until when.
      const reader = item.state === "queued" && view.agents.find(agent => agent.id === item.agent);
      const why = reader && (yours ? whyYoursWaits(view, reader, { writtenOn, hadWake })
        : view.waking && view.waking.total.roomAt !== null && reader.reach?.reason);
      return <li key={item.agent + index}>
        <span className="msg-recipient">{to ? recipientLabel(view, to, item, nameOf) : nameOf(item.agent)}</span>
        <Chip tone={tone}>{label}</Chip>
        <span className="msg-detail">{detail ?? <Unknown>No reason reported</Unknown>}{why && ` ${why}`}</span>
      </li>;
    })}
  </ul>;
}

// The view holds only some of the messages, and not always the newest ones. Say how many
// it leaves out.
export function OmittedNotice() {
  const { view } = useWorkspace();
  const count = view.omitted.messages;
  if (!count) return null;
  return <p className="msg-omitted">
    {count} {count === 1 ? "message is" : "messages are"} not shown here.
    {" "}<SectionLink to="History">Read them in History</SectionLink>
  </p>;
}

const icons = { instruction: Bot, message: MessageSquare, coordination: Waypoints, correction: PencilLine };

function MessageItem({ message, jump, reply }: {
  message: Message; jump: (message: Message) => void; reply: (message: Message) => void;
}) {
  const { view, nameOf } = useWorkspace();
  const human = message.sender === "operator";
  const sender = view.agents.find(agent => agent.id === message.sender);
  const elsewhere = message.writtenOn === undefined ? null : nameOf(message.writtenOn);
  const name = !human ? nameOf(message.sender) : elsewhere === null ? "You (operator)" : `You, on ${elsewhere}`;
  const Icon = human ? UserRound : icons[message.kind];
  const original = view.messages.find(item => item.id === message.replyTo);
  const answers = view.messages.filter(item => item.replyTo === message.id);
  const task = view.tasks.find(item => item.id === message.taskId);
  const waits = Number.isFinite(message.at) && message.deliveries.some(item => item.state === "queued");
  return <article id={`message-${message.id}`} tabIndex={-1} className="msg-item" data-kind={message.kind}
    data-human={human || undefined} aria-label={`${kindText(message)} from ${name}`}>
    <header className="msg-head">
      <strong>{name}</strong>
      {sender ? <span className="text-muted">{sender.role}</span>
        : !human && <Unknown>not in this workspace now</Unknown>}
      <span className="msg-kind"><Icon aria-hidden="true" size={14} />{kindText(message)}</span>
      <span className="text-muted">to {addressLabel(message.to, nameOf)}</span>
      {elsewhere !== null && <Chip>Written on your other computer</Chip>}
      {/* An answer to the operator is addressed to that name. */}
      {!human && !(message.to.kind === "agent" && message.to.id === "operator") && <Chip>Between agents</Chip>}
      {/* A time that is not a number must not break the whole section. */}
      {Number.isFinite(message.at)
        ? <time className="msg-time" dateTime={new Date(message.at).toISOString()}>{ago(view, message.at)}</time>
        : <span className="msg-time"><Unknown>Time not reported</Unknown></span>}
    </header>
    {message.replyTo !== null && <p className="msg-quote">
      {original ? <>Answers {original.sender === "operator" ? "you" : nameOf(original.sender)}: “{excerpt(original.text)}”
        {" "}<Button tone="quiet" onClick={() => jump(original)}>Show it</Button></>
        : <Unknown>Answers a message that is not in this view</Unknown>}
    </p>}
    {/* Message text is data. Plain text only: nothing is parsed or linked. */}
    <p className="msg-text">{human && elsewhere === null ? message.text : plainText(message.text)}</p>
    {message.secretConfirmed && <p className="msg-facts msg-warn">It looks like it holds a secret. You confirmed that it should be sent.</p>}
    {(message.taskId !== null || message.ackRequested || waits) && <p className="msg-facts">
      {message.taskId !== null && <span>About {task
        ? <SectionLink to="Tasks" selection={{ task: task.id }}>{task.title}</SectionLink>
        : <Unknown>a task that is not in this view</Unknown>}</span>}
      {message.ackRequested && <span>Acknowledgment requested</span>}
      {waits && <span>Has waited for {span(view.now - message.at)}</span>}
    </p>}
    <DeliveryList deliveries={message.deliveries} to={message.to} ackRequested={message.ackRequested} yours={human} writtenOn={message.writtenOn} hadWake={message.hadWake} />
    <div className="msg-actions">
      <Button tone="quiet" aria-label={`Reply to ${name}`} onClick={() => reply(message)}>Reply</Button>
      {answers.map(answer => <Button key={answer.id} tone="quiet" onClick={() => jump(answer)}>
        Answered by {answer.sender === "operator" ? "you" : nameOf(answer.sender)}</Button>)}
    </div>
  </article>;
}

function AddressFacts({ to }: { to: Address }) {
  const { view } = useWorkspace();
  const { agents } = reach(view, to);
  if (to.kind === "group") {
    return <p className="text-muted">Group of {new Set(to.ids).size}. Every recipient reports its own result.</p>;
  }
  const [agent] = agents;
  const stop = agent && barrier(view, agent);
  if (to.kind === "role") {
    const wait = roleWait(view, to.role);
    return <p className="text-muted">Role address. {wait
      ?? `Reaches only its primary chat, now ${agent!.name}.${stop ? ` ${stop.text}` : ""}`}</p>;
  }
  if (!agent) return <p><Unknown>This agent is not in the workspace now</Unknown></p>;
  return <p className="msg-reach-line"><span className="text-muted">Direct, {agent.role}</span>
    <AgentChip agent={agent} />{stop && <span className="msg-warn">{stop.text}</span>}</p>;
}

// Says when a result in the thread shown changes. Opening a thread says nothing.
function useResultChanges(current: Conversation | null) {
  const { view, nameOf } = useWorkspace();
  const before = useRef(new Map<string, string>());
  const [text, setText] = useState("");
  useEffect(() => {
    const now = new Map<string, string>();
    const changed: string[] = [];
    for (const message of current?.messages ?? []) {
      for (const item of message.deliveries) {
        const key = JSON.stringify([message.id, item.agent]);
        const old = before.current.get(key);
        now.set(key, item.state);
        if (old !== undefined && old !== item.state) {
          changed.push(`${recipientLabel(view, message.to, item, nameOf)}: ${deliveryText(item, message.ackRequested).label}`);
        }
      }
    }
    before.current = now;
    if (changed.length) setText(changed.join(". "));
  }, [current]);
  return text;
}

// Everything sent to one address, oldest first, with every sender named.
export function Thread() {
  const { nameOf } = useWorkspace();
  const { address, shown, current, read, aim, reply } = useCompose();
  const changes = useResultChanges(current);
  // Following a quote replaces the thread. Focus goes to the message shown.
  const wanted = useRef<string | null>(null);
  useEffect(() => {
    if (wanted.current) document.getElementById(`message-${wanted.current}`)?.focus();
    wanted.current = null;
  });
  const jump = (message: Message) => { wanted.current = message.id; read(message); };
  const apart = shown !== null && (!address || addressKey(address) !== addressKey(shown));
  return <section className="msg-thread" aria-label="Thread">
    <header>
      <h2 className="msg-title">{shown ? `To ${addressLabel(shown, nameOf)}` : "No conversation chosen"}</h2>
      {shown && <AddressFacts to={shown} />}
      {/* Reading a thread never re-addresses a started message. This does. */}
      {shown && apart && <Button onClick={() => aim(shown)}>Write to this conversation</Button>}
    </header>
    <OmittedNotice />
    {current
      ? <ol className="msg-items">{current.messages.map(message => <li key={message.id}>
          <MessageItem message={message} jump={jump} reply={reply} /></li>)}</ol>
      : <Empty>{shown ? "Nothing was sent to this address in this view."
          : "Choose a conversation, or choose who to write to."}</Empty>}
    <p className="sr-only" role="status">{changes}</p>
    <p className="msg-private">Only messages sent through this workspace appear here.
      The private chat of an agent is never shown.</p>
  </section>;
}
