// One chat of this computer as an agent: its key, its connection and the wait
// that wakes it. Nothing is queued here. A call that cannot reach the service
// says so at once.
import { setTimeout as sleep } from "node:timers/promises";
import type { SharedStore } from "../dashboard/devices/credentials.js";
import type { Endpoint } from "../dashboard/sessions/ipc.js";
import type { About, Chatter } from "./host.js";
import { keyName, loadKey, type Key } from "./key.js";
import { Link, lost, reach, type Answer, type Place } from "./link.js";
import { Problem } from "./problem.js";

export const notice = "AgentRelay: a message waits. Call the inbox tool of agentrelay.";
const again = "Do not call listen again until the user asks.";
// Fixed words for each way that listening can end. The service gives a reason
// too, but a tool that wakes a chat says nothing that it did not write itself.
const ends: Record<string, string> = {
  frozen: "The operator froze the workspace or this machine.",
  held: "The operator paused this agent, its usage is used up, or its machine is not trusted.",
  paused: "The operator paused this agent.",
  usage: "This agent reported that its usage is used up.",
  untrusted: "The machine of this agent is not trusted.",
  expired: "The working session of this agent has ended.",
  no_session: "The operator has not started a working session for this agent.",
  stopped: "The wait was stopped.",
  service_off: "The AgentRelay service is not running.",
  [lost]: "The connection to the AgentRelay service ended. The service stopped, or the operator revoked this agent."
};
const listeningEnded = (code: string) => `AgentRelay: listening ended. ${ends[code] ?? "The service refused to go on."} ${again}`;

export type ChatOptions = {
  endpoint: () => Endpoint;
  store: SharedStore;
  // Chosen by the operator in the configuration of the client.
  name?: string;
  // For tests.
  answerMs?: number;
  listenMs?: number;
};
type Listening = { signal: AbortSignal; end(): void; done: Promise<unknown> };
// A program that renews its wait pauses this long when the service does not
// hold it, see docs/ar12/frames.md.
const brakeMs = 5_000;
// Claude Code gives up a tool call after 30 minutes without an answer, and may
// not say so. Its plugin calls again, so a call there ends well before that.
const claudeListenMs = 20 * 60_000;
const nothingYet = "AgentRelay: nothing waits yet. The plugin listens again by itself.";

export class Chat {
  private key?: Key;
  private name?: string;
  private link?: Link;
  private hello?: Answer;
  private opening?: { name: string | undefined; link: Promise<Link> };
  private listening?: Listening;
  private readonly gone = new AbortController();
  private readonly place: Place;
  // The chat was told that a text waits and has not looked since.
  private told = false;

  constructor(private readonly options: ChatOptions) {
    if (options.name !== undefined && !keyName.test(options.name)) throw Error("Invalid name for the key");
    this.place = { endpoint: options.endpoint, gone: this.gone.signal, answerMs: options.answerMs ?? 10_000 };
  }

  // The client has gone. Nothing may keep the process or its key after that,
  // also not a join that is still under way.
  close() { this.gone.abort(); }

  async join(who: Chatter, name?: string) {
    // A join that is still under way has chosen the name already.
    const settled = this.key !== undefined || this.opening !== undefined;
    const chosen = this.key ? this.name : this.opening ? this.opening.name : this.options.name;
    if (name !== undefined && name !== chosen && (settled || chosen !== undefined)) {
      throw new Problem("name_fixed", chosen === undefined
        ? "This chat has joined without a name. Restart the connector to join with one."
        : "This connector already has another name for its key. One connector serves one chat with one key.");
    }
    await this.open(who, name);
    return this.greet(who);
  }

  // Says again who this is. The service answers with the working session of now.
  async greet(who: Chatter) {
    const link = await this.open(who);
    const answer = this.hello = await link.call("hello", who.about).answer;
    if (answer.error) throw new Problem(String(answer.error), String(answer.reason ?? ""));
    const { kept, note } = this.key!;
    return { fingerprint: link.fingerprint, name: this.name ?? null, keyKept: kept, note, agent: answer.agent ?? null };
  }

  // The open connection. Joins again with the same key after a lost one. Calls
  // that come together share one attempt.
  open(who: Chatter, name = this.name ?? this.options.name): Promise<Link> {
    if (this.link && !this.link.closed) return Promise.resolve(this.link);
    this.opening ??= { name, link: this.connect(who, name).finally(() => { this.opening = undefined; }) };
    return this.opening.link;
  }

  private async introduce(key: Key, about: About) {
    const link = await Link.open(this.place, key.identity);
    this.hello = await link.call("hello", about).answer;
    const { error, reason } = this.hello;
    if (!error) return link;
    link.close();
    throw error === lost
      ? new Problem("no_chats", "The AgentRelay service ended the connection when this chat introduced itself. It stopped, or it is an older version that takes no chats.")
      : new Problem(String(error), String(reason ?? ""));
  }

