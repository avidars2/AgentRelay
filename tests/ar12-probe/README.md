# AR12.1 wake probe

A hand-run kit that tests one question: can a local program make an idle AI
chat start a turn and read its inbox, with nothing typed? `server.mjs` is a
stand-in MCP server that a chat joins. `trigger.mjs` says that a message
waits. A wake counts only when the chat's own `inbox` call follows. The kit
talks to no AgentRelay service.

| Folder | Client | Results |
| --- | --- | --- |
| [claude](claude/README.md) | Claude Code | [wake-probe-claude.md](../../docs/ar12/wake-probe-claude.md) |
| [codex](codex/README.md) | Codex | [wake-probe-codex.md](../../docs/ar12/wake-probe-codex.md) |
| [antigravity](antigravity/README.md) | Antigravity | [wake-probe-antigravity.md](../../docs/ar12/wake-probe-antigravity.md) |

**It spends real model turns** on the subscriptions that your clients are
signed in to. `npm test` never runs it. Run it only when you mean to.

**Never start a shared Antigravity server**: no `agy server`, no
`agy --server`, no `agy agentview`, no `agy --hub`. A shared server resumes
interrupted conversations of the user and runs model turns in them.
`antigravity/start.sh` always passes `--no-server` and refuses other options.

**State** goes to `ignored/ar12` of the checkout that holds the kit, which git
ignores. `AR12_ROOT` names another folder. `AR12_PROBE_DIR` names the state
folder of the server, `trigger.mjs` and the wake scripts. The state holds
session ids and folder paths of your computer, so do not publish it. A script
that writes a client config prints its target folder and does not overwrite
another config without `--force`. `claude/make.mjs` is the exception: it
replaces what it wrote before in the folder that `--out` names.
