# AR4 operator dashboard

One page to see and direct the agents of a workspace. It has two modes:

- the **preview** shows invented data and reaches nothing outside the page,
- the **live dashboard** shows and changes the real workspace of this computer.

To review the milestone, start with the [handoff](../docs/ar4/handoff.md).

## Preview

Needs Node 24.19.x. Run from the repository root. Install once:

```sh
npm --prefix dashboard ci --ignore-scripts
```

Start:

```sh
npm --prefix dashboard run preview
```

Open http://127.0.0.1:4173 and stop with Ctrl+C. If the port is in use, add
`-- --port 4198` (or another number) and open that port.

The bar at the top has the preview controls:

| Control | What it does |
| --- | --- |
| Design | Switches between A Command Center, B Workspace, C Mission Control and D Catch-up. The section, filters and message drafts stay. |
| Scenario | Loads one of ten situations: Normal day, Overnight, Build failure, Quota exhausted, Laptop offline, Approvals pending, Conflicting instructions, Completed, Joined chats and Paired computers. |
| Simulate | Causes an event, such as a machine that disconnects, a lost reply or a machine that shows another key. In Joined chats also a message between the two chats, a refused wake-up and a chat that looks. |
| Reset | Restores the scenario as it was at the start. |

The address holds the design, section and scenario, for example
`#/D/overview/overnight`. All four designs use the same data and the same actions.
Nothing in the preview reaches a real agent, machine or repository.

In Settings, "Remote access" has a list "Show this situation". It loads invented states of
remote access, such as one that is not set up or one whose stored state is damaged.

## Live dashboard

Install and build both parts once, and again after each update:

```sh
npm ci --ignore-scripts
npm run build
npm --prefix dashboard ci --ignore-scripts
npm --prefix dashboard run build
```

Start it in a terminal of your own:

```sh
npm run dashboard
```

It prints a sign-in link. Open it within five minutes. It works once. Stop the
service with Ctrl+C.

**This opens the real workspace of the signed-in user**, the same one as the AR3
task service, and adds tables to its store. Only one of the two can run at a
time. The [handoff](../docs/ar4/handoff.md#rollback) says where the data is and
how to copy it first.

| Command | What it does | What it does not do |
| --- | --- | --- |
| `npm run dashboard` | Serves the page and the task service on this computer, on a free port of 127.0.0.1. | Opens no port to the network, starts no model. Uses the credential store only to delete the secret of a machine when you remove trust in it or forget it. It can wake a chat that joined, see [below](#existing-chats). |
| `npm run dashboard -- --link` | Asks the running service for a new link, at most once in 30 seconds. The link appears in the terminal **of the service**. An unused older link stops working. | Does not show the link in the terminal where you ask. Does not end a session that is signed in. |
| `npm run dashboard -- --lan <private IPv4>` | Also turns on pairing with other machines, on this address of this computer. Keeps the identity of this computer in the macOS Keychain or in Windows protected files. | Does not put the page on the network. Does not trust any machine by itself. |
| `npm run dashboard -- --demo` | Starts the service with placeholder data in a temporary directory. | Does not open the real workspace. |
| `npm run dashboard -- --port <number>` | Uses this port instead of a free one. | |
| `npm run dashboard -- --codex <program>` | Names the Codex program that wakes idle Codex chats, as a name or an absolute path. Without it `codex` from the PATH is used. | Starts it only for a chat that joined, has a working session and has a message that waits. |

The service refuses to start when its output is not a terminal, because the link
would end up in a file or log.

You stay signed in for eight hours, also over a reload and in new tabs of the
same browser. Then, or after a restart of the service, get a new link and open it. A tab that
is still open accepts it too. While the service does not answer, the page keeps
the last view, marks it as old and sends no action.

## Existing chats

**In main, and accepted for macOS on 2026-12-25.** Chats that are already open in Claude
Code, Codex or Antigravity can join. Agents has "Add an agent" with the steps for each
client. The page then shows, for each chat,

- what it says about its client and folder, before you start a working session,
- how a message reaches it, or why it is not woken now,
- how many messages wait, and its wake-ups of the last days with their outcome.

"Waking and chains" in Agents has the switch for all chats, the limit of a chain and
"Let them go on". Each agent has a switch and a wake limit of its own. A wake-up is a model
turn on the subscription of that client.

The scenario "Joined chats" of the preview shows all of it with invented data. The
live page showed a real Claude Code chat and a real Codex chat of terminal sessions, in a headless browser. On 2026-12-25 the owner
used it with a Claude Code chat and a Codex chat in the VS Code panel and saw their messages in the history, see the
[build log](../docs/BUILD-LOG.md). Nobody has tried it with Antigravity there. A chat of a paired machine is marked "On another computer", needs a working
session and role communication limits on both, and gets no task. The scenario "Paired computers" shows that. Nobody has tried that with two real computers. See the
[guide](../docs/ar12/guide.md) for install, recovery and rollback, and the
[evidence](../docs/ar12/evidence.md) for what is proven.

## Tests

From `dashboard/`:

```sh
npm run typecheck
npm test
npm run build
```

The browser tests start their own loopback preview on port 4173, so stop yours
first, or set `DASHBOARD_E2E_PORT` for another port. Keep the Playwright browser
cache outside tracked files.

```sh
npm exec -- playwright install chromium --only-shell
npm run e2e
```

`npm run e2e` is a smoke set of about half a minute, and the only browser test
in CI. `npm run e2e:full` checks every design, scenario and size. Start it by
hand after a change to the page. [The evidence](../docs/ar4/evidence/README.md)
says what each covers, how long the full run takes and when it last passed.
The matrix has the four designs at the widths of a phone too, from 360 pixels up. `e2e/widths.spec.ts` checks
what else a phone needs: dialogs, menus, long names, large letters and the touch.
The view "Needs you", which only a remote browser has, is in the matrix with every scenario. `e2e/compact.spec.ts`
checks what it does: how a phone starts in it, what stays in a small window, and a decision straight from its list.

`npm test` in the repository root builds and tests the service. The tests of the
built page against a running service stay outside CI for AR4. With both builds
done, run them from `dashboard/` with
`npx playwright test -c e2e/integration.config.ts`. They use port 4194, or the one
in `AGENTRELAY_E2E_PORT`. More is in [verification](../docs/ar4/verification.md).

`npx playwright test -c e2e/path.config.ts` runs the path of remote access in the same way: the page
at the machine, the service, the real relay and a second browser with a virtual passkey. It uses the
practice workspace of `try/`, which is for a try by hand and no part of the program.
`try/` also has a mode for a relay that runs elsewhere.
`npx playwright test -c e2e/remote.config.ts` checks the built page of a remote browser under the policy of the
relay. A double stands for the relay and the service there, so it needs only the build of the dashboard.

## For contributors

- `src/variants/a` to `d` hold the designs, `src/features` the shared sections
  and `src/shared` the frame around them.
- `src/live` connects to the service. The service sets the tag
  `agentrelay-mode` in `index.html` to `live`, and the page then never loads the
  invented data. A preview never loads `src/live/transport.ts`.
