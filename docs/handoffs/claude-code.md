# Claude Code contributor guide

For #21 use the [AR4 handoff](AR4-overnight.md) and the scoped exception in upstream CONTRIBUTING.md.

Use the [shared workflow](../../CONTRIBUTING.md) from upstream main.
The existing onboarding prompt is sufficient. A contributor can start
in a dedicated development directory before the fork exists.

## One-time local choices for the contributor

- Check the active login with `/status`. Use your Claude subscription and
  confirm pay-as-you-go [usage credits](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans)
  are off for subscription-only work. API credentials may take precedence. Keep credentials private.
  If billing is unclear, resolve it locally before delegating.
- Verify your GitHub CLI account. Give the session access only to the
  intended workspace and the GitHub operations in your prompt.
- If available and acceptable to you, choose Auto mode for the session
  to reduce prompts while retaining Claude's action checks. Alternatively
  accept edits and review shell and network requests individually.
  Keep normal safety checks. An agent must not change your permission
  settings, bypass prompts or authorize its own actions.

## During work

Follow the [decision rules](../../CONTRIBUTING.md#work-without-routine-check-ins).
Choose routine details yourself. For example, choose a disposable test
directory implementation that satisfies the issue. If the fix would
change production path validation, ask the owner on GitHub and continue
with independent eligible work. Leave local access decisions to the user.

For each issue, if authorized and available, ask a fresh Claude Code
subagent with a separate context to review the exact committed diff
read-only. Give it the base and head revisions, acceptance criteria and
test results. Request concrete findings with file references, regression
risks and missing tests. Keep it out of implementation, posting and merge
operations. Reviewers consume the same usage allowance. Do not start
extra paid sessions. Record the reviewed revision, findings and fixes.
Recheck the final revision independently after changes. If no independent
review is available, open a draft from the issue branch and leave it out
of the integrated epic until reviewed.

When blocked, record the next step and follow the queue rules. On a later
session, reuse the same prompt. GitHub provides the handoff. It does not
automatically wake Claude Code.

See Anthropic's [authentication](https://code.claude.com/docs/en/authentication),
[permission modes](https://code.claude.com/docs/en/permission-modes) and
[subagent documentation](https://code.claude.com/docs/en/sub-agents).
