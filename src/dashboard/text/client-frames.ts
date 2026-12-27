// The calls of a connector and their answers. docs/ar12/frames.md is the
// contract. Change both together.
import { z } from "zod";
import { roles, type Delivery, type Message, type Role, type Tier } from "../../../dashboard/src/contracts.js";
import type { ChatEnd } from "../../../dashboard/src/shared/progress.js";
import { askLimits, type AskRefusalCode, type AskState, type TransferKind, type TransferRefusalCode, type TransferNews, type TransferState } from "../../../dashboard/src/shared/transfer.js";
import { bounds, messageId } from "../messages/input.js";
import type { Board, TaskRefusal } from "./own-tasks.js";
import type { Sender } from "./sender.js";
import { builderCommand } from "./task-frames.js";
import { askShape, transferIdShape } from "../transfer/contract.js";

export const callLimits = { text: bounds.text, waitMs: 45_000, texts: 10 } as const;
// The JSON of the texts in one answer.
export const textBytes = 25_000;
// The longest line that the service writes. A connector reads no longer one, also one from
// before role prompts could have 10,000 characters. A role prompt that takes most of it
// leaves less room for texts, or none. Those go on waiting.
export const answerBytes = 32_768;
// What is kept free beside the prompt and the texts: all other fields, and the reason.
export const fieldBytes = 500;

const id = z.int().min(1).max(2_147_483_647);
// Begins with a letter or digit, so nothing can read it as an option.
const token = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
// The id of a Codex thread. A thread can also have a name that a person chose,
// and Codex takes that in the same place. Two threads can have one name.
export const codexThread = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const opId = z.string().regex(/^[A-Za-z0-9._:-]{1,64}$/);
const base = { op: z.literal("text"), id };
// Half of a surrogate pair is no character, and would come back as another one.
const written = { opId, text: z.string().max(callLimits.text).refine(text => text.trim().length > 0 && !/\p{Cs}/u.test(text)),
  ack: z.boolean().default(false) };
const message = z.string().regex(messageId);

const claims = {
  client: z.enum(["claude-code", "codex", "antigravity", "other"]),
  version: z.string().regex(/^[\x20-\x7e]{1,64}$/).optional(),
  folder: z.string().regex(/^[^\p{Cc}\p{Cs}]+$/u).max(1_024).optional(),
  // The name of its key, as keyName in src/connector/key.ts.
  name: z.string().regex(/^[a-z0-9][a-z0-9.]{0,39}$/).optional(),
  wake: z.discriminatedUnion("route", [
    z.strictObject({ route: z.literal("none") }),
    z.strictObject({ route: z.literal("listen") }),
    z.strictObject({ route: z.literal("claude-code"), session: token }),
    z.strictObject({ route: z.literal("codex"), thread: z.string().regex(codexThread) })
  ]).default({ route: "none" })
};
const claimed = z.strictObject(claims);
// What an agent says about itself. Nobody has checked any of it. It may be used
// for this agent only, and gives no authority.
export type Claims = z.infer<typeof claimed>;

export const callFrame = z.discriminatedUnion("call", [
  z.strictObject({ ...base, call: z.literal("hello"), ...claims }),
  z.strictObject({ ...base, call: z.literal("agents") }),
  // Its own role and nobody else's, so there is nothing to name.
  z.strictObject({ ...base, call: z.literal("role") }),
  z.strictObject({ ...base, call: z.literal("send"), ...written,
    to: z.union([z.strictObject({ agent: z.string().regex(/^[^\s\p{Cc}]{1,64}$/u) }), z.strictObject({ role: z.enum(roles) })]),
    task: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,47}$/).optional() }),
  z.strictObject({ ...base, call: z.literal("inbox"), repeat: z.boolean().default(false), after: message.optional() })
    .refine(call => call.after === undefined || call.repeat),
  z.strictObject({ ...base, call: z.literal("wait"), ms: z.int().min(1).max(callLimits.waitMs).default(callLimits.waitMs),
    handover: z.boolean().default(true), again: z.boolean().default(false) })
    .refine(call => !call.again || !call.handover),
  z.strictObject({ ...base, call: z.literal("stop"), wait: id.optional() }),
  z.strictObject({ ...base, call: z.literal("reply"), ...written, message }),
  z.strictObject({ ...base, call: z.literal("acknowledge"), message }),
  // Other computers of the operator, and a command about a task of one of them. For
  // tasks of this computer a chat uses the task commands themselves.
  z.strictObject({ ...base, call: z.literal("computers") }),
  z.strictObject({ ...base, call: z.literal("task"), computer: z.string().regex(/^[a-f0-9]{32}$/), command: builderCommand }),
  // Files for a chat on another computer of the operator, and what became of the transfers of this chat. Nothing in
  // them says who asks. That is the agent whose key was proven on the connection.
  z.strictObject({ ...base, call: z.literal("transfer"), opId, what: askShape, to: z.strictObject({ agent: z.string().regex(/^[^\s\p{Cc}]{1,64}$/u) }),
    reason: z.string().max(askLimits.reason).refine(text => !/\p{Cs}/u.test(text)).optional(), message: message.optional() }),
  z.strictObject({ ...base, call: z.literal("transfers"), transfer: transferIdShape.optional() })
]);
export type Call = z.infer<typeof callFrame>;
export type CallOf<K extends Call["call"]> = Extract<Call, { call: K }>;

