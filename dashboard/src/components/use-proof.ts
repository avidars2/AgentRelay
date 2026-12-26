import { useEffect, useRef, useState } from "react";
import type { Intent, IntentBody, WorkspaceSource, WorkspaceView } from "../contracts";
import type { Ready } from "../shared/workspace";
import { useWorkspace } from "../shared/workspace";

// So long before the end of a request the next one is asked for.
const earlyMs = 15_000;
// A text that is being typed is not asked for letter by letter.
const typingMs = 250;
// One question at a time for the whole page, because the refusal of the service does not say which
// one it is about. A dialog that was closed can still wait for its answer.
const queues = new WeakMap<WorkspaceSource, Promise<void>>();
type Run = { ready?: Ready; refused?: string };

// Has the request for a proof there before the operator presses, because the prompt of the device
// opens only directly in the tap. action: what the dialog shows now, or null when there is nothing
// to prove. An answer counts only for the action that it was asked for: with another text, another
// view or after its time the button waits for the next one.
export function useProof(action: IntentBody | Intent | null, seen: WorkspaceView) {
  const { source, prepare, proofMethod } = useWorkspace();
  const key = action && JSON.stringify([seen.version, action]);
  const [round, setRound] = useState(0);
  const [result, setResult] = useState<{ run: Run; key: string; round: number }>();
  // The run whose answer counts. Another one, or none, as soon as the action changes.
  const current = useRef<Run>(null);
  const latest = useRef(prepare);
  latest.current = prepare;
  const had = useRef(false);
  useEffect(() => {
    if (key === null) {
      had.current = false;
      return;
    }
    const run: Run = {}, [version, asked] = JSON.parse(key) as [number, IntentBody | Intent];
    let renew: ReturnType<typeof setTimeout> | undefined;
    current.current = run;
    const wait = setTimeout(() => {
      queues.set(source, (queues.get(source) ?? Promise.resolve()).then(async () => {
        if (current.current !== run) return;
        const answer = await latest.current(asked, version);
        if (current.current !== run) {
          if (!("refused" in answer)) answer.drop();
          return;
        }
        if ("refused" in answer) run.refused = answer.refused;
        // The field for it comes with the sign-in part (#49).
        else if (answer.method === "password") {
          answer.drop();
          run.refused = "This page has no field for your password yet.";
        } else {
          run.ready = answer;
          renew = setTimeout(() => setRound(old => old + 1), Math.max(answer.forMs - earlyMs, 1_000));
        }
        setResult({ run, key, round });
      }));
    }, had.current ? typingMs : 0);
    had.current = true;
    return () => {
      clearTimeout(wait);
      clearTimeout(renew);
      if (current.current === run) current.current = null;
      run.ready?.drop();
    };
  }, [key, round, source]);
  const run = result && result.key === key && result.round === round && result.run === current.current ? result.run : undefined;
  return {
    ready: !!run?.ready,
    refused: run?.refused ?? null,
    minutes: run?.ready?.minutes ?? 0,
    method: run?.ready?.method ?? proofMethod(),
    // For the tap. It gives the request away, so nothing drops it, and the caller passes no action
    // until its answer is there: another request would end this one. Null when it does not count any
    // more. Then a new one is on its way.
    take(): Ready | null {
      // Whether it is still the current one was asked when this was drawn. What ends a run draws
      // anew or drops its request, and one that was dropped does not stand.
      const now = run?.ready;
      if (!run || !now) return null;
      if (!now.stands()) {
        setRound(old => old + 1);
        return null;
      }
      delete run.ready;
      current.current = null;
      return now;
    },
    again: () => setRound(old => old + 1)
  };
}
