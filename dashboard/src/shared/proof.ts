// The proof of the operator for one action from a remote browser (#50). Who asks for it is up to the
// source: the page of a remote browser gets it from the sign-in part (#49), the preview has a double.
import type { Intent, Outcome, WorkspaceSource } from "../contracts";

export type Method = "passkey" | "password";
// untouched: nothing was sent, for example because the operator closed the prompt or the
// connection was lost before. The same action needs a new request then.
export type Touched = Outcome | { status: "untouched"; message: string };
// One request of the service, for exactly the action that prepare() got.
export type Prepared = {
  readonly method: Method;
  // For up to how many minutes this proof also covers other actions, as the service says. 0 or missing: only this one.
  readonly minutes?: number;
  // How long it counts from now on.
  readonly forMs: number;
  // Whether it still counts, as far as the page knows.
  stands(): boolean;
  // Opens the prompt in the same turn, because a browser allows it only directly in the tap. Good
  // for one call. Then it sends the action and gives the answer of the service. For an action that
  // was sent before it is as careful as submit(): a refusal of this attempt settles nothing.
  touch(password?: string): Promise<Touched>;
  // It is not needed any more. After touch() it closes a prompt that is still open, and nothing is
  // sent: touch() then answers untouched. A browser can end a prompt so, with an abort signal. Once
  // the action was sent it changes nothing, and the answer of the service still comes.
  drop(): void;
};
// The service or the page does not ask for this one. message is for the operator.
export type Unready = { readonly refused: string };
export type Prover = {
  // How this browser proves who is there. Null while the page does not know it.
  method(): Method | null;
  // Keeps the id of the action. The page waits for the answer before it asks again, so it has to
  // come, also without a connection.
  prepare(intent: Intent): Promise<Prepared | Unready>;
};
export type ProvingSource = WorkspaceSource & { readonly proof: Prover };
export const proverOf = (source: WorkspaceSource): Prover | null => "proof" in source ? (source as ProvingSource).proof : null;
