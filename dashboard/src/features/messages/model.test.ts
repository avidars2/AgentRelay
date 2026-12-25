import { expect, test } from "vitest";
import type { Message } from "../../contracts";
import { fixture } from "../../fixtures";
import { plainText } from "../../shared/plain-text";
import { held } from "../../shared/held";
import {
  addressKey, addressLabel, barrier, complete, conversations, countDeliveries, deliveryText, excerpt, kindText, reach,
  recipientLabel, roleWait
} from "./model";

const view = fixture("Laptop offline");
const message = (id: string, to: Message["to"], at: number): Message => ({
  id, sender: "iris", kind: "message", to, text: id, at, taskId: null, replyTo: null, ackRequested: false, deliveries: []
});

test("an address is one conversation, and a group does not depend on order", () => {
  expect(addressKey({ kind: "group", ids: ["sable", "flint", "sable"] }))
    .toBe(addressKey({ kind: "group", ids: ["flint", "sable"] }));
  expect(addressKey({ kind: "agent", id: "flint" })).not.toBe(addressKey({ kind: "group", ids: ["flint"] }));
  const found = conversations({ ...view, messages: [
    message("late", { kind: "agent", id: "flint" }, 30),
    message("first", { kind: "group", ids: ["sable", "flint"] }, 10),
    message("early", { kind: "agent", id: "flint" }, 5),
    message("second", { kind: "group", ids: ["flint", "sable"] }, 20),
    message("role", { kind: "role", role: "builder" }, 1)
  ] });
  expect(found.map(item => item.messages.map(row => row.id))).toEqual([["early", "late"], ["first", "second"], ["role"]]);
  expect(found.map(item => item.latest.id)).toEqual(["late", "second", "role"]);
});

test("every seeded message belongs to exactly one conversation", () => {
  const found = conversations(view);
  expect(found.flatMap(item => item.messages).map(item => item.id).sort())
    .toEqual(view.messages.map(item => item.id).sort());
  expect(new Set(found.map(item => item.to.kind))).toEqual(new Set(["agent", "role", "group"]));
});

test("an address is incomplete until it names a recipient", () => {
  expect(complete({ kind: "agent", id: "" })).toBeNull();
  expect(complete({ kind: "role", role: "" })).toBeNull();
  expect(complete({ kind: "group", ids: ["flint"] })).toBeNull();
  expect(complete({ kind: "group", ids: ["flint", "flint"] })).toBeNull();
  expect(complete({ kind: "group", ids: ["flint", "sable"] })).toEqual({ kind: "group", ids: ["flint", "sable"] });
  expect(complete({ kind: "role", role: "reviewer" })).toEqual({ kind: "role", role: "reviewer" });
});

test("a role reaches only its primary session, and unknown agents are named", () => {
  expect(reach(view, { kind: "role", role: "builder" }).agents.map(agent => agent.id)).toEqual(["flint"]);
  const nobody = { ...view, agents: view.agents.map(agent => ({ ...agent, primary: false })) };
  expect(reach(nobody, { kind: "role", role: "builder" })).toEqual({ agents: [], missing: [] });
  const group = reach(view, { kind: "group", ids: ["sable", "gone", "sable"] });
  expect(group.agents.map(agent => agent.id)).toEqual(["sable"]);
  expect(group.missing).toEqual(["gone"]);
});

// The same view with every machine in contact.
const near = { ...view, machines: view.machines.map(machine => ({ ...machine, trust: "paired" as const, connected: true })) };

test("a revoked agent holds no role and is never reachable, and an ended session is not reachable now", () => {
  const flint = view.agents.find(agent => agent.id === "flint")!;
  expect(barrier(near, flint)).toBeNull();
  const revoked = { ...flint, primary: true, session: null };
  const without = { ...view, agents: view.agents.map(agent => agent.id === "flint" ? revoked : agent) };
  expect(reach(without, { kind: "role", role: "builder" }).agents).toEqual([]);
  expect(barrier(without, revoked)).toMatchObject({ never: true, short: "no working session" });
  const ended = { ...flint, session: { expires: view.now, paused: false } };
  expect(barrier(view, ended)).toEqual({ never: true, short: "working session ended", text: `Cannot receive messages. ${held.ended}` });
  // Only a guest has a text session to connect again.
  for (const kind of ["client", "remote"] as const) expect(barrier(view, { ...ended, kind })!.text).toBe(`Cannot receive messages. ${held.over}`);
  // What the client cannot do comes first. No session changes that.
  expect(barrier(view, { ...ended, messaging: { available: false, reason: "No inbox." } }))
    .toEqual({ never: true, short: "cannot receive messages", text: "Cannot receive messages. No inbox." });
});

