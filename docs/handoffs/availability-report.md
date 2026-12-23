# Availability report template

Copy the [template](#template) to report how a client learns about
incoming work. The [accepted AR2 results](../milestones/AR2-results.md) hold
the actual measurements from
[#15](https://github.com/avidars2/AgentRelay/pull/15). Leave those unchanged
and add new evidence in a new report. The [example](#synthetic-example)
is invented and proves nothing about any client.

## Rules for every value

Label each value so a reader can tell evidence from assumption.

| Label | Use it when | Write |
| --- | --- | --- |
| **Observed** | You measured or saw it in this run | Value, unit and number of runs |
| **Estimated** | You derived it from other data | Value, unit and the calculation |
| **Unknown** | You have no evidence either way | `Unknown` and why |

Never write zero for something you did not measure. A single run is one
observation, not a typical value.

Give each delivery mode one result.

| Result | Meaning |
| --- | --- |
| **Observed** | You tested it and it happened |
| **Not observed** | You tested it and it did not happen |
| **Unavailable** | You found no supported path in this version. Cite where you looked |
| **Unknown** | You did not test it or could not tell |

Confidence describes how well the evidence supports that result.

- **High**: repeated in the named live client and version, including recovery.
- **Medium**: seen once in the live client, or recovery was not exercised.
- **Low**: inferred from documentation, a fixture or a different version.

## Delivery modes

Choose the mode by what happened in the receiving conversation. The
[glossary](../../CONTEXT.md) defines wake-up and listening. The
[AR2 brief](../milestones/AR2.md) describes the other experiments.

| Mode | What must be observed | Does not count |
| --- | --- | --- |
| **Wake-up** | A new turn starts in the same idle conversation with no pending call, click or prompt | A badge, a running process or a new conversation |
| **Active listening** | A wait that was already open returns the request | Calling the conversation idle while it waits |
| **Managed replacement** | A separate controlled process handles the request | Describing it as the original conversation |
| **Notification** | A person is alerted and then opens the request | Treating the alert as delivery or a new turn |
| **Manual check** | A person or a new turn asks for pending work | Any claim of automatic delivery |

**Notification or wake-up?** Ask who started the next turn. If a person
had to act, record a notification and list that action under manual steps.
If you did not watch the turn start, the wake-up is unknown.

## Template

Use synthetic messages. Leave out conversation IDs, account names, keys,
private paths and raw transcripts. Keep local evidence under `ignored/`.
Keep every row. Write Unknown and the reason instead of deleting one.

```md
# Availability report · CLIENT · YYYY-MM-DD

- Revision tested:
- Platform and Node version:
- Live client or fixture:
- Approval for live or paid use:

## Summary

| Mode | Result | Confidence | Manual steps |
| --- | --- | --- | --- |
| Wake-up | | | |
| Active listening | | | |
| Managed replacement | | | |
| Notification | | | |
| Manual check | | | |

## Mode: NAME (repeat for each mode)

- Client and version:
- Model, if any:
- Prerequisites:
- Steps to reproduce:
- What happened in the receiving conversation:
- Who or what started the next turn:
- Manual steps:

| Measure | Label | Value | Runs, calculation or reason |
| --- | --- | --- | --- |
| Delivery latency | | | |
| Interval, idle and waiting | | | |
| CPU, idle and waiting | | | |
| Memory, idle and waiting | | | |
| Relay calls | | | |
| Model turns and tokens | | | |
| Traffic | | | |
| Cost | | | |

| Recovery case | Label | What happened | Action needed |
| --- | --- | --- | --- |
| Wait expires | | | |
| Cancelled | | | |
| Client disconnects | | | |
| Service restarts | | | |
| Machine sleeps | | | |
| Session or approval expires | | | |
| Quota runs out (simulate only) | | | |

- Pending request preserved:
- Duplicate execution prevented:
- Confidence and reason:
- Limits:

## Conclusion

- Recommendation (continue, narrow or stop):
- Still unknown:
- Smallest next check:
```

## Synthetic example

**Every name and number below is invented to show how to fill the form.**
Active listening is complete. The other modes are shortened to the
required fields to save space. A real report keeps every row.

> # Availability report · ExampleClient (synthetic) · 2000-01-01
>
> - Revision tested: `0000000` (synthetic)
> - Platform and Node version: ExampleOS 1.0, Node 0.0.0
> - Live client or fixture: Live client (invented)
> - Approval for live or paid use: Given by ExampleOwner (invented)
>
> ## Summary
>
> | Mode | Result | Confidence | Manual steps |
> | --- | --- | --- | --- |
> | Wake-up | Not observed | Medium | None attempted |
> | Active listening | Observed | Medium | Start the wait |
> | Managed replacement | Observed | Medium | Approve the profile once |
> | Notification | Observed | Medium | Open the chat, ask for the request |
> | Manual check | Observed | High | Ask for pending work |
>
> ## Mode: Active listening
>
> - Client and version: ExampleClient 1.2.3
> - Model, if any: ExampleModel 1
> - Prerequisites: Paired session, one 30 s wait already open
> - Steps to reproduce: Start a 30 s wait, submit one synthetic request
>   after 10 s, then repeat with no request
> - What happened in the receiving conversation: The open wait returned the
>   request in the same turn
> - Who or what started the next turn: Nobody. The turn had not ended.
> - Manual steps: A person started the wait
>
> | Measure | Label | Value | Runs, calculation or reason |
> | --- | --- | --- | --- |
> | Delivery latency | Observed | 12 ms | 1 run |
> | Interval, idle and waiting | Observed | 30 s each | 1 run |
> | CPU, idle and waiting | Observed | 2 ms and 9 ms | 1 run |
> | Memory, idle and waiting | Unknown | Unknown | Not sampled |
> | Relay calls | Observed | 3 | 1 run: two waits and one submission |
> | Model turns and tokens | Estimated | 120 turns per hour | 3,600 s ÷ 30 s, if every expired wait costs one turn. Tokens unknown |
> | Traffic | Unknown | Unknown | Not visible to the process |
> | Cost | Unknown | Unknown | Provider reports no per-call cost |
>
> | Recovery case | Label | What happened | Action needed |
> | --- | --- | --- | --- |
> | Wait expires | Observed | Timed out, nothing lost | Start another wait |
> | Cancelled | Observed | Wait released | Start another wait |
> | Client disconnects | Observed | Delivered once on reconnect | Reconnect |
> | Service restarts | Observed | Request kept | Reconnect |
> | Machine sleeps | Unknown | Not tested | Test before relying on it |
> | Session or approval expires | Unknown | Not tested | Test before relying on it |
> | Quota runs out (simulate only) | Unknown | Not simulated | Simulate before relying on it |
>
> - Pending request preserved: Observed across one service restart
> - Duplicate execution prevented: Observed. A second claim was refused.
> - Confidence and reason: Medium. One run, and sleep was not tested.
> - Limits: Says nothing about an idle conversation
>
> ## Other modes, shortened
>
> | Field | Wake-up | Managed replacement | Notification | Manual check |
> | --- | --- | --- | --- | --- |
> | Client and version | ExampleClient 1.2.3 | ExampleClient 1.2.3, separate process | ExampleClient 1.2.3 | ExampleClient 1.2.3 |
> | Prerequisites | Idle chat, no open wait | Approved profile for one fixture | Desktop alerts allowed | Paired session |
> | What happened | Event sent. A badge appeared and no turn started in 5 minutes | A new worker replied. The original chat did not change | Alert appeared. The chat stayed idle until opened | The next prompt retrieved the request |
> | Who started the next turn | Nobody | The controlling process, in the worker | A person | A person |
> | Manual steps | None attempted | Approve the profile once | Open the chat, ask for the request | Ask for pending work |
> | Latency | Unknown: no turn to time | Observed: 3 s, 1 run | Observed: alert in 1 s, 1 run. Time to handling unknown | Observed: 40 to 55 ms, 3 runs |
> | Cost | Unknown: not reported | Estimated: 0.01 example units, 1,000 observed tokens × 0.00001 per token (invented rate) | Unknown: not reported | Unknown: not reported |
> | Recovery | Observed: request stayed pending | Observed: restart returned the earlier result without a second run | Observed: dismissed alert left the request pending | Observed: request survived a restart |
> | Confidence and reason | Medium: tried once | Medium: one run | Medium: one run | High: 3 runs, including a restart |
>
> The badge and the alert are notifications. Neither started a turn, so
> neither is a wake-up.
>
> ## Conclusion
>
> - Recommendation: Narrow to active listening, with manual checks as fallback
> - Still unknown: Measured cost per operation and behavior after sleep
> - Smallest next check: One wait across a machine sleep
