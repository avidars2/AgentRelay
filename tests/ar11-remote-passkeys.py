"""Makes ar11-remote-passkeys.json: answers of a passkey as fixed bytes. Run by hand, never
by the tests:

    python3 -I tests/ar11-remote-passkeys.py

It needs the package "cryptography". It was written from Web Authentication Level 3 (5.8.1,
6.1, 6.5.1, 7.1, 7.2) and RFC 9053, and shares nothing with the code that the bytes test.
The keys are made for this file and thrown away. Each run makes new ones.
"""
import base64
import hashlib
import json
import pathlib
import struct

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519, padding, rsa

b64 = lambda data: base64.urlsafe_b64encode(data).rstrip(b"=").decode()
sha256 = lambda data: hashlib.sha256(data).digest()
ORIGIN, PARTY = "https://agents.example.com", "agents.example.com"


def cbor(value):
    def head(major, number):
        for limit, short, form in ((24, None, None), (2**8, 24, ">B"), (2**16, 25, ">H"), (2**32, 26, ">I")):
            if number < limit:
                return bytes([major << 5 | (number if short is None else short)]) + (b"" if form is None else struct.pack(form, number))
    if isinstance(value, int):
        return head(0, value) if value >= 0 else head(1, -1 - value)
    if isinstance(value, bytes):
        return head(2, len(value)) + value
    return head(5, len(value)) + b"".join(cbor(key) + cbor(item) for key, item in value.items())


def challenge(purpose, action, seed):
    """The bytes that the design names for a proof."""
    fields = dict(binding=sha256(b"binding" + seed), browser=sha256(b"browser" + seed)[:16], nonce=sha256(b"nonce" + seed), expires=1_700_000_120_000)
    data = (b"AgentRelay proof 1\0" + fields["binding"] + fields["browser"] + fields["nonce"] + struct.pack(">Q", fields["expires"])
            + bytes([purpose]) + (sha256(action.encode()) if action is not None else bytes(32)))
    return {"binding": fields["binding"].hex(), "browser": fields["browser"].hex(), "nonce": fields["nonce"].hex(),
            "expires": fields["expires"], "purpose": purpose, "action": action, "challenge": sha256(data).hex()}


def client(kind, value, **more):
    return json.dumps({"type": kind, "challenge": b64(value), "origin": ORIGIN, "crossOrigin": False, **more}, separators=(",", ":")).encode()


def passkey(name):
    if name == "ES256":
        key = ec.generate_private_key(ec.SECP256R1())
        point = key.public_key().public_numbers()
        cose = {1: 2, 3: -7, -1: 1, -2: point.x.to_bytes(32, "big"), -3: point.y.to_bytes(32, "big")}
        return key, -7, cose, lambda data: key.sign(data, ec.ECDSA(hashes.SHA256()))
    if name == "Ed25519":
        key = ed25519.Ed25519PrivateKey.generate()
        raw = key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
        return key, -8, {1: 1, 3: -8, -1: 6, -2: raw}, key.sign
    key = rsa.generate_private_key(65537, 2048)
    modulus = key.public_key().public_numbers().n.to_bytes(256, "big")
    return key, -257, {1: 3, 3: -257, -1: modulus, -2: b"\1\0\1"}, lambda data: key.sign(data, padding.PKCS1v15(), hashes.SHA256())


def one(name):
    key, algorithm, cose, sign = passkey(name)
    identity, user = sha256(b"id" + name.encode())[:20], sha256(b"user" + name.encode())
    made, asked = challenge(3, None, name.encode() + b"1"), challenge(2, '{"kind":"freeze","enabled":false}', name.encode() + b"2")
    # User present, user verified, may be synchronised, is synchronised.
    flags = 0x01 | 0x04 | 0x08 | 0x10
    first = sha256(PARTY.encode()) + bytes([flags | 0x40]) + struct.pack(">I", 7) + bytes(16) + struct.pack(">H", len(identity)) + identity + cbor(cose)
    creation = {"clientData": b64(client("webauthn.create", bytes.fromhex(made["challenge"]))), "authenticatorData": b64(first),
                "key": b64(key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)),
                "algorithm": algorithm, "id": b64(identity)}

    def answer(flags=flags, counter=8, party=PARTY, tail=b"", said=None, change=None):
        said = said or client("webauthn.get", bytes.fromhex(asked["challenge"]), note="fields may be added")
        data = sha256(party.encode()) + bytes([flags]) + struct.pack(">I", counter) + tail
        signature = sign(data + sha256(said))
        if change:
            signature = change(signature)
        return {"clientData": b64(said), "authenticatorData": b64(data), "signature": b64(signature), "id": b64(identity), "userHandle": b64(user)}

    right = bytes.fromhex(asked["challenge"])
    bad = {
        "signature": [answer(change=lambda s: s[:-1] + bytes([s[-1] ^ 1])), answer(change=lambda s: s + b"\0"), answer(change=lambda s: s[:-1])],
        "party": [answer(party="example.com")],
        "flags": [answer(flags=flags & ~1), answer(flags=flags & ~4), answer(flags=flags & ~8)],
        "eligibility": [answer(flags=0x05)],
        "length": [answer(tail=b"\0"), answer(flags=flags | 0x80), answer(flags=flags | 0x80, tail=b"\xa0\0"), answer(flags=flags | 0x40)],
        "counter": [answer(counter=7), answer(counter=0)],
        "type": [answer(said=client("webauthn.create", right))],
        "challenge": [answer(said=client("webauthn.get", sha256(right)))],
        "origin": [answer(said=client("webauthn.get", right, origin="https://agents.example.com:8443"))],
        "frame": [answer(said=client("webauthn.get", right, crossOrigin=True)), answer(said=client("webauthn.get", right, topOrigin=ORIGIN))],
    }
    return {"name": name, "user": b64(user), "creation": creation, "creationChallenge": made["challenge"],
            "proof": answer(), "withExtensions": answer(flags=flags | 0x80, tail=cbor({1: 2, 3: b"abc"})),
            "reserved": [answer(flags=flags | 2), answer(flags=flags | 0x20)], "proofChallenge": asked["challenge"],
            "bad": bad}, [made, asked]


made = [one(name) for name in ("ES256", "Ed25519", "RS256")]
challenges = [challenge(1, None, b"in"), challenge(4, None, b"first"), challenge(2, "\u00e9 \U0001f512", b"text")] + [item for _, both in made for item in both]
pathlib.Path(__file__).with_suffix(".json").write_text(json.dumps(
    {"origin": ORIGIN, "party": PARTY, "challenges": challenges, "passkeys": [item for item, _ in made]}, indent=1) + "\n")
