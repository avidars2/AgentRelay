// The view "Needs you" has no action of its own. It only opens dialogs that the full pages have too, so
// their gates, their proofs and the versions that they name hold here as well.
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const folder = import.meta.dirname;
const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(name => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));

// Everything that sends an action, and what only an action has. The three kinds that name no version
// are listed one by one. "submit" is not allowed as a word either, so that no other name hides it.
const forbidden = [
  /submit/i, /\bsendCovered\b/, /\bprepare\b/, /\bretry\b/, /\bproverOf\b/, /\bcoverOf\b/, /\bsource\b/,
  /\bIntent(Body|Kind)?\b/, /\boperationId\b/, /\bexpectedVersion\b/, /\bpolicyVersion\b/, /\btaskVersion\b/,
  /\bActionDialog\b/, /action-dialog/, /\bfetch\b/, /\bWebSocket\b/, /kind:\s*["'`](message|create|device)["'`]/
];
const found = (text: string) => forbidden.filter(rule => rule.test(text)).map(String);

test("no file of the view sends an action or builds one", () => {
  expect(files).toContain("model.ts");
  for (const name of files) expect([name, found(readFileSync(`${folder}/${name}`, "utf8"))]).toEqual([name, []]);
});

test("the rule sees each way to do it", () => {
  for (const text of [
    "const { submit } = useWorkspace();", "workspace[\"submit\"](body)", "void sendCovered(body, seen);", "await prepare(body, 1);", "retry(notice)",
    "useWorkspace().source", "import type { IntentBody } from \"../contracts\";", "{ kind: \"freeze\", enabled: true, policyVersion: 1 }",
    "{ kind: \"cancel\", taskId, taskVersion }", "{ kind: \"message\", to, text }", "<ActionDialog kind=\"pause\" />", "from \"../components/action-dialog\""
  ]) expect([text, found(text).length > 0]).toEqual([text, true]);
  // Opening what the full pages have is what the view is for.
  for (const text of ["const { gates, open, dialog } = useDecision();", "start({ kind: \"pause\", agentId, paused: true })", "go(\"Messages\", { message: id })"]) {
    expect([text, found(text)]).toEqual([text, []]);
  }
});
