import {
  createECDH, createHash, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync,
  randomBytes, timingSafeEqual
} from "node:crypto";
import type { TLSSocket } from "node:tls";
import { generate } from "selfsigned";

export const protocol = "agentrelay-ar4";
// A connection for one transfer of files (AR7). A version without transfers refuses this name in the handshake.
export const filesProtocol = "agentrelay-ar7";

// A machine is pinned by its public key, so the certificate can be rebuilt
// at every start and only 32 secret bytes need a credential store.
export type DeviceIdentity = { key: string; cert: string; fingerprint: string };

const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export function newIdentitySecret() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return Buffer.from(privateKey.export({ format: "jwk" }).d!, "base64url").toString("hex").padStart(64, "0");
}

export const newPinSecret = () => randomBytes(32).toString("hex");

// Throws for a value that is not a P-256 private key.
export async function deviceIdentity(secret: string): Promise<DeviceIdentity> {
  if (!/^[a-f0-9]{64}$/.test(secret)) throw Error("Invalid identity");
  const scalar = Buffer.from(secret, "hex");
  const curve = createECDH("prime256v1");
  curve.setPrivateKey(scalar);
  const point = curve.getPublicKey();
  const text = (bytes: Buffer) => bytes.toString("base64url");
  const privateKey = createPrivateKey({ format: "jwk", key: {
    kty: "EC", crv: "P-256", d: text(scalar), x: text(point.subarray(1, 33)), y: text(point.subarray(33))
  } });
  const publicKey = createPublicKey(privateKey);
  const key = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const pair = await generate([{ name: "commonName", value: protocol }], {
    keyType: "ec", curve: "P-256", algorithm: "sha256",
    keyPair: { privateKey: key, publicKey: publicKey.export({ type: "spki", format: "pem" }).toString() },
    extensions: [
      { name: "basicConstraints", cA: false },
      { name: "keyUsage", digitalSignature: true },
      { name: "extKeyUsage", clientAuth: true, serverAuth: true }
    ]
  });
  return { key, cert: pair.cert, fingerprint: hash(publicKey.export({ type: "spki", format: "der" })) };
}

// TLS has already checked that the peer holds the private key for this
// one. Only the key type that deviceIdentity makes is accepted.
export function peerFingerprint(socket: TLSSocket) {
  const key = socket.getPeerX509Certificate()?.publicKey;
  if (key?.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") return undefined;
  return hash(key.export({ type: "spki", format: "der" }));
}

// What two operators compare. 80 bits, so a look-alike key cannot be searched for.
export function shortFingerprint(full: string) {
  return full.slice(0, 20).match(/.{4}/g)!.join("-");
}

// Ties an approved public key to a secret in the credential store. Editing
// the metadata alone can remove trust but never add it.
export function seal(pinSecret: string, self: string, machine: string, fingerprint: string) {
  return createHmac("sha256", Buffer.from(pinSecret, "hex"))
    .update(["agentrelay-ar4/pin", self, machine, fingerprint].join("\n")).digest("hex");
}

export function sealed(stored: string | null, expected: string) {
  const [left, right] = [Buffer.from(stored ?? ""), Buffer.from(expected)];
  return left.length === right.length && timingSafeEqual(left, right);
}
