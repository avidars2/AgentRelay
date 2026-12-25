// Prints the tokens that Codex recorded for each turn of one joined probe chat.
//   node usage.mjs <chat id>
// Opens only the session file whose name holds the thread id of that chat.
import { globSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { root } from "../common.mjs";

const dir = process.env.AR12_PROBE_DIR || join(root, "probe-codex");
if (!/^[0-9a-f]{6}$/.test(process.argv[2] ?? "")) throw Error("Give the chat id from chats/<id>.json");
const thread = JSON.parse(readFileSync(join(dir, "chats", process.argv[2] + ".json"), "utf8")).meta.threadId;
if (!/^[0-9a-f-]{36}$/.test(thread)) throw Error("No thread id");
const [file] = globSync(join(homedir(), `.codex/sessions/*/*/*/rollout-*${thread}.jsonl`));
let turn = null, last = { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0 }, total = last;
const print = () => turn && console.log(JSON.stringify({ ...turn,
  input: total.input_tokens - last.input_tokens, cached: total.cached_input_tokens - last.cached_input_tokens,
  output: total.output_tokens - last.output_tokens }));
for (const line of readFileSync(file, "utf8").trim().split("\n")) {
  const { timestamp, type, payload } = JSON.parse(line);
  if (type !== "event_msg") continue;
  if (payload.type === "task_started") { print(); last = total; turn = { t: timestamp, calls: 0, text: null }; }
  if (payload.type === "user_message" && turn) turn.text = String(payload.message).slice(0, 80);
  if (payload.type === "token_count" && payload.info && turn) { total = payload.info.total_token_usage; turn.calls++; }
  if (payload.type === "turn_aborted" && turn) turn.aborted = true;
}
print();