test("a message to a paused or used-up agent waits, and an ended session or no inbox is told first", () => {
  const flint = view.agents.find(agent => agent.id === "flint")!;
  const paused = { ...flint, session: { ...flint.session!, paused: true } };
  const used = { ...flint, usage: { used: 5, limit: 5, unit: "requests", resetsAt: null } };
  expect(barrier(view, paused)).toMatchObject({ never: false, text: "Paused, so a message waits until you resume it. If it still waits after two hours, it fails and is not sent." });
  expect(barrier(view, used)).toMatchObject({ never: false, short: "usage used up, a message waits", text: expect.stringContaining("after two hours") });
  // A limit that is not reported stops nothing.
  expect(barrier(near, { ...used, usage: { ...used.usage, limit: null } })).toBeNull();
  expect(barrier(view, { ...paused, session: { expires: view.now, paused: true } }))
    .toMatchObject({ never: true, short: "working session ended" });
  expect(barrier(view, { ...paused, messaging: { available: false, reason: "No inbox." } })).toMatchObject({ never: true });
});

test("for an agent on another computer no time of this computer is promised", () => {
  const paired = fixture("Paired computers");
  const heron = { ...paired.agents.find(agent => agent.id === "heron")!, messaging: { available: true } as const };
  const barred = barrier({ ...paired, frozen: true }, heron)!;
  expect(barred.text).toMatch(/If it waits too long, it fails\. Once Build laptop has it, the time that is set there counts\.$/);
  expect(barred.text).not.toMatch(/hour/);
});

test("a role without a working primary makes a message wait, and says for whom", () => {
  expect(roleWait(view, "builder")).toBeNull();
  const flint = (change: object) => ({ ...view, agents: view.agents.map(agent => agent.id === "flint" ? { ...agent, ...change } : agent) });
  for (const without of [flint({ primary: false }), flint({ session: null })]) {
    expect(roleWait(without, "builder")).toBe("No chat is the primary builder now. A message waits for the next one. " +
      "If it still waits after two hours, it fails and is not sent.");
  }
  expect(roleWait(flint({ session: { expires: view.now, paused: false } }), "builder"))
    .toMatch(/session of Flint has ended.*until you extend it or another chat becomes primary builder.*after two hours/);
});

test("a chat of another computer does not end the wait for a primary builder or orchestrator", () => {
  const paired = fixture("Paired computers");
  const vacate = (role: string) => ({ ...paired, agents: paired.agents.map(agent => agent.role === role ? { ...agent, primary: false } : agent) });
  // Moss is a builder and Heron a reviewer, both on other computers.
  expect(roleWait(vacate("builder"), "builder"))
    .toMatch(/primary builder now\..*A chat on another computer does not count: this computer needs a primary builder of its own\. If it still waits/);
  expect(roleWait(vacate("orchestrator"), "orchestrator")).not.toMatch(/another computer/);
  expect(roleWait(vacate("reviewer"), "reviewer")).not.toMatch(/another computer/);
});

test("a former holder is not named as the recipient of what waits for its role", () => {
  const name = (id: string) => view.agents.find(agent => agent.id === id)?.name ?? id;
  const role = { kind: "role", role: "builder" } as const;
  const label = (agent: string, state: "queued" | "delivered" | "failed") =>
    recipientLabel(view, role, { agent, state, reason: null }, name);
  expect(label("flint", "queued")).toBe("Flint");
  expect(label("sable", "queued")).toBe("Next primary builder");
  expect(label("next primary builder", "failed")).toBe("Next primary builder");
  // It never left, so it failed for the role and not for a former holder.
  expect(label("sable", "failed")).toBe("Builder role");
  expect(label("flint", "failed")).toBe("Flint");
  // What it received before stays its own.
  expect(label("sable", "delivered")).toBe("Sable");
  expect(recipientLabel(view, { kind: "agent", id: "sable" }, { agent: "sable", state: "queued", reason: null }, name)).toBe("Sable");
});

test("only accepted reads as taken on, and a missing reason stays missing", () => {
  expect(deliveryText({ state: "delivered", reason: null }, false).detail).toMatch(/not acceptance/);
  expect(deliveryText({ state: "delivered", reason: null }, true).detail).toMatch(/No acknowledgment yet/);
  expect(deliveryText({ state: "acknowledged", reason: null }, true).detail).toMatch(/not acceptance/);
  expect(deliveryText({ state: "accepted", reason: null }, true)).toMatchObject({ label: "Accepted", tone: "ok" });
  for (const state of ["failed", "unsupported", "unknown"] as const) {
    expect(deliveryText({ state, reason: null }, false).detail).toBeNull();
    expect(deliveryText({ state, reason: null }, false).tone).not.toBe("ok");
  }
  expect(deliveryText({ state: "queued", reason: "Flint is offline." }, false).detail).toBe("Flint is offline.");
});

