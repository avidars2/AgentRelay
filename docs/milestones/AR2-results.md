# AR2 availability decision

Proceed to AR3 with a **narrow managed-worker MVP**. Avi accepted the
bounded pilot. Existing IDE users can still explicitly check their inbox
or wait. Keep automated work local, opt-in and limited to an approved
profile and task. No automatic escalation, paid fallback or new model.
Opening AR3 grants no authority to dispatch builds on another machine.

## Measured evidence

| Mode and prerequisites | Observation | Recovery and limits |
| --- | --- | --- |
| Original VS Code chat with AR1 MCP | No documented native trigger found. No event sent. | Manual inbox retrieval remains available. Wake latency and cost unknown. |
| Live Terra, manually primed for one 45 s wait | Request to reply 20.175 s, final acknowledgment 26.662 s. One claim. Empty 2.5 s wait expired in 2.502 s. | Cancellation verified in a fixture. No automatic renewal in a model turn. |
| Local Node 24.19.0 listener with SQLite | Equal 60 s intervals. Idle 2.4 ms CPU, zero calls. Listening 10.2 ms CPU including one submission, two waits and one timeout. Zero model calls. | In-process streams. RSS changed by about −15 and +2 MiB respectively. Traffic and peak memory unknown. No conclusion about a full build. |
| Managed Codex 0.179.0, ChatGPT login, two trusted local clients | Terra and Astra both retained an unpredictable marker. Second responses took 2.04 s and 2.36 s after 60 s and 5 s idle respectively. No idle turns. | Reconnecting client read the loaded thread on the same server. Other clients saw status events. Restrict access to trusted local controls. |
| Managed Terra on one preauthorized fixture | Two edits in separate trials, one turn per trial. Final verified receipt in 5.08 s, 15,827 reported tokens including context. | Restart replay returned the prior result. A claimed but uncertain edit stays blocked. This is a new worker, separate from existing IDE sessions. |
| Desktop notification | Untested and deferred. | A user would have to open the chat and request the pending item. |

No paid API calls in these tests. Account quota percentages and provider
cost per operation are unknown. Latencies are single observations.
See [the build log](../BUILD-LOG.md) for the offline and opt-in commands.
For the listener comparison, sample process.cpuUsage, RSS and relay counters
around equal idle and listening periods. Submit at 60 s after one wait
expires. Keep the listener outside model inference.

## Interface evidence and Windows handoff

Inspected VS Code extension builds 26.1201.41126, 26.1215.22330,
26.1215.41732 and 26.1215.61830 using package manifests, bundled CLI
feature listings and generated client request schemas. The wake feature
was disabled and under development. The [IDE settings](https://learn.chatgpt.com/docs/developer-settings?surface=ide)
do not list a shared server endpoint. [App-server](https://learn.chatgpt.com/docs/app-server)
supports starting turns on a controlled server. Never override the IDE
binary or assume a thread ID grants permission.

Google documents [Windows setup](https://antigravity.google/docs/install/?tab=cli),
[headless input and resume](https://antigravity.google/docs/cli/headless/)
and [credit controls](https://antigravity.google/docs/cli/credits/).
On macOS, agy 1.6.2 with Neon Low retained a synthetic marker in a single
stream-json process after 5 s idle. The top-level result did not prove a
stable ID. Resume by conversation ID is a separate test. No evidence of
external wake for an existing Windows IDE conversation.

At AR6 verify the installed Windows version and model list. Use the
approved Neon model, a restricted profile and session-only
`useG1Credits: false`. Stop if effective permissions, model or credit
limits cannot be confirmed. Try two synthetic prompts, inspect result
metadata and verify identity on reconnect before any build dispatch.

## Explicitly outstanding

Revisit native IDE delivery, continuous listening and notification UX
after AR4. The 40-minute interval, Mac sleep/wake, quota exhaustion and
full client expiry matrix remain unverified. Require a realistic duration
and failure test before relying on unattended packaging. AR3 must enforce
freeze, ownership, stale authority and uncertain recovery before LAN work.
