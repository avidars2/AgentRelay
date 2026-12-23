import type { Address, Message } from "../../contracts";
import { Chip, Empty } from "../../components/ui";
import { ago } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { useCompose } from "./compose";
import { addressLabel, attention, attentionText, countDeliveries, excerpt, type Conversation } from "./model";

const groups: [Address["kind"], string][] = [
  ["agent", "Direct to one agent"], ["role", "To a role"], ["group", "To a group"]
];

function Row({ item, chosen, read }: { item: Conversation; chosen: boolean; read: (message: Message) => void }) {
  const { view, nameOf } = useWorkspace();
  const { latest, messages } = item;
  return <button type="button" className="msg-row" aria-current={chosen ? "true" : undefined}
    onClick={() => read(latest)}>
    <span className="msg-row-top">
      <strong>{addressLabel(item.to, nameOf)}</strong>
      <span className="text-muted">{ago(view, latest.at)}</span>
    </span>
    <span className="msg-row-last">{latest.sender === "operator" ? "You" : nameOf(latest.sender)}:
      {" "}{excerpt(latest.text)}</span>
    <span className="msg-row-state">
      <span className="text-muted">{messages.length} {messages.length === 1 ? "message" : "messages"}</span>
      {attention.map(state => {
        const count = countDeliveries(messages, state);
        const [label, tone] = attentionText[state];
        return count > 0 && <Chip key={state} tone={tone}>{count} {label}</Chip>;
      })}
    </span>
  </button>;
}

// Every address that got a message in this view, newest first.
export function ConversationList() {
  const { all, current, read } = useCompose();
  return <nav className="msg-list" aria-label="Conversations">
    <h2 className="msg-title">Conversations</h2>
    {!all.length && <Empty>No messages in this view.</Empty>}
    {groups.map(([kind, title]) => {
      const rows = all.filter(item => item.to.kind === kind);
      return rows.length > 0 && <section key={kind} aria-label={title}>
        <h3 className="msg-group">{title}</h3>
        <ul>{rows.map(item => <li key={item.key}><Row item={item} chosen={item === current} read={read} /></li>)}</ul>
      </section>;
    })}
  </nav>;
}
