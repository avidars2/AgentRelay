# AR11 · Guide: put the relay on a host

This takes you from nothing to a relay that answers under its own name, for the practice workspace first. The host is
Heroku with an Eco dyno, and the relay is an app of its own that also serves the page. You do every step on the host
yourself. No password, token or key belongs in a chat or in a file of a repository.

**Nobody has done this on the host yet.** What the host does is taken from its own pages, read on 26 December 2026. Each
such statement has the mark **[not tried]** and a number. The [list at the end](#what-nobody-has-tried) says for each
number which page it comes from and what would settle it. What has no mark was run on one computer, over loopback, or
follows from the code.

All names here are made up: `relay.example.org` is the relay's name, `my-relay-app` the app, `../relay-host` the folder
that is pushed. When something goes wrong later, see [recovery](recovery.md).

## Whom you trust

The app serves the page. Whoever can change the app or gets into the host account can change the page, read what you see
and act as you. The relay itself cannot read the messages that it passes on. More is in [ADR
0003](../adr/0003-remote-operator-access.md#what-a-taken-over-page-can-do).

**While the host's command line program is signed in on a computer, any program that runs as you there can push another
page.** An AI agent is such a program too. So sign the program out with `heroku logout` whenever you do not need it
**[not tried]** 21, or deploy from a user of the computer that only you use and where no agent runs. After a sign-out
the relay goes on running.

## What you need

- The host account, verified with a payment card, because a name of your own needs that. **[not tried]** 5
- Its Eco subscription: $5 a month for 1,000 dyno hours, which all Eco dynos of the account share. **[not tried]** 1
- A second factor on the host account and on the account at the provider of your domain. Set up both before you begin.
  Look up too where each account ends other sign-ins and tokens, because you need that place in a hurry after a
  [takeover](recovery.md#somebody-else-may-control-the-page).
- The host's command line program, signed in on your computer only while you do these steps.
- A name of its own under a domain of yours, for example `relay.example.org`. Nothing else may answer under it, now or
  later. Another page there could use a browser's key. Passkeys belong to this name, so a later change means adding
  every browser again.
- Node 24.19 or a later Node 24, and Git, on the machine that runs the practice workspace.
- About an hour of waiting for the certificate. **[not tried]** 5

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
4. The row "Workspace id" shows 43 characters. Copy them when step 4 below needs them, straight from the page into your
   own terminal or the host's settings page.

The id is no secret: the relay's page shows it to everybody. It gives nobody access. Still keep it out of chats and
issues, because there it ties the workspace to you.

Leave the practice workspace running.

## 3. Make the app, and check what it costs

**Before you make it,** look at the Billing page of the host account. It has to show the Eco subscription. Without it a
new app gets a Basic dyno, which is charged separately, about $0.01 an hour and at most $7 a month. The app has to
belong to you personally, because an app of a team cannot use Eco. **[not tried]** 1

```
heroku apps:create my-relay-app --stack heroku-24 --buildpack heroku/nodejs
```

For Europe add `--region eu`. The app gets a web address of its own from the host that ends in `herokuapp.com`. Note it
for the checks. Nothing runs yet: the first web dyno starts with the first push. **[not tried]** 2

Leave automatic deploys, review apps and pipelines off. They are off until you turn them on. **[not tried]** 2

## 4. Give it the settings

`PORT` comes from the host. **[not tried]** 4 The others are yours:

| Setting | What it is | Example |
| --- | --- | --- |
| `AGENTRELAY_RELAY_NAME` | The relay's name, in lower case, without `https://` | `relay.example.org` |
| `AGENTRELAY_RELAY_ROOMS` | The workspace id from step 2. Several have a comma and no space between them | `AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA` |
| `AGENTRELAY_RELAY_PAGE` | The folder of the page in what you push. Always `page` | `page` |
| `AGENTRELAY_RELAY_BEHIND_PROXY` | `yes`, because the host's router ends TLS. Without it the relay would serve the page over plain http | `yes` |
| `AGENTRELAY_RELAY_HOST` | The address to listen on. Without it only the dyno itself could reach the relay | `0.0.0.0` |

```
heroku config:set AGENTRELAY_RELAY_NAME=relay.example.org -a my-relay-app
heroku config:set AGENTRELAY_RELAY_ROOMS=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA -a my-relay-app
heroku config:set AGENTRELAY_RELAY_PAGE=page -a my-relay-app
heroku config:set AGENTRELAY_RELAY_BEHIND_PROXY=yes -a my-relay-app
heroku config:set AGENTRELAY_RELAY_HOST=0.0.0.0 -a my-relay-app
```

You can also type them into the Settings tab of the app on the host's website. None of them is a secret. Once the app
runs, each change restarts it. **[not tried]** 4

If a setting is missing, wrong or misspelt, the relay does not start. The log then names the setting and never its
value.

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
heroku git:remote -a my-relay-app
heroku features:enable http-router-no-log-query
git push heroku main
```

The third line keeps queries out of the router's log, which holds the path of each request. The relay and the page use
no query, but a stranger may send one. **[not tried]** 9

The host deploys only what is pushed to its branch `main` or `master`. It reads `package.json`, installs Node 24 and the
library, and starts the line in the `Procfile`. **[not tried]** 3

This was tested with Node 24.19.0. The host takes the newest Node 24 at each push, which brings the security fixes. Its
output during the push names the version that it installed. **[not tried]** 3 Write that version down with the revision.

**Directly after the push** set the size and the number, and look at the result:

```
heroku ps:scale web=1:eco -a my-relay-app
heroku ps -a my-relay-app
```

It has to show one web dyno of the kind Eco, and the Eco hours that are left. **[not tried]** 1 If it shows Basic or any
other kind, stop it with `heroku ps:scale web=0 -a my-relay-app` and look at the Billing page before you go on. Eco
allows no second web dyno. **[not tried]** 2 The relay needs that, because its rooms are in the memory of one process.

## 6. The name and the certificate

```
heroku domains:add relay.example.org -a my-relay-app
heroku domains -a my-relay-app
```

The second command shows the DNS target, a name that ends in `herokudns.com`. **[not tried]** 5 At the provider of your
domain make one record:

| Kind | Name | Target |
| --- | --- | --- |
| `CNAME` | `relay` | the DNS target, such as `made-up-name-123.herokudns.com` |

- Do not use the address that ends in `herokuapp.com` as the target. The certificate then fails. **[not tried]** 5
- Make no `AAAA` record for the name. If your domain has a `CAA` record, it must allow Let's Encrypt. **[not tried]** 5
- If your DNS provider offers to pass the traffic through its own servers, turn that off for this name. It would be a
  second proxy that can read and change the page. The relay may also get two values in the header, and it counts that as
  plain http.

Then ask for the certificate and look at how far it is:

```
heroku certs:auto:enable -a my-relay-app
heroku certs:auto -a my-relay-app
```

The certificate usually takes 45 to 60 minutes, and a change of DNS from minutes to several days. The host renews the
certificate by itself. **[not tried]** 5 Never click past a certificate warning of a browser.

## 7. Check it before you add a phone

Each check is one request or one look. **The attack run of this milestone is made against a relay on one computer, never
against the host.** The host's rules forbid load and security tests without its written consent, so send it no floods
and no scans. In the answers the names of headers may be in lower case. Put the address that you noted in step 3 in
place of `<default name>`.

| # | Do this | Expected |
| --- | --- | --- |
| 1 | `curl -i https://relay.example.org/health` | 200 and `ok` |
| 2 | `curl -sS -o /dev/null -D - https://relay.example.org/` | 200 and the headers [below](#the-headers-of-the-page) |
| 3 | Command A below | Three lines: `live`, `wss://relay.example.org`, and your workspace id |
| 4 | `curl -i https://<default name>/` | 421 and no page. This is the host's own name for the app, which stays active. **[not tried]** 6 |
| 5 | `curl -i https://<default name>/health` | 200 and `ok`. This path answers under every name, and only this one |
| 6 | `curl -i http://relay.example.org/` | 308 with `Location: https://relay.example.org/` |
| 7 | `curl -i -H "X-Forwarded-Proto: https" http://relay.example.org/` | 308, the same as in 6. **[not tried]** 7 |
| 8 | `curl -i -H "X-Forwarded-Proto: http" https://relay.example.org/` | 200. The router has replaced the header. **[not tried]** 7 |
| 9 | `heroku ps -a my-relay-app` | Exactly one web dyno, up, of the kind Eco |
| 10 | `heroku logs -n 1500 -a my-relay-app` | `{"event":"started"}` and `{"event":"listening"}`. Neither `openFilesUnknown` nor "The relay did not start". Look on the day of the push, because the host keeps few lines |
| 11 | Command B below | `0`. This says something only when 12 shows lines. Do both once more after a phone was connected. **[not tried]** 9 |
| 12 | Command C below | Paths such as `/`, `/health`, `/challenge` and `/assets/...`. No query but one that you or a stranger typed. **[not tried]** 9 |

Commands A, B and C:

```
curl -sS https://relay.example.org/ | grep agentrelay-
heroku logs -n 1500 -a my-relay-app | grep -ciE 'x-agentrelay-claim|sec-websocket-protocol|agentrelay\.(room|channel|enrol)'
heroku logs -n 1500 -a my-relay-app | grep 'path='
```

What a failure means:

- **7 gives 200:** stop the relay with `heroku ps:scale web=0 -a my-relay-app` and do not go on. A client on plain http
  could then claim to be on https, and whoever sits on the way could change the page.
- **8 gives 308:** the router adds its header to the one of the client. That is safe, because the relay counts two
  values as http. Write it into row 7 of the table at the end.
- **1 gives `ok`, and 2 gives 308:** the relay does not see `https` in the header. Stop here.
- **2 gives 421:** `AGENTRELAY_RELAY_NAME` is not the name in the address, or the router changes `Host`.
- **4 gives 200 with a page:** stop the relay. The page would be there under a second name.
- **10 says that the system must let the relay open at least 4500 files:** this host cannot run it with its default
  limits. The host names 10,000 for Eco and does not say whether that is the soft or the hard limit. **[not tried]** 8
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

Before stage 2, leave the service connected for more than 30 minutes without opening the page, and do the test for
number 10 below. Then restart the relay once with `heroku ps:restart -a my-relay-app` and see that Settings comes back
to "Connected.".

Only then add the phone. The owner's checklist for stage 2 follows. It goes from the enrolment over the view, an
approval and a freeze to the removal of the phone.

## What it costs in dyno hours

An Eco dyno sleeps when it has had no web traffic for 30 minutes. While it is awake it uses hours. **[not tried]** 10

Whether an open WebSocket counts as web traffic is not written anywhere. For the hours it hardly matters:

- If it counts, the relay is awake as long as the service at home is connected.
- If it does not, the host stops the relay after 30 minutes. The service notices at once and asks for a new connection
  after 1 to 1.5 seconds. That request wakes the relay, and the next 30 minutes begin. All connections break for some
  seconds each time. How long the start takes, and whether the relay is told to stop before the sleep, is not known.
  **[not tried]** 11 and 12

So the relay is awake nearly always while the service at home runs. Requests of strangers wake it too.
**[not tried]** 10

| | Hours in a month of 31 days |
| --- | --- |
| The pool of the account | 1,000 |
| One dyno that is always awake | 744 |
| Left for all other Eco apps of the account | 256 |
| Two dynos that are always awake | 1,488. The pool is empty after about 21 days |
| The relay when the service at home runs 10 hours a day | About 310, and up to half an hour more each day |

When the pool is empty, all Eco dynos of the account sleep until the first of the next month, so your other Eco apps are
down too. More hours cannot be bought. The host sends mails at 80 and 100 percent. The way out is a Basic dyno.
**[not tried]** 16

To use fewer hours, choose "Turn off" in Settings when you do not need remote access, or stop the service at home. The
relay then sleeps after 30 minutes. **[not tried]** 10

## Stop it for good

```
heroku ps:scale web=0 -a my-relay-app
```

This stops the process, and nothing wakes it until you run `heroku ps:scale web=1:eco -a my-relay-app`. Connections end
with the process. That this takes 30 seconds at the latest is inferred from the host's general rule for stops. No page
says it for this command. **[not tried]** 17

These do **not** stop it:

- `heroku ps:stop` only restarts it. **[not tried]** 17
- `heroku ps:restart` starts it again at once. **[not tried]** 17
- `heroku maintenance:on` shows visitors another page. The process runs on and uses hours, and what happens to open
  WebSockets is not written anywhere. **[not tried]** 17
- "Turn off" in Settings ends the connection of the service. The relay sleeps later, and the next request wakes it.
  **[not tried]** 10

## Remove everything

Keep this order, so that the name never points to an app that is gone.

1. At the machine choose "Turn off" in Settings, remote access. To remove the practice workspace too, stop it with
   Ctrl+C and run `node dist/try/main.js remove`. If you chose a folder of your own, add `--folder PATH`.
2. Delete the `CNAME` record at the provider of your domain. **Do this before you delete the app.**
3. Wait until the record has expired everywhere. Name servers keep a record for its lifetime (TTL), which your provider
   shows, so wait at least that long after the deletion. Then `dig +short CNAME relay.example.org` has to show nothing.
   While a name points to an app that is deleted, somebody else can make an app that answers under it, with a page of
   his own. **[not tried]** 18
4. Delete the app. This cannot be undone. **[not tried]** 18

   ```
   heroku apps:destroy -a my-relay-app --confirm my-relay-app
   ```

5. On the phone delete the passkey for `relay.example.org`, the website data, the bookmark and the icon on the home
   screen. On the computer delete the folders `relay-host` and `agentrelay-stage2`, and sign out with `heroku logout`.

The Eco subscription belongs to the account and stays. **[not tried]** 1 Your other Eco apps use it.

## Put another build on the host

The same steps bring a newer build or an earlier one. The service at home has to change to the same revision.

1. Do step 1 with the other revision in a new clone.
2. In that clone: `node relay/assemble.mjs dashboard/dist ../relay-host-next`. The script takes only a new folder.
3. Take over the history and push:

   ```
   mv ../relay-host/.git ../relay-host-next/.git
   cd ../relay-host-next
   git add -A
   git ls-files | wc -l
   ```

   Compare the number with that of the script, as in step 5. When it is right:

   ```
   git commit -m "Relay from <revision>"
   git push heroku main
   ```

4. Do the checks of step 7 again.

A push restarts the relay, and all connections break. The host also restarts each dyno about once a day. It may start
the new process before the old one has ended, which it allows 30 seconds for. **[not tried]** 14 The relay ends at once
when it is told to, so two should hardly ever run together. If they do, the service and a browser can reach different
ones. The browser is refused then, and both try again by themselves.

## Limits of this host

- Memory: 512 MB, and a restart at 1 GB. **[not tried]** 20 On another system the relay used 66 to 99 MB, see the
  [measurements](../../relay/README.md#measured).
- The router ends a connection after 55 seconds without data. The relay, the service and the page send something every
  20 seconds. **[not tried]** 13
- The router allows 200 requests at once for each of its machines. Whether an open WebSocket counts is not written. The
  practice needs a handful. **[not tried]** 19
- After repeated exits the host waits longer before each new start: up to 20, 40, 60, 180 and then 320 minutes. An exit
  with code 0 counts too. **[not tried]** 15 After you have corrected a wrong setting, look at `heroku ps`. If the relay
  does not run, use `heroku ps:restart -a my-relay-app`. That this starts it before the wait is over is not written.
  **[not tried]** 15

## The host's rule about proxy services

The host's Acceptable Use and External-Facing Services Policy, last updated on 8 July 2025, forbids in clause 6.A.XXI to
operate an "open proxy" or "any other form of Internet proxy service that is capable of forwarding requests to any end
user or third-party-supplied Internet host". The relay passes sealed messages between one registered service and the
browsers of its own page. It opens no connection to any other host, and nobody can give it an address to forward to. The
policy does not mention relays or WebSockets. Whether the rule covers this relay is for the owner of the account to
decide.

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
Node with a push and not before. **[not tried]** 3

## What nobody has tried

"DC" stands for `https://devcenter.heroku.com/articles/`. Whoever settles a point writes the date and what was seen into
this table.

| # | Statement about the host | From | What settles it |
| --- | --- | --- | --- |
| 1 | A new app gets an Eco dyno when the account has the subscription, and else a paid Basic one. Only personal apps can use Eco. $5 for 1,000 hours. `heroku ps` shows the kind and the hours left. The subscription stays when an app is deleted | DC/eco-dyno-hours, DC/getting-started-with-nodejs | `heroku ps` directly after the first push, and the Billing page |
| 2 | One web dyno starts with the first push and not before. Eco allows no second one. Automatic deploys and review apps are off | DC/procfile, DC/dyno-scaling-and-process-limits, DC/github-integration | `heroku ps` before and after the push. The Deploy tab of the app |
| 3 | The host finds `package.json` and `Procfile`, installs the newest Node 24 and `ws`, names the version and builds nothing. Only `main` or `master` deploys | DC/nodejs-classic-buildpack-builds, DC/nodejs-support, DC/git. That the output names the version of Node was not looked up | The output of the push |
| 4 | It gives `PORT` and the settings to the process, and restarts it after a change | DC/config-vars | The relay listens. The log after a `config:set` |
| 5 | A verified account can add a name, and gets a DNS target that ends in `herokudns.com`. The certificate comes in 45 to 60 minutes and is renewed by itself. A target at `herokuapp.com`, an `AAAA` or a wrong `CAA` record breaks it | DC/custom-domains, DC/automated-certificate-management | `heroku certs:auto`, and check 1. The renewal shows only after about two months |
| 6 | The router passes `Host` on unchanged. The default name always stays active | DC/custom-domains | Checks 2 and 4 |
| 7 | The router replaces an `X-Forwarded-Proto` of the client. A help page of the host says so, and its page on routing does not | https://help.heroku.com/J2R1S4T8/can-heroku-force-an-application-to-use-ssl-tls, DC/http-routing | Checks 7 and 8 |
| 8 | A dyno may open 10,000 files. Whether that is the soft or the hard limit is not said. The relay needs 4,500, and Node raises the soft limit to the hard one | https://help.heroku.com/WEJQH08E/is-is-possible-to-increase-the-file-descriptor-ulimit-limit | Check 10 for what the relay needs. `ulimit -Sn` and `ulimit -Hn` in a shell on a dyno for both numbers. That shell is a further dyno and uses hours |
| 9 | The router logs method, path with query, name, the visitor's address and times, and no other header of the request. The query can be left out | DC/http-routing | Checks 11 and 12, also after a phone was connected |
| 10 | The dyno sleeps after 30 minutes without web traffic. Whether an open WebSocket or its frames count is **not known** | DC/eco-dyno-hours | Leave only the service connected for more than 30 minutes, without any new request. Then look at `heroku ps` and at the log for `stopped`, `started` and `roomTaken` |
| 11 | How long waking takes is **not known**. The host says "a short delay". The service gives a first try 5 seconds and then waits longer | DC/eco-dyno-hours | The times between `stopped`, `listening` and `roomTaken` in the log |
| 12 | Whether a dyno that goes to sleep gets SIGTERM first is **not known** | DC/dyno-shutdown-behavior describes stops in general | Whether the log has the relay's line `stopped` before the sleep |
| 13 | The router ends a connection after 55 seconds without data, and data in both directions prevents it | DC/http-routing, DC/websockets | The service stays connected for more than an hour, or breaks only when the relay restarts |
| 14 | Each dyno restarts about once a day. Two processes can overlap for up to 30 seconds. One page of the host says so, and another says that the old one stops first | DC/dyno-restarts, DC/dyno-shutdown-behavior, DC/preboot | `heroku ps:restart`, then the times of `stopped` and the next `started` in the log |
| 15 | After repeated exits the waits grow up to 320 minutes, and exit code 0 counts. Whether `ps:restart` ends a wait is **not known** | DC/dyno-restarts | Only seen when it happens. Do not bring it about on purpose |
| 16 | Awake dynos use the shared pool. When it is empty all of them sleep until the first of the month, and visitors get 503 with the code H82 | DC/eco-dyno-hours, DC/error-codes | The hours in `heroku ps` on two days in a row. Nobody should empty the pool as a test |
| 17 | `ps:scale web=0` stops for good. That connections end within 30 seconds is inferred from the rule for stops in general. `ps:stop` only restarts, and in maintenance mode the process runs on. What maintenance does to open WebSockets is **not known** | DC/dyno-shutdown-behavior, DC/maintenance-mode | Run the first, then `heroku ps` and check 1 |
| 18 | A name that still points to a deleted app can be taken over by somebody else. A deleted app does not come back. That was not looked up | DC/custom-domains | Nothing to try. Keep the order above |
| 19 | The router allows 200 requests at once for each of its machines. Whether a WebSocket counts is **not known** | DC/http-routing | Do not test it with load. Look for the code H11 in the log |
| 20 | 512 MB of memory, and a restart at 1 GB | DC/dyno-sizes, DC/limits | No code R15 in the log while a phone is connected |
| 21 | `heroku logout` signs the command line program out, and the running app is not touched. A sign-in lasts 30 days by default | The 30 days: DC/heroku-cli-commands. The sign-out was **not looked up** | `heroku logout`, then `heroku ps -a my-relay-app` has to ask for a sign-in, and check 1 still gives `ok` |
