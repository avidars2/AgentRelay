import type { Role } from "../contracts.js";

// What looks like a secret in a text. The service masks and refuses by this list,
// and the page warns by it. A heuristic for well-known shapes, including those the
// commit check of this repository knows. A match says nothing about whether the
// secret is real, and no match does not prove that a text holds none: unquoted or
// short passwords, JSON inside a JSON string, AWS secret keys, Basic authorization,
// hex tokens and split tokens pass.
export const secretShapes: readonly { name: string; shape: RegExp }[] = [
  { name: "a private key", shape: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g },
  { name: "an API key that starts with sk- or rk-", shape: /\b(?:sk|rk)-[A-Za-z0-9_-]{20,}/g },
  { name: "a GitHub token", shape: /\bgh[pousr]_[A-Za-z0-9]{20,}/g },
  { name: "a GitHub token", shape: /\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { name: "a Slack token", shape: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { name: "an AWS key id", shape: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: "a Google API key", shape: /\bAIza[0-9A-Za-z_-]{35}/g },
  { name: "a Bearer token", shape: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/g },
  { name: "a JSON web token", shape: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  // A quoted value of 12 or more characters. The key may be quoted too, as in JSON.
  { name: "a password or key in quotes", shape: /(?:password|api[_-]?key|access[_-]?token)["']?\s*[:=]\s*["'][^"']{12,}["']/gi }
];

// The kinds that a text seems to hold, each once. Never the matching part itself.
export const secretsIn = (text: string): string[] =>
  [...new Set(secretShapes.flatMap(({ name, shape }) => text.search(shape) < 0 ? [] : [name]))];
// For a sentence: “a GitHub token and a Slack token”.
export const secretText = (text: string) => secretsIn(text).join(" and ");

// What a remote browser sees where a text holds one of these shapes. The service masks
// messages in the same way (messages/redact.ts), and a test compares the two.
export const maskMark = "[redacted]";
export const masked = (text: string): string =>
  secretShapes.reduce((clean, { shape }) => clean.replace(shape, maskMark), text);
// Whether a text that a remote browser got holds the mark. One that has it by itself counts too,
// because the page could not tell the two apart.
export const hasMark = (text: string | null): boolean => text !== null && text.includes(maskMark);
// Where a text has to end when it is cut at end, so that the cut falls inside none of these
// shapes. The beginning of a token has no shape any more, so no mask would find it afterwards.
export function endBeforeSecret(text: string, end: number): number {
  const found: { from: number; to: number }[] = [];
  // One shape after the other, each in what the one before has left, as masked() does it.
  // places: where each character that is left stood in the text.
  let left = text, places = Array.from({ length: text.length + 1 }, (_, place) => place);
  for (const { shape } of secretShapes) {
    let next = "", start = 0;
    let kept: number[] = [];
    for (const match of left.matchAll(shape)) {
      const stop = match.index + match[0].length, from = places[match.index]!;
      found.push({ from, to: places[stop]! });
      next += left.slice(start, match.index) + maskMark;
      kept = kept.concat(places.slice(start, match.index), Array<number>(maskMark.length).fill(from));
      start = stop;
    }
    if (!start) continue;
    left = next + left.slice(start);
    places = kept.concat(places.slice(start));
  }
  // Again after each step back, because the new end can lie inside another one.
  for (;;) {
    const inside = found.find(({ from, to }) => from < end && end < to);
    if (!inside) return end;
    end = inside.from;
  }
}

// In place of the text, where the page names a message to tell one request from another.
export const secretMessage = "A message that looks like it holds a secret";
export const credentialRefusal = "This message looks like it holds a credential. Remove it, then send again.";
// The operator confirmed it, but one of its readers is not on this computer.
export const secretStaysHere = "Not sent. A message that looks like it holds a secret goes only to agents on this computer, " +
  "also when you confirmed it. This agent is on another one, or it is not known where it is.";
export const secretAtTheMachine = "Not sent. A message that looks like it holds a secret needs a confirmation of its own, at the computer that runs AgentRelay or with your passkey or password in a remote browser.";
// The confirmation is for the chats that the dialog named, and for no other.
export const secretOtherReaders = "Who would read this message changed since you confirmed it. " +
  "Look again at who gets it, then confirm it again.";
export const secretNeedsReader = (role: Role) => `No agent with a working session is the primary ${role} now, so nobody can be ` +
  `named who would read this message. It looks like it holds a secret. Choose a primary ${role} first, or write to one agent.`;
export const secretMoved = "Not sent. This message looks like it holds a secret, and its role went to another agent than the one you " +
  "confirmed it for. Send it again if the new one should read it.";
// While it waits. A revoked agent never comes back: its chat joins as a new one. The service calls a role free also when the session of its primary has ended.
export const secretWaits = (role: Role) => `No agent with a working session is the primary ${role} now. This message waits for the agent ` +
  "you confirmed it for and goes to no other. It fails if another one gets the role. If you revoked that agent, write it again.";
// Exactly these, in any order.
export const sameReaders = (named: readonly string[], readers: readonly string[]) =>
  named.length === readers.length && new Set(named).size === named.length && named.every(id => readers.includes(id));
export const secretEvidence = "It looks like it holds a secret. The operator was warned and confirmed that it should be sent.";
