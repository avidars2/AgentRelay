"""Makes the test vectors of docs/ar11/channel.md. Run by hand, never by the tests:

    python3 -I tests/ar11-vectors/generate.py            checks itself, then writes the files
    python3 -I tests/ar11-vectors/generate.py --check    compares with the files and writes nothing

It needs Python 3.9 or newer and Node on the PATH, and no package. X25519, Ed25519 and
AES-256-GCM are written out here, so that nothing is shared with the code that the
vectors will test. They are slow and leak their timing: use them for test data only.
Write changes from the document and never from the TypeScript code.

Every key is the hash of a fixed text. None was ever used for anything else.
"""
import base64
import hashlib
import hmac
import json
import pathlib
import random
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
sha256 = lambda data: hashlib.sha256(data).digest()
sha512 = lambda data: hashlib.sha512(data).digest()

# --- X25519, RFC 7748 -------------------------------------------------------

P = 2**255 - 19
BASE = (9).to_bytes(32, "little")


def x25519(scalar, point):
    """Returns 32 zero bytes for a point of small order. The caller has to refuse them."""
    k = int.from_bytes(scalar, "little")
    k = (k & ~7 & ((1 << 255) - 1)) | 1 << 254
    x1 = int.from_bytes(point, "little") & ((1 << 255) - 1)
    x2, z2, x3, z3 = 1, 0, x1, 1
    for bit in range(254, -1, -1):
        one = k >> bit & 1
        if one:
            x2, z2, x3, z3 = x3, z3, x2, z2
        a, b, c, d = x2 + z2, x2 - z2, x3 + z3, x3 - z3
        aa, bb, da, cb = a * a % P, b * b % P, d * a % P, c * b % P
        e = aa - bb
        x3, z3 = (da + cb) ** 2 % P, x1 * (da - cb) ** 2 % P
        x2, z2 = aa * bb % P, e * (aa + 121665 * e) % P
        if one:
            x2, z2, x3, z3 = x3, z3, x2, z2
    return (x2 * pow(z2, P - 2, P) % P).to_bytes(32, "little")


public = lambda scalar: x25519(scalar, BASE)

# --- Ed25519, RFC 8032 ------------------------------------------------------

ORDER = 2**252 + 27742317777372353535851937790883648493
D = -121665 * pow(121666, P - 2, P) % P


def add(p, q):
    a, b = (p[1] - p[0]) * (q[1] - q[0]) % P, (p[1] + p[0]) * (q[1] + q[0]) % P
    c, d = 2 * p[3] * q[3] * D % P, 2 * p[2] * q[2] % P
    e, f, g, h = b - a, d - c, d + c, b + a
    return e * f % P, g * h % P, f * g % P, e * h % P


def times(n, point):
    total = (0, 1, 1, 0)
    while n:
        if n & 1:
            total = add(total, point)
        point, n = add(point, point), n >> 1
    return total


