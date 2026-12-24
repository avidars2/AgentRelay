import { z } from "zod";
import { model } from "./neon.js";

// Turns per pairing and characters per text. Shared with callers so they
// can say why a text does not fit without repeating the numbers.
export const limits = { turns: 20, input: 1600, output: 3200 } as const;
const owner = z.uuid();
const id = z.int().min(1).max(limits.turns);
const message = z.string().trim().min(1).max(limits.input);
const response = z.string().trim().min(1).max(limits.output);
export const request = z.strictObject({ kind: z.literal("ask"), owner, id, text: message });
export const incoming = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("online"), owner, model: z.literal(model) }),
  z.strictObject({ kind: z.literal("answer"), owner, id, text: response }),
  z.strictObject({ kind: z.literal("unknown"), owner, id })
]);
type Send = (packet: object) => boolean;
export type CoordinationEvent =
  | { event: "online"; model: string; resumed: boolean }
  | { event: "answer"; id: number; text: string }
  | { event: "unknown"; id: number };

// One ordered, text-only conversation. Reconnect can retransmit the same
// request to its bound worker, never reassign it to a replacement.
export class Coordinator {
  private owner?: string;
  private pending?: z.infer<typeof request>;
  private count = 0;
  private frozen = false;
  private failed = false;
  private online = false;

  constructor(private send: Send, private show: (data: CoordinationEvent) => void) {}

  // The bound worker. With a turn id it names one request for replay.
  worker() { return this.owner; }

  disconnected() { this.online = false; }

  freeze(enabled: boolean) {
    this.frozen = enabled;
    if (!enabled && this.pending && this.online && !this.failed) this.send(this.pending);
  }

  ask(text: string) {
    if (!this.online || this.frozen || this.failed || this.pending || !this.owner) {
      throw Error("Unavailable");
    }
    const next = request.parse({ kind: "ask", owner: this.owner, id: this.count + 1, text });
    this.pending = next;
    this.count++;
    this.send(next);
    return next.id;
  }

  receive(packet: unknown) {
    const data = incoming.parse(packet);
    if (this.failed || (this.owner && this.owner !== data.owner)) {
      this.failed = true;
      throw Error("Owner changed");
    }
    if (data.kind === "online") {
      if (this.online) throw Error("Already online");
      const resumed = !!this.owner;
      this.owner = data.owner;
      this.online = true;
      this.show({ event: "online", model, resumed });
      if (this.pending && !this.frozen) this.send(this.pending);
      return;
    }
    if (!this.online || !this.pending || data.id !== this.pending.id) {
      throw Error("Unexpected response");
    }
    if (data.kind === "unknown") {
      this.failed = true;
      this.show({ event: "unknown", id: data.id });
      return;
    }
    this.pending = undefined;
    this.show({ event: "answer", id: data.id, text: data.text });
  }

  status() {
    return { online: this.online, frozen: this.frozen, unknown: this.failed,
      pending: this.pending?.id, turns: this.count };
  }
}

export class Correspondent {
  private current?: z.infer<typeof request>;
  private result?: object;
  private failed = false;

  constructor(
    private session: { owner: string, ask(text: string): Promise<string> },
    private send: Send
  ) {}

  online() {
    this.send({ kind: "online", model, owner: this.session.owner });
  }

  receive(packet: unknown) {
    const data = request.parse(packet);
    if (data.owner !== this.session.owner) throw Error("Wrong owner");
    if (data.id === this.current?.id) {
      if (this.current.text !== data.text) throw Error("Conflicting request");
      if (this.result) this.send(this.result);
      return;
    }
    if (this.failed || (this.current && !this.result) ||
        data.id !== (this.current?.id ?? 0) + 1) throw Error("Out of order");
    this.current = data;
    this.result = undefined;
    void this.answer(data);
  }

  private async answer(data: z.infer<typeof request>) {
    const { id, owner } = data;
    try {
      const text = response.parse(await this.session.ask(data.text));
      this.result = { kind: "answer", id, owner, text };
    } catch {
      this.failed = true;
      this.result = { kind: "unknown", id, owner };
    }
    this.send(this.result);
  }
}
