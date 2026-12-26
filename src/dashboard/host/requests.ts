import { z } from "zod";
import type { HistoryPage, Outcome, WorkspaceView } from "../../../dashboard/src/contracts.js";
import type { ActionOrigin, ActionProvider, ProofNote, StateProvider } from "../../../dashboard/src/live/contracts/service.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import { isRefusal } from "../../../dashboard/src/shared/remote-role.js";
import type { Session } from "./sessions.js";

export type Timers = { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };

// Stands for one proof that the operator gave for one action: a frozen object with the two
// fields of its note. Only proofs.ts makes one, and only that file knows whether an object is a
// real one. The host checks the form alone.
declare const mark: unique symbol;
export type Proof = ProofNote & { readonly [mark]: true };
// Stands for one action that an earlier proof covers. The note is that of the earlier one. Its
// own field tells it from a proof, and the receipt says "covered" and never "proven".
export type Covering = ProofNote & { readonly covering: true; readonly [mark]: true };
// Whether this session may do this now. Only exactly true allows it. input is the object
// that the action layer gets. Null: the action came without a proof. A rule must refuse a
// proof that it did not verify, or the receipt names one that nobody gave.
export type MayAct = (input: object, session: Session, proof: Proof | Covering | null) => boolean;
// What to tell about a refused action, asked only after mayAct said no. Null: the general sentence.
export type Why = (input: object, session: Session, proof: Proof | Covering | null) => string | null;
// What leaves for a remote browser in place of the view, of a history page and of the answer of
// an action. It is all of these or none.
export type RemoteSent = {
  view(view: WorkspaceView): WorkspaceView;
  page(page: HistoryPage): HistoryPage;
  answer(outcome: Outcome): Outcome;
  // Whether the history may be searched. Only true allows it. Read at each request.
  search: boolean;
};

const historyQuery = z.strictObject({
  search: z.string().max(200).optional(),
  taskId: z.string().min(1).max(200).optional(),
  importantOnly: z.enum(["true", "false"]).transform(value => value === "true").optional(),
  cursor: z.string().min(1).max(512).optional(),
  limit: z.string().regex(/^[1-9]\d?$/).transform(Number)
    .pipe(z.number().max(limits.historyPage)).optional()
});
const maxQuery = 2048;

export type Body = { value: unknown } | { status: 400 | 413 | 415 };

