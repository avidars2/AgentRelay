<!--
Title: say what changes for the operator or contributor, in the imperative.
Keep the PR a draft until every box is ticked or its gap is explained.
Delete these comments before submitting.
-->

## Summary

What this changes and why, in two or three sentences.

- Milestone and checklist item:
- Epic: #
- Closes: # <!-- one "Closes #N" per finished issue. List unfinished issues under Handoff. -->
- Risk: low / medium / high <!-- Auth, permissions, protocol, persistence, security, CI, dependencies, hooks and governance are always high. -->

## What changed

-

Out of scope:

## Architecture

Copy the diagram from the [system map](../blob/main/docs/architecture-map.md)
and mark every part this PR adds, changes or removes, as that page shows.
Keep the part names, so that one PR can be compared with the next. If a part
or a connection is new or gone, update the map file in this PR too. Write
"No part of the map changes" if that is the case.

```mermaid
flowchart LR
  replace["Replace this with the marked copy of the system map"]
```

## Decisions and tradeoffs

Material choices, deviations from the issue or brief, remaining risks, and any
new dependency (name, pinned version, license, why it is needed). Write "None"
if there are none.

## Verification

Run on the exact head commit of this PR. Remove rows that do not apply.

| Check | Command | Platform | Result (pass, fail, skipped) |
| --- | --- | --- | --- |
| Types | `npm run typecheck` | | |
| Root tests | `npm test` | | |
| Dashboard build and unit tests | `npm --prefix dashboard run build && npm --prefix dashboard test` | | |
| Browser tests | `npm --prefix dashboard run e2e` | | |

- [ ] These results are from the head commit, not an earlier one
- [ ] No test is skipped, or each skip is listed above with its reason
- [ ] Failure paths are tested, and restart behaviour wherever state persists
- [ ] Live checks are listed separately from simulated ones, and nothing simulated is claimed as live

Evidence (sanitized logs, screenshots, measurements):

## Independent review

| Issue | Reviewed commit | Reviewer | Findings and how they were resolved |
| --- | --- | --- | --- |
| # | | | |

- [ ] Each issue was reviewed by someone other than its author, at the commit listed
- [ ] Changes made after a review were reviewed again

## Safety

- [ ] No secrets, tokens, private paths, raw conversations or machine state in the diff, commit messages or evidence
- [ ] No new paid service, billing change, live client change or deployment
- [ ] Every commit carries the `Project-owner: @avidars2` trailer

## Handoff

Remaining work and known gaps, how to roll back, and what the owner must check
by hand (for example on the real Mac and Windows machines). Name the requested
epic reviewer. Never claim approval on someone else's behalf.
