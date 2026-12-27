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

// The text says what the key is for. With another text the same secret gives another key.
export function identityFor(secret: string, text: string) {
  // A buffer drops what is no hex, so another value would give a key that many share.
  if (!/^[a-f0-9]{64}$/.test(secret)) throw new CredentialFailure(true);
  return new Identity(createHmac("sha256", Buffer.from(secret, "hex")).update(text).digest("hex"));
}
export const chatIdentity = (secret: string, conversation: string) => identityFor(secret, "AgentRelay/AR12/chat/" + conversation);

export type Key = { identity: Identity; kept: boolean; note: string;
  // Only for a new name. Keeps its secret and answers with the key to use:
  // another one when a chat was faster with the same name.
  keep?: () => Promise<Key> };

// What a kept key needs, and what is said about it. client-key.ts has those of the other clients.
export type Kept = {
  entry: string;
  identity(secret: string): Identity;
  // Who has the key, in "After a restart this chat is a new agent."
  who: string;
  note: string;
  damaged: string;
  unavailable: string;
};

const inMemory = (why: string, who = "this chat"): Key => ({ identity: new Identity(), kept: false,
  note: `${why} The key is in memory only. After a restart ${who} is a new agent.` });

async function use<T>(work: Promise<T>, { damaged, unavailable }: Kept) {
  try {
    return await work;
  } catch (error) {
    // Never go on with another key: its owner would be a stranger without knowing it.
    if (error instanceof CredentialFailure && error.damaged) throw new Problem("key_damaged", damaged);
    throw new Problem("key_unavailable", unavailable);
  }
}

export async function keptKey(kept: Kept, store: SharedStore): Promise<Key> {
  if (!store.capability().available) return inMemory("This computer has no credential store that AgentRelay supports.", kept.who);
  const from = (secret: string): Key => ({ identity: kept.identity(secret), kept: true, note: kept.note });
  const stored = await use(store.get(kept.entry).then(secret => secret === null ? null : from(secret)), kept);
  if (stored) return stored;
  const secret = newKeySecret();
  const key = from(secret);
  return { ...key, async keep() {
    return use(store.add(kept.entry, secret).then(now => now === secret ? key : from(now)), kept);
  } };
}

export async function loadKey(name: string | undefined, conversation: string | undefined, store: SharedStore): Promise<Key> {
  if (name === undefined) return inMemory("This chat joined without a name.");
  if (conversation === undefined) return inMemory("This client does not say which conversation this is, so no key can be kept for it.");
  return keptKey({ entry: entry(name), identity: secret => chatIdentity(secret, conversation), who: "this chat",
    note: "The key is kept for this conversation. After a restart, join in this conversation with the same name to be the same agent. " +
      "Another conversation with this name is another agent.",
    damaged: "What is kept under this name cannot be used. Ask the user for another name.",
    unavailable: "The credential store could not be used. It may be locked. Try again, or join without a name for a key in memory only." }, store);
}
