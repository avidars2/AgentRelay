import { z } from "zod";
import type { HistoryPage, Outcome } from "../../../dashboard/src/contracts.js";
import type { ActionOrigin, ActionProvider, StateProvider } from "../../../dashboard/src/live/contracts/service.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import type { Session } from "./sessions.js";

export type Timers = { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };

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

const denied = (message: string): Outcome => ({ status: "denied", code: "invalid", message });
const unknown = (message: string): Outcome => ({ status: "unknown", message });

export type Requests = ReturnType<typeof createRequests>;

// The checks of an action and of a history page that do not depend on how the
// request came. Every transport asks here, so none can leave one out.
export function createRequests(options: {
  // Whether this session may ask here now.
  holds(session: Session): boolean;
  state: StateProvider;
  actions: ActionProvider;
  timers: Timers;
  actionMs: number;
}) {
  const { holds, state, actions, timers } = options;
  const ended = (): Answer => ({ status: 401, body: { error: "session" }, last: true });

  // No answer in time is reported as unknown, never as a refusal.
  function decide(input: unknown, origin: ActionOrigin, onGone: (stop: () => void) => void): Promise<Answer> {
    return new Promise(resolve => {
      const timer = timers.set(
        () => resolve({ status: 504, body: unknown("The service took too long to answer.") }), options.actionMs);
      onGone(() => timers.clear(timer));
      Promise.resolve().then(() => actions.submit(input, origin)).then(
        outcome => resolve({ status: 200, body: outcome }),
        () => resolve({ status: 500, body: unknown("The service could not confirm the action.") })
      ).finally(() => timers.clear(timer));
    });
  }

  return {
    // onGone gets what to call when nobody waits for the answer any more.
    async submit(session: Session, body: Body, onGone: (stop: () => void) => void): Promise<Answer> {
      // The body may take its time. The session can end while it arrives.
      if (!holds(session)) return ended();
      if ("status" in body) {
        return { status: body.status, last: true, body: denied(body.status === 413
          ? "The action is larger than the service accepts." : "The action must be sent as JSON.") };
      }
      if (typeof body.value !== "object" || body.value === null || Array.isArray(body.value)) {
        return { status: 400, body: denied("The action must be a JSON object.") };
      }
      return decide(body.value, { transport: session.transport, session: session.id }, onGone);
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
      const parsed = historyQuery.safeParse(Object.fromEntries(fields));
      if (!valid || !parsed.success) return { status: 400, body: { error: "query" } };
      return { status: 200, body: state.history(parsed.data) };
    }
  };
}
