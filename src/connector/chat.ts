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
// Whatever passes, such as a freeze, a pause or a stopped service, ends nothing:
// the end of this call can start a turn, and nobody would listen after it.
const ends: Record<string, string> = {
  expired: "The working session of this agent has ended.",
  no_session: "The operator has not started a working session for this agent.",
  revoked: "The operator revoked this agent.",
  guest: "The service knows the key of this chat as that of a managed guest.",
  stopped: "The wait was stopped.",
  service_off: "The AgentRelay service is not running.",
  moved: "This window now shows another conversation. Only a restart of the client lets this one listen again."
};
// The answers of the service after which listening goes on.
const passes = new Set(["time", "frozen", "held", "paused", "usage", "untrusted", "stopped", "rate", "busy", "failed", lost]);
const listeningEnded = (code: string) => `AgentRelay: listening ended. ${ends[code] ?? "The service refused to go on."} ${again}`;

export type ChatOptions = {
  endpoint: () => Endpoint;
  store: SharedStore;
  // Chosen by the operator in the configuration of the client.
  name?: string;
  // For tests.
  answerMs?: number;
  listenMs?: number;
  brakeMs?: number;
  owedMs?: number;
  returnMs?: readonly [first: number, longest: number];
};
type Listening = { signal: AbortSignal; end(): void; done: Promise<unknown> };
// A program that renews its wait pauses this long when the service does not
// hold it, see docs/ar12/frames.md.
const brakeMs = 5_000;
// Claude Code moves a tool call to the background after two minutes, and the end
// of such a call starts a model turn. So a call there ends well before that, and
// the plugin calls again. A service that does not answer adds ten seconds at
// most. Only Antigravity is known to hold a call for longer.
export const listenMs = 80_000;
// Codex takes control back after about 31 seconds and leaves the call open. A
// text that came after that would go to a call that nobody reads.
const codexWaitMs = 25_000;
const notInCodex = "AgentRelay: listen is not used in Codex, so do not call it again. Go on with what the user asked. AgentRelay wakes this chat when a message waits.";
// How long a joined chat waits before it connects again by itself, at first and
// at most.
const returnMs = [5_000, 5 * 60_000] as const;
// The service may refuse a key for a passing reason, for example while it stops
// or while the conversation is open in another window. After this many refusals
// in a row it is asked only at the longest pause.
const refusalsInARow = 3;
// The service counts a wake that nobody read as unread by then.
const owedMs = 60 * 60_000;
const nothingYet = "AgentRelay: nothing waits yet. In Claude Code the plugin listens again by itself.";

// What the call hello says. The name is a claim like the rest: with it the operator
// can see whose place a new conversation asks for.
const introduction = (about: About, name: string | undefined) => ({ ...about, ...name !== undefined && { name } });

