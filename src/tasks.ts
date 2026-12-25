import { createInterface } from "node:readline";
import { connect } from "node:net";
import { Identity, receive, send } from "./wire.js";
import { taskEndpoint } from "./dashboard/sessions/ipc.js";
import { answerBytes } from "./dashboard/text/client-frames.js";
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
  const endpoint = taskEndpoint(taskDirectory);
  endpoint.directory(false);
  endpoint.channel("client");
  const socket = connect(endpoint.address);
  const identity = new Identity();
  let challenged = false;
  let input: ReturnType<typeof createInterface> | undefined;
  receive(socket, frame => {
    if (!challenged) {
      challenged = true;
      send(socket, identity.prove(frame, "AR3"));
      return;
    }
    console.log(JSON.stringify(frame));
    if (!input) {
      input = createInterface({ input: process.stdin, terminal: false });
      input.on("line", line => {
        try { send(socket, JSON.parse(line)); }
        catch { console.log('{"error":"invalid"}'); }
      });
      input.on("close", () => socket.end());
    }
  }, answerBytes);
  socket.once("close", () => {
    input?.close();
    process.stdin.destroy();
  });
} else {
  throw Error("Select operator or client");
}
