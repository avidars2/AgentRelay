# Heroku guide

This has what you press and type at Heroku, with an Eco dyno, for the [guide to put the relay on a host](../deploy.md).
It goes through the same steps in the same order. Each step begins with the link to what holds for every host, so read
that first.

What Heroku does is taken from its own pages, read on 26 December 2026. Each such statement has the mark **[not tried]**
and a number. The [list at the end](#what-nobody-has-tried) says for each number which page it comes from and what would
settle it.

`my-relay-app` is the app. The other made-up names are those of the general guide.

## In an emergency

If you are at the machine, do first what [recovery](../recovery.md) says to do there. These commands need the host's
command line program. If it is signed out, sign in with `heroku login`.

### Stop the relay

```
heroku ps:scale web=0 -a my-relay-app
```

This stops the process, and nothing wakes it until you [start it again](#start-the-relay-again). **[not tried]** 17 You
can also do it on the Resources tab of the app on the host's website. **[not tried]** R3

### Start the relay again

After a stop:

```
heroku ps:scale web=1:eco -a my-relay-app
```

After repeated exits, when you have corrected the setting:

```
heroku ps:restart -a my-relay-app
```

That this starts it before the wait is over is not written. **[not tried]** 15

### Look at the log

```
heroku ps -a my-relay-app
heroku logs -n 1500 -a my-relay-app
```

The first shows whether the dyno runs and how many Eco hours are left. **[not tried]** 1 In the log, "The relay did not
start." is followed by the reason.

### Look at the name and the certificate

```
heroku certs:auto -a my-relay-app
heroku domains -a my-relay-app
```

The first says what is missing for the certificate. The second shows the DNS target that the `CNAME` record has to have.
**[not tried]** 5

### Remove the app

Delete the `CNAME` record first and wait until it has expired, see [the order](../deploy.md#remove-everything). While a
name points to an app that is deleted, somebody else can make an app that answers under it, with a page of his own.
**[not tried]** 18 Deleting cannot be undone. **[not tried]** 18

```
heroku apps:destroy -a my-relay-app --confirm my-relay-app
```

## Whom you trust

[For every host](../deploy.md#whom-you-trust). The command line program is signed out with `heroku logout`.
**[not tried]** 21

## What you need

[For every host](../deploy.md#what-you-need), and:

- The host account, verified with a payment card, because a name of your own needs that. **[not tried]** 5
- Its Eco subscription: $5 a month for 1,000 dyno hours, which all Eco dynos of the account share. **[not tried]** 1
- The host's command line program, signed in on your computer only while you do these steps.
- About an hour of waiting for the certificate. **[not tried]** 5

## What Heroku offers

This goes with [the list for every host](../deploy.md#what-the-host-has-to-offer).

- The router passes `Host` on unchanged. **[not tried]** 6 It replaces an `X-Forwarded-Proto` of the client.
  **[not tried]** 7
- Memory: 512 MB, and a restart at 1 GB. **[not tried]** 20 On another system the relay used 66 to 99 MB, see the
  [measurements](../../../relay/README.md#measured).
- The router ends a connection after 55 seconds without data. The relay, the service and the page send something every
  20 seconds. **[not tried]** 13
- The router allows 200 requests at once for each of its machines. Whether an open WebSocket counts is not written. The
  practice needs a handful. **[not tried]** 19
- Eco allows no second web dyno. **[not tried]** 2 The relay needs that, because its rooms are in the memory of one
  process.
- The host restarts each dyno about once a day. It may start the new process before the old one has ended, which it
  allows 30 seconds for. **[not tried]** 14
- The host names 10,000 open files for Eco and does not say whether that is the soft or the hard limit.
  **[not tried]** 8
- After repeated exits the host waits longer before each new start: up to 20, 40, 60, 180 and then 320 minutes. An exit
  with code 0 counts too. **[not tried]** 15 After you have corrected a wrong setting, look at `heroku ps`. If the relay
  does not run, [start it again](#start-the-relay-again).

### The host's rules

The host's Acceptable Use and External-Facing Services Policy, last updated on 8 July 2025, forbids in clause 6.A.XXI to
operate an "open proxy" or "any other form of Internet proxy service that is capable of forwarding requests to any end
user or third-party-supplied Internet host". The relay passes sealed messages between one registered service and the
browsers of its own page. It opens no connection to any other host, and nobody can give it an address to forward to. The
policy does not mention relays or WebSockets. Whether the rule covers this relay is for the owner of the account to
decide.

The host's rules also forbid load and security tests without its written consent.

## 1. Build one revision

[For every host](../deploy.md#1-build-one-revision). There is nothing to do at Heroku.

## 2. Get the workspace id

[For every host](../deploy.md#2-get-the-workspace-id). There is nothing to do at Heroku.

## 3. Make the app, and check what it costs

[For every host](../deploy.md#3-make-the-app-and-check-what-it-costs).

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

[For every host](../deploy.md#4-give-it-the-settings). `PORT` comes from Heroku. **[not tried]** 4

```
heroku config:set AGENTRELAY_RELAY_NAME=relay.example.org -a my-relay-app
heroku config:set AGENTRELAY_RELAY_ROOMS=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA -a my-relay-app
heroku config:set AGENTRELAY_RELAY_PAGE=page -a my-relay-app
heroku config:set AGENTRELAY_RELAY_BEHIND_PROXY=yes -a my-relay-app
heroku config:set AGENTRELAY_RELAY_HOST=0.0.0.0 -a my-relay-app
```

`AGENTRELAY_RELAY_BEHIND_PROXY` is `yes`, because the host's router ends TLS. You can also type the settings into the
Settings tab of the app on the host's website. Once the app runs, each change restarts it. **[not tried]** 4

## 5. Make the folder for the host, and push it

[For every host](../deploy.md#5-make-the-folder-for-the-host-and-push-it). Do not push before the number of files is
right. After the commit, in the folder `../relay-host`:

```
heroku git:remote -a my-relay-app
heroku features:enable http-router-no-log-query
git push heroku main
```

The second line keeps queries out of the router's log, which holds the path of each request. The relay and the page use
no query, but a stranger may send one. **[not tried]** 9

The host deploys only what is pushed to its branch `main` or `master`. It reads `package.json`, installs Node 24 and the
library, and starts the line in the `Procfile`. **[not tried]** 3

The host takes the newest Node 24 at each push, which brings the security fixes. It gets them with a push and not
before. Its output during the push names the version that it installed. **[not tried]** 3 Write that version down with
the revision.

**Directly after the push** set the size and the number, and look at the result:

```
heroku ps:scale web=1:eco -a my-relay-app
heroku ps -a my-relay-app
```

It has to show one web dyno of the kind Eco, and the Eco hours that are left. **[not tried]** 1 If it shows Basic or any
other kind, [stop it](#stop-the-relay) and look at the Billing page before you go on.

## 6. The name and the certificate

[For every host](../deploy.md#6-the-name-and-the-certificate).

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

Then ask for the certificate and look at how far it is:

```
heroku certs:auto:enable -a my-relay-app
heroku certs:auto -a my-relay-app
```

The certificate usually takes 45 to 60 minutes, and a change of DNS from minutes to several days. The host renews the
certificate by itself. **[not tried]** 5

## 7. Check it before you add a phone

[For every host](../deploy.md#7-check-it-before-you-add-a-phone), with the numbers of the checks. `<default name>` is
the address that ends in `herokuapp.com`. It stays active. **[not tried]** 6 Checks 7 and 8 show what the router does
with `X-Forwarded-Proto`. **[not tried]** 7

| # | Do this | Expected |
| --- | --- | --- |
| 9 | `heroku ps -a my-relay-app` | Exactly one web dyno, up, of the kind Eco |
| 10 | `heroku logs -n 1500 -a my-relay-app` | As in the general guide. Look on the day of the push, because the host keeps few lines |
| 11 | Command B below | `0`. This says something only when 12 shows lines. Do both once more after a phone was connected. **[not tried]** 9 |
| 12 | Command C below | The paths that the general guide names, and no query but one that you or a stranger typed. **[not tried]** 9 |

Commands B and C:

```
heroku logs -n 1500 -a my-relay-app | grep -ciE 'x-agentrelay-claim|sec-websocket-protocol|agentrelay\.(room|channel|enrol)'
heroku logs -n 1500 -a my-relay-app | grep 'path='
```

When a failure says to stop the relay, use [this command](#stop-the-relay). When 8 gives 308, write it into row 7 of the
[list](#what-nobody-has-tried). When 10 speaks of 4500 files, see row 8.

## 8. Connect the practice workspace

[For every host](../deploy.md#8-connect-the-practice-workspace).

Before stage 2, leave the service connected for more than 30 minutes without opening the page, and do the test for
number 10 of the [list](#what-nobody-has-tried). Then restart the relay once with `heroku ps:restart -a my-relay-app`
and see that Settings comes back to "Connected.".

## 9. Add the first browser

[For every host](../deploy.md#9-add-the-first-browser). There is nothing to do at Heroku.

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

[For every host](../deploy.md#stop-it-for-good). The command is under [Stop the relay](#stop-the-relay).

Connections end with the process. That this takes 30 seconds at the latest is inferred from the host's general rule for
stops. No page says it for this command. **[not tried]** 17

These do **not** stop it:

- `heroku ps:stop` only restarts it. **[not tried]** 17
- `heroku ps:restart` starts it again at once. **[not tried]** 17
- `heroku maintenance:on` shows visitors another page. The process runs on and uses hours, and what happens to open
  WebSockets is not written anywhere. **[not tried]** 17
- "Turn off" in Settings ends the connection of the service. The relay sleeps later, and the next request wakes it.
  **[not tried]** 10

## Remove everything

[For every host](../deploy.md#remove-everything), in the order given there. The command for its step 4 is under
[Remove the app](#remove-the-app). Sign out at the end with `heroku logout`. **[not tried]** 21

The Eco subscription belongs to the account and stays. **[not tried]** 1 Your other Eco apps use it.

## Put another build on the host

[For every host](../deploy.md#put-another-build-on-the-host). After the commit, in the folder `../relay-host-next`:

```
git push heroku main
```

A push restarts the relay, and all connections break.

## What nobody has tried

"DC" stands for `https://devcenter.heroku.com/articles/`. Whoever settles a point writes the date and what was seen into
this table. The checks are those of step 7.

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
| 18 | A name that still points to a deleted app can be taken over by somebody else. A deleted app does not come back. That was not looked up | DC/custom-domains | Nothing to try. Keep the order |
| 19 | The router allows 200 requests at once for each of its machines. Whether a WebSocket counts is **not known** | DC/http-routing | Do not test it with load. Look for the code H11 in the log |
| 20 | 512 MB of memory, and a restart at 1 GB | DC/dyno-sizes, DC/limits | No code R15 in the log while a phone is connected |
| 21 | `heroku logout` signs the command line program out, and the running app is not touched. A sign-in lasts 30 days by default | The 30 days: DC/heroku-cli-commands. The sign-out was **not looked up** | `heroku logout`, then `heroku ps -a my-relay-app` has to ask for a sign-in, and check 1 still gives `ok` |

### For the recovery

These go with [recovery](../recovery.md). No part of it was done with a real phone and a real host. Where a number is
also in the list above, this row says what to look at for the recovery.

| # | Statement about the host | What settles it |
| --- | --- | --- |
| 1 | `heroku ps` shows the state and the Eco hours that are left | Run it |
| 5 | A deleted or changed DNS record counts after minutes to days. The certificate is renewed by itself | Delete the record when the app is taken down, and look from a phone on mobile data |
| 10 | Any request keeps the relay awake or wakes it | The log after a request to a relay that sleeps |
| 11 | The host starts a sleeping relay within a time that is **not known** | The times of `stopped`, `listening` and `roomTaken` in the log |
| 14 | The host restarts the relay about once a day, and after a push or a changed setting | The same lines after `heroku ps:restart` |
| 15 | After repeated exits it waits up to 320 minutes | Only seen when it happens |
| 16 | When the pool of hours is empty, the relay sleeps until the first of the month | Nobody should bring it about |
| 17 | `ps:scale web=0` ends all connections, and nothing wakes the relay. The 30 seconds for it are inferred | Run it with a phone connected, then look at the phone and at Settings |
| 18 | A name that still points to a deleted app can be taken over by somebody else | Nothing to try. Keep the order |
| R1 | While the relay starts, the router holds a request for up to 75 seconds. When the relay is stopped or out of hours, it answers 503 with a page of its own | Open the page after `ps:scale web=0`, and once after a sleep |
| R2 | The settings of the account can end other sign-ins and tokens. This was not looked up. It is only known that a sign-in of the command line lasts 30 days by default | Look for it in the account before stage 2, so that you know the place |
| R3 | The website of the host can stop the dyno on the Resources tab. This was not looked up | Look for it before stage 2 |
