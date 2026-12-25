# The relay

A small program for a public host. The dashboard service on the operator's computer connects to it,
and so does the page in a browser away from home. The relay passes sealed messages between the two and
cannot read them. The [protocol document](../docs/ar11/channel.md) says what it answers and why.

Nothing in AgentRelay starts the relay or connects to it yet. The service's side and the page's side
are later steps of [#48](https://github.com/avidars2/AgentRelay/issues/48). The container file has not
been built, and the relay has not run on a real host, behind a proxy or with TLS.

## Before you put it on a host

- **It speaks plain HTTP.** The host or a proxy in front must end TLS and pass on `Host` unchanged.
- **Run exactly one process.** The rooms are in its memory. With two, browsers land on the one that
  the service is not connected to. Switch off automatic scaling and overlapping deploys.
- **Nothing else may answer under its name.** Another page there could use a browser's key.
- **Trust the host.** It serves the page, and whoever can change the page can act as the operator.
- The host should not log the headers `x-agentrelay-claim` and `Sec-WebSocket-Protocol`.
- A restart ends all connections. The service and the browsers then have to connect again.

## Settings

All come from the environment. If one is wrong, the relay does not start. It names the setting and does
not repeat the value. An unknown name that begins with `AGENTRELAY_RELAY_` is wrong too.

| Variable | Value |
| --- | --- |
| `AGENTRELAY_RELAY_NAME` | The relay's host name in lower case, with `:port` only if browsers use another port than 443. Needed |
| `AGENTRELAY_RELAY_ROOMS` | 1 to 16 workspace ids of 43 characters, with a comma and no space between them. Needed |
| `AGENTRELAY_RELAY_PAGE` | The folder of the built page |
| `AGENTRELAY_RELAY_PAGE_ORIGIN` | In place of the folder: the `https://` origin of the page on another host. The relay then serves no page |
| `AGENTRELAY_RELAY_BEHIND_PROXY` | `yes` or `no`, which is the default. With `yes`, everything that does not come with `X-Forwarded-Proto: https` or `wss` is sent on to https |
| `AGENTRELAY_RELAY_HOST` | The IP address to listen on. The default is `127.0.0.1`. The container file sets `0.0.0.0` |
| `PORT` | The port to listen on. 0 takes a free one and logs it. Needed |

Set `BEHIND_PROXY` to `yes` only if the proxy always sets that header itself. If it never does, every
request is sent on to https without end.

`GET /health` answers `ok` under every name. Hosts can use it to see that the relay runs.

## Build and start

From the root of the repository, with Node 24.19:

```
npm ci
npm --prefix dashboard ci
npm --prefix dashboard run build
npm --prefix relay run build
node relay/dist/relay/src/main.js
```

The last line needs the settings above, with `AGENTRELAY_RELAY_PAGE=dashboard/dist`. In the repository
`ws` comes from the root. Outside it, `npm ci --omit=dev --ignore-scripts` beside `package.json` and
`package-lock.json` installs it. It is the only dependency.

The [container file](Dockerfile) is built with the repository as its context:

```
docker build -f relay/Dockerfile -t agentrelay-relay .
```

## The page on another host

```
node relay/dist/relay/src/prepare.js dashboard/dist <new folder>
```

This makes a folder for a host that serves files only. It needs the name and the rooms from the settings.
Some hosts read the headers from the file `_headers` in it. On others, set them by hand. Without
them another site can show the page in a frame.

## Log

One line of JSON for each event: started, listening, room taken, room lost, stopped, failed. Refusals
are counted by kind and written at most once a minute. The log names no room, browser, address or
path.