  private async connect({ about, conversation }: Chatter, name: string | undefined) {
    if (!this.key && name !== undefined) await reach(this.place);
    let key = this.key ?? await loadKey(name, conversation, this.options.store);
    let link = await this.introduce(key, about);
    // Kept only now, so that a refused join leaves nothing behind.
    if (key.keep) {
      const kept = await key.keep().catch(error => { link.close(); throw error; });
      if (kept.identity !== key.identity) {
        link.close();
        link = await this.introduce(kept, about);
      }
      key = kept;
    }
    // Only a key that the service took is this chat's from now on.
    this.key = key;
    this.name = name;
    return this.link = link;
  }

  // For every tool but join and status.
  async joined(who: Chatter) {
    if (!this.key && !this.opening && this.options.name === undefined) {
      // Without the service, joining cannot help either.
      await reach(this.place);
      throw new Problem("not_joined",
        "This chat has not joined AgentRelay, or its connector was restarted. Call join first, with the same name as before if it had one.");
    }
    return this.open(who);
  }

  private get longestWait() {
    const limits = this.hello?.limits as { waitMs?: unknown } | undefined;
    const ms = limits?.waitMs;
    return typeof ms === "number" && ms >= 1 && ms <= 45_000 ? ms : 45_000;
  }

  // Ends the wait in the service when the client gives the call up, so that no
  // text is handed to a call that nobody reads.
  private async wait(link: Link, ms: number, fields: object, signal: AbortSignal): Promise<Answer> {
    // Given up while this chat was still joining.
    if (signal.aborted) return { end: "stopped" };
    const { id, answer } = link.call("wait", { ms, ...fields }, ms);
    const stop = () => { if (!link.closed) void link.call("stop", { wait: id }).answer; };
    signal.addEventListener("abort", stop, { once: true });
    try {
      return await answer;
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }

  private looked(answer: Answer) {
    if (!answer.error) this.told = false;
    return answer;
  }

  async read(who: Chatter, repeat: boolean, after?: string) {
    const link = await this.joined(who);
    const answer = await link.call("inbox", { repeat, ...(after === undefined ? {} : { after }) }).answer;
    // Old texts again are no look at what waits.
    return repeat ? answer : this.looked(answer);
  }

  async waitForTexts(who: Chatter, ms: number | undefined, signal: AbortSignal) {
    const link = await this.joined(who);
    return this.looked(await this.wait(link, Math.min(ms ?? this.longestWait, this.longestWait), {}, signal));
  }

  // Stays open until a text waits. Only this program works meanwhile, no model.
  // It never learns the sender or the text, so it cannot pass them on.
  async listen(who: Chatter, signal: AbortSignal): Promise<string> {
    while (this.listening) {
      if (!this.listening.signal.aborted) {
        if (who.about.client !== "claude-code") return "AgentRelay: this chat listens already. Do not call listen again now.";
        // The plugin calls again only after its last call was over for it.
        this.listening.end();
      }
      // The client gave that call up. Its wait ends in a moment.
      await this.listening.done;
    }
    const newer = new AbortController();
    const either = AbortSignal.any([signal, newer.signal]);
    const call = this.listenOnce(who, either);
    const entry = this.listening = { signal: either, end: () => newer.abort(), done: call.catch(() => {}) };
    try {
      return await call;
    } catch (error) {
      if (error instanceof Problem && error.code in ends) return listeningEnded(error.code);
      throw error;
    } finally {
      if (this.listening === entry) this.listening = undefined;
    }
  }

  private async listenOnce(who: Chatter, signal: AbortSignal) {
    const link = await this.joined(who);
    // A chat that was told and did not look is not told of the same text again.
    const fields = { handover: false, again: !this.told };
    const until = who.about.client === "claude-code" ? performance.now() + (this.options.listenMs ?? claudeListenMs) : Infinity;
    while (!signal.aborted) {
      if (performance.now() >= until) return nothingYet;
      const [ms, start] = [this.longestWait, performance.now()];
      const answer = await this.wait(link, ms, fields, signal);
      const end = String(answer.error ?? answer.end);
      if (end === "time") {
        if (performance.now() - start < ms / 2) {
          await sleep(brakeMs, undefined, { signal: AbortSignal.any([signal, this.gone.signal]) }).catch(() => {});
        }
        continue;
      }
      if (end !== "waiting" || signal.aborted) return listeningEnded(end);
      this.told = true;
      return notice;
    }
    return listeningEnded("stopped");
  }
}
