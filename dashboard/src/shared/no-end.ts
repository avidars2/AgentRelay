import { defaultSession, sessionPresets, type Agent, type Client, type SessionLength, type WorkspaceView } from "../contracts";

export const onlyOwn = "No end is only for chats on this computer and on computers marked as your own on both sides.";
// Why this chat cannot have a working session without an end, or null when it can. The
// service decides by its own facts, in src/dashboard/sessions/no-end.ts.
export function noEndBar({ noEnd, machines }: WorkspaceView, { kind, machine: id }: Pick<Agent | Client, "kind" | "machine">): string | null {
  if (!noEnd) return "This workspace service has no working sessions without an end.";
  if (!noEnd.available) return noEnd.reason;
  const machine = machines.find(item => item.id === id);
  if (!kind || !machine) return "It is not known yet where this chat joined, so No end cannot be chosen now.";
  return (kind === "client" && machine.host) || (kind === "remote" && !machine.host && machine.own?.agreed) ? null : onlyOwn;
}

// The length that a list holds, as text. Text that is none of these is the default and
// never null, so a wrong value cannot stand for a working session without an end.
export const lengthValue = (length: SessionLength) => length === null ? "none" : String(length);
export const lengthOf = (value: string): SessionLength =>
  value === "none" ? null : sessionPresets.find(ms => String(ms) === value) ?? defaultSession;

// The confirmation that stands beside the one of tier C.
export const noEndPledge = (name: string) =>
  `I confirm that ${name} may work at tier C without an end, until I revoke it, lower its tier or choose a length.`;
// What it means for the operator. place: his other computer, where this chat joined.
export const noEndText = (place: string | null) => "The working session has no end. It goes on until you revoke it or choose a length for it. " +
  "“Freeze all” stops it from sending and does not end it." +
  (place === null ? "" : ` It also ends when you remove the mark or the trust of ${place} here, or when ${place} takes back its mark for this computer. ` +
    `It stays when the working session of this chat on ${place} ends.`);
