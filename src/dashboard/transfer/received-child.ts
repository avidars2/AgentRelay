// The child process that writes into the received folder (M35, M39). Node lets it write there and
// nowhere else, see received.ts. It has no database, no network and no way to start a program.
import { receivedRefusal, type ReceivedRefusal } from "../../../dashboard/src/shared/received.js";
import type { NameParts } from "../../../dashboard/src/shared/transfer.js";
import type { SentFile } from "./contract.js";
import { openReceived, type DiskRules, type ReceivedDisk, type ReceivedHooks } from "./disk.js";
import type { Nearby, Place, Tidied, Twig, Weight } from "./place.js";

export type ReceivedAsk =
  | { do: "start"; rules: DiskRules }
  | { do: "judge"; path: string; nearby: Nearby }
  | { do: "make"; path: string }
  | { do: "test"; place: string; id: string }
  | { do: "space"; place: string }
  | { do: "begin"; place: string; id: string }
  | { do: "folders"; place: string; id: string; mark: string; folders: Twig[] }
  | { do: "create"; place: string; id: string; mark: string; parts: NameParts; bytes: number; again: boolean }
  | { do: "put"; piece: Uint8Array }
  | { do: "end" }
  | { do: "compare"; place: string; id: string; mark: string; list: Twig[] }
  | { do: "finish"; place: string; id: string; mark: string; name: string; list: Twig[] }
  | { do: "tidy"; place: string; keep: string[]; folders: { name: string; mark: string }[]; spend: number }
  | { do: "weigh"; place: string; name: string; mark: string };
export type ReceivedAnswer = { ok: true; free: bigint } | { ok: true; mark: string } | { ok: true; end: SentFile } | Place | Tidied | Weight | { ok: true } | ReceivedRefusal;

// hooks: only for tests.
export function serveReceived(hooks?: ReceivedHooks) {
  let disk: ReceivedDisk | null = null;
  const answer = (ask: ReceivedAsk): ReceivedAnswer => {
    if (ask.do === "start") {
      disk = openReceived(ask.rules, hooks);
      return disk.guard ? { ok: true } : receivedRefusal("no_guard");
    }
    if (!disk) return receivedRefusal("failed");
    switch (ask.do) {
      case "judge": return disk.judge(ask.path, ask.nearby);
      case "make": return disk.make(ask.path);
      case "test": return disk.test(ask.place, ask.id);
      case "space": return disk.space(ask.place);
      case "begin": return disk.begin(ask.place, ask.id);
      case "folders": return disk.folders(ask.place, ask.id, ask.mark, ask.folders);
      case "create": return disk.create(ask.place, ask.id, ask.mark, ask.parts, ask.bytes, ask.again);
      case "put": return disk.put(ask.piece);
      case "end": return disk.end();
      case "compare": return disk.compare(ask.place, ask.id, ask.mark, ask.list);
      case "finish": return disk.finish(ask.place, ask.id, ask.mark, ask.name, ask.list);
      case "tidy": return disk.tidy(ask.place, ask.keep, ask.folders, ask.spend);
      case "weigh": return disk.weigh(ask.place, ask.name, ask.mark);
    }
  };
  process.on("message", (ask: ReceivedAsk) => {
    let said: ReceivedAnswer;
    try { said = answer(ask); } catch { said = receivedRefusal("failed"); }
    process.send!(said);
  });
  process.on("disconnect", () => process.exit());
}
