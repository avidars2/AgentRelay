import { expect, test } from "vitest";
import type { WorkspaceView } from "../contracts";
import { fixture } from "../fixtures";
import { endWords, endWordsForChat, isTransferEnd, toldStates, wireEnds, type TransferEnd, type TransferProgress } from "./progress";
import { receivedRefusals } from "./received";
import { endedTransfer, transferNotices, transferRefusals, transferStates } from "./transfer";
import { clockOn } from "./format";
import { isOver, keyOf, nextLink, onlyEnds, partGoes, percent, sizeLine, soFar, stateLabel, stateNotes, stateWords, transferTitle, type AnyTransfer } from "./transfers";

const view = fixture("Files on the way");
const nameOf = (id: string) => [...view.agents, ...view.machines].find(item => item.id === id)?.name ?? id;
const get = (id: string, from: WorkspaceView = view) => structuredClone(from.transfers!.find(item => item.id === id)!);
const out = get("way-maps"), into = get("way-build");
const notes = (transfer: Parameters<typeof stateNotes>[1], stopped = true, at = view) => stateNotes(at, transfer, nameOf, stopped).join(" ");
const ends = [...Object.keys(transferNotices), ...Object.keys(transferRefusals), ...Object.keys(wireEnds), ...Object.keys(receivedRefusals).map(code => `here_${code}`), ...toldStates.map(state => `there_${state}`)]
  .filter(isTransferEnd);

test("each state has a word, and the two directions say who offered it", () => {
  expect(Object.keys(stateWords)).toEqual([...transferStates]);
  for (const state of transferStates) for (const transfer of [out, into]) expect(stateLabel(view, { ...transfer, state }, nameOf)).toMatch(/^[A-Z]/);
  expect(stateLabel(view, { ...out, state: "offered" }, nameOf)).toBe("Offered to Build laptop");
  expect(stateLabel(view, { ...into, state: "offered" }, nameOf)).toBe("Offered by Build laptop");
  expect(transferStates.filter(state => isOver({ state }))).toEqual([...endedTransfer]);
});

test("each reason has a sentence in every state that can have one", () => {
  expect(ends.length).toBeGreaterThan(60);
  // These two are the words for a chat, and he reads the page.
  const own: Partial<Record<TransferEnd, string>> = { refused: "You refused this transfer.", silenced: "You refused this transfer and want no more questions about files from this chat in its working session." };
  for (const reason of ends) for (const transfer of [out, into]) {
    for (const state of ["failed", "refused", "cancelled"] as const) expect(notes({ ...transfer, state, reason }), `${state} ${reason}`).toContain(own[reason] ?? endWords(reason));
    const paused = notes({ ...transfer, state: "paused", reason });
    expect(paused.endsWith(partGoes), reason).toBe(true);
    // What only stands still has not ended.
    expect(paused, reason).not.toMatch(/This transfer ended|for seven days\./);
    expect(paused, reason).toContain(onlyEnds(reason) ? "The workspace service did not say why." : endWords(reason));
  }
  for (const state of ["failed", "refused", "cancelled"] as const) expect(notes({ ...out, state, reason: null, saidBy: null })).toBe("The workspace service gave no reason.");
});

test("one that the limit of this computer keeps back says why, and when it ends if the service knows that", () => {
  const { limit_here } = wireEnds, endsAt = view.now + 7 * 60_000, waits = { ...out, state: "offered" as const, reason: "limit_here" as const };
  expect(notes({ ...waits, endsAt })).toBe(`${limit_here} If it has not started by ${clockOn(view, endsAt)}, it ends.`);
  // It was offered already, or it comes in: it waits longer than a yes.
  expect(notes(waits)).toBe(limit_here);
  expect(notes({ ...into, state: "offered", reason: "limit_here" })).toBe(limit_here);
  // Only the limit needs that sentence. The others are tried again by themselves.
  expect(notes({ ...waits, reason: "crowded", endsAt })).toBe(wireEnds.crowded);
});

test("one that is held says that it goes on, and that it needs a new link when no try is planned", () => {
  const held = { ...out, state: "paused" as const, reason: "held" as const };
  expect(notes({ ...held, nextTry: view.now + 60_000 } as typeof held)).toBe(`${wireEnds.held} ${partGoes}`);
  expect(notes({ ...held, needsLink: true })).toBe(`${wireEnds.held} ${nextLink} ${partGoes}`);
  expect(wireEnds.held).not.toMatch(/tried again/);
  // While it only has to get its name, the word is about the computer that receives.
  expect(notes({ ...into, state: "checking", reason: "held" })).toBe("This computer or one of the two chats is stopped for now.");
  expect(notes({ ...into, state: "checking", reason: "here_unmarked" })).toBe(endWords("here_unmarked"));
});

test("one that failed by a word of the other computer says so", () => {
  expect(notes({ ...out, state: "failed", reason: null, saidBy: "other_computer" })).toBe("It ended on Build laptop, and no reason came with that.");
});

