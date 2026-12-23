# AR6 · Windows Gemini coordination

The first step is one managed text conversation over the AR5 transport.
It uses a separate application protocol and cannot pair with a ping-only
process. The existing Unreal IDE chat stays separate. The only operator
with a send command is at the Mac host's stdin. Messages and responses
are untrusted text, never commands or authority. No AR3 task grants,
file transfers, builds, approvals or autonomous follow-ups are exposed.

## Start

Use Node 24.19.x in a clean copy of the kit on both machines. The Windows
AR5 Node 22 result was a one-off compatibility observation. A portable
Node 24 distribution can be used without changing the global install.
Run npm ci --ignore-scripts, npm run build and
`node --test dist/tests/coordination.test.js dist/tests/lan.test.js`.
Use only a trusted LAN. Do not change firewall or login settings.

1. Mac runs `node dist/src/coordinate.js host MAC_IP`. Share the printed
   pin, IP and port directly with the trusted Windows operator.
2. Verify the signed-in Windows Antigravity CLI, its version and
   `agy models`. Require gemini-4-neon-high. With included quota and
   approval for a dedicated text-only session, run in PowerShell

   ```powershell
   $agy = (Get-Command agy.exe -CommandType Application).Source
   node dist/src/coordinate.js guest WINDOWS_IP MAC_IP PORT MAC_PIN "$agy"
   ```

3. Keep stdin open on both machines. The guest verifies the supplied
   Mac pin and reports its own pin. Send the guest's full pin directly
   to the Mac operator. Mac waits up to five minutes with application
   input paused. Enter `pair GUEST_PIN` on Mac only after verifying it
   against the trusted guest display. If this times out use `reconnect`
   in the same guest, with the same keys. Never trust a discovered pin.
4. Check for `online` with the requested model. On Mac send
   `ask Reply only with SAMPLE-<fresh random marker>`, then `drop`.
   Require `online` with resumed true, the expected answer, and
   successful recall via `ask Repeat just the prior marker`. Both
   prompts are synthetic. Record only redacted results. Do not claim
   Windows success based on a same-machine test.
5. Use `ask TEXT` for authorized non-sensitive coordination. The Mac
   receives the answer directly. `status` is local. `freeze` pauses
   new sends and resends, `resume` releases them. Both sides can
   `stop` or `revoke`. Stop both when finished. Guest `reconnect`
   is available after two unsuccessful automatic connection retries.
   Loss of a process requires fresh pairing. Never resend uncertain
   work as a new turn without investigating the outcome.

## Permissions, limits and measurement

The guest starts a fresh agy process in a temporary directory. The
[headless CLI](https://antigravity.google/docs/cli/headless/) receives
session-only [deny rules](https://antigravity.google/docs/cli/permissions/)
for files, commands, URLs and MCP. Plan mode and slash-command disabling
are required. [Credit overages](https://antigravity.google/docs/cli/credits/)
are disabled with useG1Credits false. The adapter checks init model and
permission mode, then checks conversation identity on each step and
result. No settings changes. CLI output does not independently attest
the credit or deny settings. Use only synthetic or explicitly authorized
text. Provider history and platform permissions still apply.

One worker identifier per CLI process. One request at a time, 20 turns
per pairing, two hours from startup, 1600 input and 3200 output characters,
120 seconds per turn. No model calls while idle. No HTTP or SQL by the
relay. Each ask normally adds one TLS frame each way and one provider
turn. On reconnect the coordinator can retransmit the outstanding request
to the same worker. The worker retains the current request and its answer
in memory and rejects conflicting IDs. A failure stops additional turns.
No persistence across process restarts. Same-session routing does not
provide wake-up for an idle IDE or Codex chat.

## Reproduction

Use npm test in the full repository. With explicit authorization for
two synthetic Neon turns, run
`node dist/tests/coordinate-probe.js /absolute/path/to/agy`.
The offline suite uses a fake provider. To create the kit from HEAD

```sh
mkdir -p ignored/ar6
git archive --format=zip -o ignored/ar6/AgentRelay-AR6.zip HEAD -- LICENSE .nvmrc package.json package-lock.json tsconfig.json src/wire.ts src/lan-peer.ts src/lan-discovery.ts src/coordinate.ts src/coordination.ts src/neon.ts tests/lan.test.ts tests/coordination.test.ts tests/coordinate-probe.ts docs/milestones/AR6.md
shasum -a 256 ignored/ar6/AgentRelay-AR6.zip
```
