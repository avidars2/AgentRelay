import { createInterface } from "node:readline";
import { LanPeer, identity, localAddress } from "./lan-peer.js";
import { Coordinator, Correspondent } from "./coordination.js";
import { model, startNeon } from "./neon.js";

const [mode, address, host, port, hostPin, binary] = process.argv.slice(2);
if (mode === "join") {
  // A guest of the AgentRelay service. It is not part of the AR6 kit, which
  // builds without that file, so the compiler must not look for it.
  const guest: string = "./dashboard/text/guest.js";
  const program = await import(guest).catch(error => {
    if (error?.code !== "ERR_MODULE_NOT_FOUND" || error.url !== new URL(guest, import.meta.url).href) throw error;
    console.error("join is not part of this kit.");
    process.exit(1);
  });
  await program.runGuest(process.argv.slice(3));
  process.exit();
}
if (!address || !localAddress(address) || !["host", "guest"].includes(mode ?? "")) {
  throw Error("Choose host or guest and an interface");
}
const guest = mode === "guest";
const show = (value: object) => console.log(JSON.stringify(value));
const credentials = await identity();
const input = createInterface({ input: process.stdin, terminal: false });
const stop = () => input.close();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
let neon: Awaited<ReturnType<typeof startNeon>> | undefined;
let worker: Correspondent | undefined;
const send = (packet: object): boolean => peer.transmit(packet);
const coordinator = new Coordinator(send, show);
const peer: LanPeer = new LanPeer(credentials, address, event => {
  if (event === "tls13") worker?.online();
  if (event === "disconnected") coordinator.disconnected();
  if (event === "closed") stop();
  show({ event });
}, {
  waitForPin: !guest,
  message: data => {
    if (guest) worker!.receive(data);
    else coordinator.receive(data);
  }
});

try {
  if (guest) {
    if (!host || !localAddress(host) || !hostPin || !binary) throw Error("Missing route");
    peer.pair(hostPin);
    neon = await startNeon(binary, () => { show({ event: "provider_exit" }); stop(); });
    worker = new Correspondent(neon, send);
    show({ event: "ready", pin: credentials.pin, model, version: neon.version });
    peer.dial(host, Number(port));
  } else {
    const listening = await peer.listen();
    show({ event: "ready", pin: credentials.pin, address, port: listening });
  }

  for await (const line of input) {
    const [command, ...args] = line.trim().split(" ");
    if (command === "stop" || command === "revoke") break;
    try {
      if (command === "status") {
        show({ ...peer.status(), ...guest ? {} : coordinator.status() });
      } else if (command === "drop") {
        peer.drop();
      } else if (guest && command === "reconnect") {
        peer.dial(host!, Number(port));
      } else if (!guest && command === "pair") {
        peer.pair(args[0] ?? "");
      } else if (!guest && command === "ask") {
        show({ event: "submitted", id: coordinator.ask(args.join(" ")) });
      } else if (!guest && (command === "freeze" || command === "resume")) {
        coordinator.freeze(command === "freeze");
        show(coordinator.status());
      } else {
        show({ event: "invalid" });
      }
    } catch {
      show({ event: "denied" });
    }
  }
} catch {
  show({ event: "setup_failed" });
  process.exitCode = 1;
} finally {
  peer.close();
  neon?.close();
  process.stdin.destroy();
}
