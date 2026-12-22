# AR2 · Agent availability

**Entry:** AR1 verified and Avi approves AR2. Determine which forms of
availability work in the original VS Code conversations while retaining
Astra 6.3 and acceptable resource use.

## Experiments

Test each supported path in order. Record unavailable paths and evidence
instead of silently substituting a different client or model.

1. **Native events.** End the receiving turn, send a unique message and
   observe whether that same idle chat starts a new turn without a pending
   call, clicks or manual prompts. A badge alone is a notification.
2. **Active listening.** Compare a short wait, timeout, cancellation and
   a 40-minute simulated packaging interval. Deliver one request near the
   end. Count every timeout, model turn and reconnect. Stop repeated empty
   turns rather than consuming subscription allowance.
3. **Extension integration.** Check documented interfaces against the
   installed client. Require a supported way to target the correct
   conversation. Never simulate typing or edit private conversation data.
4. **Managed process.** Only with an authorized profile, report actual
   model and context continuity. A newly launched process is a distinct
   outcome. Keep paid APIs disabled unless independently approved.
5. **Notification fallback.** Show a safe, minimal notification and a
   prepared instruction that retrieves the pending request by ID.
   Explicitly record the human action required.

## Recovery and measurements

Repeat the strongest available path across disconnect, Mac sleep/wake,
service restart and session expiry. Simulate exhausted quota without
spending credits. Preserve pending requests. Confirm no silent fallback,
duplicate execution or stale authorization. Check that freeze stops
new dispatch and cancellation frees waiters.

Compare idle and waiting periods of equal duration. Record client and
service versions, model, elapsed time, CPU, memory, traffic, IPC calls,
model invocations, visible token counts, API spend, delivery latency and
manual steps. Mark unknowns explicitly. Separate measured and estimated
values. Keep sanitized local evidence under ignored/.

## Windows Gemini compatibility review

During AR2, after the original client experiments, check official Windows
client documentation for supported messaging interfaces, session targeting,
model selection, permissions and usage controls. Distinguish a new CLI
process from delivery to an existing idle IDE chat. Cite versions and
sources. Mark missing evidence unknown and list the smallest live checks
for AR6. This review requires no Windows installation, pairing or inference.

## Mandatory decision

Report a row per tested client and mode with prerequisites, observed
behaviour, resource cost, limitations and recovery steps. Distinguish
idle wake-up, active listening, managed replacement and notification.
Recommend continuing, narrowing scope or stopping. Avi reviews feasibility
and orchestration autonomy before any AR3 or dashboard work.
