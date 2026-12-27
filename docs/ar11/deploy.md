# AR11 · Guide: put the relay on a host

This takes you from nothing to a relay that answers under its own name, for the practice workspace first. The relay is
an app of its own that also serves the page. You do every step on the host yourself. No password, token or key belongs
in a chat or in a file of a repository.

This page holds for every host. What you press or type at the host is in a guide of its own, step by step in the same
order. With a host that has no guide yet, you have to find that out yourself, and
[what the host has to offer](#what-the-host-has-to-offer) says what to look for.

**Nobody has done this on a host yet.** What this page says was run on one computer, over loopback, or follows from the
code. Each guide for a host marks and lists what nobody has tried there.

All names here are made up: `relay.example.org` is the relay's name, `../relay-host` the folder that goes to the host.
When something goes wrong later, see [recovery](recovery.md).

## Guides for a host

- [Heroku guide](hosts/heroku.md)

[How to write another one](hosts/README.md).

## Whom you trust

The app serves the page. Whoever can change the app or gets into the host account can change the page, read what you see
and act as you. The relay itself cannot read the messages that it passes on. More is in
[ADR 0003](../adr/0003-remote-operator-access.md#what-a-taken-over-page-can-do).

**While you are signed in to the host on a computer, for example with its command line program, any program that runs as
you there can push another page.** An AI agent is such a program too. So sign out whenever you do not need it, or deploy
from a user of the computer that only you use and where no agent runs. After a sign-out the relay goes on running.

## What you need

- An account at a host that meets the [list below](#what-the-host-has-to-offer).
- A second factor on the host account and on the account at the provider of your domain. Set up both before you begin.
  Look up too where each account ends other sign-ins and tokens, because you need that place in a hurry after a
  [takeover](recovery.md#somebody-else-may-control-the-page).
- A name of its own under a domain of yours, for example `relay.example.org`. Nothing else may answer under it, now or
  later. Another page there could use a browser's key. Passkeys belong to this name, so a later change means adding
  every browser again.
- Node 24.19 or a later Node 24, and Git, on the machine that runs the practice workspace.

## What the host has to offer

Look up each line at your host before you begin, and test it where a [check](#7-check-it-before-you-add-a-phone) is
named.

| The host | Why |
| --- | --- |
| Runs a Node 24 program, installs its one library, and gives it settings and a `PORT` from the environment | The relay takes everything from the environment |
| Lets the relay answer under a name of your own, over https with a certificate for that name | Browsers and the service at home accept nothing else |
| Passes `Host` on unchanged | The relay shows its page under its own name only. Checks 2 and 4 |
| Sets `X-Forwarded-Proto` itself on every request, with one value, and does not pass on what a client has sent | Else a client on plain http could claim to be on https. Two values count as http. Checks 6 to 8 |
| Passes WebSockets on, and does not end a connection that has data every 20 seconds in both directions | The relay, the service and the page send something every 20 seconds |
| Runs exactly one process, without automatic scaling | The rooms are in the memory of one process. Check 9 |
| Does not let two processes overlap at a deploy or a restart, or only for a short time | The service and a browser can reach different ones. The browser is refused then, and both try again by themselves |
| Lets the process open at least 4,500 files, as the hard limit | With fewer the relay does not start. Check 10 |
| Does not log the headers `x-agentrelay-claim` and `Sec-WebSocket-Protocol` | They hold what the service and a browser show to get in. Checks 11 and 12 |
| Stops the process with SIGTERM | The relay then ends at once, with exit code 0 |

Find out too:

- what it costs, and whether the relay sleeps when nobody asks for it
- how often the host restarts the process, and what it does after repeated exits
- what its log keeps of each request, and for how long
- how you stop the relay so that nothing wakes it, because in an [emergency](recovery.md) you need that first
- whether its rules allow a relay, and what they say about proxy services and about load and security tests

## 1. Build one revision

Take a fresh clone, so that nothing from earlier work gets in. The page on the relay and the service at home have to
come from the same revision, so the practice workspace runs from this clone too. Put the full commit id in place of
`<revision>`.

```
git clone https://github.com/avidars2/AgentRelay.git agentrelay-stage2
cd agentrelay-stage2
git checkout --detach <revision>
npm ci
npm --prefix dashboard ci
npm --prefix dashboard run build
npm run build
```

## 2. Get the workspace id

The relay does not start without the id of a workspace, and Settings shows the id only while remote access is on. So the
service at home comes first. In the clone, in a terminal of your own:

```
node dist/try/main.js own-relay
```

This starts the practice workspace and no relay. The terminal shows the folder, the sign-in link, and then:

```
No relay runs here. In its settings for remote access, type the addresses of the page
and the relay that you run somewhere else. They start with https:// and wss://.
Neither localhost nor a number such as 127.0.0.1 is taken. Your phone needs a name
that leads to what you run there.

Type "link" for a new sign-in link. Stop with Ctrl+C.
```

The commands of all later steps go into a second terminal.

- If you have used this practice folder for a try on this computer alone, the terminal may say "The stored addresses
  cannot be used in this mode, so remote access stays closed." Then choose "Change addresses" in Settings. Or take
  another folder with `--folder PATH`, here and at each later start.
- From now on always start this folder with the word `own-relay`. Without it the command refuses: "This practice was set
  up with a relay somewhere else. Start it with the word own-relay." Nothing is started then.
- `relay off` does not stop your relay. The terminal answers: "The relay is not a part of this program. Stop and start
  it where it runs. To end access here, use the settings for remote access."
- Do not type these addresses into a practice that was started without the word. It would use your relay at once. It
  says so one time: "Remote access uses the relay at “relay.example.org” now. "relay off" does not end that."

In the page:

1. Open the sign-in link that the terminal shows, and go to Settings, remote access.
2. Choose "Set up". The address of the page is `https://relay.example.org`, that of the relay `wss://relay.example.org`,
   and the relay is run "Alone".
3. Choose "Turn on". It now says "On, but the relay cannot be reached at the moment." There is no relay yet.
4. The row "Workspace id" shows 43 characters. Copy them when [step 4](#4-give-it-the-settings) needs them, straight
   from the page into your own terminal or the host's settings page.

The id is no secret: the relay's page shows it to everybody. It gives nobody access. Still keep it out of chats and
issues, because there it ties the workspace to you.

Leave the practice workspace running.

## 3. Make the app, and check what it costs

Make an app that belongs to you, and look at the costs before and after. Leave automatic deploys and test copies of the
app off. If the host gives the app a web address of its own, note it for the checks.

At the host: [Heroku](hosts/heroku.md#3-make-the-app-and-check-what-it-costs).

## 4. Give it the settings

The host has to give `PORT`, the port to listen on. The others are yours:

| Setting | What it is | Example |
| --- | --- | --- |
| `AGENTRELAY_RELAY_NAME` | The relay's name, in lower case, without `https://` | `relay.example.org` |
| `AGENTRELAY_RELAY_ROOMS` | The workspace id from step 2. Several have a comma and no space between them | `AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA` |
| `AGENTRELAY_RELAY_PAGE` | The folder of the page in what you push. Always `page` | `page` |
| `AGENTRELAY_RELAY_BEHIND_PROXY` | `yes`, when the host's router ends TLS. Without it the relay would serve the page over plain http | `yes` |
| `AGENTRELAY_RELAY_HOST` | The address to listen on. Without it only the machine that the relay runs on could reach it | `0.0.0.0` |

None of them is a secret. If a setting is missing, wrong or misspelt, the relay does not start. The log then names the
setting and never its value.

At the host: [Heroku](hosts/heroku.md#4-give-it-the-settings).

## 5. Make the folder for the host, and push it

In the clone:

```
node relay/assemble.mjs dashboard/dist ../relay-host
```

It answers "Made from revision", the full commit id and the number of files. The id has to be the one of step 1. The
script refuses a clone when Git reports changes or new files in `relay/` or `dashboard/`, and when a file in one of
their `src` folders is in no commit, also one that a Git rule ignores.

The script does not notice everything:

- It cannot see from which revision the page or the installed packages come. That is why step 1 takes a fresh clone and
  installs and builds everything there.
- It does not see a change in a file that somebody has marked in Git as `assume-unchanged` or `skip-worktree`.
- It finds the files of the page by their names in `index.html`, in scripts and in style sheets. A name that a script
  puts together only while it runs, or one with an ending that the script does not know, is left out without a word.

The new folder holds the built relay (`dist`), the built page (`page`), a `package.json` with Node 24 and one library,
its lock file and a `Procfile` with one line for one web process. The host installs that library and builds nothing. The
folder holds none of your settings. [Why it is done this way](#why-a-folder-of-its-own) is below.

You can try the folder on your computer first, with made-up settings:

```
cd ../relay-host
npm ci --omit=dev --ignore-scripts
AGENTRELAY_RELAY_NAME=relay.example.org AGENTRELAY_RELAY_ROOMS=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA AGENTRELAY_RELAY_PAGE=page AGENTRELAY_RELAY_BEHIND_PROXY=yes PORT=4335 node dist/relay/src/main.js
```

It writes `{"event":"started"}` and `{"event":"listening"}`, and `curl -i http://127.0.0.1:4335/health` in another
terminal answers `ok`. Stop it with Ctrl+C.

The start command is `node dist/relay/src/main.js`, in the folder itself. The `Procfile` is for hosts that read one.
Before the start, `npm ci --omit=dev --ignore-scripts` installs the library.

Then put it into a repository of its own, and **look at the list before the commit**:

```
git init -b main
git add .
git ls-files | wc -l
git ls-files
```

The first number has to be the one that the script gave, 25 when this was written. In the list there have to be
`.gitignore`, `Procfile`, `package.json`, `package-lock.json`, `dist/relay/src/main.js`,
`dist/dashboard/src/live/contracts/channel.js`, `page/index.html` and the files in `page/assets/`. Nothing else belongs
at the top. If something is missing, a Git rule for all your repositories has left it out. `git check-ignore -v <file>`
names the rule. Do not push before the number is right.

The message of the commit keeps the revision:

```
git commit -m "Relay from <revision>"
```

Then bring the folder to the host. This was tested with Node 24.19.0. Write down the version that the host installs,
together with the revision. Directly afterwards look whether exactly one process runs, and what it costs.

At the host: [Heroku](hosts/heroku.md#5-make-the-folder-for-the-host-and-push-it).

## 6. The name and the certificate

Tell the host the name, make the DNS record that it asks for, and wait for the certificate.

If your DNS provider offers to pass the traffic through its own servers, turn that off for this name. It would be a
second proxy that can read and change the page. The relay may also get two values in the header, and it counts that as
plain http.

Never click past a certificate warning of a browser.

At the host: [Heroku](hosts/heroku.md#6-the-name-and-the-certificate).

## 7. Check it before you add a phone

Each check is one request or one look. **The attack run of this milestone is made against a relay on one computer, never
against the host.** The rules of a host can forbid load and security tests, so send it no floods and no scans. In the
answers the names of headers may be in lower case. `<default name>` is the address that the host gave the app in step 3.
If there is none, leave out 4 and 5.

| # | Do this | Expected |
| --- | --- | --- |
| 1 | `curl -i https://relay.example.org/health` | 200 and `ok` |
| 2 | `curl -sS -o /dev/null -D - https://relay.example.org/` | 200 and the headers [below](#the-headers-of-the-page) |
| 3 | Command A below | Three lines: `live`, `wss://relay.example.org`, and your workspace id |
| 4 | `curl -i https://<default name>/` | 421 and no page |
| 5 | `curl -i https://<default name>/health` | 200 and `ok`. This path answers under every name, and only this one |
| 6 | `curl -i http://relay.example.org/` | 308 with `Location: https://relay.example.org/` |
| 7 | `curl -i -H "X-Forwarded-Proto: https" http://relay.example.org/` | 308, the same as in 6 |
| 8 | `curl -i -H "X-Forwarded-Proto: http" https://relay.example.org/` | 200. The router has replaced the header |
| 9 | Look at what runs at the host | Exactly one process, of the kind that you chose |
| 10 | Look at the log on the day of the deployment | `{"event":"started"}` and `{"event":"listening"}`. Neither `openFilesUnknown` nor "The relay did not start" |
| 11 | Search the log for the words in B below | None. This says something only when 12 shows lines. Do both once more after a phone was connected |
| 12 | Look at the requests in the log, if the host writes them | Paths such as `/`, `/health`, `/challenge` and `/assets/...`. No query but one that you or a stranger typed |

Command A:

```
curl -sS https://relay.example.org/ | grep agentrelay-
```

B, as a pattern for `grep -ciE`:

```
x-agentrelay-claim|sec-websocket-protocol|agentrelay\.(room|channel|enrol)
```

At the host, for 9 to 12: [Heroku](hosts/heroku.md#7-check-it-before-you-add-a-phone).

What a failure means:

- **7 gives 200:** stop the relay and do not go on. A client on plain http could then claim to be on https, and whoever
  sits on the way could change the page.
- **8 gives 308:** the router adds its header to the one of the client. That is safe, because the relay counts two
  values as http. Write it into the list of the guide for your host.
- **1 gives `ok`, and 2 gives 308:** the relay does not see `https` in the header. Stop here.
- **2 gives 421:** `AGENTRELAY_RELAY_NAME` is not the name in the address, or the router changes `Host`.
- **4 gives 200 with a page:** stop the relay. The page would be there under a second name.
- **10 says that the system must let the relay open at least 4500 files:** this host cannot run it with its default
  limits.
- **10 shows `openFilesUnknown`:** the relay runs, but the system did not tell the number. The check is then not passed.
  Say so before a phone is added.

A `HEAD` request, such as `curl -I` sends, gets 405. That is right.

### The headers of the page

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | Begins with `default-src 'none'`, has `connect-src wss://relay.example.org` and ends with `frame-ancestors 'none'` |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy` | `same-origin` |
| `Strict-Transport-Security` | `max-age=31536000` |
| `Cache-Control` | `no-store` |

After one visit a browser uses https for this name for a year.

## 8. Connect the practice workspace

It still runs from step 2 with both addresses in Settings, and it asks for the relay again by itself, every minute to
minute and a half. Once it gets through, Settings, remote access says "On. The remote browsers that you added can get
in." The row "Relay" says "Connected.", and the relay's log has a line `{"event":"roomTaken"}`.

| Settings says | What to do |
| --- | --- |
| "The relay cannot be reached. The service tries again by itself." | Check 1 of step 7. Then compare both addresses in Settings with the name |
| "The relay does not know this computer yet. ..." | `AGENTRELAY_RELAY_ROOMS` does not have this id. Copy it again and set it. The service asks once a minute |
| "Another copy of this service has the place at the relay. ..." | The same workspace runs a second time. Stop one. Then turn access off and on in the other |

"Change addresses" removes every remote browser and ends access. Before a phone is added that costs nothing. Open access
again with "Let back in" and "Nobody yet".

Before stage 2, restart the relay once at the host and see that Settings comes back to "Connected.". If your host stops
a program that nobody asks for, first leave the service connected for longer than that takes, without opening the page,
and look at the log.

At the host: [Heroku](hosts/heroku.md#8-connect-the-practice-workspace).

## 9. Add the first browser

Only now add the phone:

1. At the machine go to Settings, remote access, and choose "Add a browser". It shows a code and a link. The link works
   once, so let nobody else see it.
2. Scan the code with the phone, or open the link in the browser that you want to add, and follow the page there.
3. At the machine compare the groups that both show. If the phone shows others, cancel. Then somebody else's browser may
   have used the link.
4. Type the last two groups from the phone, give the browser a name, and choose "Add".

The owner's checklist for stage 2 follows. It goes from the enrolment over the view, an approval and a freeze to the
removal of the phone.

## Stop it for good

Use the way of your host that stops the process so that no request wakes it. A restart does not do that, and a page for
maintenance may not either. "Turn off" in Settings ends the connection of the service, and the relay goes on.

At the host: [Heroku](hosts/heroku.md#stop-it-for-good).

## Remove everything

Keep this order, so that the name never points to an app that is gone.

1. At the machine choose "Turn off" in Settings, remote access. To remove the practice workspace too, stop it with
   Ctrl+C and run `node dist/try/main.js remove`. If you chose a folder of your own, add `--folder PATH`.
2. Delete the DNS record at the provider of your domain. **Do this before you delete the app.**
3. Wait until the record has expired everywhere. Name servers keep a record for its lifetime (TTL), which your provider
   shows, so wait at least that long after the deletion. Then `dig +short CNAME relay.example.org` has to show nothing,
   if it was a `CNAME` record. While a name points to an app that is deleted, somebody else may be able to make an app
   that answers under it, with a page of his own.
4. Delete the app. This cannot be undone. At the host: [Heroku](hosts/heroku.md#remove-everything).
5. On the phone delete the passkey for `relay.example.org`, the website data, the bookmark and the icon on the home
   screen. On the computer delete the folders `relay-host` and `agentrelay-stage2`, and sign out of the host.

## Put another build on the host

The same steps bring a newer build or an earlier one. The service at home has to change to the same revision.

1. Do step 1 with the other revision in a new clone.
2. In that clone: `node relay/assemble.mjs dashboard/dist ../relay-host-next`. The script takes only a new folder.
3. Take over the history:

   ```
   mv ../relay-host/.git ../relay-host-next/.git
   cd ../relay-host-next
   git add -A
   git ls-files | wc -l
   ```

   Compare the number with that of the script, as in step 5. When it is right:

   ```
   git commit -m "Relay from <revision>"
   ```

   Then bring it to the host as in step 5.

4. Do the checks of step 7 again.

A new build restarts the relay, and all connections break. The relay ends at once when it is told to, so two should
hardly ever run together. If they do, the service and a browser can reach different ones. The browser is refused then,
and both try again by themselves.

At the host: [Heroku](hosts/heroku.md#put-another-build-on-the-host).

## Why a folder of its own

Two ways were compared.

| | A `Procfile` and a build hook in the root of the repository | A folder made by a script |
| --- | --- | --- |
| Who builds | The host, with the development packages of the root and of the dashboard | Your computer, at a revision that you chose |
| What is installed on the host | All packages for the build. After it those of the local service stay, which the relay does not use | One library |
| What changes in the repository | The root `package.json` gets a script for the host, beside `build` and `start` of the local service | One script in `relay/` that no program uses |
| What is pushed | The whole repository with its history | About 25 files |

The second way is built, because less code from others runs on the host that serves the page, and the shipped package
stays as it is. Its cost is that you build at home and push a second small repository. The script refuses a page that
the relay would refuse or that is not whole, and copies only the files that the page names. The host gets the fixes for
Node with a new build and not before.