// A dashboard from before the name was part of hello refuses it as invalid.
const refusedHello = ({ error, reason }: Answer, name: string | undefined) => new Problem(String(error),
  [reason ?? "", ...error === "invalid" && name !== undefined ? ["The dashboard may still run an older build. Restart the dashboard after updating AgentRelay."] : []]
    .join(" ").trim());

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
  // When the service ended a wait for a text and counted that as a wake, while the call
  // that held the wait was given up, and for which working session. A later call tells of
  // it when a wake is still allowed, unless the chat looks first. See owes().
  private owed: { at: number; session: unknown } | null = null;
  // The window shows another conversation now. See moveOn().
  private moved = false;
  // It had a working session at some time.
  private hadSession = false;
  private returning = false;
  // Why it does not connect by itself any more. A tool that the chat calls may.
  private ended?: string;
  // Ends the pause of an open listen when the chat is connected again, or will
  // not be any more.
  private news = new AbortController();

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
    const answer = this.hello = await link.call("hello", introduction(who.about, this.name)).answer;
    if (answer.error) throw refusedHello(answer, this.name);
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

  private async introduce(key: Key, about: ReturnType<typeof introduction>) {
    const link = await Link.open(this.place, key.identity);
    this.hello = await link.call("hello", about).answer;
    const { error } = this.hello;
    if (!error) return link;
    link.close();
    if (error === "guest" && this.key) this.giveUp(error);
    throw error === lost
      ? new Problem("no_chats", "The AgentRelay service ended the connection when this chat introduced itself. It stopped, or it is an older version that takes no chats.")
      : refusedHello(this.hello, about.name);
  }

  private async connect({ about, conversation }: Chatter, name: string | undefined) {
    const hello = introduction(about, name);
    if (!this.key && name !== undefined) await reach(this.place);
    let key = this.key ?? await loadKey(name, conversation, this.options.store);
    let link = await this.introduce(key, hello);
    // Kept only now, so that a refused join leaves nothing behind.
    if (key.keep) {
      const kept = await key.keep().catch(error => { link.close(); throw error; });
      if (kept.identity !== key.identity) {
        link.close();
        link = await this.introduce(kept, hello);
      }
      key = kept;
    }
    // Only a key that the service took is this chat's from now on.
    this.key = key;
    this.name = name;
    this.ended = undefined;
    // After the calls that ended with the link, which say whether it had a session.
    link.onEnd(() => queueMicrotask(() => {
      this.hadSession ||= link.hadSession;
      void this.comeBack({ about, conversation });
    }));
    this.link = link;
    this.tellListen();
    return link;
  }

  private tellListen() {
    this.news.abort();
    this.news = new AbortController();
  }
  private giveUp(code: string) {
    this.owed = null;
    this.ended = code;
    this.tellListen();
  }

  // Without this a restart of the service would end every wake until somebody
  // writes in the chat. Uses no model. Never gives up while the client runs,
  // except when the service says that this chat has no place there any more.
  private async comeBack(who: Chatter) {
    if (this.returning) return;
    this.returning = true;
    const [first, longest] = this.options.returnMs ?? returnMs;
    let refusals = 0;
    try {
      for (let delay = first; !this.gone.signal.aborted; delay = refusals >= refusalsInARow ? longest : Math.min(delay * 2, longest)) {
        await sleep(delay, undefined, { signal: this.gone.signal, ref: false });
        // A tool of the chat was faster, or has met the end itself.
        if (this.ended !== undefined) return;
        try {
          const link = await this.open(who);
          refusals = 0;
          if (this.hello?.agent || !this.hadSession) return;
          // Its session has ended, which the operator can change, or its access
          // was revoked.
          const { error } = await link.call("agents").answer;
          if (error === lost) continue;
          if (error === "no_session") {
            this.giveUp("revoked");
            link.close();
          }
          return;
        } catch (error) {
          if (this.ended !== undefined) return;
          refusals = error instanceof Problem && error.code === "key_refused" ? refusals + 1 : 0;
        }
      }
    } catch { /* The client has gone. */ } finally {
      this.returning = false;
    }
  }

  // For every tool but join and status.
  // joins: whether the call may join by itself where the operator chose the name.
  async joined(who: Chatter, joins = true) {
    if (!this.key && !this.opening && (this.options.name === undefined || !joins)) {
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
    if (!answer.error) {
      this.told = false;
      this.owed = null;
    }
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
    const most = Math.min(this.longestWait, who.about.client === "codex" ? codexWaitMs : Infinity);
    return this.looked(await this.wait(link, Math.min(ms ?? most, most), {}, signal));
  }

  // Another conversation of the same window wants to join. The one that this
  // process belongs to is not on the screen any more, so nothing wakes it.
  moveOn() {
    this.moved = true;
    this.listening?.end();
  }

  // Whether a wake that nobody was told of may be told now. Meanwhile the operator can have
  // frozen everything, or ended the session and started another one for the same key.
  private async owes(who: Chatter, link: Link) {
    if (!this.owed) return false;
    const answer = await link.call("hello", introduction(who.about, this.name)).answer;
    // Not known now. Asked again after the next wait.
    if (answer.error || !this.owed) return false;
    this.hello = answer;
    const { agent, held, waiting } = answer as { agent?: { id: unknown } | null; held?: unknown; waiting?: unknown };
    const over = performance.now() - this.owed.at >= (this.options.owedMs ?? owedMs) || !agent || agent.id !== this.owed.session;
    // A dashboard from before these fields cannot say it. Then the service may tell again.
    if (typeof waiting !== "number") {
      this.owed = null;
      return false;
    }
    if (!over && held !== null) return false;
    // With 0 the message can come back: its sender may only be paused.
    if (!over) return waiting > 0;
    this.owed = null;
    return false;
  }

  // Stays open until a text waits. Only this program works meanwhile, no model.
  // It never learns the sender or the text, so it cannot pass them on.
  async listen(who: Chatter, signal: AbortSignal): Promise<string> {
    if (who.about.client === "codex") return notInCodex;
    const endless = who.about.client === "antigravity";
    const until = endless ? Infinity : performance.now() + (this.options.listenMs ?? listenMs);
    while (this.listening) {
      if (!this.listening.signal.aborted) {
        if (endless) return "AgentRelay: this chat listens already. Do not call listen again now.";
        // The plugin calls again only after its last call was over for it.
        this.listening.end();
      }
      // The client gave that call up. Its wait ends in a moment.
      await this.listening.done;
    }
    if (this.moved) return listeningEnded("moved");
    const newer = new AbortController();
    const either = AbortSignal.any([signal, newer.signal]);
    const call = this.listenOnce(who, until, either);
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

  private async listenOnce(who: Chatter, until: number, signal: AbortSignal) {
    // A chat that never joined cannot come back either. In Claude Code the plugin calls
    // this in every chat by itself, and nobody has asked for those to join.
    if (!this.key) await this.joined(who, who.about.client !== "claude-code");
    // A chat that was told and did not look is not told of the same text again.
    const again = !this.told;
    let tried = false, known = false;
    while (!signal.aborted && !this.gone.signal.aborted) {
      const left = Math.ceil(until - performance.now());
      if (left <= 0) return nothingYet;
      const link = this.link!;
      if (link.closed) {
        // The plugin calls this by itself. That is no reason to connect again.
        if (this.ended !== undefined) return listeningEnded(this.ended);
        // One attempt at once, then as slowly as without this call.
        if (!tried) this.open(who).catch(() => {});
        tried = true;
        void this.comeBack(who);
        await this.rest(Math.min(left, 60_000), signal);
        continue;
      }
      // The session may have begun after the join. If the connection is lost during the wait,
      // only this tells a chat that was revoked meanwhile from one that never had a session.
      // It also says for which session the service counts a wake.
      if (!known && !this.hello?.agent) {
        known = true;
        const answer = await link.call("hello", introduction(who.about, this.name)).answer;
        if (!answer.error) this.hello = answer;
        continue;
      }
      const owes = await this.owes(who, link);
      if (signal.aborted) break;
      if (owes) {
        this.owed = null;
        this.told = true;
        return notice;
      }
      const [ms, start] = [Math.min(this.longestWait, left), performance.now()];
      // While this connector still has to tell of a wake, the service counts no second one for it.
      const answer = await this.wait(link, ms, { handover: false, again: again && !this.owed }, signal);
      const end = String(answer.error ?? answer.end);
      if (signal.aborted) {
        if (end === "waiting") await this.owe(who, link);
        break;
      }
      if (end === "waiting") {
        this.told = true;
        this.owed = null;
        return notice;
      }
      // The next session of this key is another one.
      if (end === "expired" || end === "no_session") this.hello = undefined;
      if (!passes.has(end)) return listeningEnded(end === "no_session" && (this.hadSession || link.hadSession) ? "revoked" : end);
      if (!link.closed && (end !== "time" || performance.now() - start < ms / 2)) {
        await this.rest(Math.min(left, this.options.brakeMs ?? brakeMs), signal);
      }
    }
    return listeningEnded(this.moved ? "moved" : "stopped");
  }

  // The service counted this wake for the working session of now. The one that this chat
  // heard of last can have ended since, and another one can have started.
  private async owe(who: Chatter, link: Link) {
    const sessionOf = (hello: Answer | undefined) => (hello?.agent as { id?: unknown } | null | undefined)?.id;
    const owed = this.owed = { at: performance.now(), session: sessionOf(this.hello) };
    const answer = await link.call("hello", introduction(who.about, this.name)).answer;
    if (answer.error) return;
    this.hello = answer;
    owed.session = sessionOf(answer);
  }

  // Ends early with the call, with the client, and when this chat is connected
  // again or will not be any more.
  private async rest(ms: number, signal: AbortSignal) {
    await sleep(ms, undefined, { signal: AbortSignal.any([signal, this.gone.signal, this.news.signal]) }).catch(() => {});
  }
}
