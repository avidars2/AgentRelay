// The view "Needs you" has no action of its own. It only opens dialogs that the full pages have too, so
// their gates, their proofs and the versions that they name hold here as well.
// This guards against an accident. It does not see a name that is put together from parts, nor what the shell hands in.
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const folder = import.meta.dirname;
// Every file but the tests, whatever its ending.
const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(name => !/\.test\.tsx?$/.test(name)).sort();
const read = (name: string) => readFileSync(`${folder}/${name}`, "utf8");

// What the files of the view may take from elsewhere. Compared exactly, so whoever needs more adds it here on
// purpose. Nothing may stand here that sends an action or draws a dialog of its own, under whatever name.
const allowed: Record<string, string[]> = {
  "button.tsx": ["./model: compactTitle", "./view: useCompact", "../shared/workspace: useNarrow, useWorkspace"],
  "frame.tsx": [
    "./compact.css", "./model: compactTitle", "./view: NeedsYou", "../components/ui: Button", "../shared/workspace: useWorkspace",
    "../shell/bar: Stale, Where", "../shell/boundary: Boundary", "../shell/cover-time: CoverStrip"
  ],
  "item.tsx": [
    "react: ReactNode", "./model: Item", "../components/ui: Button, Chip", "../contracts: Agent, Capability", "../features/agents/actions: useAgentMenu",
    "../features/approvals/decision: useDecision, yesText", "../features/machines: ExtendSession, useMachineChoice", "../features/tasks/model: TaskAction, likely, offers",
    "../shared/elsewhere: elsewhere", "../shared/format: ago, clockOn", "../shared/own: extendThere", "../shared/remote-role: machineOnly", "../shared/workspace: useWorkspace"
  ],
  "model.ts": [
    "../contracts: Agent, Message, WorkspaceView", "../features/approvals/model: splitWork", "../features/notifications/alerts: Alert, deriveAlerts",
    "../shared/format: clock", "../shared/from-afar: waitsFromAfar", "../shared/recipient: recipientOf", "../shared/session-end: runs", "../variants/b/model: capital, count"
  ],
  "view.tsx": [
    "react: ReactNode, useMemo, useState", "./item: ItemCard, usePause, useTime", "./model: Compact, Item, compact, compactTitle", "../components/ui: Button",
    "../contracts: Agent, Message, Section, WorkspaceView, sections", "../features/agents: GoOnFromAfar", "../features/agents/actions: AgentActions",
    "../features/approvals/decision: useDecision", "../features/tasks/actions: useTaskActions", "../shared/plain-text: plainText",
    "../shared/workspace: useWorkspace", "../shell/nav: waiting"
  ]
};
// Each import with the names that it takes, as they are called there. Any other way to import fails the rule below.
function importsOf(text: string) {
  return [...text.matchAll(/^import\s+(?:([^"']*?)\s+from\s+)?["']([^"']+)["'];?$/gm)].map(([, taken, from]) => taken === undefined ? from!
    : `${from}: ${taken.replace(/^type\s+/, "").replace(/^\{|\}$/g, "").split(",").map(name => name.trim().replace(/^type\s+/, "").replace(/\s+as\s+.*$/, "")).sort().join(", ")}`).sort();
}

const countOf = (text: string) => ({ imports: [...text.matchAll(/\bimport\b/g)].length, paths: [...text.matchAll(/["'`]\.{1,2}\//g)].length });

// Everything that sends an action, and what only an action has. The three kinds that name no version
// are listed one by one. "submit" is not allowed as a word either, so that no other name hides it.
const forbidden = [
  /submit/i, /\bsendCovered\b/, /\bprepare\b/, /\bretry\b/, /\bproverOf\b/, /\bcoverOf\b/, /\bsource\b/,
  /\bIntent(Body|Kind)?\b/, /\boperationId\b/, /\bexpectedVersion\b/, /\bpolicyVersion\b/, /\btaskVersion\b/,
  /\bActionDialog\b/, /action-dialog/, /\bGatedAction\b/, /\bfetch\b/, /\bWebSocket\b/, /\bkind["'`]?\]?\s*:\s*["'`](message|create|device)["'`]/,
  // A letter that is written as its number hides a word from every rule here.
  /\\[ux]/,
  // The other ways to load something.
  /\bimport\b(?!\s+[\w{*"'])/, /\brequire\b/, /\beval\b/, /\bFunction\b/, /^\s*export\b[^;]*\bfrom\s*["']/m
];
const found = (text: string) => forbidden.filter(rule => rule.test(text)).map(String);

test("no file of the view sends an action or builds one", () => {
  expect(files).toEqual(["compact.css", ...Object.keys(allowed)].sort());
  for (const name of Object.keys(allowed)) expect([name, found(read(name))]).toEqual([name, []]);
});

test("each file of the view takes only what stands in the list", () => {
  for (const [name, list] of Object.entries(allowed)) {
    expect([name, importsOf(read(name))]).toEqual([name, [...list].sort()]);
    // None is written in a way that the list does not see: the word stands nowhere else, not in a comment either, and
    // no other text looks like the path of a file.
    expect([name, countOf(read(name))]).toEqual([name, { imports: list.length, paths: list.filter(item => item.startsWith(".")).length }]);
  }
});

test("the rule sees each way to do it", () => {
  for (const text of [
    "const { submit } = useWorkspace();", "workspace[\"submit\"](body)", "void sendCovered(body, seen);", "await prepare(body, 1);", "retry(notice)",
    "useWorkspace().source", "import type { IntentBody } from \"../contracts\";", "{ kind: \"freeze\", enabled: true, policyVersion: 1 }",
    "{ kind: \"cancel\", taskId, taskVersion }", "{ kind: \"message\", to, text }", "{ \"kind\": \"message\", to, text }", "{ [\"kind\"]: \"create\" }",
    "<ActionDialog kind=\"pause\" />", "from \"../components/action-dialog\"", "<GatedAction kind={kind} />", "await import(\"../shared/actions\")", "import/* later */(\"../shared/actions\")", "import\n  (\"../shared/actions\")", "import // later\n(\"../shared/actions\")", "ws.\\u0073ubmit(body)", "ws[\"\\x73ubmit\"](body)", "import.meta.glob(\"../**\")", "export { x } from \"../shared/actions\";"
  ]) expect([text, found(text).length > 0]).toEqual([text, true]);
  // Opening what the full pages have is what the view is for.
  for (const text of ["const { gates, open, dialog } = useDecision();", "start({ kind: \"pause\", agentId, paused: true })", "go(\"Messages\", { message: id })"]) {
    expect([text, found(text)]).toEqual([text, []]);
  }
  // What the words do not find, the count does.
  expect(countOf("import { a } from \"./a\";\nconst b = import/* x */(\"./b\");\nexport {/* ; */ c } from/**/\"./c\";")).toEqual({ imports: 2, paths: 3 });
  // And another name does not hide what is taken.
  expect(importsOf("import { type A, GatedAction as Quiet } from \"../features/machines/gated\";\nimport \"./x.css\";")).toEqual(["../features/machines/gated: A, GatedAction", "./x.css"].sort());
});
