import { useId, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { Agent, Capability, TaskView, Tier } from "../contracts";
import { agentStatus, taskStatus, tierText, type Tone } from "../shared/format";
import { isAtMachine } from "../shared/from-afar";

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> & {
  tone?: "plain" | "primary" | "danger" | "quiet";
  // Unavailable controls stay focusable and explain themselves.
  gate?: Capability | undefined;
  // The whole reason stands beside the group already. row: here a short one as well. words: it
  // stands nowhere else, so it is shown here whatever it is.
  told?: "group" | "row" | "words" | undefined;
};
export function Button({ tone = "plain", gate, told, className = "", onClick, children, ...rest }: ButtonProps) {
  const id = useId();
  const blocked = gate && !gate.available;
  // Greyed out on purpose, and a touch screen shows no title.
  const said = told === "words" || (isAtMachine(gate) && !told);
  return <>
    <button type="button" {...rest} className={`btn btn-${tone} ${className}`}
      aria-disabled={blocked || undefined} aria-describedby={blocked ? id : rest["aria-describedby"]}
      title={blocked ? gate.reason : rest.title}
      onClick={event => { if (blocked) event.preventDefault(); else onClick?.(event); }}>
      {children}
    </button>
    {blocked && <span id={id} className={said ? "btn-why" : "sr-only"}>{gate.reason}</span>}
    {told === "row" && isAtMachine(gate) && <span aria-hidden="true" className="btn-why">Only at the machine</span>}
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
