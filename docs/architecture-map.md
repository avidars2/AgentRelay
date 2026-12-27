# System map

One picture of the parts of AgentRelay and how they connect, as built on this
branch. That includes the existing chats of
[AR12](milestones/AR12.md), which is in main and accepted for macOS. Every pull request and every work proposal copies it and marks what it
adds, changes or removes. The names stay the same from one change to the next,
so two pictures can be compared.

```mermaid
flowchart LR
  subgraph home["One computer, one OS user"]
    subgraph agents["Agent chats"]
      chat["An open chat<br/>Claude Code, Codex or Antigravity"]
      connector["Connector (MCP)<br/>one per chat, started by its client"]
      plugin["Claude Code plugin<br/>starts the connector, submits the notice"]
      mcp["MCP adapter<br/>in a chat's host"]
      taskclient["Task client<br/>tasks.js client"]
      guest["Managed guest<br/>coordinate.js join or guest<br/>and a provider CLI"]
    end
    subgraph operatorside["Operator"]
      browser["Browser on this computer<br/>dashboard page, designs A to D"]
      terminal["Terminal<br/>starts each program,<br/>shows the sign-in link"]
    end
    subgraph dashsvc["Dashboard service (AR4), one process"]
      host["Host<br/>page, sign-in, HTTP and WebSocket<br/>on 127.0.0.1 only"]
      state["View<br/>snapshot, deltas, history"]
      actions["Actions<br/>checked intents, receipts"]
      subgraph core["Working parts, one shared store"]
        tasks["Task service (AR3)<br/>ownership, tiers, approvals, freeze"]
        sessions["Working sessions<br/>length, pause, usage"]
        devices["Machines<br/>pairing, trust, revoke"]
        text["Messages to agents<br/>and their deliveries, limits,<br/>calls of joined chats"]
        wake["Wake-ups<br/>a fixed notice, counted and limited"]
      end
    end
    subgraph services["Separate programs, not in the dashboard"]
      exchange["Exchange service (AR1)<br/>requests, receipts, replies"]
      link["LAN link (AR5, AR6)<br/>pairing, messages to a guest"]
    end
    stores[("SQLite files<br/>private to the user")]
    creds[("Credential store<br/>Keychain or DPAPI")]
  end
  peer["Another computer<br/>the same parts"]
  browser -- "HTTP and WebSocket, loopback" --> host
  terminal -- "npm run dashboard" --> host
  terminal -. "stdin, only without the dashboard" .-> tasks
  terminal -- "stdin" --> exchange
  terminal -- "stdin" --> link
  host --> state
  host --> actions
  state -- "reads" --> core
  actions -- "changes" --> core
  tasks -- "may it take work" --> sessions
  sessions -- "is its machine trusted" --> devices
  text -- "messages and names of chats for other machines" --> devices
  chat -- "MCP tools over stdio" --> connector
  connector -- "private IPC, key proven: messages" --> text
  connector -- "same connection: task commands" --> tasks
  connector -- "only for a join with a name" --> creds
  text -- "a message waits" --> wake
  wake -- "codex queue, fixed notice" --> chat
  wake -- "ends an open listen, no message" --> connector
  plugin -- "holds listen open" --> connector
  plugin -- "$.prompt.submit, fixed notice" --> chat
  mcp -- "Unix socket, key proven" --> exchange
  taskclient -- "private IPC, key proven" --> tasks
  guest -- "private IPC, same socket" --> text
  guest -. "AR6 guest mode, TLS 1.3" .-> peer
  core -- "tasks.sqlite" --> stores
  exchange -- "relay.sqlite" --> stores
  devices -- "only with --lan" --> creds
  devices <-- "mutual TLS 1.3, pinned key, only with --lan" --> peer
  link <-- "TLS 1.3, pinned certificate" --> peer
```

## Parts

