// Sizes, times, kinds and labels of the sealed channel between a remote browser
// and the service. docs/ar11/channel.md explains each of them, and
// tests/ar11-vectors.test.ts compares the two. Service, browser and relay import
// this file, so it imports nothing and holds no cryptography.

export const channelVersion = 1;
export const noiseName = "Noise_XK_25519_AESGCM_SHA256";
// The pattern of an enrolment (#49).
export const enrolNoiseName = "Noise_XKpsk3_25519_AESGCM_SHA256";
// Each is followed by one zero byte where it is used.
export const labels = {
  channel: "AgentRelay channel 1",
  // The prologue of an enrolment (#49).
  enrol: "AgentRelay enrol 1",
  room: "AgentRelay room 1",
  claim: "AgentRelay room claim 1"
} as const;
export const subprotocols = {
  channel: "agentrelay.channel.1",
  enrol: "agentrelay.enrol.1",
  room: "agentrelay.room.1"
} as const;

// Bytes of messages 1, 2 and 3. Any other length ends the connection.
export const handshakeSizes = [48, 48, 64] as const;
export const handshakeMs = 10_000;
// Digests of its own ephemeral keys that the service keeps, to notice one that returns.
export const rememberedKeys = 4_096;

// First byte of the text inside a sealed frame.
export const kinds = { part: 0, last: 1, welcome: 2 } as const;
export const tagBytes = 16;
// The kind, and seen in 4 bytes big-endian.
export const headerBytes = 5;

// Bytes. Those of frames are of the sealed frame.
export const sizes = {
  // Header and tag of a frame without a body, which is the welcome.
  smallestFrame: 21,
  serviceFrame: 65_535,
  browserFrame: 33_813,
  // Body of every part but the last.
  partBytes: 65_514,
  // One joined message of the service. The same as limits.frameBytes in wire.ts.
  messageBytes: 1_048_576,
  // Body of one frame of a browser, which sends no parts.
  requestBytes: 33_792,
  windowBytes: 262_144,
  windowFrames: 1_024,
  // Two full frames, so a report leaves when half the window is used.
  reportBytes: 131_070,
  reportFrames: 512,
  // Received and not opened yet. A browser ends the connection above it.
  unopenedBytes: 2_359_296
} as const;
// Highest number of a frame in one direction. The connection ends before 2^20.
export const lastFrame = 1_048_575;

export const beatMs = 20_000;
export const reportMs = 10_000;
// An age equal to the bound passes.
export const ageMs = 3 * beatMs;
// While a large message arrives, and for ageMs after it.
export const largeAgeMs = 6 * beatMs;
// Longest pause since an end last sent. After it that end seals nothing more.
export const pauseMs = 60_000;

export const beatText = '{"type":"beat"}';
// Before the door has started: so many beats at once, and one more each time.
export const earlyBeats = { atOnce: 8, everyMs: 5_000 } as const;
// Texts of a browser before its first view, beats not counted.
export const earlyTexts = { most: 32, bodyBytes: 8_192 } as const;
// What passes while a page with a session waits for its first view. intent goes to
// the door and may be as large as always. The others belong to #49.
export const beforeFirstView = ["intent", "revoke_all", "sign_out", "prove_begin", "prove"] as const;
// What passes only once a page has its first view, besides what the door knows. Both are about the time
// in which one proof covers other actions.
export const afterFirstView = ["covered", "end_window"] as const;
// To the page that gave the proof, once, on this connection only. value is 32 random bytes in base64url. The
// page keeps it in memory and gives it to nobody but its own tabs. until is the latest end.
export type WindowFrame = { type: "window"; value: string; until: number };
// ref is chosen by the page, 1 to 64 letters, digits, "-" or "_", and the outcome names it. body is the
// text of the action, as in an intent, and policyVersion the one of the view that the page shows.
export type CoveredFrame = { type: "covered"; ref: string; value: string; policyVersion: number; body: string };
export type EndWindowFrame = { type: "end_window" };

export const byeReasons = ["expired", "shutdown", "slow", "tabs", "busy", "locked", "revoked", "removed",
  "signed_out", "off", "idle", "view_changed"] as const;

// One value of this header carries the claim of a service in its upgrade request.
export const claimHeader = "x-agentrelay-claim";
// Its fields in their order, in bytes. The header is base64url of all of them.
export const claimSizes = { roomPublic: 32, challenge: 56, signature: 64, process: 16, version: 1, takeover: 1 } as const;
export const challengeSizes = { random: 16, end: 8, mac: 32 } as const;
export const challengeMs = 30_000;
// Where a service asks the relay for a challenge, and how long all of that may take.
export const challengePath = "/challenge";
export const challengeWaitMs = 5_000;
