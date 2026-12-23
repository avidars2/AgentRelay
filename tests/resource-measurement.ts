// Opt-in, offline comparison of equal idle and waiting intervals. Build,
// then run in a dedicated process so only this fixture is measured:
//
//   npm run build
//   node dist/tests/resource-measurement.js 5000
//
// The argument is the length of each interval in milliseconds. Ctrl+C
// cancels and prints what was measured. This file is outside the *.test.js
// glob. The waiter is synthetic and in-process: results describe one Node
// process on one machine, not a relay, an AI client or a full build.
export interface Probe {
  now(): number;
  cpu(): { user: number; system: number };
  rss(): number;
}

// performance.now is monotonic. Wall-clock changes cannot skew an interval.
const processProbe: Probe = {
  now: () => performance.now(),
  cpu: () => process.cpuUsage(),
  rss: () => process.memoryUsage.rss()
};

// deadline: the interval's timer fired. It can fire a fraction early or
// late, so compare using elapsedMs. cancelled: the caller stopped it.
// ended: the activity finished by itself, so its interval is shorter.
export type Outcome = "deadline" | "cancelled" | "ended";

export interface Sample {
  mode: string;
  outcome: Outcome;
  requestedMs: number;
  elapsedMs: number;
  cpuUserUs: number;
  cpuSystemUs: number;
  rssStartBytes: number;
  rssEndBytes: number;
  // Not observed for this interval. Node exposes peak memory only for the
  // whole process. Never report these as zero.
  peakMemoryBytes: "unknown";
  trafficBytes: "unknown";
  modelUsage: "unknown";
  spend: "unknown";
}

// An activity holds its resources until the signal aborts, then releases
// them and settles.
export type Activity = (signal: AbortSignal) => Promise<void>;

export interface Options {
  signal?: AbortSignal;
  probe?: Probe;
  cleanupMs?: number;
}

export async function measure(
  mode: string, ms: number, activity: Activity,
  { signal, probe = processProbe, cleanupMs = 1000 }: Options = {}
): Promise<Sample> {
  if (!Number.isInteger(ms) || ms < 1 || ms > 3_600_000) {
    throw new RangeError("Interval must be 1 to 3600000 whole milliseconds.");
  }
  const stop = new AbortController();
  let deadline: NodeJS.Timeout | undefined;
  let cancel: (() => void) | undefined;
  let running: Promise<void> | undefined;
  try {
    const rssStartBytes = probe.rss();
    const cpuStart = probe.cpu();
    const start = probe.now();
    const interrupted = new Promise<Outcome>(resolve => {
      deadline = setTimeout(() => resolve("deadline"), ms);
      cancel = () => resolve("cancelled");
      if (signal?.aborted) cancel();
      else signal?.addEventListener("abort", cancel, { once: true });
    });
    let outcome: Outcome = "cancelled";
    if (!signal?.aborted) {
      running = activity(stop.signal);
      outcome = await Promise.race([interrupted, running.then((): Outcome => "ended")]);
    }
    // Sample before cleanup so releasing resources is not attributed.
    const elapsedMs = probe.now() - start;
    const cpuEnd = probe.cpu();
    return {
      mode, outcome, requestedMs: ms, elapsedMs,
      cpuUserUs: cpuEnd.user - cpuStart.user,
      cpuSystemUs: cpuEnd.system - cpuStart.system,
      rssStartBytes, rssEndBytes: probe.rss(),
      peakMemoryBytes: "unknown", trafficBytes: "unknown",
      modelUsage: "unknown", spend: "unknown"
    };
  } finally {
    clearTimeout(deadline);
    if (cancel) signal?.removeEventListener("abort", cancel);
    stop.abort();
    if (running) await settled(running, cleanupMs);
  }
}

// A stuck activity is an error, never a hang or a silently leaked resource.
async function settled(running: Promise<void>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  const overdue = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Activity did not stop after abort.")), ms);
  });
  try { await Promise.race([running, overdue]); }
  finally { clearTimeout(timer); }
}

export const idle: Activity = signal => new Promise(resolve => {
  if (signal.aborted) return resolve();
  signal.addEventListener("abort", () => resolve(), { once: true });
});

// Models bounded listening: each wait expires and is renewed locally, with
// no message, model turn or I/O.
export class SyntheticWaiter {
  waits = 0;
  pending = 0;
  constructor(private renewMs: number) {}

  readonly activity: Activity = async signal => {
    while (!signal.aborted) {
      this.waits++;
      this.pending++;
      await new Promise<void>(resolve => {
        const release = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", release);
          this.pending--;
          resolve();
        };
        const timer = setTimeout(release, this.renewMs);
        signal.addEventListener("abort", release, { once: true });
      });
    }
  };
}

// Idle first, then waiting, for the same requested interval. A cancelled
// comparison returns only what ran, so partial data cannot look complete.
export async function compare(ms: number, waiter: SyntheticWaiter, options: Options = {}) {
  const samples = [await measure("idle", ms, idle, options)];
  if (samples[0]!.outcome === "deadline") {
    samples.push(await measure("waiting", ms, waiter.activity, options));
  }
  return { comparable: samples.length === 2 && samples[1]!.outcome === "deadline", samples };
}

if (import.meta.main) {
  const ms = Number(process.argv[2]);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  const waiter = new SyntheticWaiter(Math.max(1, Math.ceil(ms / 4)));
  try {
    // Discard one short comparison. Otherwise one-time startup work is
    // charged to idle, which runs first, and hides the difference.
    await compare(50, new SyntheticWaiter(10), { signal: controller.signal });
    const result = await compare(ms, waiter, { signal: controller.signal });
    console.log(JSON.stringify({ ...result, waits: waiter.waits }, null, 2));
    if (!result.comparable) process.exitCode = 1;
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}