// JSON of at most limit bytes.
export function parseBody(bytes: Buffer, limit: number): Body {
  if (bytes.length > limit) return { status: 413 };
  try {
    return { value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
  } catch {
    return { status: 400 };
  }
}

// What one request gets, over HTTP as well as in a reply frame. last: this was
// not a request that the service follows any further, so HTTP closes the connection.
export type Answer = { status: number; body: Outcome | HistoryPage | { error: string }; last?: true };

// A search finds a text by what the page at the machine shows of it. The stricter view of a remote
// browser hides more, and the hits would tell that. The field alone is too much, also when it is blank.
const asksSearch = (fields: ReadonlyMap<string, string>) => fields.has("search");

const denied = (message: string): Outcome => ({ status: "denied", code: "invalid", message });
const notAllowed = (message = "This action is not allowed from here. This attempt did nothing."): Answer =>
  ({ status: 403, body: { status: "denied", code: "forbidden", message } });
const unknown = (message: string): Outcome => ({ status: "unknown", message });

const proofNote = z.object({ method: z.enum(["passkey", "password"]), at: z.number() });
// Throws unless the proof has the right form. A frozen field with a value can never read
// differently, so mayAct sees in the proof itself what stands here.
function noteOf(proof: Proof | Covering): { proven: ProofNote } | { covered: ProofNote } {
  if (typeof proof !== "object" || !Object.isFrozen(proof)) throw Error("The proof is not frozen.");
  const field = (name: keyof Covering) => Object.getOwnPropertyDescriptor(proof, name)?.value;
  const note = Object.freeze(proofNote.parse({ method: field("method"), at: field("at") }));
  if (!("covering" in proof)) return { proven: note };
  if (field("covering") !== true) throw Error("The proof is of no kind.");
  return { covered: note };
}

export type Requests = ReturnType<typeof createRequests>;

// The checks of an action and of a history page that do not depend on how the
// request came. Every transport asks here, so none can leave one out.
export function createRequests(options: {
  // Whether this session may ask here now.
  holds(session: Session): boolean;
  mayAct: MayAct;
  // Absent: every refusal is the general sentence.
  why?: Why;
  // Absent: everything leaves as it is, for the page at this computer.
  sent?: RemoteSent;
  state: StateProvider;
  actions: ActionProvider;
  timers: Timers;
  actionMs: number;
}) {
  const { holds, mayAct, why, sent, state, actions, timers } = options;
  const ended = (): Answer => ({ status: 401, body: { error: "session" }, last: true });

  // What the receipt will say about this action, or null when it may not run. A rule that is
  // missing, throws or answers later refuses.
  function allow(input: object, session: Session, proof: Proof | Covering | null): ActionOrigin | null {
    const origin = { transport: session.transport, session: session.id };
    try {
      const note = proof === null ? null : noteOf(proof);
      const answer: unknown = mayAct(input, session, proof);
      // Refused already. If it fails later, that must not end the service.
      if (answer instanceof Promise) answer.catch(() => {});
      return answer === true ? { ...origin, ...note } : null;
    } catch {
      return null;
    }
  }

  // Only a fixed sentence is passed on. Anything else, a throw and a promise give the general one.
  function refusal(input: object, session: Session, proof: Proof | Covering | null): Answer {
    try {
      const said: unknown = why && holds(session) ? why(input, session, proof) : null;
      if (said instanceof Promise) said.catch(() => {});
      return isRefusal(said) ? notAllowed(said) : notAllowed();
    } catch {
      return notAllowed();
    }
  }

  // No answer in time is reported as unknown, never as a refusal.
  function decide(input: object, session: Session, proof: Proof | Covering | null, onGone: (stop: () => void) => void): Promise<Answer> {
    return new Promise(resolve => {
      const timer = timers.set(
        () => resolve({ status: 504, body: unknown("The service took too long to answer.") }), options.actionMs);
      onGone(() => timers.clear(timer));
      Promise.resolve().then(async (): Promise<Answer> => {
        // The last look, after every wait. Put nothing that waits between it and the action.
        if (!holds(session)) return ended();
        const origin = allow(input, session, proof);
        if (!origin) return refusal(input, session, proof);
        const outcome = await actions.submit(input, origin);
        return { status: 200, body: sent ? sent.answer(outcome) : outcome };
      }).then(resolve, () => resolve({ status: 500, body: unknown("The service could not confirm the action.") }))
        .finally(() => timers.clear(timer));
    });
  }

  return {
    // onGone gets what to call when nobody waits for the answer any more.
    async submit(session: Session, body: Body, onGone: (stop: () => void) => void, proof: Proof | Covering | null): Promise<Answer> {
      // The body may take its time. The session can end while it arrives.
      if (!holds(session)) return ended();
      if ("status" in body) {
        return { status: body.status, last: true, body: denied(body.status === 413
          ? "The action is larger than the service accepts." : "The action must be sent as JSON.") };
      }
      if (typeof body.value !== "object" || body.value === null || Array.isArray(body.value)) {
        return { status: 400, body: denied("The action must be a JSON object.") };
      }
      return decide(body.value, session, proof, onGone);
    },
    // query is the text that the route has after "?".
    history(session: Session, query: string): Answer {
      if (!holds(session)) return ended();
      const fields = new Map<string, string>();
      let valid = query.length <= maxQuery;
      for (const [name, value] of new URLSearchParams(valid ? query : "")) {
        if (fields.has(name)) valid = false;
        fields.set(name, value);
      }
      if (sent && sent.search !== true && asksSearch(fields)) return { status: 403, body: { error: "search" } };
      const parsed = historyQuery.safeParse(Object.fromEntries(fields));
      if (!valid || !parsed.success) return { status: 400, body: { error: "query" } };
      const page = state.history(parsed.data);
      return { status: 200, body: sent ? sent.page(page) : page };
    }
  };
}
