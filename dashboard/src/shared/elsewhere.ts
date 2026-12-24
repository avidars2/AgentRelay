// Chats that joined on another paired computer. The service has no field for
// this. Two things it sends show it for an agent that is not on this computer:
// what the chat says about itself, which a managed guest never does, or the
// reason below, which the service gives for such a chat alone and also while the
// chat is away. elsewhere.test.ts compares the reason with the service.
import type { Agent, Client, WorkspaceView } from "../contracts";

export const ownOperator = "This is a chat on another machine. Its own operator writes to it there. " +
  "Agents here can, where a route allows it.";

type Known = Pick<Client, "machine" | "claims"> & Partial<Pick<Agent, "messaging">>;
// The name of the other computer. Null for every agent and client of this one,
// for a guest, and when the view does not show which kind it is.
export function elsewhere(view: WorkspaceView, { machine, claims, messaging }: Known): string | null {
  const place = view.machines.find(item => item.id === machine);
  if (place?.host) return null;
  const named = messaging && !messaging.available && messaging.reason === ownOperator;
  return named || (place && claims) ? place?.name ?? "a computer that is not reported" : null;
}

export const onlySupporting = "A chat on another computer can only be a supporting orchestrator here.";
export const noTasks = "Tasks do not go to a chat on another computer.";
