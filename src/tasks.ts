import { createInterface } from "node:readline";
import { connect } from "node:net";
import { clientArguments, clientKey, isTaken, keyRefused, nameUsage, newRun, serviceClosed, wrongService } from "./connector/client-key.js";
import type { Key } from "./connector/key.js";
import { Problem } from "./connector/problem.js";
import { platformCredentialStore } from "./dashboard/devices/credentials.js";
import { receive, send } from "./wire.js";
import { taskEndpoint } from "./dashboard/sessions/ipc.js";
import { serveTasks, taskDirectory } from "./task-socket.js";

process.umask(0o077);
const mode = process.argv[2];
if (mode === "operator") {
  const service = await serveTasks(taskDirectory);
  const input = createInterface({ input: process.stdin, terminal: false });
  process.once("SIGINT", () => input.close());
  process.once("SIGTERM", () => input.close());
  console.log(JSON.stringify({ ready: true, recovered: service.recovered }));
  try {
    for await (const line of input) {
      if (line === "stop") break;
      try {
        console.log(JSON.stringify(service.operator(JSON.parse(line))));
      } catch {
        console.log('{"error":"invalid"}');
      }
    }
  } finally {
    await service.close();
    process.stdin.destroy();
  }
} else if (mode === "client") {
  const chosen = clientArguments(process.argv.slice(3), 0);
  if (!chosen) {
    console.error("Usage: node dist/src/tasks.js client [--name NAME]\n" + nameUsage);
    process.exit(1);
  }
  await runClient(chosen.name);
} else {
  throw Error("Select operator or client");
}

async function runClient(name: string | undefined) {
  const endpoint = taskEndpoint(taskDirectory);
  const run = newRun();
  // Only with a name. Without one a connection that ends is the end of the program and no more.
  const fail = (error: unknown) => {
    console.error(error instanceof Problem ? error.reason : "The client could not start.");
    process.exitCode = 1;
    process.stdin.destroy();
  };
  try {
    open(await clientKey("task", name === undefined ? undefined : { name, store: platformCredentialStore }, endpoint));
  } catch (error) {
    if (name === undefined) throw error;
    fail(error);
  }

  function open(key: Key) {
    endpoint.directory(false);
    endpoint.channel("client");
    const socket = connect(endpoint.address);
    let challenged = false;
    let taken = false;
    // Settled: this connection goes on, or its end has been dealt with.
    let settled = name === undefined;
    let input: ReturnType<typeof createInterface> | undefined;
    const end = (error: unknown) => {
      if (settled) return;
      settled = true;
      fail(error);
      socket.destroy();
    };
    // The first answer names the key. Standard output has only what the service sends.
    function start(frame: unknown) {
      settled = true;
      if (key.note) console.error(key.note);
      console.log(JSON.stringify(frame));
      input = createInterface({ input: process.stdin, terminal: false });
      input.on("line", line => {
        try { send(socket, JSON.parse(line)); }
        catch { console.log('{"error":"invalid"}'); }
      });
      input.on("close", () => socket.end());
    }
    async function keepAndStart(keep: NonNullable<Key["keep"]>, frame: unknown) {
      const kept = await keep();
      if (settled) return;
      if (kept.identity === key.identity) return start(frame);
      // Another process was faster with this name. Its key counts.
      settled = true;
      socket.destroy();
      try { open(kept); } catch (error) { fail(error); }
    }
    receive(socket, frame => {
      if (!challenged) {
        challenged = true;
        send(socket, { ...key.identity.prove(frame, "AR3"), run });
        return;
      }
      if (input) return console.log(JSON.stringify(frame));
      if (name === undefined) return start(frame);
      if (!isTaken(frame, key.identity)) return end(wrongService());
      taken = true;
      if (key.keep) keepAndStart(key.keep, frame).catch(end);
      else start(frame);
    }, 32768);
    socket.once("close", () => {
      if (!settled) return end(challenged && !taken ? keyRefused() : serviceClosed());
      if (input || name === undefined) {
        input?.close();
        process.stdin.destroy();
      }
    });
  }
}
