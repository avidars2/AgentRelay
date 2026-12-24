import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from "node:crypto";
import type { Duplex } from "node:stream";
import { z } from "zod";

export function challenge() { return randomBytes(32).toString("hex"); }
const nonce = z.string().regex(/^[0-9a-f]{64}$/);
const proof = z.strictObject({ key: z.string().length(60), signature: z.string().length(88) });

// What comes before the 32 secret bytes of an Ed25519 key in PKCS #8.
const keyPrefix = Buffer.from("302e020100300506032b657004220420", "hex");

const fingerprintOf = (der: Buffer) => createHash("sha256").update(der).digest("hex").slice(0, 32);

// 32 bytes in the only shape that the credential store takes.
export function newKeySecret() { return randomBytes(32).toString("hex"); }

// The same secret is the same key. Without one the key ends with the process.
export class Identity {
  private readonly privateKey;
  private readonly publicKey;
  constructor(secret = newKeySecret()) {
    if (!/^[a-f0-9]{64}$/.test(secret)) throw Error("Invalid key secret");
    this.privateKey = createPrivateKey({ key: Buffer.concat([keyPrefix, Buffer.from(secret, "hex")]), format: "der", type: "pkcs8" });
    this.publicKey = createPublicKey(this.privateKey);
  }
  private get der() { return this.publicKey.export({ type: "spki", format: "der" }); }
  // What a service that checked the proof calls this key.
  get fingerprint() { return fingerprintOf(this.der); }
  prove(value: unknown, domain: "AR1" | "AR3" = "AR1") {
    const key = this.der.toString("base64");
    const data = Buffer.from("AgentRelay/" + domain + "/" + nonce.parse(value));
    return { key, signature: sign(null, data, this.privateKey).toString("base64") };
  }
}

export function authenticate(value: unknown, token: string, domain: "AR1" | "AR3" = "AR1") {
  const { key, signature } = proof.parse(value);
  const bytes = Buffer.from(key, "base64");
  const publicKey = createPublicKey({ key: bytes, format: "der", type: "spki" });
  if (publicKey.asymmetricKeyType !== "ed25519" ||
      !verify(null, Buffer.from("AgentRelay/" + domain + "/" + token), publicKey, Buffer.from(signature, "base64"))) {
    throw new Error("invalid proof");
  }
  return fingerprintOf(bytes);
}

export function send(stream: Duplex, value: unknown) {
  stream.write(JSON.stringify(value) + "\n");
}

// One bounded JSON record per line. Malformed frames never reach logs.
export function receive(stream: Duplex, handler: (frame: unknown) => void, maxBytes = 4096) {
  let pending = "";
  stream.on("error", () => stream.destroy());
  stream.on("end", () => stream.destroy());
  stream.on("data", (data: Buffer) => {
    pending += data.toString("latin1");
    while (!stream.destroyed) {
      const end = pending.indexOf("\n");
      if (end > maxBytes || (end < 0 && pending.length > maxBytes)) return stream.destroy();
      if (end < 0) break;
      const line = pending.slice(0, end);
      pending = pending.slice(end + 1);
      try {
        const bytes = Buffer.from(line, "latin1");
        const text = new TextDecoder("utf8", { fatal: true }).decode(bytes);
        handler(JSON.parse(text));
      } catch {
        stream.destroy();
      }
    }
  });
}
