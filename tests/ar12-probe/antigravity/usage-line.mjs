// Status line command of a probe session. Records what the client reports about
// its own use, only when it changes. The payload also holds the account's
// address, so only the fields named here are kept.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
const state = JSON.parse(readFileSync(0, "utf8"));
const use = state.context_window ?? {};
const row = { conversation: state.conversation_id, state: state.agent_state, tasks: state.task_count ?? 0,
  input: use.total_input_tokens, output: use.total_output_tokens, last: use.current_usage ?? null, cost: state.cost ?? null };
const text = JSON.stringify(row), last = join(dir, "usage.last");
if (!existsSync(last) || readFileSync(last, "utf8") !== text) {
  writeFileSync(last, text);
  appendFileSync(join(dir, "usage.jsonl"), JSON.stringify({ t: new Date().toISOString(), ...row }) + "\n");
}
console.log("probe");
