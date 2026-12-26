import type { Intent, Outcome } from "../contracts";
import { browserLeaving, createCover, endsOnLeaving, type Cover, type CoverKeeper, type CoverLine } from "../shared/cover";
import { remoteProofNeeded } from "../shared/remote-role";

// The double of the service for the minutes after a proof: one time for the browser, a value that only the
// page of the proof gets, and an "account" at each change. What it covers is asked of the source.
export function previewCover(service: { online(): boolean; now(): number; send(intent: Intent, policyVersion: number): { covered: boolean; outcome: Outcome }; lost(): Outcome }) {
  let open: { value: string; until: number; count: number } | null = null, made = 0;
  const watchers = new Set<() => void>();
  let page: CoverKeeper;
  const account = () => page.account(open && { until: open.until, count: open.count });
  const line: CoverLine = {
    async end() {
      await null;
      if (!service.online()) return false;
      open = null;
      account();
      return true;
    },
    async send(intent, value, policyVersion) {
      await null;
      if (!service.online()) return { outcome: service.lost(), refused: null };
      if (!open || open.value !== value || service.now() >= open.until) {
        open = null;
        account();
        return { outcome: { status: "denied", code: "forbidden", message: remoteProofNeeded }, refused: remoteProofNeeded };
      }
      const mine = open, { covered, outcome } = service.send(intent, policyVersion);
      if (covered) mine.count++;
      account();
      return { outcome, refused: outcome.status === "denied" ? outcome.message : null };
    }
  };
  // Every preview is a workspace of its own, so there are no other tabs.
  const load = (reloaded: boolean) => {
    page = createCover(line, { reloaded, tabs: { tell() {}, hear() {}, close() {} }, leaving: browserLeaving, endsOnLeaving });
    page.subscribe(() => { for (const call of [...watchers]) call(); });
  };
  load(false);
  const end = () => {
    if (!open) return;
    open = null;
    account();
  };
  return {
    cover: {
      state: () => page.state(),
      subscribe(call) {
        watchers.add(call);
        return () => { watchers.delete(call); };
      },
      end: () => page.end(),
      send: (intent, policyVersion) => page.send(intent, policyVersion)
    } satisfies Cover,
    // A proof was given that covers more. Another one takes its place.
    begin(minutes: number) {
      open = { value: String(++made).padStart(43, "0"), until: service.now() + minutes * 60_000, count: 0 };
      page.arrived(open.value);
      account();
    },
    end,
    look() { if (open && service.now() >= open.until) end(); },
    connected() {
      account();
      page.viewed();
    },
    // The page is loaded again. The service knows nothing of that.
    reload() {
      page.close();
      load(true);
      account();
      page.viewed();
    },
    close() {
      page.close();
      watchers.clear();
    }
  };
}
