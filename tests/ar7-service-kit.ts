// The assembled service with approved folders. The files lie in a folder of the test, and the
// transfer itself is a double, because slice 4 brings the real one.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { TransferSize } from "../dashboard/src/shared/transfer.js";
import type { DecidedTransfer } from "../src/dashboard/transfer/desk.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { computer, ownFolder } from "./ar7-kit.js";
import { own } from "./ar12-own-kit.js";
import type { Service } from "./ar12-text-kit.js";

export const madeUp = (t: TestContext) => computer(t, ownFolder(t));

// Each action on approved folders once, and that on the record, as the page sends it.
export async function folderActions(f: Service, path: string) {
  confirmed(await f.submit({ kind: "folder_look", path }));
  const look = f.view().folderLook!;
  confirmed(await f.submit({ kind: "folder_add", lookId: look.id, path: look.path, users: { kind: "named", roles: ["builder"], agents: [] } }));
  const { id } = f.view().approvedFolders!.find(item => item.path === look.path)!;
  confirmed(await f.submit({ kind: "folder_users", folderId: id, folderVersion: 1, users: { kind: "every" } }));
  confirmed(await f.submit({ kind: "folder_secrets", folderId: id, folderVersion: 2, enabled: false }));
  confirmed(await f.submit({ kind: "folder_secrets", folderId: id, folderVersion: 2, enabled: true }));
  confirmed(await f.submit({ kind: "folder_check", folderId: id }));
  confirmed(await f.submit({ kind: "folder_remove", folderId: id }));
  confirmed(await f.submit({ kind: "record_clear" }));
}

// Sable on Studio, and Iris on another computer of the operator.
export async function sending(t: TestContext) {
  const made = madeUp(t), offers: TransferSize[] = [], sent: DecidedTransfer[] = [], told: string[] = [], control = { ready: true };
  const pair = await own(t, undefined, { places: made.places, port: {
    offer: async (_, size) => { offers.push(size); return true; }, ready: () => control.ready, make(transfer) { sent.push(transfer); }
  }, tell: (_, __, words) => { told.push(words); return true; } });
  const { host, sable, irisThere } = pair;
  const ask = (path: string, from = sable.id, to = irisThere) => host.app.files.ask(from, { what: { kind: "file", path }, to: { kind: "agent", id: to }, reason: "Iris needs it." });
  const question = async (path: string) => {
    const asked = await ask(path);
    assert.ok(asked.ok, JSON.stringify(asked));
    return host.view().transferQuestions!.find(row => row.id === asked.id)!;
  };
  return { ...made, ...pair, offers, sent, told, control, ask, question };
}
// Both answers to a question, as the page sends them.
export async function answers(t: TestContext) {
  const f = await sending(t), { host } = f, first = await f.question(f.put("users/me/work/art/river.png"));
  confirmed(await host.submit({ kind: "transfer_allow", questionId: first.id, questionVersion: first.version, add: null }));
  await until(() => f.sent.length === 1, "the transfer");
  const second = await f.question(f.put("users/me/work/art/hill.png"));
  confirmed(await host.submit({ kind: "transfer_refuse", questionId: second.id, silence: false }));
  return host;
}
