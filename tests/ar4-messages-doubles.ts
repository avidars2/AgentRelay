// Doubles for the #39 tests. No model, no network and no real clock.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import type { Address, Intent, Role } from "../dashboard/src/contracts.js";
import {
  createMessageProvider, type Outbound, type Submission, type TextTransport, type TransportEvent
} from "../src/dashboard/messages/index.js";
import { disposable } from "./helpers.js";

export type MessageIntent = Extract<Intent, { kind: "message" }>;

export function fakeTime(start = 1_000_000) {
  let now = start;
  let timers: { run: () => void; at: number }[] = [];
  return {
    clock: () => now,
    timers: {
      set(run: () => void, ms: number) {
        const timer = { run, at: now + ms };
        timers.push(timer);
        return timer;
      },
      clear(timer: unknown) { timers = timers.filter(item => item !== timer); }
    },
    waiting: () => timers.length,
    advance(ms: number) {
      now += ms;
      for (const timer of timers.filter(item => item.at <= now)) {
        timers = timers.filter(item => item !== timer);
        timer.run();
      }
    }
  };
}

// Unique over every double, like the identities of a real transport.
let requests = 0;

// Takes every text unless a plan says otherwise. Outcomes are sent by the test.
export function fakeTransport() {
  const listeners = new Set<(event: TransportEvent) => void>();
  const plans = new Map<string, Submission | "throw">();
  const taken: (Outbound & { request: string | null })[] = [];
  const freezes: boolean[] = [];
  const transport: TextTransport = {
    refusal(agent) {
      const plan = plans.get(agent);
      return plan && plan !== "throw" && plan.state === "unsupported"
        ? { state: "unsupported", reason: plan.reason } : null;
    },
    senderRefusal: () => null,
    submit(text) {
      const plan = plans.get(text.agent) ?? { state: "submitted", request: `request-${++requests}` };
      taken.push({ ...text, request: plan !== "throw" && plan.state === "submitted" ? plan.request : null });
      if (plan === "throw") throw Error("socket closed");
      return plan;
    },
    freeze(enabled) { freezes.push(enabled); },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };
  return {
    transport, taken, freezes, listeners,
    plan(agent: string, plan: Submission | "throw" | null) {
      if (plan) plans.set(agent, plan);
      else plans.delete(agent);
    },
    emit(event: TransportEvent) { for (const listener of [...listeners]) listener(event); },
    // The request of the last text that left for this agent.
    request(agent: string) {
      const request = taken.findLast(item => item.agent === agent && item.request)?.request;
      if (!request) throw Error(`No text left for ${agent}`);
      return request;
    }
  };
}

let operations = 0;
export function intent(to: Address | string, text: string, extra: Partial<MessageIntent> = {}): MessageIntent {
  return { operationId: `operation-${++operations}`, expectedVersion: 1, kind: "message",
    to: typeof to === "string" ? { kind: "agent", id: to } : to, text, taskId: null, replyTo: null,
    ackRequested: false, ...extra };
}

// A real SQLite file in a disposable directory, so a restart can reopen it.
export function setup(t: TestContext, options: { frozen?: boolean; orchestrator?: string | null;
  primaries?: Partial<Record<Role, string>>;
  // Agents that are on another computer.
  elsewhere?: Set<string> } = {}) {
  // Who is primary now. A test changes it like the task service would, without telling anybody.
  const primaries: Partial<Record<Role, string>> = { ...options.primaries,
    ...options.orchestrator ? { orchestrator: options.orchestrator } : {} };
  const path = join(disposable(t), "store.db");
  const time = fakeTime();
  let db = new DatabaseSync(path);
  t.after(() => { if (db.isOpen) db.close(); });
  function start(frozen: boolean) {
    const double = fakeTransport();
    const provider = createMessageProvider({ db, transport: double.transport, frozen,
      primary: role => primaries[role] ?? null, isHere: agent => !options.elsewhere?.has(agent), clock: time.clock, timers: time.timers });
    let changes = 0;
    provider.onChange(() => { changes++; });
    return { ...double, provider, db, changes: () => changes };
  }
  let current = start(options.frozen ?? false);
  return {
    ...current, time, path, primaries,
    // Stops the provider and its store, then starts both again on the same file.
    restart(frozen = false) {
      current.provider.close();
      db.close();
      db = new DatabaseSync(path);
      current = start(frozen);
      return current;
    }
  };
}