| Part | Name in the diagram | Code | What it does |
| --- | --- | --- | --- |
| Open chat | `chat` | none, it is the user's own client | A conversation that joined. AgentRelay starts no model for it and changes nothing in its client |
| Connector | `connector` | `src/connector/` | Gives one chat its tools, holds its key and one connection to the service, and connects again by itself |
| Claude Code plugin | `plugin` | `plugins/agentrelay/`, `plugins/install.mjs` | Starts the connector and holds its tool `listen` open without a model. Submits the fixed notice |
| MCP adapter | `mcp` | `src/mcp.ts`, `src/adapter.ts`, `src/client.ts` | Gives one chat the exchange tools. Talks only to the exchange service |
| Task client | `taskclient` | `src/tasks.ts` (`client`), `src/dashboard/sessions/ipc.ts` | Sends task commands and usage reports. Its key is in memory, or in the credential store when it was started with a name |
| Managed guest | `guest` | `src/coordinate.ts`, `src/dashboard/text/guest.ts`, `src/neon.ts` | `join` connects to the local service. The AR6 mode `guest` dials another computer |
| Browser | `browser` | `dashboard/src/live/`, `dashboard/src/shell/`, `dashboard/src/variants/` | The operator's page in four designs |
| Terminal | `terminal` | `src/dashboard.ts` and the stdin loops of the other programs | Starts each program and shows the sign-in link |
| Host | `host` | `src/dashboard/host/` | Serves the page, signs the browser in, accepts actions, sends the view |
| View | `state` | `src/dashboard/state/` | Builds one view of the workspace, then sends what changed. Reads history |
| Actions | `actions` | `src/dashboard/actions/` | Checks each operator action, runs it once and stores a receipt |
| Task service | `tasks` | `src/task-socket.ts`, `src/task-service.ts`, `src/dashboard/sessions/tasks.ts` | The AR3 rules inside the dashboard process, and the private socket for agents |
| Working sessions | `sessions` | `src/dashboard/sessions/index.ts` | How long an agent may work, pause, reported usage, who is connected |
| Machines | `devices` | `src/dashboard/devices/`, `src/lan-discovery.ts` | Pairs, trusts and revokes other computers and keeps the links to them |
| Messages to agents | `text` | `src/dashboard/text/`, `src/dashboard/messages/` | Stores messages and delivers them to guests here and on paired machines. Hands them to joined chats when they ask, and applies role communication limits and the other limits to messages between agents. For chats of a paired machine both machines apply theirs |
| Wake-ups | `wake` | `src/dashboard/wake/` | Decides whether an idle chat may be woken, starts `codex queue` or ends an open `listen`, and counts each wake-up |
| Exchange service | `exchange` | `src/service.ts`, `src/relay.ts` | Separate from the dashboard, which does not read it |
| LAN link | `link` | `src/coordinate.ts` (`host`), `src/lan.ts`, `src/lan-peer.ts` | The AR5 and AR6 programs, still separate |
| SQLite files | `stores` | `src/database.ts`, `src/store.ts`, `src/task-socket.ts` | `ar1/relay.sqlite` for the exchange, `ar3/tasks.sqlite` for the dashboard. Each has a `-journal` file beside it, which is kept and emptied at each commit. After a crash it holds what the next start undoes |
| Credential store | `creds` | `src/dashboard/devices/credentials.ts` | This computer's identity secret and one secret per paired machine. For a chat that joined with a name and a task client that was started with one, one secret per name. The same for managed guests is built and switched off |
| Another computer | `peer` | the same programs | A paired machine with its own dashboard service, or an AR5 or AR6 program |

- Between the dashboards of two machines only the names of guests and chats,
  messages, what became of them and freeze notices travel. For two computers of one operator see below. A task client on another computer cannot reach this
  task service.
- `tasks.js operator` still runs the task service in its own process when the
  dashboard is not running. The two exclude each other.
- The service uses the machine link only with `--lan`. The same holds for the credential store, with one
  exception: when the operator removes trust in a machine or forgets it, its secret is deleted there.
  The connector and the task client use the store by themselves, and only with a name.
- Antigravity has no part of its own here. Its chat holds `listen` open, and the
  end of that call starts a turn.
- A message for a chat of another machine waits in the service there. That one hands it
  over and wakes the chat. The code is `src/dashboard/text/chats.ts`.
  Two paired machines can both be marked as computers of one operator. Then a
  working session at home counts on both, and his messages cross, see `src/dashboard/text/own.ts`. The
  commands of a builder about a task of the other computer cross too, see `src/dashboard/text/own-tasks.ts`.
- Left out to keep the map small: the diagnostics CLI, the provider CLI as its
  own process, `--link`, `--demo`, the preview with synthetic data, the lock
  file for one host per workspace and mDNS address hints.

## How to show a change

1. Copy the diagram source above into the pull request or the issue.
2. Add the four `classDef` lines below at its end, then one `class` line for
   each mark you use.
3. Give a new part a new name of lower-case letters and add it to the copy.
   Start the label of a new or changed connection with `new:` or `changed:`.
4. Mark a part that another issue of the same milestone will add as `planned`.
5. When the pull request adds, removes or reconnects a part, change this file
   in the same pull request, so that it shows what is built.

| Mark | Meaning |
| --- | --- |
| `added` | This change adds the part |
| `changed` | The part exists and this change alters what it does or what it connects to |
| `removed` | This change removes the part |
| `planned` | Planned in the same milestone, not part of this change |

A small example, not the real map:

```mermaid
flowchart LR
  exchange["Exchange service (AR1)<br/>requests, receipts, replies"]
  stores[("SQLite files<br/>private to the user")]
  backup["Backup<br/>an example of a new part"]
  exchange -- "relay.sqlite" --> stores
  exchange -- "new: nightly copy" --> backup
  classDef added fill:#dafbe1,stroke:#1a7f37,stroke-width:2px,color:#0a3d1a
  classDef changed fill:#fff8c5,stroke:#9a6700,stroke-width:2px,color:#3b2300
  classDef removed fill:#ffebe9,stroke:#cf222e,stroke-width:2px,stroke-dasharray:6 4,color:#5c0f12
  classDef planned fill:#f6f8fa,stroke:#6e7781,stroke-dasharray:6 4,color:#24292f
  class backup added
  class exchange changed
```

Keep the map to about twenty parts, each one a part a reader can find in the
code, and each arrow a real connection with its transport. Planned parts
appear only in briefs, issues and pull requests, never in the map above.
