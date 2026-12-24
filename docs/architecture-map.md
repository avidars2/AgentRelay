# System map

One picture of the parts of AgentRelay and how they connect, as built on this
branch. Every pull request and every work proposal copies it and marks what it
adds, changes or removes. The names stay the same from one change to the next,
so two pictures can be compared.

```mermaid
flowchart LR
  subgraph home["One computer, one OS user"]
    subgraph agents["Agent sessions"]
      mcp["MCP adapter<br/>in a chat's host"]
      taskclient["Task client<br/>tasks.js client"]
      guest["Managed text guest<br/>coordinate.js guest<br/>and a provider CLI"]
    end
    subgraph operatorside["Operator"]
      terminal["Terminal<br/>one per program:<br/>pairing, grants, tiers, freeze"]
    end
    subgraph services["Local programs, each its own process"]
      exchange["Exchange service (AR1)<br/>requests, receipts, replies"]
      tasks["Task service (AR3)<br/>ownership, tiers, approvals, freeze"]
      link["LAN link (AR5, AR6)<br/>pairing, text to a guest"]
    end
    stores[("SQLite files<br/>private to the user")]
  end
  peer["Another computer<br/>LAN link or guest"]
  mcp -- "Unix socket, key proven" --> exchange
  taskclient -- "Unix socket, key proven" --> tasks
  terminal -- "stdin" --> exchange
  terminal -- "stdin" --> tasks
  terminal -- "stdin" --> link
  exchange -- "relay.sqlite" --> stores
  tasks -- "tasks.sqlite" --> stores
  link <-- "TLS 1.3, pinned certificate" --> peer
  guest -- "TLS 1.3, pinned certificate" --> peer
```

## Parts

| Part | Name in the diagram | Code | What it does |
| --- | --- | --- | --- |
| MCP adapter | `mcp` | `src/mcp.ts`, `src/adapter.ts`, `src/client.ts` | Gives one chat the exchange tools. Holds a key in memory |
| Task client | `taskclient` | `src/tasks.ts` (`client`), `src/wire.ts` | Sends task commands. Holds a key in memory |
| Managed text guest | `guest` | `src/coordinate.ts` (`guest`), `src/coordination.ts`, `src/neon.ts` | Starts one provider CLI without tools and answers text from a paired host |
| Terminal | `terminal` | the stdin loops of `src/service.ts`, `src/tasks.ts`, `src/coordinate.ts`, `src/lan.ts` | The operator types into each program. There is no shared console |
| Exchange service | `exchange` | `src/service.ts`, `src/relay.ts` | `npm start`. Carries one fixed request with receipt, claim and reply |
| Task service | `tasks` | `src/tasks.ts` (`operator`), `src/task-socket.ts`, `src/task-service.ts` | Task ownership, tiers, routes, approvals, reservations and freeze |
| LAN link | `link` | `src/coordinate.ts` (`host`), `src/lan.ts`, `src/lan-peer.ts`, `src/lan-discovery.ts` | A connection probe (AR5) and text to a guest (AR6) |
| SQLite files | `stores` | `src/store.ts`, `src/task-socket.ts`, `src/paths.ts` | `ar1/relay.sqlite` and `ar3/tasks.sqlite`, one service each |
| Another computer | `peer` | the same programs | The other end of one pairing |

- The LAN programs share no code path with the exchange or task service. No task
  or exchange request leaves the computer.
- Left out to keep the map small: the diagnostics CLI (a second client of the
  exchange service), the provider CLI as its own process, mDNS address hints
  and the dashboard preview, which connects to no service.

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
