# AR5 · Encrypted LAN pairing

Use a private trusted LAN with Mac and Windows on the same network.
Run a fixed ping exchange only. There is no agent dispatch, provider use,
repository access, file transfer, port forwarding or persistent service.
Do not change router, firewall or client settings for this test.

## Prepare both machines

Use Node 24.19.x. From the repository or extracted AR5 archive run

```sh
node --version
npm ci --ignore-scripts
npm run build
node --test dist/tests/lan.test.js
node dist/tests/lan-probe.js
```

For a separate loopback multicast check use
`node dist/tests/lan-probe.js --discover`. Multicast can be unavailable.
A local pass cannot establish cross-machine operation.

## Operator checklist

1. Start `node dist/src/lan.js host MAC_IP` on the Mac. Substitute the
   private IPv4 of the chosen interface. The Mac prints its port and pin.
   On Windows start `node dist/src/lan.js guest WINDOWS_IP` with the
   laptop's private IPv4. Keep both consoles open.
2. Compare the full pins directly on the two trusted displays. In each
   console enter `pair OTHER_PIN` using the other console's 64 hex digits.
   Never trust pins from discovery. Keep addresses and pins out of logs.
3. Type `discover` on Mac first and then on Windows. A candidate should
   match the Mac address and port. Repeat on Windows to retry. Discovery
   advertises a random name, version, selected address and port locally.
   Type `manual` on each to stop discovery. If multicast failed record
   discovery as unverified and use the Mac console's address and port.
4. On Windows enter `connect MAC_IP PORT` with the verified values.
   Both must show `tls13`. Send `ping` from each side, waiting for
   `ack` sequence 1 on each. On Windows type `drop` and wait for both
   to report `tls13` again. Type `replay` on Windows and require
   `rejected` sequence 1. A new `ping` must return `ack` sequence 2.
5. Type `revoke` on Mac. Require disconnection on Windows and denial on
   Mac when Windows retries. Confirm `status` on Mac shows paired and
   connected false. Type `stop` on both machines.
6. Restart both with fresh pins and repeat steps 2, 4 and 5 without
   discovery for the independent manual route. Return only OS and Node
   versions, pass/fail per step and sanitized errors. No unredacted logs.

## Boundaries and recovery

Each process generates a new in-memory certificate. The two endpoints
check exact leaf SHA-256 fingerprints and the AR5 application protocol
before exchanging readiness frames. TLS 1.3 only. No public CA or host
name trust. A restarted process loses its keys, pins and counters.
Restart both and approve new pins for a new pairing. Never automate
approval. Revoked pins remain denied in that process. A connection loss
preserves sequence counters while processes remain alive. No resend of
unacknowledged work. The guest attempts two reconnects, then waits for
manual connect. Sessions close after two hours. Stop both to roll back.

One TCP listener on a selected private IPv4, one active peer and at most
eight connections including handshakes. Discovery optionally uses UDP
5353 and the selected multicast interface. One bounded request and
response per ping. No database, HTTP calls, hosted service, persisted
private keys or application polling. OS credential storage for durable
device identity and queued work remain outside this session experiment.
AR6 needs a separate review before exposing task operations.

## Recreate the Windows kit

From a clean AR5 checkout use the following command. Extract into an
empty folder. The archive includes only source, tests, instructions,
license and dependency manifests. Compare the SHA-256 digest over a
trusted channel before installing.

```sh
mkdir -p ignored/ar5
git archive --format=zip -o ignored/ar5/AgentRelay-AR5.zip HEAD -- LICENSE .nvmrc package.json package-lock.json tsconfig.json src/wire.ts src/lan.ts src/lan-peer.ts src/lan-discovery.ts tests/lan.test.ts tests/lan-probe.ts docs/milestones/AR5.md
shasum -a 256 ignored/ar5/AgentRelay-AR5.zip
```