// Whether a frame is meant as a call. A guest never sends this field.
export const isCall = (input: unknown): input is { call: unknown } => !!input && typeof input === "object" && "call" in input;
// The id to answer a call that is not valid otherwise.
export const idOfCall = (input: object) => id.parse((input as { id?: unknown }).id);

export type RefusalCode = "invalid" | "hello_first" | "guest" | "rate" | "failed" | "claim_fixed" | "no_session"
  | StopCode | "busy" | "unknown_agent" | "unknown_task" | "unknown_message" | "self" | "no_route" | "route_tier"
  | "chain_ended" | "write_limit" | "reader_full" | "copy_full" | "credential" | "op_conflict" | TaskRefusal
  | "unknown_transfer" | AskRefusalCode | TransferRefusalCode;
// What keeps an agent from text in both directions.
export type StopCode = "expired" | "frozen" | "paused" | "usage" | "untrusted";
export type Stop = { code: StopCode; reason: string };

export type HandedText = {
  message: string;
  from: { agent: string; name: string | null; role: Role | null; tier: Tier | null ; computer?: string } & Sender;
  copy: boolean; repeat: boolean; kind: Message["kind"]; text: string; at: number;
  task: string | null; replyTo: string | null; ack: boolean;
};
export type WaitEnd = "texts" | "waiting" | "time" | "frozen" | "held" | "expired" | "stopped";
// What the operator set for the role of the chat that asks. Never part of a text.
// standing: whether it is the primary one of its role, in fixed words. workingSession:
// that it has one, in fixed words.
export type RolePart = { name: Role; tier: Tier; tierMeans: string; standing: string } & ({ workingSession: string; prompt: string; replaces?: string } | { reminder: string });
// unacknowledged: left out where a repeat brings the role prompt alone. A connector would
// say otherwise that asking again does not help.
// One transfer as its own chat sees it. What is absent the chat may not know, or there is none. words: why it ended.
export type ToldTransfer = { transfer: string; direction: "out" | "in"; state: TransferState; since: number; to: string; from?: string; kind?: TransferKind;
  path?: string | null; pathTooLong?: true; files?: number; bytes?: number; arrived?: { files: number; bytes: number }; notSent?: number; git?: true;
  end?: ChatEnd; words?: string; yourReason?: string };
// News of transfers for one answer to inbox, oldest first. It is no message: nothing in it can be answered or acknowledged. left: how many
// more lines wait. missing: how many gave way, because too many waited. The lines are facts of the service. Another
// computer chose the names in holds.data, and can have chosen the last name in path. pathTooLong stands in the place of a path that is too long for an answer.
export const newsLines = 10;
export type ToldNews = TransferNews & { pathTooLong?: true };
export type ToldTransfers = { lines: ToldNews[]; left: number; missing: number };
type Texts = { role?: RolePart; texts: HandedText[]; waiting: number; unacknowledged?: number };
export type Result =
  | { fingerprint: string; agent: { id: string; name: string | null; role: Role; tier: Tier; expires: number | null } | null;
      limits: typeof callLimits; held: "frozen" | "held" | null; waiting: number }
  | { agents: { id: string; name: string | null; role: Role; primary: boolean; mayWrite: boolean; takesFiles: boolean }[]; role?: RolePart }
  | { role: RolePart }
  | { message: string; repeat: boolean; deliveries: Delivery[]; role?: RolePart }
  // reason: texts wait, and a limit on wake-ups holds them back, or the role prompt left no room.
  | ({ reason?: string; transfers?: ToldTransfers } & Texts) | ({ end: WaitEnd; reason?: string } & Texts) | { end: WaitEnd; waiting: number }
  | { stopped: boolean }
  | { computers: Board[] } | { task: Record<string, unknown> }
  | { message: string; state: Delivery["state"]; role?: RolePart }
  // transfer: absent while nothing is decided. at: which of the paths in the call a refusal is about, counted from 0.
  | { transfer?: string; state: AskState; note: string; role?: RolePart }
  | { transfers: ToldTransfer[]; leftOut: number; older?: string; role?: RolePart }
  | { error: RefusalCode; reason: string; at?: number; role?: RolePart };
export type Answer = { op: "text"; id: number } & Result;

export const bytesOf = (value: object) => Buffer.byteLength(JSON.stringify(value));
// Whether this answer and its line break are a line that every connector reads, with any id.
export const fits = (result: Result) => bytesOf({ op: "text", id: 2_147_483_647, ...result }) < answerBytes;
// What leaves for an answer. A line that no connector reads would end the connection, and
// nobody would have seen what is in it, so a refusal goes in its place. No call is known
// that gets one.
export const lineOf = (id: number, result: Result): { frame: Answer; whole: boolean } => fits(result) ? { frame: { op: "text", id, ...result }, whole: true }
  : { frame: { op: "text", id, error: "failed", reason: "The answer is longer than a connector can read, so it was not sent. Tell the user." }, whole: false };