test("without a reason a pause is told from what the page knows now, the widest first", () => {
  const paused = { ...out, state: "paused" as const, reason: null }, now = structuredClone(view);
  const why = () => notes(paused, true, now).replace(` ${partGoes}`, "");
  expect(why()).toBe("The workspace service did not say why.");
  now.agents.find(agent => agent.id === "sable")!.session!.paused = true;
  expect(why()).toBe("Sable is paused.");
  now.machines.find(machine => machine.id === "mobile")!.connected = false;
  expect(why()).toBe("Build laptop is not connected now.");
  now.frozen = true;
  expect(why()).toBe("Everything is frozen.");
  // A chat of the other computer says nothing about a pause here.
  now.frozen = false; now.machines.find(machine => machine.id === "mobile")!.connected = true;
  expect(notes({ ...into, state: "paused", reason: null, to: { chat: "iris", machine: "studio" } }, true, now)).toContain("did not say why");
});

test("missing space is told in whole GB and names the computer that has too little", () => {
  const space = { needed: 4_000_000_000, reserve: 20_000_000_000, missing: 3_000_000_000 }, numbers = "4 GB and a reserve of 20 GB are needed. 3 GB are missing.";
  expect(notes({ ...out, state: "paused", reason: "there_space", space })).toBe(`Build laptop has too little space. ${numbers} ${partGoes}`);
  expect(notes({ ...into, state: "failed", reason: "here_space", space })).toBe(`This computer has too little space. ${numbers}`);
  expect(notes({ ...out, state: "failed", reason: "there_space", space: null })).toBe("That computer has too little space.");
  // Numbers beside another reason are not shown.
  expect(notes({ ...out, state: "failed", reason: "digest", space })).toBe(endWords("digest"));
});

test("the sender says arrived only as the word of the other computer", () => {
  expect(notes({ ...out, state: "arrived", reason: null, saidBy: "other_computer" })).toBe("Build laptop says that everything arrived.");
  for (const saidBy of ["this_computer", null] as const) expect(notes({ ...out, state: "arrived", reason: null, saidBy })).toBe("Build laptop did not confirm this.");
  expect(notes({ ...into, state: "arrived", reason: null, saidBy: "this_computer" })).toBe("");
});

test("the other sentences below a state", () => {
  expect(notes({ ...out, state: "asked", reason: null })).toBe("It stopped, because your rules became stricter. It goes on after your yes under Approvals.");
  expect(notes({ ...out, state: "asked", reason: null }, false)).toBe("Your answer to it is still open under Approvals.");
  expect(notes({ ...out, state: "allowed", reason: null })).toBe("It starts when Build laptop is ready.");
  expect(notes({ ...out, state: "cancelled", reason: "stopped", saidBy: "this_computer" })).toBe("It was cancelled on this computer.");
  expect(notes({ ...out, state: "cancelled", reason: "stopped", saidBy: "other_computer" })).toBe("It was cancelled on Build laptop.");
  expect(notes({ ...out, state: "cancelled", reason: "over", saidBy: "this_computer" })).toBe(transferNotices.over);
  expect(notes({ ...out, state: "outcome_unknown", reason: null })).toBe("Nobody can tell whether it arrived. Look into the received folder on Build laptop before you send it again.");
  expect(notes({ ...into, state: "outcome_unknown", reason: null })).toBe("Nobody can tell whether it arrived. Look into the received folder before it is sent again.");
  for (const state of ["offered", "running", "checking"] as const) expect(notes({ ...out, state, reason: null })).toBe("");
});

test("a title names both sides, also when one of them is gone, and never the file", () => {
  expect(transferTitle(view, out, nameOf)).toBe("From Sable to Heron on Build laptop");
  expect(transferTitle(view, into, nameOf)).toBe("From Flint on Build laptop to Sable");
  expect(transferTitle(view, { ...out, from: { chat: "operator", machine: "studio" } }, nameOf)).toBe("From you to Heron on Build laptop");
  expect(transferTitle(view, { ...out, from: { chat: "f".repeat(32), machine: "studio" }, to: { chat: "x", machine: "gone" } }, nameOf))
    .toBe("From a chat that is not listed any more to a chat that is not listed any more on another computer");
  expect(keyOf(out)).not.toBe(keyOf({ ...out, machine: "mobile" }));
});

test("sizes and progress never say more than there is", () => {
  expect(sizeLine({ ...out, kind: "file" }, 1, 1)).toBe("File, 1 byte");
  expect(sizeLine({ ...out, kind: "files" }, 3, 48_000)).toBe("The first of 3 files, 48 kB in all");
  expect(sizeLine(out, 1_204, 312_000_000)).toBe("Folder, 1,204 files, 312 MB");
  const at = (done: number, all: number) => percent({ files: { done: 1, all: 2 }, bytes: { done, all } });
  expect([at(0, 10), at(999, 1_000), at(1_000, 1_000), at(12, 10)]).toEqual([0, 99, 100, 100]);
  // Empty files only: then the files count.
  expect(at(0, 0)).toBe(50);
  expect(percent({ files: { done: 0, all: 0 }, bytes: { done: 0, all: 0 } })).toBe(0);
  expect(soFar(out)).toBe("13 of 26 files, 24.2 MB of 48.3 MB");
});

test("an end that he caused here says what he did, and not what the folder alone would say", () => {
  expect(endWords("here_off")).toBe("This computer takes no files from the other one. Receiving was switched off, a mark or the pairing was taken back, or no received folder was chosen.");
  expect(endWords("here_changed")).toBe("The received folder is another one now, or it changed while AgentRelay used it.");
  // A chat hears of it what it heard before.
  expect(endWordsForChat("here_off")).toBe("This computer does not take files from the other one.");
});
