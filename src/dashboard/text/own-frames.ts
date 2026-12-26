// The frames between two computers that one operator marked as his own (#64).
// docs/ar12/frames.md, part 3, is the contract. An older AgentRelay ignores
// them, so there the rules for any paired machine hold. v names the version of a
// frame. A field that this version does not know is ignored, so a later one can
// add to them. None names a key, a session or a conversation. own_task alone names a
// command, one of a builder, and its answer names tasks of the computer that gives it.
import { z } from "zod";
import { roles, sessionPresets } from "../../../dashboard/src/contracts.js";
import { callLimits } from "./client-frames.js";
import { maxChats } from "./chat-frames.js";
import { builderCommand, taskCodes } from "./task-frames.js";

// Frames of one computer that are read in a minute, and how one paces its state.
export const ownFramesPerMinute = { own_state: 60, own_text: 120, own_task: 120, own_answer: 120 };
export const ownPace = { atOnce: 20, everyMs: 2_000 };
export const nameLength = 40;
// How many of his messages from one computer are stored in an hour, whatever becomes of
// them. When a link comes back, ten may arrive at once for each of 16 chats, which is
// 160. That leaves more than one a minute for the rest of the hour.
export const ownTextsPerHour = 240;

const key = z.string().regex(/^[a-f0-9]{32}$/);
const role = z.enum(roles);
const tier = z.enum(["A", "B", "C"]);
// How long a session goes on. The clocks of two computers differ, so no time of
// day crosses. 0: it has ended there and can be extended there. One without an end says
// noEnd and the longest time. So a computer that does not know the word follows it for
// that long, and longer with each state that arrives.
const longest = Math.max(...sessionPresets);
const left = z.int().min(0).max(longest);
const text = z.string().max(callLimits.text).refine(body => body.trim().length > 0 && !/\p{Cs}/u.test(body));

export const ownFrame = z.discriminatedUnion("op", [
  // rev names this state and seen the last one that arrived. ask: the sender has
  // no confirmation of rev yet. mark: the sender's mark for the receiver, new each
  // time that its operator sets it, or null. yours: the receiver's mark as it
  // arrived over this link. grants: null until both marks arrived, because an
  // empty list says that no chat has a session any more.
  z.object({ op: z.literal("own_state"), v: z.literal(1), rev: key, seen: key.nullable(), ask: z.boolean(),
    mark: key.nullable(), yours: key.nullable(),
    // Every chat of the sender that the receiver should know, by its name on the link.
    grants: z.array(z.object({ chat: key, name: z.string().regex(/^[^\p{C}]+$/u).max(nameLength).nullable(), role, tier, left,
      noEnd: z.literal(true).optional(), paused: z.boolean() }).refine(({ left, noEnd }) => !noEnd || left === longest)).max(maxChats).refine(items => new Set(items.map(item => item.chat)).size === items.length).nullable(),
    routes: z.array(z.object({ from: role, to: role, tier })).max(roles.length ** 2)
      .refine(items => new Set(items.map(({ from, to }) => `${from} ${to}`)).size === items.length),
    // Chats of the receiver that own tasks of the sender, are its primary builder or
    // are paused there. A computer that leaves it out has an AgentRelay from before
    // own_task, and takes no task command.
    work: z.array(z.object({ chat: key, tasks: z.int().min(0).max(10_000), running: z.int().min(0).max(10_000), primary: z.boolean(),
      paused: z.boolean() }).refine(({ tasks, running }) => running <= tasks)).max(maxChats).refine(items => new Set(items.map(item => item.chat)).size === items.length).optional() }),
  // A text of the operator to a chat of the receiver (from null), or the answer of
  // a chat of the sender to such a text (to null). The answer names its text.
  z.object({ op: z.literal("own_text"), v: z.literal(1), id: key, from: key.nullable(), to: key.nullable(), text,
    ageMs: z.int().min(0).max(1e12), ack: z.boolean(), replyTo: key.nullable() })
    .refine(({ from, to, replyTo }) => (from === null) !== (to === null) && (to !== null || replyTo !== null)),
  // A chat of the sender asks for a task of the receiver. id is new for each try. from:
  // its name in grants. The receiver finds the session by it, and nothing else names one.
  z.object({ op: z.literal("own_task"), v: z.literal(1), id: key, from: key, command: builderCommand }),
  // The one answer. Which fields a result has depends on the command. See own-tasks.ts.
  z.object({ op: z.literal("own_answer"), v: z.literal(1), id: key, error: z.enum(taskCodes).nullable(), result: z.record(z.string(), z.unknown()).nullable() })
    .refine(({ error, result }) => (error === null) !== (result === null))
]);
export type OwnFrame = z.infer<typeof ownFrame>;
export type OwnState = Extract<OwnFrame, { op: "own_state" }>;
export type OwnText = Extract<OwnFrame, { op: "own_text" }>;
export type OwnTask = Extract<OwnFrame, { op: "own_task" }>;
export type OwnAnswer = Extract<OwnFrame, { op: "own_answer" }>;
export const isOwnFrame = (input: unknown): input is { op: OwnFrame["op"] } =>
  !!input && typeof input === "object" && "op" in input && typeof input.op === "string" && Object.hasOwn(ownFramesPerMinute, input.op);

// Stands for the operator at another computer of his, as the reader of an answer.
// It is no agent: no session, no route and no agent call can name it.
const at = "operator@";
export const operatorAt = (machine: string) => at + machine;
export const machineOfOperator = (agent: string) => agent.startsWith(at) ? agent.slice(at.length) : null;
