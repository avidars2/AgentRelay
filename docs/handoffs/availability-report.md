# Availability report template

Copy this file's [template](#template) to report how a client learns about
incoming work. The [accepted AR2 results](../milestones/AR2-results.md) hold
the actual measurements from
[#15](https://github.com/avidars2/AgentRelay/pull/15). Leave those unchanged
and add new evidence in a new report. The [example](#synthetic-example)
is invented and proves nothing about any client.

## Rules for every value

Mark each value so a reader can tell evidence from assumption.

| Label | Use it when | Write |
| --- | --- | --- |
| **Observed** | You measured or saw it in this run | Value, unit and number of runs |
| **Estimated** | You derived it from other data | Value, unit and the method |
| **Unknown** | You could not observe it | `Unknown` and why |

Never write zero for something you did not measure. Unavailable means you
checked and the path does not exist. Unknown means nobody has checked.
A single run is one observation, not a typical value.

Confidence describes the conclusion, not the effort.

- **High** — repeated in the named client and version, including recovery.
- **Medium** — observed once, or recovery was not exercised.
- **Low** — inferred from documentation, a fixture or a different version.

## Delivery modes

Choose the mode by what happened in the receiving conversation. See the
[glossary](../../CONTEXT.md) for the terms.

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

```md
# Availability report · CLIENT · YYYY-MM-DD

Revision tested:
Platform and Node version:
Live client or fixture:
Approval for live or paid use:

## Summary

| Mode | Result | Confidence | Manual steps |
| --- | --- | --- | --- |
| Wake-up | Observed / Unavailable / Unknown | High / Medium / Low | |
| Active listening | | | |
| Managed replacement | | | |
| Notification | | | |
| Manual check | | | |

## Mode: NAME (repeat for each mode tested)

- Client and version:
- Model, if any:
- Prerequisites:
- Steps to reproduce:
- What happened in the receiving conversation:
- Who or what started the next turn:
- Manual steps:

| Measure | Label | Value | Runs or method |
| --- | --- | --- | --- |
| Delivery latency | | | |
| Interval, idle and waiting | | | |
| CPU and memory | | | |
| Model turns and tokens | | | |
| Traffic | | | |
| Cost | | | |

| Recovery case | Label | Result | Action needed |
| --- | --- | --- | --- |
| Wait expires | | | |
| Cancelled | | | |
| Client disconnects | | | |
| Service restarts | | | |
| Machine sleeps | | | |
| Session or approval expires | | | |

- Pending request preserved:
- Duplicate execution prevented:
- Confidence and reason:
- Limits:

## Conclusion

Recommendation (continue, narrow or stop):
Still unknown:
Smallest next check:
```

## Synthetic example

**Every name and number below is invented to show how to fill the form.**

> # Availability report · ExampleClient · 2000-01-01
>
> Revision tested: `0000000` (synthetic)
> Platform and Node version: ExampleOS 1.0, Node 0.0.0
> Live client or fixture: Fixture
> Approval for live or paid use: Not needed, no live or paid calls
>
> ## Summary
>
> | Mode | Result | Confidence | Manual steps |
> | --- | --- | --- | --- |
> | Wake-up | Unavailable | Low | Not applicable |
> | Active listening | Observed | Medium | Start the wait |
> | Managed replacement | Observed | Medium | Approve the profile once |
> | Notification | Observed | Medium | Open the chat, ask for the request |
> | Manual check | Observed | High | Ask for pending work |
>
> ## Mode: Wake-up
>
> - Client and version: ExampleClient 1.2.3
> - Prerequisites: Idle conversation with no open wait
> - What happened: No event sent. The documentation lists no trigger.
> - Who started the next turn: Nobody
> - Recovery: Unknown, because there was no path to exercise
> - Confidence and reason: Low. Based on documentation for one version.
>
> | Measure | Label | Value | Runs or method |
> | --- | --- | --- | --- |
> | Delivery latency | Unknown | Unknown | No event could be sent |
> | Cost | Unknown | Unknown | Nothing ran |
>
> ## Mode: Active listening
>
> - Client and version: ExampleClient 1.2.3
> - Prerequisites: Paired session, one 30 s wait already open
> - What happened: The open wait returned the request in the same turn
> - Who started the next turn: Nobody. The turn had not ended.
> - Manual steps: A person started the wait
>
> | Measure | Label | Value | Runs or method |
> | --- | --- | --- | --- |
> | Delivery latency | Observed | 12 ms | 1 run |
> | Interval, idle and waiting | Observed | 30 s each | 1 run |
> | CPU | Observed | Idle 2 ms, waiting 9 ms | 1 run |
> | Model turns per hour | Estimated | 120 | One turn per 30 s wait |
> | Traffic | Unknown | Unknown | Not visible to the process |
> | Cost | Unknown | Unknown | Provider reports no per-call cost |
>
> | Recovery case | Label | Result | Action needed |
> | --- | --- | --- | --- |
> | Wait expires | Observed | Request stays pending | Start another wait |
> | Client disconnects | Observed | Delivered once on reconnect | Reconnect |
> | Machine sleeps | Unknown | Not tested | Test before relying on it |
>
> - Confidence and reason: Medium. One run, sleep not tested.
>
> ## Mode: Managed replacement
>
> - Client and version: ExampleClient 1.2.3, separate process
> - Prerequisites: Approved profile limited to one fixture
> - What happened: A new worker replied. The original chat did not change.
> - Who started the next turn: The controlling process, in the worker
> - Manual steps: Approve the profile once
> - Recovery: Observed. After a restart the earlier result was returned
>   and the work did not run again. An uncertain result stays blocked.
> - Confidence and reason: Medium. One run on one fixture.
>
> | Measure | Label | Value | Runs or method |
> | --- | --- | --- | --- |
> | Delivery latency | Observed | 3 s | 1 run |
> | Tokens | Observed | 1,000 | Client report, 1 run |
> | Cost | Estimated | 0.01 example units | Tokens × an invented rate |
>
> ## Mode: Notification
>
> - Client and version: ExampleClient 1.2.3 on ExampleOS 1.0
> - Prerequisites: Desktop alerts allowed
> - What happened: An alert appeared. The conversation stayed idle.
> - Who started the next turn: A person, after opening the chat
> - Manual steps: Open the chat, then ask for the request by ID
> - Recovery: Observed. A dismissed alert left the request pending.
> - Confidence and reason: Medium. One run.
>
> | Measure | Label | Value | Runs or method |
> | --- | --- | --- | --- |
> | Time to alert | Observed | 1 s | 1 run |
> | Time to handled request | Unknown | Unknown | Depends on the person |
> | Cost | Unknown | Unknown | Not reported |
>
> The alert is not a wake-up. No turn started until the person acted.
>
> ## Mode: Manual check
>
> - Client and version: ExampleClient 1.2.3
> - Prerequisites: Paired session
> - What happened: The next prompt retrieved the pending request
> - Who started the next turn: A person
> - Manual steps: Ask for pending work
> - Recovery: Observed. The request survived a service restart.
> - Confidence and reason: High. Repeated 3 times, including a restart.
>
> | Measure | Label | Value | Runs or method |
> | --- | --- | --- | --- |
> | Time from asking to receipt | Observed | 40 to 55 ms | 3 runs |
> | Cost | Unknown | Unknown | Not reported |
>
> ## Conclusion
>
> Recommendation: Narrow to active listening with manual checks as fallback.
> Still unknown: Cost per operation and behavior after sleep.
> Smallest next check: One wait across a machine sleep.
