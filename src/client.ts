import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import type { Duplex } from "node:stream";
import { checkDirectory, directory, socketPath } from "./paths.js";
import { failure, operation, type Result } from "./protocol.js";
import { Identity, receive, send } from "./wire.js";

function dial() {
  checkDirectory(directory);
  return connect(socketPath);
}

// A client owns one in-memory signing key across explicit reconnects.
// Never auto-retry a call on transport failure, especially a claim.
export class Client {
  private identity = new Identity();
  private stream?: Duplex;
  private busy = false;
  private response?: (value: Result) => void;

  constructor(private open: () => Duplex = dial) {}

  close() {
    this.stream?.destroy();
    this.stream = undefined;
    this.response?.({ error: "disconnected" });
    this.response = undefined;
  }

  private start(frame: unknown) {
    const stream = this.stream = this.open();
    let phase = 0;
    stream.once("close", () => {
      if (this.stream === stream) this.close();
    });
    receive(stream, value => {
      if (stream !== this.stream) return;
      if (phase === 0) {
        phase++;
        send(stream, this.identity.prove(value));
      } else if (phase === 1) {
        if (!(value as Result)?.registered) return this.close();
        phase++;
        send(stream, frame);
      } else {
        if (!this.response || !value || typeof value !== "object" || Array.isArray(value)) return this.close();
        this.response(value as Result);
        this.response = undefined;
      }
    });
  }

  async call(frame: unknown, signal?: AbortSignal): Promise<Result> {
    const parsed = operation.safeParse(frame);
    if (!parsed.success) return { error: "invalid" };
    if (this.busy) return { error: "busy" };
    if (signal?.aborted) return { error: "cancelled" };
    this.busy = true;
    const abort = () => this.close();
    signal?.addEventListener("abort", abort, { once: true });
    const op = parsed.data;
    const timer = setTimeout(abort, ("ms" in op ? op.ms : 0) + 5000);
    try {
      if (op.op === "disconnect") {
        this.close();
        await sleep(op.ms, undefined, { signal });
        return { disconnected: true, ms: op.ms };
      }
      return await new Promise<Result>(resolve => {
        this.response = resolve;
        if (this.stream && !this.stream.destroyed) send(this.stream, op);
        else this.start(op);
      });
    } catch (error) {
      this.close();
      return failure(error);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      this.busy = false;
    }
  }
}
