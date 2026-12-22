import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import type { Duplex } from "node:stream";
import { z } from "zod";

export function challenge() { return randomBytes(32).toString("hex"); }
const nonce = z.string().regex(/^[0-9a-f]{64}$/);
const proof = z.strictObject({ key: z.string().length(60), signature: z.string().length(88) });

export class Identity {
  private pair = generateKeyPairSync("ed25519");
  prove(value: unknown) {
    const key = this.pair.publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const data = Buffer.from("AgentRelay/AR1/" + nonce.parse(value));
    return { key, signature: sign(null, data, this.pair.privateKey).toString("base64") };
  }
}

export function authenticate(value: unknown, token: string) {
  const { key, signature } = proof.parse(value);
  const bytes = Buffer.from(key, "base64");
  const publicKey = createPublicKey({ key: bytes, format: "der", type: "spki" });
  if (publicKey.asymmetricKeyType !== "ed25519" ||
      !verify(null, Buffer.from("AgentRelay/AR1/" + token), publicKey, Buffer.from(signature, "base64"))) {
    throw new Error("invalid proof");
  }
  return createHash("sha256").update(bytes).digest("hex").slice(0, 32);
}

export function send(stream: Duplex, value: unknown) {
  stream.write(JSON.stringify(value) + "\n");
}

// One bounded JSON record per line. Malformed frames never reach logs.
export function receive(stream: Duplex, handler: (frame: unknown) => void) {
  let pending = "";
  stream.on("error", () => stream.destroy());
  stream.on("end", () => stream.destroy());
  stream.on("data", (data: Buffer) => {
    pending += data.toString("latin1");
    while (!stream.destroyed) {
      const end = pending.indexOf("\n");
      if (end > 4096 || (end < 0 && pending.length > 4096)) return stream.destroy();
      if (end < 0) break;
      const line = pending.slice(0, end);
      pending = pending.slice(end + 1);
      try { handler(JSON.parse(line)); } catch { stream.destroy(); }
    }
  });
}
