// The frames that carry text between chats of two paired machines (#64), over
// the same link as those of managed guests. docs/ar12/frames.md, part 3, is the
// contract. A frame can be lost without any sign of it, so each side always
// names all that it has, until the other one has confirmed exactly that. None
// names a command, a task, a session or a conversation of a client.
import { createHash } from "node:crypto";
import { z } from "zod";
import { callLimits } from "./client-frames.js";

// Chats that one machine may name to another, and those of all machines here.
export const maxChats = 16;
export const maxChatsHere = 32;
// Texts of one direction in one list, and those of them that may be open.
export const maxListed = 100;
export const maxOpen = 64;
// Above every limit of a chain, so a text that is deeper needs no higher number.
export const deepest = 1_000;
export const folderLength = 200;
// Frames of one machine that are read in a minute. Each kind has its own, so
// nothing can use up those of the state, which says what is held or taken back.
export const framesPerMinute = { chat_list: 60, chat_text: 240, chat_state: 240 };
// How a machine paces its own lists and states: at most 50 and 180 in a minute.
// Each names everything, so only the newest one has to leave.
export const paces = { list: { atOnce: 20, everyMs: 2_000 }, state: { atOnce: 60, everyMs: 500 } };

const key = z.string().regex(/^[a-f0-9]{32}$/);
const client = z.enum(["claude-code", "codex", "antigravity", "other"]);
// What the chat says about itself, passed on by its machine. Nobody has checked it.
const claims = z.strictObject({
  client, version: z.string().regex(/^[\x20-\x7e]{1,64}$/).nullable(),
  folder: z.string().regex(/^[^\p{Cc}\p{Cs}]+$/u).max(folderLength).nullable()
});
// Codes only. A machine never chooses words that the other one shows.
export const carriedCodes = ["no_session", "expired", "paused", "usage", "untrusted", "unknown_agent", "no_route", "route_tier",
  "chain_ended", "write_limit", "reader_full", "copy_full", "credential", "invalid", "recalled", "old", "withdrawn", "closed", "own_limit"] as const;
export type CarriedCode = typeof carriedCodes[number];

const text = z.string().max(callLimits.text).refine(body => body.trim().length > 0 && !/\p{Cs}/u.test(body));
export const chatFrame = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("chat_list"), rev: key,
    chats: z.array(z.strictObject({ chat: key, connected: z.boolean(), claims: claims.nullable() })).max(maxChats) }),
  // from and to are names of chat_list, each chosen by the chat's own machine.
  z.strictObject({ op: z.literal("chat_text"), id: key, from: key, to: key, text, ageMs: z.int().min(0).max(1e12),
    depth: z.int().min(1).max(deepest), ack: z.boolean(), replyTo: key.nullable() }),
  // rev names this state, seen and listed the last ones that arrived. ask: the
  // sender has no confirmation of rev yet. out: texts of the sender. in: what
  // became of texts of the receiver. One that is not there never arrived.
  z.strictObject({ op: z.literal("chat_state"), rev: key, seen: key.nullable(), listed: key.nullable(), ask: z.boolean(),
    frozen: z.boolean(),
    out: z.array(z.strictObject({ id: key, want: z.enum(["go", "hold", "recall"]) })).max(maxListed),
    in: z.array(z.strictObject({ id: key, state: z.enum(["waiting", "delivered", "acknowledged", "unknown", "failed"]),
      code: z.enum(carriedCodes).nullable() })).max(maxListed) })
]);
export type ChatFrame = z.infer<typeof chatFrame>;
export type FrameOf<K extends ChatFrame["op"]> = Extract<ChatFrame, { op: K }>;
export const isChatFrame = (input: unknown) => !!input && typeof input === "object" && "op" in input &&
  chatFrame.options.some(option => option.shape.op.value === input.op);

const digest = (...parts: string[]) => createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 32);
// What one machine calls a chat of its own towards another one. It belongs to
// one working session, so a chat with a new one is somebody else there. Neither
// the session nor the key of the chat can be told from it.
export const chatName = (session: string, machine: string) => digest("agentrelay-ar12/chat-name", session, machine);
// Who that chat is here: the key that the operator grants a session to. Bound to
// the approved key of its machine, and never equal to the key of a guest.
export const chatKey = (machine: string, fingerprint: string, chat: string) =>
  digest("agentrelay-ar12/chat", machine, fingerprint, chat);
