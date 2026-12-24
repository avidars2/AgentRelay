// The lasting key of a chat, in the credential store of this platform.
import { CredentialFailure, type CredentialStore } from "../dashboard/devices/credentials.js";
import { Identity, newKeySecret } from "../wire.js";
import { Problem } from "./problem.js";

// The store allows these characters. The prefix keeps the keys of chats apart
// from the secrets of paired machines, whatever name is chosen.
export const keyName = /^[a-z0-9][a-z0-9.]{0,39}$/;
const entry = (name: string) => "chat." + name;

export type Key = { identity: Identity; kept: boolean; note: string };

export async function loadKey(name: string | undefined, store: CredentialStore): Promise<Key> {
  if (name === undefined) {
    return { identity: new Identity(), kept: false,
      note: "The key is in memory only. After a restart this chat is a new agent. To keep the key, join with a name that the user chose." };
  }
  if (!store.capability().available) {
    return { identity: new Identity(), kept: false,
      note: "This computer has no credential store that AgentRelay supports, so the key is in memory only. After a restart this chat is a new agent." };
  }
  try {
    let secret = await store.get(entry(name));
    if (secret === null) await store.set(entry(name), secret = newKeySecret());
    return { identity: new Identity(secret), kept: true,
      note: "The key is kept in the credential store. After a restart, join with the same name to be the same agent." };
  } catch (error) {
    // Never go on with another key: the chat would be a stranger without knowing it.
    if (error instanceof CredentialFailure && error.damaged) {
      throw new Problem("key_damaged", "The key kept under this name cannot be used. Ask the user for another name.");
    }
    throw new Problem("key_unavailable",
      "The credential store could not be used. It may be locked. Try again, or join without a name for a key in memory only.");
  }
}
