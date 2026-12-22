import { Store } from "../src/store.js";

// Exit before acknowledging a committed change, without closing SQLite.
const [, , db, id, step] = process.argv;
const store = new Store(db!);
if (step === "submit") {
  store.pair("game", "a");
  store.pair("unreal", "b");
  store.change(store.session("a")!, { op: "submit", id: id! });
} else {
  const unreal = store.session("b")!;
  store.change(unreal, { op: "ack", id: id! });
  store.change(unreal, { op: "claim", id: id! });
  if (step === "reply") store.change(unreal, { op: "reply", id: id!, sha: "f".repeat(40) });
}
process.exit(75);
