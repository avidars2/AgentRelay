import { useId, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { Agent, Capability, TaskView, Tier } from "../contracts";
import { agentStatus, taskStatus, tierText, type Tone } from "../shared/format";
import { shortPath } from "../shared/transfer";

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> & {
  tone?: "plain" | "primary" | "danger" | "quiet";
  // Unavailable controls stay focusable and explain themselves.
  gate?: Capability;
};
export function Button({ tone = "plain", gate, className = "", onClick, children, ...rest }: ButtonProps) {
  const id = useId();
  const blocked = gate && !gate.available;
  return <>
    <button type="button" {...rest} className={`btn btn-${tone} ${className}`}
      aria-disabled={blocked || undefined} aria-describedby={blocked ? id : rest["aria-describedby"]}
      title={blocked ? gate.reason : rest.title}
      onClick={event => { if (blocked) event.preventDefault(); else onClick?.(event); }}>
      {children}
    </button>
    {blocked && <span id={id} className="sr-only">{gate.reason}</span>}
  </>;
}

export function Chip({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className="chip" data-tone={tone}>{children}</span>;
}
export const TaskChip = ({ task }: { task: TaskView }) => {
  const { label, tone } = taskStatus(task);
  return <Chip tone={tone}>{label}</Chip>;
};
export const AgentChip = ({ agent }: { agent: Agent }) => {
  const { label, tone } = agentStatus(agent);
  return <Chip tone={tone}>{label}</Chip>;
};
export const TierBadge = ({ tier }: { tier: Tier }) =>
  <span className="tier" title={tierText[tier]}>Tier {tier}</span>;

// The name of a file or folder that a chat chose. It can read like a sentence of ours, with
// quotation marks and all, so it never stands in one. It gets a line and a look of its own.
export const GivenName = ({ name }: { name: string }) =>
  <span className="given"><bdi>{shortPath(name, 90)}</bdi></span>;
// The whole of a path, with each of its spaces.
export const Path = ({ children }: { children: string }) => <bdi className="path">{children}</bdi>;

export function Progress({ value, label }: { value: number | null; label: string }) {
  if (value === null) return <span className="text-muted">Progress not reported</span>;
  return <span className="progress"><progress max={100} value={value} aria-label={label} />
    <span className="tabular-nums">{value}%</span></span>;
}

export function Field({ label, hint, children }: {
  label: string; hint?: string; children: ReactNode;
}) {
  return <label className="field"><span>{label}</span>{children}
    {hint && <small className="text-muted">{hint}</small>}</label>;
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="facts">{rows.map(([name, value]) =>
    <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

export const Empty = ({ children }: { children: ReactNode }) =>
  <p className="empty">{children}</p>;
export const Unknown = ({ children = "Not reported" }: { children?: ReactNode }) =>
  <span className="text-unknown">{children}</span>;