def base_point():
    y = 4 * pow(5, P - 2, P) % P
    square = (y * y - 1) * pow(D * y * y + 1, P - 2, P) % P
    x = pow(square, (P + 3) // 8, P)
    if (x * x - square) % P:
        x = x * pow(2, (P - 1) // 4, P) % P
    x = P - x if x & 1 else x
    return x, y, 1, x * y % P


GENERATOR = base_point()


def packed(point):
    inverse = pow(point[2], P - 2, P)
    x, y = point[0] * inverse % P, point[1] * inverse % P
    return (y | (x & 1) << 255).to_bytes(32, "little")


def ed25519(seed, message):
    """The public key and the signature."""
    digest = sha512(seed)
    a = int.from_bytes(digest[:32], "little") & ((1 << 254) - 8) | 1 << 254
    key = packed(times(a, GENERATOR))
    r = int.from_bytes(sha512(digest[32:] + message), "little") % ORDER
    first = packed(times(r, GENERATOR))
    k = int.from_bytes(sha512(first + key + message), "little") % ORDER
    return key, first + ((r + k * a) % ORDER).to_bytes(32, "little")


# --- AES-256-GCM, FIPS 197 and SP 800-38D -------------------------------------

double = lambda a: (a << 1 ^ (0x11B if a & 128 else 0)) & 255


def sbox():
    # 3 generates every value but 0, so the inverse of 3^i is 3^(255-i).
    powers, value = [], 1
    for _ in range(255):
        powers.append(value)
        value ^= double(value)
    inverse = {powers[i]: powers[-i % 255] for i in range(255)}
    box = []
    for i in range(256):
        b = inverse.get(i, 0)
        box.append(b ^ 0x63 ^ (b * 0x101 >> 7 ^ b * 0x101 >> 6 ^ b * 0x101 >> 5 ^ b * 0x101 >> 4) & 255)
    return box


SBOX = sbox()
# One table for each row of the state: the S-box and the mixing of a column in one look.
MIX = [[0] * 256 for _ in range(4)]
for _i, _s in enumerate(SBOX):
    _d = double(_s)
    _column = [_d, _s, _s, _d ^ _s]
    for _row in range(4):
        MIX[_row][_i] = int.from_bytes(bytes(_column[-_row:] + _column[:-_row]), "big")


def round_keys(key):
    words, constant = [int.from_bytes(key[i:i + 4], "big") for i in range(0, 32, 4)], 1
    substitute = lambda w: int.from_bytes(bytes(SBOX[b] for b in w.to_bytes(4, "big")), "big")
    for i in range(8, 60):
        word = words[-1]
        if i % 8 == 0:
            word = substitute((word << 8 | word >> 24) & 0xFFFFFFFF) ^ constant << 24
            constant = double(constant)
        elif i % 8 == 4:
            word = substitute(word)
        words.append(words[i - 8] ^ word)
    return words


def aes(words, block):
    s = [int.from_bytes(block[4 * i:4 * i + 4], "big") ^ words[i] for i in range(4)]
    a, b, c, d = MIX
    for r in range(4, 56, 4):
        s = [a[s[i] >> 24] ^ b[s[(i + 1) % 4] >> 16 & 255] ^ c[s[(i + 2) % 4] >> 8 & 255]
             ^ d[s[(i + 3) % 4] & 255] ^ words[r + i] for i in range(4)]
    out = b""
    for i in range(4):
        last = bytes((SBOX[s[i] >> 24], SBOX[s[(i + 1) % 4] >> 16 & 255],
                      SBOX[s[(i + 2) % 4] >> 8 & 255], SBOX[s[(i + 3) % 4] & 255]))
        out += (int.from_bytes(last, "big") ^ words[56 + i]).to_bytes(4, "big")
    return out


def ghash(h, data):
    # table[i][b] is the product of h and byte b at place i of a block.
    table, value = [], h
    for _ in range(16):
        row = [0] * 256
        for bit in range(7, -1, -1):
            row[1 << bit] = value
            value = value >> 1 ^ (0xE1 << 120 if value & 1 else 0)
        for i in range(1, 256):
            low = i & -i
            row[i] = row[low] ^ row[i ^ low] if i != low else row[i]
        table.append(row)
    y = 0
    for i in range(0, len(data), 16):
        mixed = (y ^ int.from_bytes(data[i:i + 16], "big")).to_bytes(16, "big")
        y = 0
        for row, byte in zip(table, mixed):
            y ^= row[byte]
    return y


def gcm(key, nonce, extra, plain):
    """Seals. The nonce has 12 bytes, and the tag of 16 bytes stands at the end."""
    words = round_keys(key)
    stream = b"".join(aes(words, nonce + (i + 2).to_bytes(4, "big")) for i in range((len(plain) + 15) // 16))
    sealed = bytes(a ^ b for a, b in zip(plain, stream))
    fill = lambda data: data + bytes(-len(data) % 16)
    lengths = (8 * len(extra)).to_bytes(8, "big") + (8 * len(sealed)).to_bytes(8, "big")
    check = ghash(int.from_bytes(aes(words, bytes(16)), "big"), fill(extra) + fill(sealed) + lengths)
    first = int.from_bytes(aes(words, nonce + (1).to_bytes(4, "big")), "big")
    return sealed + (check ^ first).to_bytes(16, "big")


# --- Noise, revision 34, patterns XK and XKpsk3 -------------------------------------------

seal = lambda key, n, extra, plain: gcm(key, bytes(4) + n.to_bytes(8, "big"), extra, plain)


def hkdf(chaining, material, count):
    secret, out, last = hmac.digest(chaining, material, "sha256"), [], b""
    for i in range(count):
        last = hmac.digest(secret, last + bytes([i + 1]), "sha256")
        out.append(last)
    return out


XK, XK_PSK3 = b"Noise_XK_25519_AESGCM_SHA256", b"Noise_XKpsk3_25519_AESGCM_SHA256"


class Handshake:
    """Both ends at once, since the generator has all keys. A `point` replaces the public
    key that one end sends, to make messages that must be refused. With a shared key it is
    XKpsk3, without one XK."""

    def __init__(self, prologue, service, shared=None):
        self.shared = shared
        name = XK if shared is None else XK_PSK3
        self.h = name.ljust(32, b"\0") if len(name) <= 32 else sha256(name)
        self.ck, self.key, self.n = self.h, None, 0
        self.service = service
        self.mix(prologue)
        self.mix(public(service))

    def mix(self, data):
        self.h = sha256(self.h + data)

    def mix_key(self, material):
        self.ck, self.key = hkdf(self.ck, material, 2)
        self.n = 0

    def mix_ephemeral(self, point):
        """Section 9.2: in a handshake with a shared key each `e` also calls MixKey."""
        self.mix(point)
        if self.shared is not None:
            self.mix_key(point)

    def mix_shared(self):
        """The token psk: MixKeyAndHash of section 5.2."""
        self.ck, extra, self.key = hkdf(self.ck, self.shared, 3)
        self.mix(extra)
        self.n = 0

    def agree(self, scalar, point):
        self.mix_key(x25519(scalar, point))

    def seal(self, plain):
        out = seal(self.key, self.n, self.h, plain)
        self.n += 1
        self.mix(out)
        return out

    def first(self, ephemeral, payload=b"", point=None):
        self.browser_point = point or public(ephemeral)
        self.mix_ephemeral(self.browser_point)
        self.agree(self.service, self.browser_point)
        return self.browser_point + self.seal(payload)

    def taken(self, message, service):
        """Message 1 as a service with another static key takes it. It cannot open it and
        goes on with the bytes as they came. It knows the public key it pretends to have."""
        self.browser_point = message[:32]
        self.mix_ephemeral(self.browser_point)
        self.agree(service, self.browser_point)
        self.mix(message[32:])

    def second(self, ephemeral, payload=b"", point=None):
        self.service_point = point or public(ephemeral)
        self.service_ephemeral = ephemeral
        self.mix_ephemeral(self.service_point)
        self.agree(ephemeral, point or self.browser_point)
        return self.service_point + self.seal(payload)

    def third(self, static, payload=b"", point=None):
        point = point or public(static)
        sealed = self.seal(point)
        self.agree(self.service_ephemeral, point)
        if self.shared is not None:
            self.mix_shared()
        return sealed + self.seal(payload)

    def split(self):
        """The key towards the service, then the one towards the browser."""
        return hkdf(self.ck, b"", 2)


# --- The program checks itself ------------------------------------------------

unhex = bytes.fromhex


def must(what, ok):
    if not ok:
        sys.exit(f"{what}: does not match. Nothing was written.")


def check_published():
    must("RFC 7748, 5.2, first", x25519(
        unhex("a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4"),
        unhex("e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c"))
        == unhex("c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552"))
    must("RFC 7748, 5.2, second", x25519(
        unhex("4b66e9d4d1b4673c5ad22691957d6af5c11b6421e0ea01d42ca4169e7918ba0d"),
        unhex("e5210f12786811d3f4b7959d0538ae2c31dbe7106fc03c3efc4cd549c715a493"))
        == unhex("95cbde9476e8907d7aade45cb4b873f88b595a68799fa152e6f8f7647aac7957"))
    k = u = BASE
    for i in range(1000):
        k, u = x25519(k, u), k
        if i == 0:
            must("RFC 7748, 5.2, one round",
                 k == unhex("422c8e7a6227d7bca1350b3e2bb7279f7897b87bb6854b783c60e80311ae3079"))
    must("RFC 7748, 5.2, 1,000 rounds",
         k == unhex("684cf59ba83309552800ef566f2f4d3c1c3887c49360e3875f2eb94d99532c51"))
    for seed, key, message, signature in (
        ("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
         "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "",
         "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46b"
         "d25bf5f0595bbe24655141438e7a100b"),
        ("4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb",
         "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c", "72",
         "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c"
         "387b2eaeb4302aeeb00d291612bb0c00"),
    ):
        must("RFC 8032, 7.1", ed25519(unhex(seed), unhex(message)) == (unhex(key), unhex(signature)))
    # The GCM specification of McGrew and Viega, test cases 13, 14 and 16.
    must("GCM, case 13", gcm(bytes(32), bytes(12), b"", b"") == unhex("530f8afbc74536b9a963b4f1c4cb738b"))
    must("GCM, case 14", gcm(bytes(32), bytes(12), b"", bytes(16))
         == unhex("cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919"))
    must("GCM, case 16", gcm(
        unhex("feffe9928665731c6d6a8f9467308308feffe9928665731c6d6a8f9467308308"),
        unhex("cafebabefacedbaddecaf888"), unhex("feedfacedeadbeeffeedfacedeadbeefabaddad2"),
        unhex("d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525"
              "b16aedf5aa0de657ba637b39"))
        == unhex("522dc1f099567d07f47f37a32a84427d643a8cdcbfe5c0c97598a2bd2555d1aa8cb08e48590dbb3da7b08b1056828838"
                 "c5f61e6393ba7a0abcc9f662" "76fc6ece0f4e1768cddf8853bb2d551b"))
    published = [vector for name in ("published.json", "published-enrol.json")
                 for vector in json.loads((HERE / name).read_text())["vectors"]]
    must("The published protocol names", [v["protocol_name"].encode() for v in published] == [XK, XK, XK_PSK3])
    for vector in published:
        payloads = [unhex(m["payload"]) for m in vector["messages"]]
        shared = vector.get("init_psks", [None])
        must("One shared key at most, the same at both ends", len(shared) == 1 and shared == vector.get("resp_psks", [None]))
        both = Handshake(unhex(vector["init_prologue"]), unhex(vector["resp_static"]), shared[0] and unhex(shared[0]))
        made = [both.first(unhex(vector["init_ephemeral"]), payloads[0]),
                both.second(unhex(vector["resp_ephemeral"]), payloads[1]),
                both.third(unhex(vector["init_static"]), payloads[2])]
        to_service, to_browser = both.split()
        for i, payload in enumerate(payloads[3:]):
            # The responder speaks next, and then they take turns.
            made.append(seal(to_service if i % 2 else to_browser, i // 2, b"", payload))
        must(f"Noise vector of {vector['source']}", [m.hex() for m in made] == [m["ciphertext"] for m in vector["messages"]])
        if "handshake_hash" in vector:
            must(f"Handshake hash of {vector['source']}", both.h.hex() == vector["handshake_hash"])


# The same three functions with node:crypto. It prints how many answers differ.
IN_NODE = r"""
const c = require("node:crypto"), hex = text => Buffer.from(text, "hex");
const secret = (kind, raw) => c.createPrivateKey({ key: Buffer.concat([hex("302e020100300506032b65" + kind + "04220420"), raw]), format: "der", type: "pkcs8" });
const open = raw => c.createPublicKey({ key: Buffer.concat([hex("302a300506032b656e032100"), raw]), format: "der", type: "spki" });
const rows = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
let wrong = 0;
for (const [scalar, point, shared] of rows.x25519)
  if (c.diffieHellman({ privateKey: secret("6e", hex(scalar)), publicKey: open(hex(point)) }).toString("hex") !== shared) wrong++;
for (const [seed, message, key, signature] of rows.ed25519) {
  const mine = secret("70", hex(seed));
  if (c.createPublicKey(mine).export({ format: "der", type: "spki" }).subarray(-32).toString("hex") !== key) wrong++;
  if (c.sign(null, hex(message), mine).toString("hex") !== signature) wrong++;
}
for (const [key, nonce, extra, plain, sealed] of rows.gcm) {
  const cipher = c.createCipheriv("aes-256-gcm", hex(key), hex(nonce));
  cipher.setAAD(hex(extra));
  if (Buffer.concat([cipher.update(hex(plain)), cipher.final(), cipher.getAuthTag()]).toString("hex") !== sealed) wrong++;
}
console.log(JSON.stringify({ version: process.version, wrong,
  compared: [rows.x25519.length, rows.ed25519.length, rows.gcm.length] }));
"""
ROUNDS = 1000


def check_with_node(seed):
    draw = random.Random(seed)
    some = lambda n: bytes(draw.getrandbits(8) for _ in range(n))
    rows = {"x25519": [], "ed25519": [], "gcm": []}
    for i in range(ROUNDS):
        scalar, point = some(32), public(some(32))
        rows["x25519"].append((scalar, point, x25519(scalar, point)))
        own, message = some(32), some(draw.randrange(300))
        rows["ed25519"].append((own, message, *ed25519(own, message)))
        # Mostly short ones, and ten of up to the largest frame.
        size = draw.randrange(65_520) if i % 100 == 0 else draw.randrange(400)
        text = some(32), some(12), some(draw.randrange(60)), some(size)
        rows["gcm"].append((*text, gcm(*text)))
    asked = json.dumps({name: [[item.hex() for item in row] for row in all_] for name, all_ in rows.items()})
    answer = json.loads(subprocess.run(["node", "-e", IN_NODE], input=asked, capture_output=True, text=True, check=True).stdout)
    must("node:crypto", answer["wrong"] == 0 and answer["compared"] == [ROUNDS] * 3)
    print(f"Published values reproduced. {ROUNDS} random rounds of each of X25519, Ed25519 and AES-256-GCM "
          f"agree with Node {answer['version']}, seed {seed}.")


# --- Values of the document -----------------------------------------------------

CHANNEL, ENROL = b"AgentRelay channel 1", b"AgentRelay enrol 1"
ROOM, CLAIM = b"AgentRelay room 1", b"AgentRelay room claim 1"
FULL, WELCOME, BEAT = 65_535, 21, 36
PART, MESSAGE, REQUEST = 65_514, 1_048_576, 33_813
WINDOW, WINDOW_FRAMES = 262_144, 1_024
REPORT, REPORT_FRAMES, REPORT_MS = 131_070, 512, 10_000
AGE, LARGE_AGE, PAUSE = 60_000, 120_000, 60_000
LAST_FRAME = 1_048_575
NOTE = "Test data. Every key and text in this file is made up and protects nothing. Made by generate.py, see docs/ar11/channel.md."

made = lambda name: sha256(b"AgentRelay test vector: " + name.encode())
header = lambda kind, seen: bytes([kind]) + seen.to_bytes(4, "big")


def workspace_id(room_public):
    return sha256(ROOM + b"\0" + room_public)


# --- handshake.json and frames.json ----------------------------------------------

ROOM_PUBLIC = ed25519(made("room"), b"")[0]
WORKSPACE = workspace_id(ROOM_PUBLIC)
PROLOGUE = CHANNEL + b"\0" + WORKSPACE
KEYS = {name: made(name) for name in ("service static", "service ephemeral", "browser static", "browser ephemeral")}


def handshake():
    both = Handshake(PROLOGUE, KEYS["service static"])
    messages, hashes = [], []
    for step, scalar in ((both.first, "browser ephemeral"), (both.second, "service ephemeral"), (both.third, "browser static")):
        messages.append(step(KEYS[scalar]))
        hashes.append(both.h)
    return messages, hashes, both


def handshake_file():
    messages, hashes, both = handshake()
    to_service, to_browser = both.split()
    bad = []

    def refuse(name, number, message, check, **more):
        bad.append({"name": name, "message": number, "bytes": message.hex(), "check": check, **more})

    def until(number):
        fresh = Handshake(PROLOGUE, KEYS["service static"])
        if number > 1:
            fresh.first(KEYS["browser ephemeral"])
        if number > 2:
            fresh.second(KEYS["service ephemeral"])
        return fresh

    for number, message in enumerate(messages, 1):
        refuse(f"Message {number}, one byte short", number, message[:-1], "H1")
        refuse(f"Message {number}, one byte long", number, message + b"\0", "H1")
        refuse(f"Message {number}, last byte changed", number, message[:-1] + bytes([message[-1] ^ 1]), "H3")
        refuse(f"Message {number}, first byte changed", number, bytes([message[0] ^ 1]) + message[1:], "H3")
    zero, one, own = bytes(32), (1).to_bytes(32, "little"), KEYS["browser ephemeral"]
    refuse("The browser's ephemeral key is 0. The tag fits a shared secret of zeros", 1, until(1).first(own, point=zero), "H2")
    refuse("The browser's ephemeral key is 1, which gives zeros too", 1, until(1).first(own, point=one), "H2")
    refuse("The service's ephemeral key is 0", 2, until(2).second(KEYS["service ephemeral"], point=zero), "H2")
    refuse("The browser's static key is 0", 3, until(3).third(KEYS["browser static"], point=zero), "H2")
    for name, prologue in (("another version", b"AgentRelay channel 2\0" + WORKSPACE),
                           ("the label of an enrolment", ENROL + b"\0" + WORKSPACE),
                           ("another workspace", CHANNEL + b"\0" + workspace_id(made("another room")))):
        refuse(f"Made with {name} in the prologue", 1, Handshake(prologue, KEYS["service static"]).first(own), "H3",
               madeWith={"prologue": prologue.hex()})
    false = Handshake(PROLOGUE, KEYS["service static"])
    false.taken(messages[0], made("false service"))
    refuse("A service that has another static key", 2, false.second(KEYS["service ephemeral"]), "H3",
           madeWith={"serviceStatic": made("false service").hex()})
    refuse("Message 3 of an old connection. This one has a fresh ephemeral key of the service", 3, messages[2], "H3",
           serviceEphemeral=made("second service ephemeral").hex())
    stranger = until(3).third(made("stranger"))
    refuse("A browser that nobody enrolled. The message opens", 3, stranger, "H4")
    refuse("Order: the last tag before the list", 3, stranger[:-1] + bytes([stranger[-1] ^ 1]), "H3")
    return {
        "note": NOTE,
        "pattern": XK.decode(),
        "workspace": WORKSPACE.hex(),
        "prologue": PROLOGUE.hex(),
        "scalars": {"serviceStatic": KEYS["service static"].hex(), "serviceEphemeral": KEYS["service ephemeral"].hex(),
                    "browserStatic": KEYS["browser static"].hex(), "browserEphemeral": KEYS["browser ephemeral"].hex()},
        "points": {"serviceStatic": public(KEYS["service static"]).hex(), "serviceEphemeral": public(KEYS["service ephemeral"]).hex(),
                   "browserStatic": public(KEYS["browser static"]).hex(), "browserEphemeral": public(KEYS["browser ephemeral"]).hex()},
        "messages": [{"number": i + 1, "from": "service" if i == 1 else "browser", "bytes": m.hex(), "hashAfter": h.hex()}
                     for i, (m, h) in enumerate(zip(messages, hashes))],
        "handshakeHash": both.h.hex(),
        "transport": {"toService": to_service.hex(), "toBrowser": to_browser.hex()},
        "mustFail": bad,
        "enrol": enrol_part(messages[0]),
    }


# --- The enrolment, in handshake.json ----------------------------------------------

class WithoutExtra(Handshake):
    """Forgets that an ephemeral key goes into the keys too."""

    def mix_ephemeral(self, point):
        self.mix(point)


class SharedAsKey(Handshake):
    """Takes the shared key with MixKey, so nothing of it goes into the hash."""

    def mix_shared(self):
        self.mix_key(self.shared)


class SharedTooEarly(Handshake):
    """Takes the shared key before `se` and not after it."""

    def third(self, static, payload=b"", point=None):
        sealed = self.seal(public(static))
        self.mix_shared()
        self.agree(self.service_ephemeral, public(static))
        return sealed + self.seal(payload)


def from_secret(secret):
    """HKDF of RFC 5869 with an empty salt, for one block: the shared key and the knock."""
    inner = hmac.digest(bytes(32), secret, "sha256")
    return [hmac.digest(inner, label + b"\x01", "sha256") for label in (b"enrol psk", b"enrol knock")]


def enrol_part(channel_first):
    """channel_first is message 1 of the channel, which an enrolment must refuse."""
    secret, prologue = made("enrol secret"), ENROL + b"\0" + WORKSPACE
    shared, knock = from_secret(secret)
    # The service has one lasting key for both. The browser makes a new one for each enrolment.
    keys = {"serviceStatic": KEYS["service static"], "serviceEphemeral": made("enrol service ephemeral"),
            "browserStatic": made("enrol browser static"), "browserEphemeral": made("enrol browser ephemeral")}
    own = keys["browserEphemeral"]
    bad = []

    def refuse(name, number, message, check, **more):
        bad.append({"name": name, "message": number, "bytes": message.hex(), "check": check, **more})

    def until(number, kind=Handshake, with_=shared):
        """Right up to the message with this number, which `kind` then makes in its own way."""
        fresh = Handshake(prologue, keys["serviceStatic"], with_)
        if number > 1:
            fresh.first(own)
        if number > 2:
            fresh.second(keys["serviceEphemeral"])
        fresh.__class__ = kind
        return fresh

    both, messages, hashes = until(1), [], []
    for step, scalar in ((both.first, "browserEphemeral"), (both.second, "serviceEphemeral"), (both.third, "browserStatic")):
        messages.append(step(keys[scalar]))
        hashes.append(both.h)
    to_service, to_browser = both.split()

    for number, message in enumerate(messages, 1):
        refuse(f"Message {number}, one byte short", number, message[:-1], "H1")
        refuse(f"Message {number}, one byte long", number, message + b"\0", "H1")
        refuse(f"Message {number}, last byte changed", number, message[:-1] + bytes([message[-1] ^ 1]), "H3")
        refuse(f"Message {number}, first byte changed", number, bytes([message[0] ^ 1]) + message[1:], "H3")
    zero = bytes(32)
    refuse("The browser's ephemeral key is 0. The tag fits a shared secret of zeros", 1, until(1).first(own, point=zero), "H2")
    refuse("The service's ephemeral key is 0", 2, until(2).second(keys["serviceEphemeral"], point=zero), "H2")
    refuse("The browser's static key is 0", 3, until(3).third(keys["browserStatic"], point=zero), "H2")
    for name, other in (("another version", b"AgentRelay enrol 2\0" + WORKSPACE), ("the label of a channel", PROLOGUE),
                        ("another workspace", ENROL + b"\0" + workspace_id(made("another room")))):
        refuse(f"Made with {name} in the prologue", 1, Handshake(other, keys["serviceStatic"], shared).first(own), "H3",
               madeWith={"prologue": other.hex()})
    refuse("Message 1 of a channel", 1, channel_first, "H3")
    refuse("Made with the pattern of a channel", 1, Handshake(prologue, keys["serviceStatic"]).first(own), "H3")
    refuse("Message 1 without the ephemeral key in the keys", 1, until(1, WithoutExtra).first(own), "H3")
    false = Handshake(prologue, keys["serviceStatic"], shared)
    false.taken(messages[0], made("false service"))
    refuse("A service that has another static key", 2, false.second(keys["serviceEphemeral"]), "H3",
           madeWith={"serviceStatic": made("false service").hex()})
    refuse("Message 2 without the ephemeral key in the keys", 2, until(2, WithoutExtra).second(keys["serviceEphemeral"]), "H3")
    refuse("Message 3 of an old connection. This one has a fresh ephemeral key of the service", 3, messages[2], "H3",
           serviceEphemeral=made("second enrol service ephemeral").hex())
    other = from_secret(made("another enrol secret"))[0]
    refuse("A browser with the secret of another link", 3, until(3, with_=other).third(keys["browserStatic"]), "H3",
           madeWith={"psk": other.hex()})
    refuse("The shared key is not in the hash", 3, until(3, SharedAsKey).third(keys["browserStatic"]), "H3")
    refuse("The shared key comes before the last agreement", 3, until(3, SharedTooEarly).third(keys["browserStatic"]), "H3")
    listed = until(3).third(KEYS["browser static"])
    refuse("A browser whose key is in the list already. The message opens", 3, listed, "H4")
    refuse("Order: the last tag before the list", 3, listed[:-1] + bytes([listed[-1] ^ 1]), "H3")
    return {
        "pattern": XK_PSK3.decode(), "label": ENROL.decode(),
        "secret": secret.hex(), "psk": shared.hex(), "knock": knock.hex(), "knockDigest": sha256(knock).hex(),
        "prologue": prologue.hex(),
        "scalars": {name: key.hex() for name, key in keys.items()},
        "points": {name: public(key).hex() for name, key in keys.items()},
        "messages": [{"number": i + 1, "from": "service" if i == 1 else "browser", "bytes": m.hex(), "hashAfter": h.hex()}
                     for i, (m, h) in enumerate(zip(messages, hashes))],
        "handshakeHash": both.h.hex(),
        "transport": {"toService": to_service.hex(), "toBrowser": to_browser.hex()},
        "mustFail": bad,
    }


text_of = lambda pieces: b"".join(text.encode() * count for text, count in pieces)


def frames_file():
    _, _, both = handshake()
    to_service, to_browser = both.split()
    towards = {"service": to_service, "browser": to_browser}
    counted, plain = {"service": 0, "browser": 0}, {"service": [], "browser": []}
    messages = []

    def shown(sealed):
        out = {"sealedBytes": len(sealed), "sealedSha256": sha256(sealed).hex()}
        return {**out, "sealed": sealed.hex()} if len(sealed) <= 512 else out

    def say(to, name, seen, pieces, kind=1):
        text = text_of(pieces)
        parts = [text[i:i + PART] for i in range(0, len(text), PART)] or [b""]
        frames = []
        for i, body in enumerate(parts):
            kind_here = kind if i == len(parts) - 1 else 0
            counted[to] += 1
            inside = header(kind_here, seen) + body
            plain[to].append(inside)
            sealed = seal(towards[to], counted[to] - 1, b"", inside)
            frames.append({"number": counted[to], "kind": kind_here, "bodyBytes": len(body), **shown(sealed)})
        messages.append({"name": name, "to": to, "seen": seen, "bytes": len(text), "sha256": sha256(text).hex(),
                         "pieces": pieces, "frames": frames})

    beat = [['{"type":"beat"}', 1]]
    say("browser", "The welcome", 0, [], kind=2)
    say("service", "A report of the welcome", 1, beat)
    say("browser", "A short text with letters of two, three and four bytes", 1, [['{"type":"test","text":"ü € 𝄞"}', 1]])
    say("service", "An action", 2, [['{"type":"intent","id":1,"body":"{}"}', 1]])
    # The three bytes of the sign stand at 65,513 to 65,515, so the cut goes through it.
    say("browser", "Two parts, cut inside a letter", 2, [['{"text":"', 1], ["a", PART - 10], ["€", 1], ["b", 100], ['"}', 1]])
    say("service", "A report of both parts", 4, beat)
    say("browser", "The largest message, 1 MiB in 17 parts", 3,
        [['{"text":"', 1], ["0123456789abcdef", 65_535], ["01234", 1], ['"}', 1]])
    say("service", "A report of all of it", 21, beat)
    say("browser", "The goodbye", 4, [['{"type":"bye","reason":"shutdown"}', 1]])
    # Of the sign two bytes are left for the second part, then 100 letters and the end.
    must("Two parts", [f["bodyBytes"] for f in messages[4]["frames"]] == [PART, 104])
    must("17 parts, the last with 352", [f["bodyBytes"] for f in messages[6]["frames"]] == [PART] * 16 + [352])

    edges = []

    def edge(name, to, number, inside, check, last_seen, sent, sealed=None, pieces=None):
        """`inside` is header and body. check is None for a frame that passes."""
        sealed = sealed or seal(towards[to], number - 1, b"", inside)
        row = {"name": name, "to": to, "number": number, "lastSeen": last_seen, "sentByReceiver": sent, "check": check}
        if len(sealed) > 512:
            row["inside"] = {"header": inside[:5].hex(), "pieces": pieces}
        edges.append({**row, **shown(sealed)})

    action, delta = plain["service"][1], plain["browser"][1]
    whole = seal(to_service, 1, b"", action)
    state = dict(last_seen=1, sent=2)
    edge("The action as it should arrive", "service", 2, action, None, **state)
    edge("20 bytes: shorter than header and tag. The tag is right", "service", 2, action[:4], 1, **state)
    for size, check in ((33_792, None), (33_793, 1)):
        pieces = [["a", size]]
        edge(f"A body of {size:,} bytes from a browser", "service", 2, header(1, 2) + text_of(pieces), check, **state, pieces=pieces)
    pieces = [["a", PART + 1]]
    edge("65,536 bytes to a browser", "browser", 2, header(1, 0) + text_of(pieces), 1, 0, 1, pieces=pieces)
    edge("Last byte of the tag changed", "service", 2, action, 2, **state, sealed=whole[:-1] + bytes([whole[-1] ^ 1]))
    edge("First byte changed", "service", 2, action, 2, **state, sealed=bytes([whole[0] ^ 1]) + whole[1:])
    edge("Frame 1 again", "service", 2, action, 2, **state, sealed=seal(to_service, 0, b"", plain["service"][0]))
    edge("Frame 3 while frame 2 is missing", "service", 2, action, 2, **state, sealed=seal(to_service, 2, b"", plain["service"][2]))
    edge("A frame of the service sent back to it", "service", 2, delta, 2, **state, sealed=seal(to_browser, 1, b"", delta))
    edge("The same text from another connection", "service", 2, action, 2, **state, sealed=seal(made("other transport"), 1, b"", action))
    edge("Frame 1,048,575, the last one", "service", LAST_FRAME, action, None, **state)
    edge("Frame 1,048,576. The tag is right", "service", LAST_FRAME + 1, action, 2, **state)
    edge("Frame 1,048,575 to a browser", "browser", LAST_FRAME, delta, None, 1, 1)
    edge("Frame 1,048,576 to a browser. The tag is right", "browser", LAST_FRAME + 1, delta, 2, 1, 1)
    pieces = [["a", PART]]
    edge("The largest message in one frame", "browser", 2, header(1, 0) + text_of(pieces), None, 0, 1, pieces=pieces)
    edge("seen is 66,051, which is 1, 2, 3 in its lower bytes", "service", 2, header(1, 66_051) + action[5:], None, 66_050, 66_051)
    edge("seen is 2, but for its highest byte", "service", 2, header(1, 2 + (1 << 24)) + action[5:], 4, **state)
    edge("An unknown kind", "service", 2, header(3, 2) + action[5:], 3, **state)
    edge("A part from a browser", "service", 2, header(0, 2) + action[5:], 3, **state)
    edge("A welcome from a browser", "service", 2, header(2, 2), 3, **state)
    edge("No body", "service", 2, header(1, 2), 3, **state)
    edge("The first frame is no welcome", "browser", 1, header(1, 0) + delta[5:], 3, 0, 0)
    edge("A welcome with a body", "browser", 1, header(2, 0) + b"{}", 3, 0, 0)
    edge("A second welcome", "browser", 2, header(2, 0), 3, 0, 1)
    edge("A last part without a body", "browser", 2, header(1, 1), 3, 0, 1)
    pieces = [["a", PART - 1]]
    edge("A part that is one byte short", "browser", 2, header(0, 1) + text_of(pieces), 3, 0, 1, pieces=pieces)
    edge("seen falls from 2 to 1", "service", 3, header(1, 1) + action[5:], 4, 2, 2)
    edge("seen is 3 and the service sent 2", "service", 2, header(1, 3) + action[5:], 4, **state)
    edge("seen with the low byte first", "service", 2, bytes([1]) + (2).to_bytes(4, "little") + action[5:], 4, **state)
    edge("A welcome with seen 1", "browser", 1, header(2, 1), 4, 0, 0)
    edge("seen is 0 from a browser", "service", 1, header(1, 0) + action[5:], 5, 0, 2)
    edge("The body is no UTF-8", "service", 2, header(1, 2) + b'"\xc3\x28"', 7, **state)
    edge("The body to a browser is no UTF-8", "browser", 2, header(1, 1) + b'"\xc3\x28"', 7, 0, 1)
    return {"note": NOTE + " The transport values are those of handshake.json. A text is given as pieces: each is repeated as often as the number says.",
            "messages": messages, "frames": edges}


# --- rules.json: events with two clocks, see "How the vectors are read" -------------

def larger(now, since):
    return max(0, now[0] - since[0], now[1] - since[1])


class End(Exception):
    def __init__(self, check, by):
        self.then = {"end": check, "by": by}


def check_pause(now, last_sent):
    if larger(now, last_sent) > PAUSE:
        raise End("N5", "pause")


def first_checks(frame, low, high, kind_fits, last_seen, sent):
    if not low <= frame["sealed"] <= high:
        raise End(1, "size")
    if frame.get("tag") is False:
        raise End(2, "tag")
    if not kind_fits(frame["kind"], frame["sealed"] - 21):
        raise End(3, "kind")
    if not last_seen <= frame["seen"] <= sent:
        raise End(4, "seen")


class Browser:
    def __init__(self):
        self.now = (0, 0)
        self.sent_at, self.last_seen = [(0, 0)], 0
        self.opened = [None]
        self.reported, self.queue, self.held = 0, [], False
        self.joined, self.large_since = None, None

    def bound(self):
        large = self.joined is not None or (self.large_since is not None and larger(self.now, self.large_since) < AGE)
        return LARGE_AGE if large else AGE

    def age(self, seen):
        return larger(self.now, self.sent_at[seen])

    def leave(self):
        left = [seen for _, seen in self.queue]
        for seen in left:
            # Frame 0 is message 3 of the handshake.
            check_pause(self.now, self.sent_at[-1])
            self.reported = max(self.reported, seen)
            self.sent_at.append(self.now)
        self.queue = []
        return left

    def hand_over(self, name):
        self.queue.append((name, len(self.opened) - 1))
        if not self.held:
            self.leave()

    def report(self):
        known = max([self.reported] + [seen for _, seen in self.queue])
        new = self.opened[known + 1:]
        if new and (sum(size for size, _ in new) >= REPORT or len(new) >= REPORT_FRAMES
                    or larger(self.now, new[0][1]) >= REPORT_MS):
            self.hand_over("report")
            return [len(self.opened) - 1]
        return []

    def frame(self, event):
        def fits(kind, body):
            if len(self.opened) == 1:
                return kind == 2 and body == 0
            return kind == 0 and body == PART or kind == 1 and body > 0
        first_checks(event, 21, FULL, fits, self.last_seen, len(self.sent_at) - 1)
        if self.age(event["seen"]) > self.bound():
            raise End(6, "age")
        self.last_seen = event["seen"]
        self.opened.append((event["sealed"], self.now))
        if event["kind"] == 2:
            return {}
        size = (self.joined or 0) + event["sealed"] - 21
        if size > MESSAGE:
            raise End(7, "messageBytes")
        if event["kind"] == 0:
            self.joined = size
            return {}
        if self.joined is not None:
            self.joined, self.large_since = None, self.now
        if event.get("beat"):
            self.hand_over("answer")
            return {"message": size, "answer": len(self.opened) - 1}
        return {"message": size}

    def take(self, event):
        self.now = tuple(event["at"])
        if self.age(self.last_seen) > self.bound():
            raise End(6, "deadline")
        then, reports, kind = {}, [], event["do"]
        for _ in range(event.get("times", 1)):
            if kind == "frame":
                then = self.frame(event)
            elif kind == "say":
                self.hand_over(event["name"])
                then = {"seen": len(self.opened) - 1}
            elif kind == "hold":
                self.held = True
            elif kind == "release":
                self.held = False
                then = {"left": self.leave()}
            elif kind == "drop":
                self.queue = [item for item in self.queue if item[0] != event["name"]]
            reports += self.report()
        state = "live" if self.age(self.last_seen) <= AGE else "updating"
        return {"page": state, **then, **({"reports": reports} if reports else {})}


class Service:
    def __init__(self):
        # Frame 0 is message 2 of the handshake. It is in no window.
        self.now, self.sent, self.last_seen = (0, 0), [(0, (0, 0))], 0
        self.door, self.credit, self.credit_at = False, 40_000, 0

    def take(self, event):
        self.now = tuple(event["at"])
        answers = []
        for _ in range(event.get("times", 1)):
            answers.append({"send": self.send, "frame": self.frame, "door": self.open_door}[event["do"]](event))
        must("Repeated events with one answer", all(a == answers[0] for a in answers))
        return answers[0]

    def open_door(self, _):
        self.door = True
        return {"pass": True}

    def send(self, event):
        waiting = self.sent[self.last_seen + 1:]
        if sum(size for size, _ in waiting) + event["sealed"] > WINDOW or len(waiting) + 1 > WINDOW_FRAMES:
            return {"wait": True}
        check_pause(self.now, self.sent[-1][1])
        self.sent.append((event["sealed"], self.now))
        return {"sent": True}

    def frame(self, event):
        first_checks(event, 21, REQUEST, lambda kind, body: kind == 1 and body > 0, self.last_seen, len(self.sent) - 1)
        if event["seen"] == 0:
            raise End(5, "seen")
        if larger(self.now, self.sent[event["seen"]][1]) > AGE:
            raise End(6, "age")
        self.last_seen = event["seen"]
        if event.get("beat") and not self.door:
            self.credit = min(40_000, self.credit + self.now[1] - self.credit_at) - 5_000
            self.credit_at = self.now[1]
            if self.credit < 0:
                raise End(7, "beats")
        return {"pass": True}


both_clocks = lambda at: list(at) if isinstance(at, tuple) else [at, at]
event = lambda what, at, then, **more: {"at": both_clocks(at), "do": what, **more, "then": then}
frame = lambda at, sealed, kind, seen, then, **more: event("frame", at, then, sealed=sealed, kind=kind, seen=seen, **more)
time = lambda at, then: event("time", at, then)
live = lambda **more: {"page": "live", **more}
updating = lambda **more: {"page": "updating", **more}
end = lambda check, by: {"end": check, "by": by}
OK, SENT, WAIT = {"pass": True}, {"sent": True}, {"wait": True}
BACK = -3_600_000


def browser_rules():
    hello = frame(0, WELCOME, 2, 0, live())
    told = time(10_000, live(reports=[1]))
    part = lambda at, then: frame(at, FULL, 0, 0, then)
    small = lambda at, seen, then, **more: frame(at, 22, 1, seen, then, **more)
    beat = lambda at, seen, then: frame(at, BEAT, 1, seen, then, beat=True)
    joined = lambda body: live(message=body)
    rows = [
        ("The welcome is frame 1, with seen 0", [hello]),
        ("Another first frame", [small(0, 0, end(3, "kind"))]),
        ("A welcome with a body", [frame(0, 22, 2, 0, end(3, "kind"))]),
        ("A second welcome", [hello, frame(10, WELCOME, 2, 0, end(3, "kind"))]),
        ("A welcome that has seen something", [frame(0, WELCOME, 2, 1, end(4, "seen"))]),
        ("20 bytes", [frame(0, 20, 2, 0, end(1, "size"))]),
        ("65,536 bytes", [hello, frame(10, 65_536, 1, 0, end(1, "size"))]),
        ("A part that is one byte short", [hello, frame(10, 65_534, 0, 0, end(3, "kind"))]),
        ("A last part without a body", [hello, frame(10, 21, 1, 0, end(3, "kind"))]),
        ("An unknown kind", [hello, frame(10, 22, 3, 0, end(3, "kind"))]),
        ("Order: size before tag", [frame(0, 20, 2, 0, end(1, "size"), tag=False)]),
        ("Order: tag before kind", [hello, frame(10, 22, 3, 0, end(2, "tag"), tag=False)]),
        ("Order: kind before seen", [hello, frame(10, 22, 3, 9, end(3, "kind"))]),
        ("seen falls", [hello, told, small(10_100, 1, joined(1)), small(10_200, 0, end(4, "seen"))]),
        ("seen runs ahead of what the browser sent", [hello, told, small(10_100, 2, end(4, "seen"))]),
        # Reports.
        ("One full frame gives no report", [hello, told, part(10_100, live())]),
        ("Two full frames are exactly 131,070 bytes and give one", [hello, told, part(10_100, live()), part(10_200, live(reports=[3]))]),
        ("Three full frames give one, after the second", [hello, told, part(10_100, live()), part(10_200, live(reports=[3])), part(10_300, live())]),
        ("131,069 bytes give none, and the next frame does", [
            hello, told, part(10_100, live()), frame(10_200, 65_534, 1, 0, joined(131_027)), small(10_300, 0, live(message=1, reports=[4]))]),
        ("The welcome counts too", [hello, part(100, live()), part(200, live(reports=[3]))]),
        ("511 frames give none, the 512th does", [
            hello, told, small(10_100, 0, joined(1), times=511), small(10_200, 0, live(message=1, reports=[513]))]),
        ("9,999 and 10,000 ms, wall clock alone", [hello, time((9_999, 0), live()), time((10_000, 0), live(reports=[1]))]),
        ("9,999 and 10,000 ms, steady clock alone", [hello, time((0, 9_999), live()), time((0, 10_000), live(reports=[1]))]),
        ("9,999 and 10,000 ms, wall clock set back an hour", [hello, time((BACK, 9_999), live()), time((BACK, 10_000), live(reports=[1]))]),
        ("The 10 seconds run from the first unreported frame", [
            hello, small(6_000, 0, joined(1)), time(10_000, live(reports=[2])), small(11_000, 0, joined(1)),
            small(15_000, 0, joined(1)), time(20_999, live()), time(21_000, live(reports=[4]))]),
        ("An action with the seen of its press leaves newer frames unreported", [
            hello, told, event("hold", 10_050, live()), event("say", 10_100, live(seen=1), name="action"),
            part(10_200, live()), part(10_300, live(reports=[3])), part(10_400, live()), part(10_500, live(reports=[5])),
            event("release", 10_600, live(left=[1, 3, 5]))]),
        ("A waiting action counts as a report. Dropped, it does not", [
            hello, event("hold", 100, live()), event("say", 1_000, live(seen=1), name="action"), time(12_000, live()),
            event("drop", 21_000, live(reports=[1]), name="action"), event("release", 21_100, live(left=[1]))]),
        ("Dropped before the 10 seconds are over", [
            hello, event("hold", 100, live()), event("say", 1_000, live(seen=1), name="action"),
            event("drop", 5_000, live(), name="action"), time(9_999, live()), time(10_000, live(reports=[1]))]),
        # Beats of the service.
        ("A beat is answered, and the answer is a report", [
            hello, beat(5_000, 0, live(message=15, answer=2)), time(14_999, live()), time(15_000, live())]),
        ("A beat that comes when a report is due gives one message", [
            hello, time(9_999, live()), beat(10_000, 0, live(message=15, answer=2)), time(19_999, live())]),
        ("A beat that makes the second full frame's report unnecessary", [
            hello, told, part(10_100, live()), frame(10_200, 65_513, 1, 0, joined(131_006)),
            beat(10_300, 0, live(message=15, answer=4)), small(10_400, 0, joined(1))]),
        # The bound of 60 seconds.
        ("60,000 and 60,001 ms, wall clock alone", [hello, time((60_000, 0), live(reports=[1])), time((60_001, 0), end(6, "deadline"))]),
        ("60,000 and 60,001 ms, steady clock alone", [hello, time((0, 60_000), live(reports=[1])), time((0, 60_001), end(6, "deadline"))]),
        ("60,000 and 60,001 ms, wall clock set back an hour", [
            hello, time((BACK, 60_000), live(reports=[1])), time((BACK, 60_001), end(6, "deadline"))]),
        ("A frame at 60,000 ms passes", [hello, told, small(60_000, 0, joined(1))]),
        ("A frame at 60,001 ms comes too late, also with a newer seen", [hello, told, small(60_001, 1, end(6, "deadline"))]),
        ("A late frame does not move the deadline", [hello, told, small(59_000, 0, joined(1)), time(60_001, end(6, "deadline"))]),
        ("A frame names what was sent while the wall clock stood an hour behind", [
            hello, event("say", (BACK, 1_000), live(seen=1), name="action"), time((2_000, 2_000), live()),
            small((3_000, 3_000), 1, end(6, "age"))]),
        ("A newer seen moves it", [
            hello, told, small(59_000, 1, joined(1)), time(60_001, live()), time(70_000, live(reports=[2])), time(70_001, end(6, "deadline"))]),
        # The longer bound.
        ("A message without its last part: 120,000 and 120,001 ms, wall clock alone", [
            hello, told, part(50_000, live()), time((60_001, 50_000), updating(reports=[2])),
            time((120_000, 50_000), updating()), time((120_001, 50_000), end(6, "deadline"))]),
        ("A message without its last part: 120,000 and 120,001 ms, steady clock alone", [
            hello, told, part(50_000, live()), time((50_000, 60_001), updating(reports=[2])),
            time((50_000, 120_000), updating()), time((50_000, 120_001), end(6, "deadline"))]),
        ("A message without its last part: 120,000 and 120,001 ms, wall clock set back an hour", [
            hello, told, part((BACK, 50_000), live()), time((BACK, 60_001), updating(reports=[2])),
            time((BACK, 120_000), updating()), time((BACK, 120_001), end(6, "deadline"))]),
        ("The first part itself has the bound of 60 seconds", [hello, told, part(60_000, live()), time(60_001, updating())]),
        ("A first part at 60,001 ms", [hello, told, part(60_001, end(6, "deadline"))]),
        ("The longer bound ends with an age above 60 seconds", [
            hello, told, part(50_000, live()), frame(55_000, 100, 1, 0, joined(65_593)), time(65_000, updating(reports=[3])),
            time((114_999, 65_000), updating()), time((115_000, 65_000), end(6, "deadline"))]),
        ("The longer bound ends with an age below 60 seconds", [
            hello, told, part(50_000, live()), frame(55_000, 100, 1, 0, joined(65_593)),
            event("say", 56_000, live(seen=3), name="answer"), small(57_000, 2, joined(1)),
            time(115_000, live(reports=[4])), time(116_000, live()), time(116_001, end(6, "deadline"))]),
        # Rule N5, the pause since the browser last sent. The longer bound does not lift it.
        *((f"{60_000 + more:,} ms without sending, {name}", [
            hello, told, frame(50_000, FULL, 0, 1, live()), time(60_000, live(reports=[2])),
            event("say", at(120_000 + more), then, name="action")])
          for name, at in (("wall clock alone", lambda ms: (ms, 60_000)), ("steady clock alone", lambda ms: (60_000, ms)))
          for more, then in ((0, updating(seen=2)), (1, end("N5", "pause")))),
        # The size of a message.
        ("1,048,576 bytes in 17 parts", [
            hello, frame(100, FULL, 0, 0, live(reports=[3, 5, 7, 9, 11, 13, 15, 17]), times=16),
            frame(200, 373, 1, 0, joined(MESSAGE))]),
        ("One byte more", [
            hello, frame(100, FULL, 0, 0, live(reports=[3, 5, 7, 9, 11, 13, 15, 17]), times=16),
            frame(200, 374, 1, 0, end(7, "messageBytes"))]),
        ("A seventeenth full part", [
            hello, frame(100, FULL, 0, 0, live(reports=[3, 5, 7, 9, 11, 13, 15, 17]), times=16),
            part(200, end(7, "messageBytes"))]),
    ]
    return rows


def service_rules():
    send = lambda at, sealed, then, **more: event("send", at, then, sealed=sealed, **more)
    hello = send(0, WELCOME, SENT)
    beat = lambda at, seen, then=OK, **more: frame(at, BEAT, 1, seen, then, beat=True, **more)
    action = lambda at, seen, then=OK, **more: frame(at, 100, 1, seen, then, **more)
    return [
        ("The welcome takes room in the window", [
            hello, send(10, FULL, SENT, times=3), send(20, FULL, WAIT), beat(30, 1), send(40, FULL, SENT), send(50, 22, WAIT)]),
        ("Exactly 262,144 bytes", [
            hello, beat(10, 1), send(20, FULL, SENT, times=3), send(30, 65_517, SENT), send(40, 23, WAIT), send(50, 22, SENT), send(60, 22, WAIT)]),
        ("1,024 frames", [hello, beat(10, 1), send(20, 22, SENT, times=1_024), send(30, 22, WAIT), beat(40, 2), send(50, 22, SENT), send(60, 22, WAIT)]),
        ("1,024 frames with the welcome", [hello, send(20, 22, SENT, times=1_023), send(30, 22, WAIT)]),
        ("The window is full and an action brings an old seen", [
            hello, beat(10, 1), send(20, FULL, SENT, times=4), send(30, FULL, WAIT), action(40, 1), send(50, FULL, WAIT),
            beat(60, 3), send(70, FULL, SENT, times=2), send(80, FULL, WAIT)]),
        ("60,000 and 60,001 ms, wall clock alone", [hello, action((60_000, 0), 1), action((60_001, 0), 1, end(6, "age"))]),
        ("60,000 and 60,001 ms, steady clock alone", [hello, action((0, 60_000), 1), action((0, 60_001), 1, end(6, "age"))]),
        ("60,000 and 60,001 ms, wall clock set back an hour", [hello, action((BACK, 60_000), 1), action((BACK, 60_001), 1, end(6, "age"))]),
        ("The age is that of the frame it names", [hello, send(50_000, 22, SENT), action(60_001, 2), action(110_000, 2), action(110_001, 2, end(6, "age"))]),
        ("60,000 and 60,001 ms without sending, wall clock alone", [
            hello, send((60_000, 0), 22, SENT), send((120_001, 0), 22, end("N5", "pause"))]),
        ("60,000 and 60,001 ms without sending, steady clock alone", [
            hello, send((0, 60_000), 22, SENT), send((0, 120_001), 22, end("N5", "pause"))]),
        ("Message 2 of the handshake counts as sent", [send(60_001, WELCOME, end("N5", "pause"))]),
        ("seen is 0", [hello, action(10, 0, end(5, "seen"))]),
        ("seen falls", [hello, send(10, 22, SENT), action(20, 2), action(30, 1, end(4, "seen"))]),
        ("seen falls to 0", [hello, action(20, 1), action(30, 0, end(4, "seen"))]),
        ("seen runs ahead of what the service sent", [hello, action(10, 2, end(4, "seen"))]),
        ("20 bytes", [hello, frame(10, 20, 1, 1, end(1, "size"))]),
        ("21 bytes, so no body", [hello, frame(10, 21, 1, 1, end(3, "kind"))]),
        ("33,813 and 33,814 bytes", [hello, frame(10, 33_813, 1, 1, OK), frame(20, 33_814, 1, 1, end(1, "size"))]),
        ("A part from a browser", [hello, frame(10, 100, 0, 1, end(3, "kind"))]),
        ("A welcome from a browser", [hello, frame(10, 21, 2, 1, end(3, "kind"))]),
        ("Order: size before tag", [hello, frame(10, 33_814, 1, 1, end(1, "size"), tag=False)]),
        ("Order: tag before kind", [hello, frame(10, 100, 0, 1, end(2, "tag"), tag=False)]),
        ("Order: kind before seen", [hello, frame(10, 100, 0, 9, end(3, "kind"))]),
        ("Order: seen of 0 before the age", [hello, action(60_001, 0, end(5, "seen"))]),
        ("Order: seen that runs ahead before the age", [hello, action(60_001, 2, end(4, "seen"))]),
        ("Order: the age before a beat too many", [
            hello, beat(1_000, 1, times=8), beat((60_001, 1_000), 1, end(6, "age"))]),
        ("One beat, seven after 3 seconds, one more after 5", [
            hello, beat(1_000, 1), beat(4_000, 1, times=7), beat(6_000, 1), beat(6_000, 1, end(7, "beats"))]),
        ("Eight beats at once before the door, and the ninth", [hello, beat(1_000, 1, times=8), beat(1_000, 1, end(7, "beats"))]),
        ("The ninth after 4,999 ms", [hello, beat(1_000, 1, times=8), beat(5_999, 1, end(7, "beats"))]),
        ("The ninth after 5,000 ms, and the tenth too early", [
            hello, beat(1_000, 1, times=8), beat(6_000, 1), beat(10_999, 1, end(7, "beats"))]),
        ("Only the steady clock earns a beat", [hello, beat(1_000, 1, times=8), beat((50_000, 1_000), 1, end(7, "beats"))]),
        ("After 40 seconds there are eight again and not more", [
            hello, beat(1_000, 1, times=8), beat(55_000, 1, times=8), beat(55_000, 1, end(7, "beats"))]),
        ("No rate once the door has started", [
            hello, beat(1_000, 1, times=8), event("door", 1_100, OK), beat(1_200, 1, times=20)]),
    ]


def rules_file():
    out = {"note": NOTE}
    for side, rows, model in (("browser", browser_rules(), Browser), ("service", service_rules(), Service)):
        out[side] = []
        for name, events in rows:
            # The answers above were written by hand from the document. The model must give the same.
            end_ = model()
            for index, item in enumerate(events):
                try:
                    then = end_.take(item)
                except End as over:
                    then = over.then
                    must(f"{side}, {name}: events after the end", index == len(events) - 1)
                if then != item["then"]:
                    sys.exit(f"{side}, {name}, event {index + 1}: written {item['then']}, model {then}. Nothing was written.")
            out[side].append({"name": name, "events": events})
    return out


# --- claim.json --------------------------------------------------------------------

def claim_file():
    seed, relay, now = made("room"), made("relay challenge"), 1_900_000_000_000
    name, process, random_ = "agents.example.com", made("process")[:16], made("challenge")[:16]
    until = now + 30_000

    def challenge(drawn=random_, ends=until):
        start = drawn + ends.to_bytes(8, "big")
        return start + hmac.digest(relay, start, "sha256")

    def signed(at=name, text=None, who=process, version=1, takeover=0, workspace=WORKSPACE):
        host = at.encode("ascii")
        return (b" " * 64 + CLAIM + b"\0" + len(host).to_bytes(2, "big") + host + workspace
                + (text or challenge()) + who + bytes([version, takeover]))

    shown = lambda raw: base64.urlsafe_b64encode(raw).decode().rstrip("=")
    names = {"at": "relayName", "who": "process", "version": "version", "takeover": "takeover"}

    def claim(title, check, text=None, room=seed, now_=now, used=False, takes=0, holder=None, **fields):
        text = text or challenge()
        key = ed25519(room, b"")[0]
        workspace = workspace_id(key)
        signature = ed25519(room, signed(text=text, workspace=workspace, **{"takeover": takes, **fields}))[1]
        signed_as = {names[field]: value.hex() if isinstance(value, bytes) else value for field, value in fields.items()}
        return {"name": title, "check": check, **({"signedAs": signed_as} if fields else {}), "status": answer(check, holder, takes),
                "now": now_, "used": used, "holder": holder, "headers": [shown(key + text + signature + process + bytes([1, takes]))]}

    def answer(check, holder, takes):
        if check:
            return 401 if check in ("C2", "C3", "C5") else 403
        return 409 if holder not in (None, process.hex()) and not takes else 101

    def form(title, headers):
        return {"name": title, "check": "C0", "status": 403, "now": now, "used": False, "holder": None, "headers": headers}

    other = bytearray(challenge())
    other[-1] ^= 1
    stranger = claim("Signed by another room's owner", "C4")
    wrong = ed25519(made("other room"), signed())[1]
    stranger["headers"] = [shown(ROOM_PUBLIC + challenge() + wrong + process + bytes([1, 0]))]
    right = claim("", None)["headers"][0]
    letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    # 227 letters hold two bits more than 170 bytes. They must be 0.
    spelled = right[:-1] + letters[letters.index(right[-1]) + 1]
    second = made("other process")[:16].hex()
    elsewhere = {"at": "agents.example.org"}
    rows = [
        claim("The claim", None),
        claim("The last millisecond", None, now_=until - 1),
        claim("The claim with takeover", None, takes=1),
        form("No header", []),
        form("The header twice", [right, right]),
        form("One letter short", [right[:-1]]),
        form("Padded", [right + "="]),
        form("Another spelling of the same bytes", [spelled]),
        form("Takeover is 2", claim("", None, takes=2)["headers"]),
        form("Order: the form before the room", claim("", None, room=made("other room"), takes=2)["headers"]),
        claim("Order: the room before the HMAC", "C1", room=made("other room"), text=bytes(other)),
        claim("Order: the HMAC before the end", "C2", text=bytes(other), now_=until),
        claim("Order: the end before the signature", "C3", now_=until, **elsewhere),
        claim("Order: the signature before the list of used ones", "C4", used=True, **elsewhere),
        claim("A room that is not configured", "C1", room=made("other room")),
        claim("A challenge with a wrong HMAC", "C2", text=bytes(other)),
        claim("A challenge with a later end than the relay gave", "C2",
              text=random_ + (until + 1).to_bytes(8, "big") + challenge()[24:]),
        claim("The challenge has ended", "C3", now_=until),
        stranger,
        claim("Signed for another name", "C4", at="agents.example.org"),
        claim("Signed for another port", "C4", at="agents.example.com:8443"),
        claim("Signed with takeover", "C4", takeover=1),
        claim("Signed for another version", "C4", version=2),
        claim("Signed by another process", "C4", who=made("other process")[:16]),
        claim("A challenge that was used", "C5", used=True),
        claim("Another process holds the room", None, holder=second),
        claim("Another process holds the room, with takeover", None, holder=second, takes=1),
        claim("The same process holds the room", None, holder=process.hex()),
        claim("Order: the used challenge before the holder", "C5", used=True, holder=second),
    ]

    # One relay over time. `out` are challenges as it gave them, by the steady clock alone.
    macs = [made("relay start 1"), made("relay start 2")]

    def out(mac, drawn, steady):
        start = made(drawn)[:16] + (steady + 30_000).to_bytes(8, "big")
        return start + hmac.digest(mac, start, "sha256")

    def ask(at, drawn, given):
        return {"at": both_clocks(at), "do": "ask", "random": made(drawn)[:16].hex(), "then": {"challenge": given.hex()}}

    def bring(at, given, check):
        return {"at": both_clocks(at), "do": "claim", "headers": claim("", None, text=given)["headers"],
                "then": {"check": check, "status": answer(check, None, 0)}}

    one, two = out(macs[0], "draw 1", 1_000), out(macs[0], "draw 2", 40_000)
    fresh = out(macs[1], "draw 3", 500)
    day = 86_400_000
    start = {"at": [day, 0], "do": "restart", "mac": macs[0].hex(), "then": {}}
    relay_rows = [
        ("A used claim comes back while the wall clock is set back an hour", [
            start, ask((day + 1_000, 1_000), "draw 1", one), bring((day + 2_000, 2_000), one, None),
            bring((day + BACK, 30_999), one, "C5"), bring((day + BACK, 31_000), one, "C3"),
            # Asking and claiming again gives the relay every reason to clear its list.
            ask((day + BACK, 40_000), "draw 2", two), bring((day + BACK, 40_100), two, None),
            bring((day + BACK, 40_200), one, "C3")]),
        ("The wall clock is set ahead an hour before the claim", [
            start, ask((day + 1_000, 1_000), "draw 1", one), bring((day - BACK, 30_999), one, None),
            bring((day - BACK, 30_999), one, "C5")]),
        ("The relay starts anew between challenge and claim", [
            start, ask((day + 1_000, 1_000), "draw 1", one),
            {"at": [day + 2_000, 0], "do": "restart", "mac": macs[1].hex(), "then": {}},
            bring((day + 2_100, 100), one, "C2"), ask((day + 2_500, 500), "draw 3", fresh), bring((day + 2_600, 600), fresh, None)]),
        ("The relay starts anew after the claim", [
            start, ask((day + 1_000, 1_000), "draw 1", one), bring((day + 2_000, 2_000), one, None),
            {"at": [day + 3_000, 0], "do": "restart", "mac": macs[1].hex(), "then": {}}, bring((day + 3_100, 100), one, "C2")]),
    ]
    knock = made("knock")
    return {"note": NOTE, "relayName": name, "relayMac": relay.hex(), "roomSeed": seed.hex(),
            "workspace": WORKSPACE.hex(), "workspaceShown": shown(WORKSPACE), "signedBytes": signed().hex(),
            "knock": knock.hex(), "knockShown": shown(knock), "knockDigest": sha256(knock).hex(),
            "browserOffers": ["agentrelay.channel.1", shown(WORKSPACE), shown(knock)], "claims": rows,
            "relay": [{"name": title, "events": events} for title, events in relay_rows]}


# --- Writing -------------------------------------------------------------------------

def shaped(value, depth=0):
    """JSON with one line for each small thing, so that a change is easy to see."""
    line = json.dumps(value, ensure_ascii=False)
    if not isinstance(value, (dict, list)) or not value or len(line) + depth <= 160:
        return line
    pad = " " * (depth + 1)
    if isinstance(value, dict):
        inner = [f"{pad}{json.dumps(name)}: {shaped(item, depth + 1)}" for name, item in value.items()]
    else:
        inner = [pad + shaped(item, depth + 1) for item in value]
    left, right = "{}" if isinstance(value, dict) else "[]"
    return left + "\n" + ",\n".join(inner) + "\n" + " " * depth + right


def main():
    if sys.argv[1:] not in ([], ["--check"]):
        sys.exit(__doc__)
    check_published()
    check_with_node(random.SystemRandom().getrandbits(64))
    files = {"handshake.json": handshake_file(), "frames.json": frames_file(), "rules.json": rules_file(), "claim.json": claim_file()}
    for name, content in files.items():
        text = shaped(content) + "\n"
        if sys.argv[1:]:
            must(name, (HERE / name).read_text(encoding="utf-8") == text)
        else:
            (HERE / name).write_text(text, encoding="utf-8")
    print("The files are the same." if sys.argv[1:] else f"Written: {', '.join(files)}")


if __name__ == "__main__":
    main()