test("characters that hide or turn text around are drawn, and lines, tabs and emoji stay", () => {
  expect(plainText("safe\u202e txt.exe\u200b\u{e0041}\u0007")).toBe("safe\\u202e txt.exe\\u200b\\udb40\\udc41\\u0007");
  const whole = "one\r\n\ttwo \u26a0\ufe0f \u{1f469}\u{1f3fd}\u200d\u{1f4bb} \u{1f3f3}\ufe0f\u200d\u{1f308}";
  expect(plainText(whole)).toBe(whole);
  // The same characters where no emoji needs them.
  expect(plainText("pass\u200dword\ufe0f")).toBe("pass\\u200dword\\ufe0f");
  // A keycap needs it. A digit alone and a flag never do, or two names would look the same.
  expect(plainText("\u{1f1e8}\u{1f1ed} \u{1f1e8}\u{1f1ed}\ufe0f")).toBe("\u{1f1e8}\u{1f1ed} \u{1f1e8}\u{1f1ed}\\ufe0f");
  for (const emoji of ["2\ufe0f\u20e3 #\ufe0f\u20e3 *\ufe0f\u20e3"]) expect(plainText(emoji)).toBe(emoji);
  for (const sign of ["2", "#", "*"]) expect(plainText(`Builder ${sign}\ufe0f`)).toBe(`Builder ${sign}\\ufe0f`);
  expect(excerpt("a\u202eb")).toBe("a\\u202eb");
  // These three count as spaces, and still hide something.
  expect(excerpt("\ufeffone\u2028two\u2029")).toBe("\\ufeffone\\u2028two\\u2029");
  // A cut leaves no half of a character, and nothing hidden at its end.
  expect(excerpt("abc\u{1f4bb}def", 5)).toBe("abc\u{1f4bb}…");
  expect(excerpt("abc\u{1f469}\u200d\u{1f4bb}def", 6)).toBe("abc\u{1f469}\\u200d…");
});

test("labels name the human, the kind and the address", () => {
  expect(kindText({ sender: "operator", kind: "instruction" })).toBe("Human instruction");
  expect(kindText({ sender: "iris", kind: "instruction" })).toBe("Agent instruction");
  expect(kindText({ sender: "iris", kind: "correction" })).toBe("Correction");
  const name = (id: string) => id.toUpperCase();
  expect(addressLabel({ kind: "role", role: "builder" }, name)).toBe("Builder role");
  expect(addressLabel({ kind: "group", ids: ["a", "b", "a"] }, name)).toBe("A, B");
  expect(excerpt("one\n\n two   three", 9)).toBe("one two…");
  expect(countDeliveries(view.messages, "queued")).toBe(3);
});

test("the reason that the service gives first is told first", () => {
  const flint = view.agents.find(agent => agent.id === "flint")!;
  const paused = { ...flint, session: { ...flint.session!, paused: true } };
  const used = { ...flint, usage: { used: 5, limit: 5, unit: "requests", resetsAt: null } };
  const there = (change: object, more: object = {}) => ({ ...view, ...more,
    machines: view.machines.map(machine => machine.id === flint.machine ? { ...machine, ...change } : machine) });
  const queued = (...reasons: (string | null)[]) => ({ ...near, messages: reasons.map(reason => ({ ...view.messages[0]!,
    deliveries: [{ agent: "flint", state: "queued" as const, reason }] })) });
  const waits = (reason: string) => ({ never: false, text: `A message waits. ${reason} If it still waits after two hours, it fails and is not sent.` });
  const gone = there({ connected: false });
  expect(barrier(there({ connected: false }, { frozen: true }), paused)).toMatchObject(waits(held.frozen));
  expect(barrier(gone, paused)!.short).toBe("paused, a message waits");
  expect(barrier(gone, used)!.short).toBe("usage used up, a message waits");
  expect(barrier(there({ connected: false, trust: "changed" }), flint)).toMatchObject(waits(held.untrusted));
  expect(barrier(gone, flint)).toMatchObject(waits(held.offline));
  // Nothing is claimed about a contact that is not known.
  expect(barrier(there({ connected: null }), flint)).toBeNull();
  expect(barrier(queued(held.sent), flint)).toMatchObject(waits(held.busy));
  expect(barrier(queued(held.busy), flint)).toMatchObject(waits(held.busy));
  // A row from before the update holds the old words, and the hint says the new ones.
  expect(barrier(queued("The session is answering an earlier text. This one waits its turn."), flint)).toMatchObject(waits(held.busy));
  expect(barrier(queued(held.sent, held.frozenThere), flint)).toMatchObject(waits(held.frozenThere));
  expect(barrier(queued(null), flint)).toBeNull();
  expect(barrier(queued(held.sent), { ...flint, id: "somebody" })).toBeNull();
});
