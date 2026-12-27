# AR11 · Recovery: when something is wrong with remote access

This is for the relay of the [deploy guide](deploy.md), an app of its own that also serves the page. The names are made
up, as there. "Settings" means Settings, remote access, on the page at the machine.

**Access comes back only at the machine.** After "Revoke all", after five wrong passwords and after a removal somebody
has to be there. Until one-time keys are built, there is no way back from afar. The buttons at the machine do not go
through the relay, so they work also when the relay is down or in other hands.

A statement about the host that nobody has tried has the mark **[not tried]** and the number of the
[list](deploy.md#what-nobody-has-tried) in the deploy guide. Those with an R are only in the list
[below](#what-nobody-has-tried).

| What happened | Do this first |
| --- | --- |
| [The phone is lost, or somebody else may have its passkey](#the-phone-is-lost) | At the machine: "Remove" beside this browser |
| [Somebody else may control the host account, the app or the domain](#somebody-else-may-control-the-page) | At the machine: "Revoke all", then "Freeze all" |
| [The relay is down, asleep or restarting](#the-relay-does-not-answer) | Wait two minutes |
| [The name or the certificate is wrong](#the-name-or-the-certificate-is-wrong) | Do not click past the warning |
| [The workspace id got out](#the-workspace-id-got-out) | Nothing |
| ["Revoke all" was pressed](#revoke-all-was-pressed) | At the machine: "Let back in" |

## The phone is lost

**What you see.** Perhaps nothing. Settings shows when each browser was last connected and last used, and History shows
what was done.

**At the machine**

1. In Settings, find the browser under "Remote browsers" and choose "Remove". What it has open ends at once. Do not only
   rename it.
2. Read the answer. "Removed." means that it is done. If it says that the removal was not saved, restart the service and
   remove the browser again.
3. If somebody may have used it, press "Freeze all" at the top of the page. Then look at History, the open tasks, the
   approvals and the messages before you resume.
4. If that browser used the password, choose "Change the password".

A passkey that was synchronised to another device opens nothing by itself. The service also asks for the key that only
the enrolled browser keeps, and the removal makes both worthless. Still delete the passkey for the relay's name where
you keep your passkeys.

**When you are not at the machine.** Another remote browser that is signed in can press "Revoke all". That needs no
proof and ends access for every browser. Without one, stop the relay from any computer that is signed in to the host, or
on the Resources tab of the app on the host's website. **[not tried]** R3 The command is:

```
heroku ps:scale web=0 -a my-relay-app
```

No remote browser reaches the workspace then. **[not tried]** 17 It removes nobody, so remove the browser at the machine
before you start the relay again. The agents go on working.

**At the host and at the provider of your domain.** The phone may be signed in to one of these accounts. It may also be
the second factor for one, or receive the mails and messages that reset its password. Whoever has the phone could then
change the page. If any of that is so, do this at once from another computer:

1. Change the password of both accounts, and of the mailbox that they send to.
2. End all other sign-ins and tokens there. **[not tried]** R2
3. Take the lost phone out as a second factor and set up another one. If the phone was your only one, use the recovery
   codes of the account.
4. Look for a push, a setting or a DNS record that is not yours. If you find one, or cannot get into an account, go on
   with [the next part](#somebody-else-may-control-the-page).

If the phone had nothing to do with these accounts, there is nothing to do at the host.

**What cannot be undone.** What was read stays known. With the unlocked phone and without a proof somebody can write
messages, make tasks, send them to builders of tier A or B, cancel and close. With a proof, or in the minutes after one,
he can do [more](../adr/0004-remote-browser-moves.md#what-each-action-needs). Closed tasks and work that agents have
done or pushed stay as they are.

## Somebody else may control the page

This is about the host account, the app, the domain and whatever can push to the app. Whoever controls one of them can
serve another page under your name. That page can read the view, act as the operator, take the password when you type
it, use a touch of the passkey for something else and add a browser of its own. It can also show "Revoke all" as done
when it was not. So do not use the phone for any of these steps.

**What you see.** Perhaps nothing. Signs are a push, a setting or a sign-in at the host that is not yours, actions in
History that you did not do, or a browser in Settings that you did not add.

**At the machine, first**

1. "Revoke all" in Settings. It ends access for every browser at once. If the answer says that this is not saved, press
   it again, and leave the service running until it is saved.
2. "Freeze all" at the top of the page. No new work starts and no message is handed over. Work in flight goes on, so
   stop such a chat in its own client.
3. Leave access closed. Do not use "Let back in" for any browser, because one of them can have a key of the other side.
4. Look at History, the tasks, the approvals and the messages. Take back what you did not do.

**Then at the host**

1. Get the account back: a new password, a second factor, and an end to all other sign-ins and tokens. Do this in the
   settings of the account. **[not tried]** R2 Do the same for the provider of your domain.
2. Delete the `CNAME` record of the relay's name, before the app. It can take from minutes to days until nobody is led
   there any more. **[not tried]** 5
3. Stop the app at once, if you can reach it: `heroku ps:scale web=0 -a my-relay-app`. **[not tried]** 17 Delete it only
   when the record has expired, as in [the deploy guide](deploy.md#remove-everything). While the name points to a
   deleted app, somebody else can take it over. **[not tried]** 18 Deleting cannot be undone:

   ```
   heroku apps:destroy -a my-relay-app --confirm my-relay-app
   ```

If you cannot get into the host account, the steps at the machine and the `CNAME` record are enough to keep the other
side away from your workspace. Write to the host.

**Then begin again**

1. **Take a new name for the relay.** A page that was taken over can leave its own code in a browser under the old name,
   and that code goes on running after the relay is repaired. It has two ways: a service worker, and a script in the
   browser's cache under a file name that the repaired page asks for too. Neither reaches a new name.
2. Make a new app with the [deploy guide](deploy.md), from a fresh clone.
3. In Settings use "Change addresses" for the new name. This removes every browser. With the old name leave this out.
4. Choose "Start over". It removes every browser too, and it makes new keys for this computer and with them a new
   workspace id. Access is off afterwards.
5. Choose "Change the password", if one is set. "Start over" keeps the old one.
6. "Turn on" shows the new workspace id. Put it into `AGENTRELAY_RELAY_ROOMS` in place of the old one.
7. Do all checks of the deploy guide. Then add each phone again with a new passkey, and delete the old passkeys.

**On every phone and computer that has opened the old page,** also after a move to a new name: delete the bookmark, the
icon on the home screen, the website data and the cached files for the old name. The old page can otherwise stay usable
there, even without a network, and ask for your password. Type nothing into it.

A new name is the sure way. **If the old name must stay,** do both of these before anybody opens it again:

- This is what removes the script: clear the website data and the cached files in every browser that was enrolled, and
  in any other that has opened the page. Clearing the website data alone is not enough. In the Chromium of our tests a
  hostile script still ran after that, and it went only with the cached files. Another browser engine, such as that of
  Safari, was not tried.
- As a second safeguard deploy a build whose file names differ, for a browser that was forgotten. The same revision
  gives the same names, so take another one, and compare `page/assets` of both folders. Revisions that are close to each
  other often share some names. This safeguard is weak: the repository is public, so a hostile host can prepare the
  names of any revision in it.

For the practice workspace, steps 3 to 6 are simpler: stop it with Ctrl+C, run `node dist/try/main.js remove`, and begin
with step 1 of the deploy guide. The new name and the new app are still needed.

**What cannot be undone.** What the page showed, and the password if it was typed there, are known to the other side. So
are the actions that agents have already carried out. The keys of the service never leave the machine, so recorded
traffic stays sealed.

## The relay does not answer

**What you see**

| | At the machine | On the phone |
| --- | --- | --- |
| At first | "The relay cannot be reached. The service tries again by itself." | "The connection to the computer was lost. Connecting again." |
| After more tries | The same, and a line about it above every page | "No connection to the computer. ..." |
| The page is opened anew | The page is there, because it does not come through the relay | The browser waits, or shows an error of the host. **[not tried]** R1 |

**What comes back by itself.** The local dashboard and the agents go on in every case. Nobody has to sign in or add a
browser again for this.

| Cause | Back after |
| --- | --- |
| The host restarts the relay, about once a day and after each push or changed setting **[not tried]** 14 | Some seconds. On one computer the service was back after 1.3 seconds and the last of 8 pages after 4 seconds |
| The relay was asleep **[not tried]** 11 | The same and the time that the host needs to start it. When that was 30 seconds, the service was back after 36 seconds and the last page after 44 |
| The host was away for longer | At most a minute and a half after it is there again. Each failed try doubles the wait, up to 60 to 90 seconds |
| The relay ended again and again, for example with a wrong setting **[not tried]** 15 | The host waits up to 320 minutes before it tries again. Correct the setting, then `heroku ps:restart -a my-relay-app` |
| The Eco hours of the account are used up **[not tried]** 16 | On the first of the next month, or with a paid Basic dyno |
| It was stopped with `ps:scale web=0` | Only when you start it with `heroku ps:scale web=1:eco -a my-relay-app` |

On the phone "Try now" tries at once.

**An action without an answer.** If you press something and the connection breaks before the answer is there, the page
says "No answer. It may have happened." Then:

1. Wait until the page is connected and look whether it has happened.
2. If it has not, choose "Retry same request" in that message. The service knows the request, so it cannot run twice. An
   action that needs a proof asks for a new one.
3. Do not type the action anew, or it can happen twice. After a reload the message is gone, so look at History first.

If the page says "Nothing was sent.", it was not sent.

"Revoke all" is different. The page sends it again at each connection while you are signed in, for ten minutes, and it
says "Not confirmed" until the machine has answered. Until then access may be open. Use "Revoke all" at the machine if
you can. "Freeze all" without an answer may not have frozen anything. The machine shows it.

**At the machine.** Nothing. If Settings says "On, but closed", choose "Try again". If it says that the connection has
stopped because of a fault, start the service again.

**At the host**, if it does not come back within some minutes:

```
heroku ps -a my-relay-app
heroku logs -n 1500 -a my-relay-app
```

The first shows whether the dyno runs and how many Eco hours are left. **[not tried]** 1 In the log, "The relay did not
start." is followed by the reason.

**What cannot be undone.** Nothing is lost at the machine. A message that you had typed on the phone and not sent may be
gone after a reload.

## The name or the certificate is wrong

**What you see.** The phone's browser warns about the certificate, or shows another page or an empty one with the error
421. Settings says "The relay cannot be reached.", as when the relay is down, because the service accepts only a right
certificate for the relay's own name. The page shows no workspace.

Never click past the warning. A page behind it can be somebody else's.

| Cause | Do this |
| --- | --- |
| The certificate has not come or was not renewed **[not tried]** 5 | `heroku certs:auto -a my-relay-app` says what is missing. Look at the `CNAME` record and at `AAAA` and `CAA` records |
| The `CNAME` record is gone or leads elsewhere | Compare it with `heroku domains -a my-relay-app`. If you did not change it, read [the part about the page](#somebody-else-may-control-the-page) first |
| 421 under the right name | `AGENTRELAY_RELAY_NAME` is another name. Set it again |
| The addresses in Settings have a typing error | "Change addresses" at the machine. It removes every remote browser and ends access. Then "Let back in" with "Nobody yet" opens it again, and each phone has to be added anew |

**What cannot be undone.** A passkey is tied to its name. If the name itself has to change, every browser is added
again. A browser that has once opened the page asks for https under this name for a year.

## The workspace id got out

**What you see.** The id is in a chat, a log or an issue.

**At the machine and at the host:** nothing. The id is no secret. The page of the relay holds it, so everybody who knows
the address can read it. With it a stranger gets neither the place of the service at the relay nor a connection to it,
and no view. He can only learn that it is yours. He can also ask the relay for its page again and again, with or without
the id, which keeps it awake and uses hours. **[not tried]** 10

If you want another id all the same, "Start over" makes one. It removes every browser, and the new id has to go into
`AGENTRELAY_RELAY_ROOMS`.

Other things are secret, and for them something has to be done:

| What got out | Do this at the machine |
| --- | --- |
| The one-time link of an enrolment | Cancel the enrolment and make a new link. If a browser was added that you do not know, remove it |
| The password | "Change the password". It works only in a browser that is added already |
| An entry of the credential store of this computer | "Revoke all", then "Start over", and the new id into `AGENTRELAY_RELAY_ROOMS`. See [after a theft](channel.md#after-a-theft) |

## "Revoke all" was pressed

**What you see.** The phone says "Remote access is revoked", and Settings "Ended, by a revoke or by other addresses. No
remote browser gets in." Every browser is suspended and none is forgotten. The agents go on working, unless a freeze was
chosen with it.

**At the machine**

1. If you did not press it, ask who did. "Last events" in Settings shows when it was, and not from which browser. Any
   browser that is signed in can do it without a proof. Look at History for what else happened at that time.
2. Remove every browser that you do not know or no longer have.
3. Choose "Let back in" and tick the browsers that may come back. The others stay suspended. If somebody may have
   controlled the page, let nobody back in, and follow [the part about it](#somebody-else-may-control-the-page).
4. On the phone choose "Try again" and sign in. Each browser has to prove itself again.
5. If everything was frozen too, resume.

If Settings says "Access has ended, but that is not saved", a restart could undo it. Press "Revoke all" again before you
restart the service.

**At the host.** Nothing. The service has ended its connection, and the relay goes on without it.

**What cannot be undone.** There is no way back from afar, so without somebody at the machine remote access stays
closed. Nothing else is lost.

## What nobody has tried

No part of this page was done with a real phone and a real host. The buttons in Settings and the ways back after a
restart have tests on one computer. These are the statements about the host. The numbers without an R are explained in
the [deploy guide](deploy.md#what-nobody-has-tried).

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
