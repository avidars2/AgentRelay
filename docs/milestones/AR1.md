# AR1 · Local two-chat exchange

## Status on 2026-12-22

**Passed.** Avi accepted the mixed-model evidence for AR1. The original conversations completed a successful
mixed-model exercise. Both registered on GPT-6.3 Astra. Avi explicitly
authorized GPT-6.1 Terra for Unreal for test work after pairing. Game
stayed on GPT-6.3 Astra. This was a test-only exception. The original
all-Astra exchange below has not been demonstrated.

| Check | Live verdict | Evidence reviewed |
| --- | --- | --- |
| AR1.1 | Passed | Both guarded originals retained their paired roles. Independent chats in the same windows remained unpaired. See the [operator review](../BUILD-LOG.md#guarded-ide-verification) |
| AR1.2 | Passed | Bounded Unreal wait and direct delivery without manual relay |
| AR1.3 | Passed | One local Git read, correlated reply and independent match. The checkout comparison used reflogs retrospectively |
| AR1.4 | Passed | The offline request survived service restart and reached Unreal on reconnect |
| AR1.5 | Passed | Same result and reply time on replay, denied second execution and no extra Git read in the tool history |

See the [build log](../BUILD-LOG.md) for evidence, test limitations and
the recommendation for Avi after AR1 review. AR2 requires separate approval.

## Original brief

**Entry:** Avi authorizes AR1. The dedicated AgentRelay Astra 6.3 builder
implements the service. The game and Unreal Astra chats are the two
independent test participants. The builder must not simulate their results.

## Build in order

1. **Check feasibility first.** Record runtime, client and SDK versions.
   Verify supported MCP configuration and whether two VS Code windows can
   bind distinct identities. Confirm the adapter can reach user-private
   IPC without expanding either repository sandbox. If setup requires
   restarting either conversation, report the impact before proceeding.
2. **Create the local core.** Choose compatible libraries and lock versions.
   Add reproducible build, typecheck and test commands. Start manually
   with a disposable store. Implement registration, scoped authentication,
   unique submission, durable inbox, acknowledgment, atomic claim, bounded
   wait, correlated reply and recovery. Follow the [architecture](../ARCHITECTURE.md).
3. **Expose the same operations through MCP and a diagnostics CLI.**
   Provide status and sanitized counters. No remote listener, shell tool,
   file access tool, arbitrary command payload, UI or paid inference.
   Only the Unreal participant reads its own Git revision.
4. **Test before live use.** Run two independent adapter processes against
   real SQLite. Race two claims, reject forged identities and unauthorized
   reads, test expired waits, cancel on disconnect, restart after commit
   but before acknowledgment and retry identical IDs. Reject changed
   payloads under old IDs. A crash after claim must block blind retries.
5. **Prepare the live exercise.** Document setup, exact commands, safe
   rollback and how Avi can verify the selected model in both clients.
   Supply the orchestrator with start instructions for each participant.
   Keep both existing chats intact. Confirm client configuration approval.
6. **Run and report.** Keep a redacted evidence table with time, versions,
   session aliases, correlation IDs, observed outcomes and gaps. Never
   retain credentials, raw conversations or private repository contents.

## Live acceptance

Keep both sessions on Astra 6.3 and preserve their original workspaces.
Avi may initiate the exercise. No manual message copying during the test.

| ID | Procedure | Pass condition |
| --- | --- | --- |
| AR1.1 | Register the game and Unreal windows separately | Distinct authenticated identities, correct scope and verified models |
| AR1.2 | Start a bounded Unreal wait, then ask for its current revision from the game chat | One durable request with sender, recipient and ID |
| AR1.3 | Unreal claims it, runs `git rev-parse HEAD` locally and sends the full SHA back | Game chat receives a correlated answer, independently matched to Git at the time |
| AR1.4 | Disconnect the receiving adapter, send a second request and restart the service before reconnect | Pending request survives and is delivered to the intended participant |
| AR1.5 | Resubmit that ID and replay delivery after a lost receipt | One claim and one actual Git read for that ID, original result reused |

Verify AR1.5 with execution evidence as well as database counts. If HEAD
changes during verification, record both times and repeat on a stable
checkout. Do not pin the result to a historical SHA.

## Exit report

Report each check as passed, failed or unverified. Include reproducible
commands, observed IPC and SQL counts, idle cost, wait durations, model
evidence and changes needed to revert setup. Show failures separately
from environmental blockers. Record local commit IDs and remaining gaps
in the [build log](../BUILD-LOG.md). No push or live configuration change
is implied. The orchestrator independently checks all five results before
requesting AR2 approval.
