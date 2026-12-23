// Opt-in owner check for device trust. Never part of npm test.
//
//   node dist/tests/ar4-devices-probe.js store [--real-store]
//   node dist/tests/ar4-devices-probe.js pair DATABASE_FILE PRIVATE_IPV4 NAME [--real-store]
//
// Only --real-store touches the credential store of this platform. Without
// it the disposable in-memory store is used, which proves nothing about the
// Keychain or Windows data protection. Fingerprints and machine ids printed
// here are public. No secret is ever printed.
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { createDeviceProvider, platformCredentialStore } from "../src/dashboard/devices/index.js";
import { device, memoryCredentials } from "./ar4-devices-kit.js";

const real = process.argv.includes("--real-store");
const [mode, path, address, name] = process.argv.slice(2).filter(value => value !== "--real-store");
const credentials = real ? platformCredentialStore() : memoryCredentials().store;
// Receipts outlive a restart, so every action here gets a new identity.
const operation = () => "probe-" + randomBytes(8).toString("hex");
const show = (data: object) => console.log(JSON.stringify({ store: real ? process.platform : "memory", ...data }));

if (mode === "store") {
  const entry = "probe." + randomBytes(8).toString("hex");
  const secret = randomBytes(32).toString("hex");
  const steps: Record<string, boolean> = {};
  try {
    steps.absentBefore = await credentials.get(entry) === null;
    await credentials.set(entry, secret);
    steps.readBack = await credentials.get(entry) === secret;
    await credentials.delete(entry);
    steps.absentAfter = await credentials.get(entry) === null;
    await credentials.delete(entry);
    steps.deleteTwice = true;
  } catch {
    steps.failed = true;
  }
  show({ capability: credentials.capability(), entry, steps });
} else if (mode === "pair" && path && address && name) {
  const platform = process.platform === "darwin" ? "macOS" : process.platform === "win32" ? "Windows" : "Linux";
  const db = new DatabaseSync(path);
  const devices = createDeviceProvider({
    db, self: { name, platform }, address, credentials, log: entry => show({ log: entry })
  });
  const machines = () => devices.list().map(({ id, name, host, trust, connected, lastContact, fingerprint, presentedFingerprint }) =>
    ({ id, name, host, trust, connected, lastContact, fingerprint, presentedFingerprint }));
  devices.onChange(() => show({ capability: devices.capability(), machines: machines() }));
  devices.onMessage((from, body) => show({ from, body }));
  await devices.start();
  show({ ready: true, port: devices.port(), capability: devices.capability(), machines: machines() });
  for await (const line of createInterface({ input: process.stdin, terminal: false })) {
    const [command, first = "", ...rest] = line.trim().split(/\s+/);
    const second = rest.join(" ");
    if (command === "stop") break;
    switch (command) {
      case "list": show({ machines: machines() }); break;
      case "dial": show({ dialing: devices.dial(first, Number(second)) }); break;
      case "send": show({ sent: devices.send(first, second) }); break;
      case "trust": show({ outcome: await devices.act(device(first, "trust", second, operation())) }); break;
      case "accept": show({ outcome: await devices.act(device(first, "accept_change", second, operation())) }); break;
      case "revoke": show({ outcome: await devices.act(device(first, "revoke", null, operation())) }); break;
      case "forget": show({ outcome: await devices.act(device(first, "forget", null, operation())) }); break;
      default: show({ invalid: true });
    }
  }
  devices.close();
  db.close();
  process.stdin.destroy();
} else {
  throw Error("Use: store | pair DATABASE_FILE PRIVATE_IPV4 NAME, optionally with --real-store");
}
