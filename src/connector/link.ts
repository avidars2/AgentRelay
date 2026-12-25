// One proven connection to the dashboard service, as docs/ar12/frames.md
// describes it. It keeps nothing for later: when it ends, so does every call.
import { connect, type Socket } from "node:net";
import { addAbortSignal } from "node:stream";
import { startLine } from "../dashboard/program.js";
import type { Endpoint } from "../dashboard/sessions/ipc.js";
import { receive, send, type Identity } from "../wire.js";
import { Problem } from "./problem.js";

export type Answer = Record<string, unknown>;
type Waiting = { done: (answer: Answer) => void; timer: NodeJS.Timeout };

export type Place = {
  endpoint: () => Endpoint;
  // The client of the chat has gone. Ends the connection at any point.
  gone: AbortSignal;
  // How long the service may take for an answer that it need not hold.
  answerMs: number;
};
const frameBytes = 32_768;
const notRunning = () => new Problem("service_off",
  "The AgentRelay service is not running on this computer. Nothing was sent or kept. The user can start it with: " + startLine());
export const lost = "connection_lost";

// Connects to the private place, or says why not.
async function dial({ endpoint, gone }: Place): Promise<Socket> {
  let socket: Socket;
  try {
    const place = endpoint();
    place.directory(false);
    place.channel("client");
    socket = addAbortSignal(gone, connect(place.address));
    socket.on("error", () => {});
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw notRunning();
    throw new Problem("not_private", "The place where the AgentRelay service listens is missing or not private to this user. Nothing was sent.");
  }
  return new Promise((done, failed) => {
    socket.once("connect", () => done(socket));
    socket.once("error", error => {
      socket.destroy();
      const { code } = error as NodeJS.ErrnoException;
      failed(code === "ENOENT" || code === "ECONNREFUSED" ? notRunning()
        : new Problem("unreachable", "The AgentRelay service could not be reached. Nothing was sent."));
    });
  });
}

// So that a missing service is known before a key is made or read.
export async function reach(place: Place) {
  (await dial(place)).destroy();
}

export class Link {
  private readonly calls = new Map<number, Waiting>();
  private readonly commands: Waiting[] = [];
  private lastId = 0;
  // The service has answered a call that needs a working session.
  hadSession = false;

  private constructor(private readonly socket: Socket, readonly fingerprint: string, private readonly answerMs: number) {
    socket.once("close", () => this.fail());
  }

  static async open(place: Place, identity: Identity): Promise<Link> {
    const socket = await dial(place);
    return new Promise((done, failed) => {
      let step = 0;
      let link: Link | undefined;
      const end = (code: string, reason: string) => {
        failed(new Problem(code, reason));
        socket.destroy();
      };
      const timer = setTimeout(() => end("service_silent",
        "The AgentRelay service took the connection and did not answer in time. It may be stuck. No message was sent."), place.answerMs);
      socket.once("close", () => {
        clearTimeout(timer);
        // Settled already when the link is open.
        failed(step === 0
          ? new Problem("service_full", "The AgentRelay service closed the connection at once. It is stopping, or it has as many connections as it takes.")
          : new Problem("key_refused", "The AgentRelay service refused this key. This conversation is connected already, perhaps in another window or by a connector that has not ended yet, or the service has as many connections as it takes, or it did not accept the proof."));
      });
      // An error in here ends the connection, see receive().
      receive(socket, frame => {
        if (link) return link.take(frame);
        if (step++ === 0) return send(socket, identity.prove(frame, "AR3"));
        // The chat shows this to the user, so it is never taken from outside.
        if ((frame as Answer).fingerprint !== identity.fingerprint) {
          return end("wrong_service", "What answered did not name the key of this chat. It is not a service that AgentRelay can use.");
        }
        clearTimeout(timer);
        done(link = new Link(socket, identity.fingerprint, place.answerMs));
      }, frameBytes);
    });
  }

  onEnd(listener: () => void) {
    if (this.closed) queueMicrotask(listener);
    else this.socket.once("close", listener);
  }
  get closed() { return this.socket.destroyed; }
  close() { this.socket.destroy(); }

  private take(frame: unknown) {
    if (!frame || typeof frame !== "object" || Array.isArray(frame)) throw Error("No object");
    const { op, id, ...answer } = frame as Answer;
    // No answer to a command has an op. A frame that a later service sends by itself
    // must not be taken for one, or each later answer would go to the wrong call.
    if (op !== undefined && op !== "text") return;
    let waiting: Waiting | undefined;
    if (op === "text") {
      waiting = this.calls.get(id as number);
      this.calls.delete(id as number);
    } else {
      waiting = this.commands.shift();
      // An answer to a command has its own id at times, such as that of a task.
      if (id !== undefined) answer.id = id;
    }
    if (!waiting) throw Error("Nobody asked");
    clearTimeout(waiting.timer);
    waiting.done(answer);
  }

  // Without an answer in time the outcome is not known, and later answers to
  // commands could not be matched any more. So the connection ends.
  private expect(add: (waiting: Waiting) => void, frame: object, ms: number) {
    return new Promise<Answer>(done => {
      add({ done, timer: setTimeout(() => this.close(), ms) });
      if (this.closed) return this.fail();
      send(this.socket, frame);
    });
  }
  private fail() {
    for (const waiting of [...this.calls.values(), ...this.commands.splice(0)]) {
      clearTimeout(waiting.timer);
      waiting.done({ error: lost, reason: "The connection to the AgentRelay service ended before it answered." });
    }
    this.calls.clear();
  }

  // A call about text. holdMs is how long the service may hold the answer.
  call(call: string, fields: object = {}, holdMs = 0) {
    const id = ++this.lastId;
    const answer = this.expect(waiting => { this.calls.set(id, waiting); }, { op: "text", call, id, ...fields }, holdMs + this.answerMs)
      .then(result => {
        // A wait that was cut off says nothing: its refusal may have been on the way.
        if (!result.error && (call === "hello" ? result.agent : call !== "stop")) this.hadSession = true;
        return result;
      });
    return { id, answer };
  }

  command(command: object) {
    return this.expect(waiting => { this.commands.push(waiting); }, command, this.answerMs);
  }
}
