// The lasting key of a chat. The credential store holds one secret for each
// name. The key comes from that secret and the conversation, so the name alone
// makes no other chat the same agent.
import { createHmac } from "node:crypto";
import { CredentialFailure, type SharedStore } from "../dashboard/devices/credentials.js";
import { Identity, newKeySecret } from "../wire.js";
import { Problem } from "./problem.js";

// The store allows these characters. The prefix keeps the secrets of chats
// apart from those of paired machines, whatever name is chosen.
export const keyName = /^[a-z0-9][a-z0-9.]{0,39}$/;
const entry = (name: string) => "chat." + name;

export function chatIdentity(secret: string, conversation: string) {
  return new Identity(createHmac("sha256", Buffer.from(secret, "hex")).update("AgentRelay/AR12/chat/" + conversation).digest("hex"));
}

export type Key = { identity: Identity; kept: boolean; note: string;
  // Only for a new name. Keeps its secret and answers with the key to use:
  // another one when a chat was faster with the same name.
  keep?: () => Promise<Key> };

const inMemory = (why: string): Key => ({ identity: new Identity(), kept: false,
  note: `${why} The key is in memory only. After a restart this chat is a new agent.` });

async function use<T>(work: Promise<T>) {
  try {
    return await work;
  } catch (error) {
    // Never go on with another key: the chat would be a stranger without knowing it.
    if (error instanceof CredentialFailure && error.damaged) {
      throw new Problem("key_damaged", "What is kept under this name cannot be used. Ask the user for another name.");
    }
    throw new Problem("key_unavailable",
      "The credential store could not be used. It may be locked. Try again, or join without a name for a key in memory only.");
  }
}

export async function loadKey(name: string | undefined, conversation: string | undefined, store: SharedStore): Promise<Key> {
  if (name === undefined) return inMemory("This chat joined without a name.");
  if (conversation === undefined) return inMemory("This client does not say which conversation this is, so no key can be kept for it.");
  if (!store.capability().available) return inMemory("This computer has no credential store that AgentRelay supports.");
  const from = (secret: string): Key => ({ identity: chatIdentity(secret, conversation), kept: true,
    note: "The key is kept for this conversation. After a restart, join in this conversation with the same name to be the same agent. " +
      "Another conversation with this name is another agent." });
  const stored = await use(store.get(entry(name)));
  if (stored !== null) return from(stored);
  const secret = newKeySecret();
  const key = from(secret);
  return { ...key, async keep() {
    const kept = await use(store.add(entry(name), secret));
    return kept === secret ? key : from(kept);
  } };
}
