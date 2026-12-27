# The relay

A small program for a public host. The dashboard service on the operator's computer connects to it,
and so does the page in a browser away from home. The relay passes sealed messages between the two and
cannot read them. The [protocol document](../docs/ar11/channel.md) says what it answers and why.

The service's side and the page's side are built, and the shipped program does not switch them on yet. The
relay has run behind a stand-in for a host's proxy on one computer, with TLS in front of it. It has not run on a
real host, and nobody has built the container file. You do not need a container: a plain `node` command
starts the relay from a checkout, see [Build and start](#build-and-start).

The [deploy guide](../docs/ar11/deploy.md) has the steps for every host and links a guide for each one, so far the
[Heroku guide](../docs/ar11/hosts/heroku.md). [Recovery](../docs/ar11/recovery.md) says what to do when something is wrong.

## Before you put it on a host

- **It speaks plain HTTP.** The host or a proxy in front must end TLS and pass on `Host` unchanged.
- **Run exactly one process.** The rooms are in its memory. With two, browsers land on the one that
  the service is not connected to. Switch off automatic scaling and overlapping deploys.
- **Nothing else may answer under its name.** Another page there could use a browser's key.
- **It needs at least 4,500 open files.** Each connection takes one. With a lower limit of the system it
  does not start, because it would lose new connections without a word in the log. The hard limit
  counts, which `ulimit -Hn` shows in a shell. Node raises the soft one by itself. A host with a hard limit
  below 4,500, such as 4,096, cannot start the relay with its default limits. If the system does not tell
  the number, the relay writes `openFilesUnknown` and starts.
- **Trust the host.** It serves the page, and whoever can change the page can act as the operator.
- The host should not log the headers `x-agentrelay-claim` and `Sec-WebSocket-Protocol`.
- A restart ends all connections. The service and the browsers connect again by themselves, see
  [When the host stops it](#when-the-host-stops-it).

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

A proxy in front has to meet one of these:

- With `AGENTRELAY_RELAY_BEHIND_PROXY=yes` it must set `X-Forwarded-Proto` itself on every request, with one
  value. It must not pass on or add to a header that the client has sent, or a client on http could claim
  to be on https. If it never sets the header, every request is sent on to https without end. Two proxies
  in a row often make a list of two values, which counts as http.
- Without that setting nothing in front may pass on plain http. The relay would serve the page over it, and
  whoever sits on the way could change the page and then act as the operator.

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

A host that builds from the repository needs these commands spelled out. The `build` and `start` scripts in the
`package.json` of the root are those of the local service and not of the relay. Building needs the development
packages, running does not.

The [container file](Dockerfile) is built with the repository as its context:

```
docker build -f relay/Dockerfile -t agentrelay-relay .
```

It needs BuildKit, the builder that Docker uses by default. The older builder does not read
`relay/Dockerfile.dockerignore`. It would take in the whole repository, also files with secrets.

## Behind a host's router

The host has four properties that matter here. What its pages say about them is in the Heroku guide, in the
[list of what nobody has tried](../docs/ar11/hosts/heroku.md#what-nobody-has-tried). The host names the port in `PORT`, its
router ends TLS and sets `X-Forwarded-Proto`, the router closes a connection after about a minute without traffic,
and the host stops the process after 30 minutes without a web request. The tests in
`tests/ar11-relay-host.test.ts` run the relay behind a stand-in with these properties, made with Node alone.

Such a host needs `AGENTRELAY_RELAY_BEHIND_PROXY=yes` and `AGENTRELAY_RELAY_HOST=0.0.0.0`.

### A connection without traffic

The beats keep every connection open. In each direction something passes every 20 seconds, so a limit of 55 seconds is
never reached, whether a router counts the two directions together or each for itself:

| Connection | From the far end to the relay | From the relay to the far end |
| --- | --- | --- |
| The service | Its beat, every 20 seconds | The relay's beat, every 20 seconds |
| A browser | Its answer to each beat | The sealed beat of the service, every 20 seconds, also before the first view and on a locked page |

The test runs all of this ten times as fast, for two and a half times as long as the router waits. A phone that
puts the page to sleep answers no beat, and then the service ends that connection after 40 to 60 seconds.

### When the host stops it

An open WebSocket makes no web request after the one that opened it, and a beat is none. So a host that counts only
requests stops the relay after 30 minutes, also while the service is connected. The relay ends on SIGTERM at
once, with exit code 0, and all connections end with it.

The service then waits 1 to 1.5 seconds and asks for `/challenge`. That is a web request, so it wakes the relay. Each
further try waits twice as long, up to 60 to 90 seconds. A connection that has held for 60 seconds starts the waits
anew. The service gives a challenge 5 seconds, so if the host takes longer to start the process, the first try
fails and a later one gets in. A page has the same waits and gives a connection 10 seconds. If it comes before the
service, the relay refuses it and it tries again.

Two things follow for such a host. While the service runs, the relay hardly ever sleeps, so it uses hours of the
plan almost all day. And about every 30 minutes without a request all connections break for some seconds. An action that is
on its way at that moment can end without an answer, and the page then says that its result is unknown.

## Measured

On 26 December 2026, on a recent personal computer with an ARM processor and macOS, with Node 24.19.0 and everything
on loopback. The service and the pages were the real ends with made-up keys, behind the stand-in for the router. Each page got
one view of 900,000 bytes. This gives an idea of the size and promises nothing about a host. 32 pages are the
most that one service lets in: 8 browsers with 4 pages each.

| | No service | Service alone | 1 page | 8 pages | 32 pages |
| --- | --- | --- | --- | --- | --- |
| Resident memory after connecting, MB | 66 | 66 | 73 | 93 | 99 |
| The same after a quiet minute, MB | 47 | 66 | 55 | 93 | 88 |
| Processor time to connect them, ms | 10 | 12 | 22 | 47 | 131 |
| Processor time in a quiet minute, ms | 5 | 6 | 7 | 10 | 23 |
| Messages in a quiet minute, to the relay and from it | 0 and 0 | 3 and 3 | 10 and 10 | 59 and 59 | 227 and 227 |
| Bytes in a quiet minute, to the relay and from it, without TLS | 0 and 0 | 21 and 9 | 330 and 295 | 2,493 and 2,297 | 9,909 and 9,161 |

The first answer came 63 to 105 ms after the start of the process, in 5 starts. Messages that wait for a slow
line come on top of this memory. The relay keeps at most 67,108,864 bytes of them.

With the service and 8 pages connected, the process got SIGTERM. Seconds count from there, once for each row:

| The host | Relay answers again | Service is back | First page | Last page |
| --- | --- | --- | --- | --- |
| Starts it at once | 0.1 | 1.3 | 1.3 | 4.1 |
| Starts it 30 seconds later | 30.1 | 36.2 | 36.3 | 44.3 |
| Starts it at the next request | 1.1 | 1.4 | 1.5 | 4.0 |

The waits have a random part, so another run gives other seconds. To measure again, from the root of the
repository after both `npm ci`. It takes about ten minutes:

```
npm --prefix dashboard run build && npm run build && node dist/tests/ar11-relay-measure.js
```

`--seconds 20` makes the quiet time shorter. The beats come every 20 seconds, so a shorter one misses them. `--away 120`
leaves the relay stopped for longer.

## Open points before a real host

- Whether its router sets exactly one `X-Forwarded-Proto` and drops the one of the client. To see it, ask for
  `http://<name>/` with the header `X-Forwarded-Proto: https`. The answer must be a 308.
- Whether the router passes `Host` and the WebSocket headers on unchanged, and what the host logs.
- Whether the process may open 4,500 files. The relay says at its start if not.
- Whether the host counts a WebSocket as use, how long it takes to start the process, and what the hours cost.
- Memory on Linux. The figures above are from another system.
- Mobile networks, a phone that changes between them, and Safari.

## The page on another host

```
node relay/dist/relay/src/prepare.js dashboard/dist <new folder>
```

This makes a folder for a host that serves files only. It needs the name and the rooms from the settings.
Some hosts read the headers from the file `_headers` in it. On others, set them by hand. The policy is also
in the page itself, but without the part that forbids frames. These are lost without the headers:

| Header | What happens without it |
| --- | --- |
| `Content-Security-Policy` with `frame-ancestors 'none'`, and `X-Frame-Options` | Another site can show the page in a frame and lead clicks into it |
| `X-Content-Type-Options` | A browser may guess the kind of a file |
| `Referrer-Policy` | Other sites can learn the address of the page |
| `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy` | Other sites can keep a hold on the page's window and load its files |
| `Strict-Transport-Security` | A later visit may begin over http |
| `Cache-Control` | An old page may stay in a cache, with the names of the rooms |

## Log

One line of JSON for each event: started, listening, room taken, room lost, stopped, failed, open files unknown. Refusals
are counted by kind and written at most once a minute. The log names no room, browser, address or
path.
