// One chat of this computer as an agent: its key, its connection and the wait
// that wakes it. Nothing is queued here. A call that cannot reach the service
// says so at once.
import type { CredentialStore } from "../dashboard/devices/credentials.js";
import type { Endpoint } from "../dashboard/sessions/ipc.js";
import type { About } from "./host.js";
import { keyName, loadKey, type Key } from "./key.js";
import { Link, lost, reach, type Answer } from "./link.js";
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
  store: CredentialStore;
  // Chosen by the operator in the configuration of the client.
  name?: string;
};

export class Chat {
  private key?: Key;
  private name?: string;
  private link?: Link;
  private hello?: Answer;
  private opening?: Promise<Link>;
  private listening = false;
  // The chat was told that a text waits and has not looked since.
  private told = false;

  constructor(private readonly options: ChatOptions) {
    if (options.name !== undefined && !keyName.test(options.name)) throw Error("Invalid name for the key");
  }

  close() { this.link?.close(); }

  async join(about: About, name?: string) {
    const fixed = this.key ? this.name : this.options.name;
    if (name !== undefined && (this.key || fixed !== undefined) && name !== fixed) {
      throw new Problem("name_fixed", fixed === undefined
        ? "This chat has joined without a name. Restart the connector to join with one."
        : "This connector already has another name for its key. One connector serves one chat with one key.");
    }
    await this.open(about, name);
    return this.greet(about);
  }

  // Says again who this is. The service answers with the working session of now.
  async greet(about: About) {
    const link = await this.open(about);
    const answer = this.hello = await link.call("hello", about).answer;
    if (answer.error) throw new Problem(String(answer.error), String(answer.reason ?? ""));
    const { kept, note } = this.key!;
    return { fingerprint: link.fingerprint, name: this.name ?? null, keyKept: kept, note, agent: answer.agent ?? null };
  }

  // The open connection. Joins again with the same key after a lost one. Calls
  // that come together share one attempt.
  open(about: About, name = this.name ?? this.options.name): Promise<Link> {
    if (this.link && !this.link.closed) return Promise.resolve(this.link);
    return this.opening ??= this.connect(about, name).finally(() => { this.opening = undefined; });
  }

  private async connect(about: About, name: string | undefined) {
    const { endpoint, store } = this.options;
    if (!this.key && name !== undefined) await reach(endpoint);
    const key = this.key ?? await loadKey(name, store);
    const link = await Link.open(endpoint, key.identity);
    const hello = await link.call("hello", about).answer;
    if (hello.error) {
      link.close();
      throw hello.error === lost
        ? new Problem("no_chats", "The AgentRelay service ended the connection when this chat introduced itself. It stopped, or it is an older version that takes no chats.")
        : new Problem(String(hello.error), String(hello.reason ?? ""));
    }
    // Only a key that the service took is this chat's from now on.
    this.key = key;
    this.name = name;
    this.hello = hello;
    return this.link = link;
  }

  // For every tool but join and status.
  async joined(about: About) {
    if (!this.key && this.options.name === undefined) {
      // Without the service, joining cannot help either.
      await reach(this.options.endpoint);
      throw new Problem("not_joined",
        "This chat has not joined AgentRelay, or its connector was restarted. Call join first, with the same name as before if it had one.");
    }
    return this.open(about);
  }

  private get longestWait() {
    const limits = this.hello?.limits as { waitMs?: unknown } | undefined;
    const ms = limits?.waitMs;
    return typeof ms === "number" && ms >= 1 && ms <= 45_000 ? ms : 45_000;
  }

  // Ends the wait in the service when the client gives the call up, so that no
  // text is handed to a call that nobody reads.
  private async wait(link: Link, ms: number, fields: object, signal: AbortSignal) {
    const { id, answer } = link.call("wait", { ms, ...fields }, ms);
    const stop = () => { if (!link.closed) void link.call("stop", { wait: id }).answer; };
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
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

  async read(about: About, repeat: boolean) {
    const link = await this.joined(about);
    return this.looked(await link.call("inbox", { repeat }).answer);
  }

  async waitForTexts(about: About, ms: number | undefined, signal: AbortSignal) {
    const link = await this.joined(about);
    return this.looked(await this.wait(link, Math.min(ms ?? this.longestWait, this.longestWait), {}, signal));
  }

  // Stays open until a text waits. Only this program works meanwhile, no model.
  // It never learns the sender or the text, so it cannot pass them on.
  async listen(about: About, signal: AbortSignal): Promise<string> {
    if (this.listening) return "AgentRelay: this chat listens already. Do not call listen again now.";
    this.listening = true;
    try {
      const link = await this.joined(about);
      // A chat that was told and did not look is not told of the same text again.
      const fields = { handover: false, again: !this.told };
      while (!signal.aborted) {
        const answer = await this.wait(link, this.longestWait, fields, signal);
        const end = String(answer.error ?? answer.end);
        if (end === "time") continue;
        if (end !== "waiting" || signal.aborted) return listeningEnded(end);
        this.told = true;
        return notice;
      }
      return listeningEnded("stopped");
    } catch (error) {
      if (error instanceof Problem && error.code in ends) return listeningEnded(error.code);
      throw error;
    } finally {
      this.listening = false;
    }
  }
}
