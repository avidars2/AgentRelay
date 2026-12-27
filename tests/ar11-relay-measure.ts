// Measures the relay as its own program: memory, idle traffic, processor time, the time to the first
// answer, and what a stop of the process does to the connections. It is no test and no part of npm test.
// relay/README.md has the command. Everything runs on this computer over loopback, with made-up keys,
// a stand-in for the host's router and the real ends of the service and of the page.
import { existsSync } from "node:fs";
import { arch, cpus, platform } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { parseArgs } from "node:util";
import { person } from "./ar11-link-kit.js";
import { createRouter, noCount, openTab, realTime, startProgram, startService, until, type Owner, type Program, type Router, type Tab } from "./ar11-relay-host-kit.js";

const { values } = parseArgs({ options: { page: { type: "string", default: "dashboard/dist" }, seconds: { type: "string", default: "60" }, away: { type: "string", default: "30" } } });
const seconds = Number(values.seconds), away = Number(values.away);
if (!(seconds >= 1) || !(away >= 1) || !existsSync(join(values.page, "index.html"))) {
  console.error("Needs a built page (npm --prefix dashboard run build), and whole seconds.");
  process.exit(1);
}
const second = 1_000;
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
// One service takes 8 browsers with 4 pages each.
const mostBrowsers = 8, loads = [0, 1, 8, 32];
const viewBytes = 900_000;
// A connection that held so long starts its waits at one second again.
const heldMs = 61 * second;

// What a part has opened ends with it, the last first.
async function part<T>(run: (t: Owner) => Promise<T>) {
  const ends: (() => unknown)[] = [];
  const stop = async () => { for (const end of ends.splice(0).reverse()) await end(); };
  process.once("SIGINT", stop);
  try { return await run({ after(end) { ends.push(end); } }); } finally {
    process.off("SIGINT", stop);
    await stop();
  }
}
const health = (port: number) => new Promise<number>((done, failed) => {
  request({ host: "127.0.0.1", port, path: "/health", headers: { Host: "any" }, agent: false }, answer => { answer.resume(); done(answer.statusCode!); }).on("error", failed).end();
});
async function start(t: Owner) {
  const program = await startProgram(t, values.page);
  if (await health(program.port) !== 200) throw Error("The relay does not answer");
  return { program, firstMs: performance.now() - program.started };
}
async function connected(t: Owner, router: Router, pages: number) {
  const count = noCount(), time = realTime();
  const people = Array.from({ length: mostBrowsers }, (_, i) => person(`p${i}`));
  const service = startService(t, router, people, time, { view: viewBytes, count });
  await service.online();
  const tabs: Tab[] = [];
  for (let i = 0; i < pages; i++) tabs.push(await openTab(t, router, people[i % people.length]!, time, count));
  await Promise.all(tabs.map(tab => tab.live()));
  return { service, tabs, count };
}
const passedBy = (router: Router) => router.passed.reduce((sum, { bytes }) => ({ up: sum.up + bytes.up, down: sum.down + bytes.down }), { up: 0, down: 0 });
const mb = (bytes: number) => (bytes / 1_048_576).toFixed(0);

const firsts: number[] = [];
async function atRest(what: string, pages: number | null) {
  return part(async t => {
    const { program, firstMs } = await start(t);
    firsts.push(firstMs);
    const router = await createRouter(t, { target: program.port });
    let peak = 0, sampling = true;
    const samples = (async () => { while (sampling) { peak = Math.max(peak, (await program.usage()).rss); await pause(50); } })();
    const begun = await program.usage();
    const count = pages === null ? noCount() : (await connected(t, router, pages)).count;
    await pause(3 * second);
    sampling = false;
    await samples;
    const from = await program.usage(), frames = structuredClone(count), bytes = passedBy(router), at = performance.now();
    await pause(seconds * second);
    const to = await program.usage(), end = passedBy(router);
    const minute = (value: number) => Math.round(value * 60 * second / (performance.now() - at));
    return {
      "load": what,
      "MB, highest while connecting": mb(peak), "MB after": mb(from.rss), [`MB ${seconds} s later`]: mb(to.rss),
      "CPU ms to connect": Math.round(from.cpuMs - begun.cpuMs), "CPU ms a minute": minute(to.cpuMs - from.cpuMs),
      "frames in a minute": minute(count.in.frames - frames.in.frames), "frames out a minute": minute(count.out.frames - frames.out.frames),
      "bytes in a minute": minute(end.up - bytes.up), "bytes out a minute": minute(end.down - bytes.down)
    };
  });
}

// goneMs: how long the host leaves it stopped. Null: until the next request, as for a relay that sleeps.
async function restart(what: string, goneMs: number | null) {
  return part(async t => {
    let program: Program = (await start(t)).program;
    let ready = 0;
    const begin = async () => {
      program = (await start(t)).program;
      ready = performance.now();
      return program.port;
    };
    const router = await createRouter(t, { target: program.port });
    const { service, tabs } = await connected(t, router, mostBrowsers);
    await pause(heldMs);
    const seen = service.log.length, before = tabs.map(tab => tab.seen.length);
    const stopped = performance.now();
    if (goneMs === null) router.options.wake = begin;
    router.options.target = null;
    const code = await program.stop();
    const ended = performance.now();
    if (goneMs !== null) {
      await pause(goneMs);
      router.options.target = await begin();
    }
    await until(() => service.log.slice(seen).some(item => item.event === "connected"), "the service comes back", 120 * second);
    await until(() => tabs.every((tab, i) => tab.seen.length > before[i]! && tab.online), "the pages come back", 180 * second);
    const since = (at: number) => ((at - stopped) / second).toFixed(1);
    const back = tabs.map((tab, i) => tab.seen.slice(before[i]).find(item => item.state === "online")!.at).sort((a, b) => a - b);
    return {
      "the host": what, "exit code": code, "ms to end": Math.round(ended - stopped),
      "s until the service noticed": since(service.log[seen]!.at), "s until the relay answered again": since(ready),
      "s until the service was back": since(service.log.slice(seen).find(item => item.event === "connected")!.at),
      "s until the first page": since(back[0]!), "s until the last page": since(back.at(-1)!)
    };
  });
}

// One line for each value, because the names are long.
function show(rows: Record<string, string | number | null>[]) {
  const names = Object.keys(rows[0]!);
  const wide = Math.max(...names.map(name => name.length));
  for (const name of names) console.log([name.padEnd(wide), ...rows.map(row => String(row[name]).padStart(22))].join(" "));
  console.log("");
}

console.log("Loopback on one computer. The figures give an idea of the size and are no promise about a host.");
console.log(`${platform()} ${arch()}, ${cpus().length} processors, Node ${process.version}. Each page gets one view of ${viewBytes.toLocaleString("en")} bytes. MB is resident memory.\n`);
const rests = [await atRest("no service", null)];
for (const pages of loads) rests.push(await atRest(pages === 1 ? "service, 1 page" : `service, ${pages} pages`, pages));
show(rests);
firsts.sort((a, b) => a - b);
console.log(`From the start of the process to the first answer, ${firsts.length} starts: ${firsts.map(ms => `${Math.round(ms)}`).join(", ")} ms\n`);
console.log(`The process is stopped with SIGTERM while the service and ${mostBrowsers} pages are connected. Seconds count from there.`);
show([await restart("starts it at once", 0), await restart(`starts it ${away} s later`, away * second), await restart("waits for a request", null)]);
process.exit(0);
