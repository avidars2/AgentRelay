// The child process that does all work on files of the operator (M9). It gets finished
// decisions and answers with facts. It loads no database and nothing for a network, and
// Node lets it write nothing and start no program, see reader.ts. The service ends it when it hangs.
import type { TransferRefusal } from "../../../dashboard/src/shared/transfer.js";
import { refusal, type DecidedFile, type Listed, type Seen, type Survey } from "./contract.js";
import { openDisk, type Disk, type DiskRules, type Hooks, type Piece } from "./disk.js";

export type Ask =
  | { do: "start"; rules: DiskRules }
  | { do: "see"; path: string }
  | { do: "list"; folder: string; secrets: boolean }
  | { do: "survey"; folder: string; time: number }
  | { do: "open"; file: DecidedFile }
  | { do: "next" };
export type Answer = Seen | Listed | Survey | Piece | { ok: true } | TransferRefusal;

// hooks: only for tests.
export function serve(hooks?: Hooks) {
  let disk: Disk | null = null;
  const answer = (ask: Ask): Answer => {
    if (ask.do === "start") {
      disk = openDisk(ask.rules, hooks);
      return disk.guard ? { ok: true } : refusal("no_guard");
    }
    if (!disk) return refusal("failed");
    switch (ask.do) {
      case "see": return disk.see(ask.path);
      case "list": return disk.list(ask.folder, ask.secrets);
      case "survey": return disk.survey(ask.folder, ask.time);
      case "open": return disk.open(ask.file);
      case "next": return disk.next();
    }
  };
  // One question, one answer. The next piece is read only when the service asks for it, so
  // a slow receiver is not flooded and a stop acts between two pieces.
  process.on("message", (ask: Ask) => {
    let said: Answer;
    try { said = answer(ask); } catch { said = refusal("failed"); }
    process.send!(said);
  });
  process.on("disconnect", () => process.exit());
}
