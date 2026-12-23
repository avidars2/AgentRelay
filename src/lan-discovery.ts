import mdns from "multicast-dns";
import { randomBytes } from "node:crypto";
import { localAddress } from "./lan-peer.js";

const service = "_agentrelay._tcp.local";

export function records(address: string, port: number, name: string): mdns.ResponsePacket["answers"] {
  const instance = name + "." + service;
  const host = name + ".local";
  return [
    { name: service, type: "PTR", data: instance, ttl: 30 },
    { name: instance, type: "SRV", data: { port, target: host, priority: 0, weight: 0 }, ttl: 30 },
    { name: instance, type: "TXT", data: [Buffer.from("v=5")], ttl: 30 },
    { name: host, type: "A", data: address, ttl: 30 }
  ];
}

// DNS-SD is an address hint only. No identities or trust decisions here.
export function candidate(answers: mdns.ResponsePacket["answers"], source: string) {
  if (!answers || !localAddress(source)) return;
  for (const ptr of answers) {
    if (ptr.type !== "PTR" || ptr.name !== service || !ptr.ttl) continue;
    for (const srv of answers) {
      if (srv.type !== "SRV" || srv.name !== ptr.data || !srv.ttl || !srv.data.port) continue;
      const matched = answers.some(item => item.type === "A" && item.ttl &&
        item.name === srv.data.target && item.data === source);
      if (matched) return { host: source, port: srv.data.port };
    }
  }
}

export function discover(address: string, port: number | undefined, show: (data: object) => void) {
  if (!localAddress(address)) throw Error("Invalid interface");
  const dns = mdns({ interface: address, bind: "0.0.0.0" });
  const warning = () => show({ event: "discovery_unavailable" });
  dns.on("error", warning);
  dns.on("warning", warning);
  if (port) {
    const name = "ar5-" + randomBytes(6).toString("hex");
    const answers = records(address, port, name);
    dns.on("query", packet => {
      if (packet.questions.some(q => q.name === service && q.type === "PTR")) {
        dns.respond({ answers });
      }
    });
  } else {
    dns.on("response", (packet, source) => {
      if (source.port !== 5353 || packet.answers.length > 32) return;
      const route = candidate(packet.answers, source.address);
      if (route) show({ event: "candidate", ...route });
    });
    dns.query(service, "PTR");
  }
  return () => dns.destroy();
}
