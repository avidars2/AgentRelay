// Opt-in owner check for device trust. Never part of npm test.
//
//   node dist/tests/ar4-devices-probe.js store LABEL [--real-store]
//   node dist/tests/ar4-devices-probe.js argv LABEL [--real-store]
//   node dist/tests/ar4-devices-probe.js pair LABEL DATABASE_FILE PRIVATE_IPV4 NAME [--real-store]
//   node dist/tests/ar4-devices-probe.js clean LABEL DATABASE_FILE [--real-store]
//
// Only the owner runs --real-store. It touches the credential store of this
// platform, and only entries under LABEL (4 to 20 of a-z and 0-9). The
// product never uses a label, so a check cannot reach a real pairing.
// Without --real-store the disposable in-memory store is used, which proves
// nothing about the Keychain or Windows data protection. Fingerprints and
// machine ids printed here are public. No secret is ever printed.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { createDeviceProvider, platformCredentialStore } from "../src/dashboard/devices/index.js";
import { device, memoryCredentials } from "./ar4-devices-kit.js";

const real = process.argv.includes("--real-store");
const [mode, label = "", path, address, name] = process.argv.slice(2).filter(value => value !== "--real-store");
if (!/^[a-z0-9]{4,20}$/.test(label)) throw Error("A check label of 4 to 20 characters a-z and 0-9 is required");
const credentials = real ? platformCredentialStore({ label }) : memoryCredentials().store;
// Receipts outlive a restart, so every action here gets a new identity.
const operation = () => "probe-" + randomBytes(8).toString("hex");
const show = (data: object) => console.log(JSON.stringify({ store: real ? process.platform : "memory", label, ...data }));

if (mode === "store") {
  // Often enough to catch input that only sometimes gets lost.
  const rounds = 20;
  let passed = 0;
  for (let round = 1; round <= rounds; round++) {
    const entry = "probe." + randomBytes(8).toString("hex");
    const [first, second] = [randomBytes(32).toString("hex"), randomBytes(32).toString("hex")];
    const steps: Record<string, boolean> = {};
    try {
      steps.absentBefore = await credentials.get(entry) === null;
      await credentials.set(entry, first);
      steps.readBack = await credentials.get(entry) === first;
      await credentials.set(entry, second);
      steps.replaced = await credentials.get(entry) === second;
      await credentials.delete(entry);
      steps.absentAfter = await credentials.get(entry) === null;
      await credentials.delete(entry);
      steps.deleteTwice = true;
    } catch {
      steps.finished = false;
      await credentials.delete(entry).catch(() => {});
    }
    if (Object.values(steps).every(Boolean)) passed++;
    else show({ round, entry, steps });
  }
  show({ capability: credentials.capability(), rounds, passed, verdict: passed === rounds ? "pass" : "fail" });
} else if (mode === "argv") {
  // Samples every command line on this computer while secrets are written.
  // A decoy with a secret-shaped argument proves that the sampler would see one.
  const decoy = randomBytes(32).toString("hex");
  const windows = process.platform === "win32";
  const control = spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)", decoy], { stdio: "ignore", windowsHide: true });
  const sampler = windows
    ? spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
      "for(;;){Get-CimInstance Win32_Process|ForEach-Object{$_.CommandLine};'--sample--'}"],
    { stdio: ["ignore", "pipe", "ignore"], windowsHide: true })
    : spawn("/bin/sh", ["-c", "while /bin/ps -axwwo args= && echo --sample--; do :; done"], { stdio: ["ignore", "pipe", "ignore"] });
  const secrets = new Set<string>();
  const seen = { samples: 0, tool: 0, control: 0, exposed: 0 };
  createInterface({ input: sampler.stdout }).on("line", line => {
    if (line === "--sample--") seen.samples++;
    if (line.includes(decoy)) seen.control++;
    if (windows ? line.includes("ProtectedData") : line.startsWith("/usr/bin/security")) seen.tool++;
    for (const secret of secrets) if (line.includes(secret)) seen.exposed++;
  });
  const entry = "probe." + randomBytes(8).toString("hex");
  const end = Date.now() + 90_000;
  let writes = 0;
  let failed = false;
  try {
    while (Date.now() < end && (writes < 20 || seen.control < 5 || (real && seen.tool < 5))) {
      const secret = randomBytes(32).toString("hex");
      secrets.add(secret);
      await credentials.set(entry, secret);
      writes++;
      await wait(5);
    }
    // The last samples may still be on their way.
    await wait(500);
    await credentials.delete(entry);
  } catch {
    failed = true;
    await credentials.delete(entry).catch(() => {});
  }
  sampler.kill();
  control.kill();
  show({ writes, ...seen, verdict: seen.exposed ? "exposed" : failed || seen.control < 5 || seen.tool < 5 ? "inconclusive" : "pass" });
} else if (mode === "clean" && path) {
  // Removes the entries that this check made, by name, and nothing else.
  const db = new DatabaseSync(path, { readOnly: true });
  const self = String(db.prepare("SELECT machine FROM dash_device_self").get()!.machine);
  const names = ["identity." + self,
    ...db.prepare("SELECT machine FROM dash_device_machines").all().map(row => `peer.${self}.${row.machine}`)];
  db.close();
  for (const entry of names) {
    show({ entry, removed: await credentials.delete(entry).then(() => true, () => false) });
  }
} else if (mode === "pair" && path && address && name) {
  const platform = process.platform === "darwin" ? "macOS" : process.platform === "win32" ? "Windows" : "Linux";
  const db = new DatabaseSync(path);
  const devices = createDeviceProvider({
    db, self: { name, platform }, address, credentials, log: entry => show({ log: entry })
  });
  const machines = () => devices.list().map(({ id, name, host, trust, connected, lastContact, fingerprint, presentedFingerprint, identityWarning }) =>
    ({ id, name, host, trust, connected, lastContact, fingerprint, presentedFingerprint, identityWarning }));
  devices.onChange(() => show({ capability: devices.capability(), machines: machines() }));
  devices.onMessage((from, body) => show({ from, body }));
  await devices.start();
  show({ ready: true, refusals: devices.refusals(), port: devices.port(), capability: devices.capability(), machines: machines() });
  for await (const line of createInterface({ input: process.stdin, terminal: false })) {
    const [command, first = "", ...rest] = line.trim().split(/\s+/);
    const second = rest.join(" ");
    if (command === "stop") break;
    switch (command) {
      case "list": show({ machines: machines(), refusals: devices.refusals() }); break;
      case "dial": show({ dialing: devices.dial(first, Number(second)) }); break;
      case "send": show({ sent: devices.send(first, second) }); break;
      case "trust": show({ outcome: await devices.act(device(first, "trust", second, operation())) }); break;
      case "accept": {
        // Answers the warning that is open now. The list shows it.
        const seen = devices.list().find(machine => machine.id === first)?.identityWarning;
        const { fingerprint, firstAt } = seen ?? { fingerprint: "", firstAt: 0 };
        show({ outcome: await devices.act({ ...device(first, "accept_change", second, operation()),
          ...(seen ? { warning: { fingerprint, firstAt } } : {}) }) });
        break;
      }
      case "revoke": show({ outcome: await devices.act(device(first, "revoke", null, operation())) }); break;
      case "forget": show({ outcome: await devices.act(device(first, "forget", null, operation())) }); break;
      default: show({ invalid: true });
    }
  }
  devices.close();
  db.close();
  process.stdin.destroy();
} else {
  throw Error("Use: store LABEL | argv LABEL | pair LABEL DATABASE_FILE PRIVATE_IPV4 NAME | clean LABEL DATABASE_FILE, optionally with --real-store");
}
