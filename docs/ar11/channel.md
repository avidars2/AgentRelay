# AR11 · The sealed channel between a browser and the service

This is the protocol of [#48](https://github.com/avidars2/AgentRelay/issues/48),
written so that somebody can build a second implementation from it. Two programs
speak it: the page in an enrolled browser away from home, and the local
dashboard service. A relay forwards every byte and can read none of the content.
Follow the [AR11 brief](../milestones/AR11.md) and the
[decision record](../adr/0003-remote-operator-access.md).

The shipped program does not use this yet. There are this document, the shared values in
[`channel.ts`](../../dashboard/src/live/contracts/channel.ts), the
[test vectors](#test-vectors), the code of both ends without a network, the relay, and what joins
each end to it. The browser's end and the page's connection are in `dashboard/src/live/remote/`. The
service's end is in `src/dashboard/remote/`, where `link.ts` and `index.ts` join it to the relay and to
the host, and `join.ts` joins the stored state, the enrolments, the sign-in and the page at the machine
to that. The relay is in `relay/` and can run [as its own app](#the-relay-as-its-own-app). No option of
the shipped program starts the service's side, and it is not loaded without one. A page that a relay
serves connects by itself, but only with the record of an enrolment. The code that makes one is in
`dashboard/src/live/remote/enrol.ts`. The page of a relay calls it when it opens, and `page.ts` beside it
joins it with the connection and the account for the screens.

**P1** to **P12** mark places where the design allowed two readings or said nothing. All are
decided. They are listed under [decided points](#decided-points).

## Rules for the whole document

- All numbers are unsigned and big-endian. X25519 and Ed25519 keys and signatures are
  the bytes of RFC 7748 and RFC 8032. `||` joins bytes.
- Bytes in a header are written in base64url without padding. A receiver refuses any
  other spelling of the same bytes: padding, another length, or unused bits at the
  end that are not 0. 32 bytes make 43 characters.
- Sizes of frames are those of the **sealed** frame, unless the text says body.
- Times are in milliseconds. A clock that gives fractions is not rounded: 60,000.5 is more than
  60,000.
- Both ends watch two clocks: the wall clock, and a steady clock that nobody can
  set. *Time since* an event is the larger of what the two clocks say, and a
  negative result counts as 0. A phone's steady clock may stop while it sleeps,
  and its wall clock may be set back, so neither is enough alone. A clock that gives no
  number ends the connection.
- Handshake messages and frames are binary WebSocket messages. A text message ends the
  connection at any time.
- The first error ends the connection. Nothing is retried or skipped, the other
  side is told no cause, and the keys are dropped.

## Values

| Name | Value | Meaning |
| --- | --- | --- |
| `channelVersion` | 1 | It is part of the labels below. Nothing is negotiated |
| `handshakeMs` | 10,000 | Longest time from the opening of the WebSocket until message 3 was sent or, at the service, has passed its checks. Each end watches it for itself |
| `rememberedKeys` | 4,096 | Digests of its own ephemeral keys that the service keeps |
| `tagBytes` | 16 | Tag of AES-GCM at the end of each sealed text |
| `headerBytes` | 5 | Kind and `seen` |
| `smallestFrame` | 21 | Header and tag. Only the welcome is this small |
| `serviceFrame` | 65,535 | Largest frame of the service |
| `browserFrame` | 33,813 | Largest frame of a browser |
| `partBytes` | 65,514 | Body of every part but the last |
| `messageBytes` | 1,048,576 | Largest joined message of the service |
| `requestBytes` | 33,792 | Largest body from a browser |
| `windowBytes` | 262,144 | Bytes the service may have unreported |
| `windowFrames` | 1,024 | Frames the service may have unreported |
| `reportBytes` | 131,070 | Two full frames. The browser reports at this many bytes |
| `reportFrames` | 512 | The browser reports at this many frames |
| `reportMs` | 10,000 | The browser reports after this time |
| `unopenedBytes` | 2,359,296 | Sealed bytes of the frames that a browser has received and not finished opening. Above it the browser ends the connection. It is 2.25 MiB, nine windows. Each message counts as at least 21 bytes, and more than nine windows of frames, 9,216, end the connection too |
| `lastFrame` | 1,048,575 | Highest number of a frame in one direction. **P1** |
| `beatMs` | 20,000 | Time between two beats of the service |
| `ageMs` | 60,000 | Three beats. The bound for an age |
| `largeAgeMs` | 120,000 | Six beats. The browser's bound while a large message arrives |
| `pauseMs` | 60,000 | Longest pause since an end last sent, see rule N5 |
| `challengeMs` | 30,000 | Life of a challenge of the relay |
| `challengeWaitMs` | 5,000 | Longest time for asking for a challenge, from the start of the connection to the last byte |

The labels are ASCII, and one zero byte follows each of them where it is used:

| Label | Text | Bytes |
| --- | --- | --- |
| `channel` | `AgentRelay channel 1` | 20 |
| `enrol` | `AgentRelay enrol 1` | 18 |
| `room` | `AgentRelay room 1` | 17 |
| `claim` | `AgentRelay room claim 1` | 23 |

The WebSocket subprotocols are `agentrelay.channel.1` for a browser,
`agentrelay.enrol.1` for an enrolment and `agentrelay.room.1` for the service.

## The handshake

The channel is `Noise_XK_25519_AESGCM_SHA256` from the
[Noise Protocol Framework](https://noiseprotocol.org/noise.html), revision 34.
The browser starts and already knows the service's public key. The service learns
the browser's key from message 3.

```
XK:
  <- s
  ...
  -> e, es         message 1, browser to service
  <- e, ee         message 2, service to browser
  -> s, se         message 3, browser to service
```

XK was chosen because the browser's key leaves the browser only after the service
has proved its own, and is then sealed under fresh keys. There is no second set of
algorithms that somebody could force. A browser without X25519 is refused.

### Keys

| Key | Kind | Held by | Known to the other side |
| --- | --- | --- | --- |
| Service key | X25519, lasting | Service | Each browser has the public half |
| Browser key | X25519, lasting, one for each browser | Browser | The service has the public half in its list |
| Two ephemeral keys | X25519, one from each end for each connection | Memory | Only the public halves, in messages 1 and 2 |
| Two transport keys | AES-256, one for each direction | Memory of both ends | |

The room key belongs to the [claim](#the-claim), and the knock to the
[way of a browser through the relay](#how-a-browser-reaches-its-service). They
open and seal nothing.

### Prologue

Both ends mix these 53 bytes into the hash before message 1. They are never sent.

| Offset | Bytes | Content |
| --- | --- | --- |
| 0 | 20 | `AgentRelay channel 1` |
| 20 | 1 | 0 |
| 21 | 32 | workspace id, raw |

Another version, another workspace or the label of an enrolment makes message 1
fail. An enrolment uses another label and another pattern, see
[the handshake of an enrolment](#the-handshake-of-an-enrolment).

### Start values

The names are those of the Noise specification.

1. `h` is the protocol name, 28 bytes of ASCII, filled with zero bytes to 32.
   `ck` is the same value.
2. `h = SHA-256(h || prologue)`.
3. `h = SHA-256(h || the service's public key)`.

`MixHash(x)` is `h = SHA-256(h || x)`. `MixKey(x)` is HKDF with `ck` as salt and
`x` as input: `t = HMAC-SHA-256(ck, x)`, then `ck = HMAC-SHA-256(t, 0x01)` and
`k = HMAC-SHA-256(t, ck || 0x02)` with the new `ck`, and the counter `n` starts at 0
again. `Seal(p)` is AES-256-GCM of `p` under `k`, with `h` as associated data and the
nonce below. The result is mixed into `h`, and `n` grows by one.

A nonce has 12 bytes: 4 zero bytes and the counter in 8 bytes.

### The three messages

Each is one WebSocket message. Payloads are empty.

**Message 1, browser to service, 48 bytes**

| Offset | Bytes | Content | Steps |
| --- | --- | --- | --- |
| 0 | 32 | browser's ephemeral public key | `MixHash` of it, then `MixKey(X25519(browser ephemeral, service static))` |
| 32 | 16 | sealed empty payload | `Seal("")` with counter 0 |

**Message 2, service to browser, 48 bytes**

| Offset | Bytes | Content | Steps |
| --- | --- | --- | --- |
| 0 | 32 | service's ephemeral public key | `MixHash` of it, then `MixKey(X25519(service ephemeral, browser ephemeral))` |
| 32 | 16 | sealed empty payload | `Seal("")` with counter 0 |

**Message 3, browser to service, 64 bytes**

| Offset | Bytes | Content | Steps |
| --- | --- | --- | --- |
| 0 | 48 | browser's static public key, sealed | `Seal` of it with counter 1 under the key of message 2, then `MixKey(X25519(browser static, service ephemeral))` |
| 48 | 16 | sealed empty payload | `Seal("")` with counter 0 |

After message 3 both ends compute `t = HMAC-SHA-256(ck, "")`. The first transport key
is `HMAC-SHA-256(t, 0x01)`, for frames to the service. The second is
`HMAC-SHA-256(t, first || 0x02)`, for frames to the browser. Then `ck`, `k` and the
ephemeral private keys are dropped. `h` is now the *handshake hash*. It is not
secret and names this one connection, and both ends give it out for #49.

### Checks of the handshake

The receiver of message 1 or 2 checks in the order H1, H2, H3. Message 3 has two tags,
and the first covers the key that the X25519 needs. So its order is H1, H3 for the first
48 bytes, H2, H3 for the last 16, H4.

| # | Check | On failure |
| --- | --- | --- |
| H1 | The length is exactly 48, 48 or 64 | Ends before any computation |
| H2 | The result of X25519 is not 32 zero bytes | Ends |
| H3 | The tag matches | Ends |
| H4 | After message 3: the browser's key is in the list and belongs to the knock of this connection | Ends. The browser learns no reason |

Web Crypto and Node refuse a result of zeros by themselves. Noise, section 12.1,
allows such an error and also says "This behavior is discouraged". Web Crypto
leaves no choice, and no honest key gives zero.

The browser stops at message 2 if the service has another key. It has not sent its
own key then.

### The handshake of an enrolment

A browser that is being enrolled has a one-time link from the machine and no place in the list. Its
handshake is `Noise_XKpsk3_25519_AESGCM_SHA256`, from section 9.4 of the Noise specification. The
link gives it the service's public key, the workspace id and 32 random bytes, the *secret*.

```
XKpsk3:
  <- s
  ...
  -> e, es         message 1, browser to service
  <- e, ee         message 2, service to browser
  -> s, se, psk    message 3, browser to service
```

**From the secret** both ends derive two values with HKDF-SHA-256 (RFC 5869), each with an empty
salt and 32 bytes long. The info is ASCII, with no zero byte after it:

| Value | Info | Use |
| --- | --- | --- |
| Shared key, `psk` | `enrol psk` | Only in the handshake. It is never sent |
| Knock | `enrol knock` | The browser shows it to the relay, which knows its SHA-256 |

The secret itself is used for nothing else. Nobody gets from the knock to the shared key.

**What differs from the channel.** Everything else is as above: the start values, the three
messages with their sizes and empty payloads, the counters, the nonce, the two transport keys and
the handshake hash.

1. The protocol name is the one of this section. It has exactly 32 bytes, so nothing is filled up.
2. The prologue has 51 bytes: `AgentRelay enrol 1`, one zero byte and the workspace id.
3. In messages 1 and 2 `MixKey` of the ephemeral public key follows its `MixHash`, before the
   `MixKey` of the X25519.
4. In message 3 `MixKeyAndHash(psk)` follows the `MixKey` of the X25519, before the last
   `Seal("")`. It is HKDF with three outputs: `t = HMAC-SHA-256(ck, psk)`, then
   `ck = HMAC-SHA-256(t, 0x01)`, `x = HMAC-SHA-256(t, ck || 0x02)` and `k = HMAC-SHA-256(t, x || 0x03)`
   with the new `ck`. Then `MixHash(x)`, and the counter starts at 0 again.

The checks are H1 to H3 in the same order. **H4** is another one here: the browser's key is *not*
in the list, in any state, and no other key has used this link. If either is false the connection
ends, and the browser learns no reason. If another key has used the link, the whole enrolment ends, also
for the first browser.

The service sees a wrong shared key only at the last tag of message 3. The browser sees that the
service has the right one only when the welcome opens, because both transport keys depend on it. Until
then it knows the service by its key alone, as in a channel, and a page shows nothing as proven.

**No byte says which handshake starts.** The service knows it from the digest of the knock, before
message 1, and runs only that one. If a relay swaps the two, message 1 fails. The service
remembers its ephemeral keys of both kinds together, see
[below](#a-nonce-never-repeats-under-one-key). Both ends drop the shared key with the other keys of the
handshake, also when it fails or is stopped. All 32 bytes 0 are no shared key, and an end does not
start with them.

The frames afterwards are those of a channel. There is no door, so the service ends the
connection at a text of the browser with more than 8,192 bytes. The page has to keep to that. The
service sends no `bye`. If one arrives, the connection ends as in a channel, and the browser is not
enrolled by it.

## Sealed frames

After message 3 each WebSocket message is one frame. It is the AES-256-GCM
of header and body, with the tag at the end and no associated data.

| Offset | Bytes | Field | Content |
| --- | --- | --- | --- |
| 0 | 1 | kind | see below |
| 1 | 4 | `seen` | how many frames of the other direction the sender had opened, see [delay](#delay) |
| 5 | rest | body | UTF-8 text, or a part of one |

| Kind | Name | Body | Sent by |
| --- | --- | --- | --- |
| 0 | `part` | exactly 65,514 bytes. More parts follow | Service |
| 1 | `last` | 1 to 65,514 bytes from the service, 1 to 33,792 from a browser. The last or only part | Both |
| 2 | `welcome` | none | Service, as its first frame |

**Numbers.** Each end counts the frames of each direction from 1. The number is not
sent. The nonce of frame `k` has the counter `k - 1`, under the key of its direction.
So a frame opens only in its own connection, direction and place.

**The welcome** is frame 1 of the service. It has `seen` 0 and no body, so 5 bytes
and 21 sealed. The browser sends nothing before it has opened it. The welcome counts in
the window and for reports as every frame does.

**Parts.** A message of the service with more than 65,514 bytes is cut into full
parts and one last part of at least one byte. It can be cut in only one way. All
parts carry the same `seen`. The receiver does not check that they do: check 4 is enough.
Parts of two messages never mix. The receiver joins the
bodies and checks the UTF-8 only then, because a cut can go through a letter. A
message of 1,048,576 bytes makes 17 parts: 16 full ones and a last with 352 bytes. A
part that would make the joined message larger ends the connection.

**Content.** The texts are the JSON frames of
[`wire.ts`](../../dashboard/src/live/contracts/wire.ts). The reasons in a sealed
`bye` are `expired`, `shutdown`, `slow`, `tabs`, `busy`, `locked`, `revoked`,
`removed`, `signed_out`, `off`, `idle` and `view_changed`. Only a sealed `bye` is a goodbye of the
service. A closed socket alone says nothing about it. For an enrolment (#49) a sealed `enrol_done`
or `enrol_refused` is the goodbye, and no `bye` follows it. An end without one of them is only a
broken connection. A sender writes no byte order mark
at the start of a text, because some decoders remove it silently. A receiver keeps one that arrives
anyway, so reading that text as JSON fails.

After a sealed `bye` the browser ends the connection and closes the socket. Once the service has
decided to close, it uses no text of the browser any more. It still checks the frames and takes
their `seen`, so that the goodbye can leave.

**No compression**, neither before sealing nor by the WebSocket. It would show
content through sizes. Neither end offers or accepts `permessage-deflate`.
Any agreed extension of the WebSocket ends the connection before the handshake, because an
unknown one could change frames too.

| What a relay does | What happens |
| --- | --- |
| Repeats, reorders or alters a frame, or leaves one out and sends the next | The tag does not match, and the connection ends |
| Sends a frame back to its sender or into another connection | The key is another one, and the connection ends |
| Leaves out the last frame and stays silent | No tag shows it. The [age](#delay) ends the connection |

### One queue for sealing and sending

Each end has one queue for each connection, in the order in which messages are
handed over. It takes the next number, seals, sends, and only then takes the next
message. Web Crypto promises no order when several seals start together. After an
error or a close nothing in the queue is sent, and a seal that fails ends the
connection.

A message takes its place in the queue in the same turn in which its `seen` is read. At the
browser that is the press for an action, and at the service the moment when a view, a reply or
a beat is made. If it joined later, a message with a newer `seen` could leave before it. Then
`seen` would fall, and check 4 would end the connection. So asynchronous work is done
before `seen` is read or after the place is taken. Nothing holds the queue while the page
waits for the operator, for example for a passkey, or no beat would be answered. What he then
gives is a new message with a `seen` of its own. For an action with such a proof the 60
seconds therefore count from the touch, or from sending the password. The page asks for the
challenge with `prove_begin` when the dialog opens and not at a press, because the prompt of the
device has to open directly in the tap. It asks again when the action changes and when a request
gets old. From the last of these requests it is at most about three minutes: 60 seconds until the
service has it, and the 120 seconds that a request lives. The exact rule belongs to the document
of #49.

Beats of the service wait their turn in this queue too, also behind a full window.

Opening is strictly one frame after another too.

## The window and reports

**The window.** *Unreported* are the frames of the service with a number above the
highest `seen` it has received on this connection. The service sends its next frame
only if the unreported ones and this one together are at most 262,144 bytes and at
most 1,024 frames. Otherwise the connection waits. It is not closed for that.

**A report** is the text `{"type":"beat"}`, exactly these 15 bytes, so 36 sealed. What
it reports is its `seen`. The answer to a beat is the same text and is therefore a report too.
The browser answers a beat before it looks whether a report is due, so a beat that comes at
that moment gives one message.

The browser keeps `reported`: the highest `seen` among the frames it has sent or that
wait in its queue. A frame that is dropped from the queue no longer counts. It looks
at the frames it has opened with a number above `reported` and sends a report as soon
as one of these is true:

- their sizes together are at least 131,070
- there are at least 512 of them
- at least 10,000 ms have passed since the first of them was opened

An action carries the `seen` of its press. Frames opened after the press stay
unreported and go on counting.

Two full frames are exactly 131,070 bytes. The window holds four, so the report leaves
when half of it is used.

Which connection sends next when several wait is a matter of the service. It is not
part of the protocol and can change without a new version.

## Beats

The service sends `{"type":"beat"}` every 20,000 ms, and the browser answers each with
the same text. When a beat is due and the last two were followed by no frame of the
browser, the service ends the connection. A browser that falls silent is gone after 40 to
60 seconds.

The *door* is the part of the service that sends the view and takes actions. The channel
sends the beats from the welcome until the door has started, and the door from then on.
A page that waits for its first view, a locked page and an enrolment therefore stay
connected.

Before the door has started, the channel takes every `beat` of the browser for itself. Eight
may come at once, and one more for every 5,000 ms of the steady clock (**P2**). The count is
a store that starts with eight and is never above eight. It fills evenly, a fifth of a beat
in each second, and a remainder is kept. A steady clock that goes back earns nothing. Each
beat takes one, and a beat that finds less than one ends the connection. So the ninth at once
does. Only the exact 15 bytes are a beat here. Another spelling of the same JSON is one of the
texts that end the connection. After the door has started there is no such rate.

### What a browser may send before its first view

| It waits for | What passes | Who takes it |
| --- | --- | --- |
| Its first view, with a session | `intent` | The door, with all its checks |
| Its first view, with a session | `revoke_all`, `sign_out`, `prove_begin`, `prove` | #49 |
| A sign-in, on a locked page | `prove_begin` for a sign-in, `prove` | #49 |
| An enrolment | the kinds that #49 names | #49 |

`beat` always passes, at the rate above. Everything else ends the connection, also
`resync`, `history` and the kinds of another row. An `intent` may be as large as
always, the others have a body of at most 8,192 bytes. A browser may send at most 32 texts
before its first view, beats not counted. This table is not in the vectors.

**No stop without a sign-in.** The owner decided on 26 December 2026 that a browser whose sign-in
has ended can neither freeze all work nor revoke all remote access. Before that, a locked page could
send `revoke_all`. Now a `revoke_all` on a locked page gets the fixed `refused` that a failed proof
gets too, whatever else is in it, and nothing is done. It is the one kind that does not pass and does not end the
connection, because a page can hold a request from before its sign-in ended. It counts among the
32 texts and does not make the ten minutes of a locked page longer. A page whose 30 days end while it is
connected hears `expired` for it, as for everything else.

This `refused` names no request, so a page cannot tell whether it belongs to a `revoke_all` or to a proof
that is being checked. A page therefore sends no `revoke_all` before `account` says `signed_in`.
When the clock of the machine was set back to more than five minutes before the last proof or the last use of a
browser, that browser counts as signed out too, so it has no stop until it signs in again.

**Five wrong passwords.** They end the browser they came from and no other. The owner decided this on
26 December 2026. The count belongs to the browser, so a new connection or a second tab does not start it
again. Every connection of that browser gets `bye` with `locked`, and no `refused` comes for the fifth try. No
other browser is told anything. The next list for the relay leaves that browser out, so its knock is unknown
until the operator lets it back in at the machine. No password of it is checked until then. A password that could
not be checked counts as a wrong one. When the suspension cannot be stored, the machine says so and tries again
each minute. After a restart before that, the browser can be back, if its tries could not be stored either. It got no
guess out of them.

No view and no history leaves before the door has started. The door decides about an
`intent` in the same way before and after the first view.

### After one proof: `window`, `covered` and `end_window`

A proof for one action can cover other actions of the same browser for up to the minutes that
are set (decision 16 of [ADR 0004](../adr/0004-remote-browser-moves.md)). Three frames carry
this. They are JSON texts like all others, and the channel does not look into them.

| Frame | From | When |
| --- | --- | --- |
| `{"type":"window","value":…,"until":…}` | Service | Once, on the connection that gave the proof, before the `outcome` of its action |
| `{"type":"covered","ref":…,"value":…,"policyVersion":…,"body":…}` | Browser | After its first view |
| `{"type":"end_window"}` | Browser | After its first view |

`value` is 32 random bytes in base64url. The service keeps only its hash, and it never sends
the value a second time. The page keeps it in memory, gives it to its own tabs and writes it nowhere. After a
reload the page no longer has it. The service keeps the time until its end, and `account` goes on naming it.
A tab that still has the value can use it until then, and `end_window` ends it. A new `window` makes
the value before it worthless.

`body` is the text of the action, as in an `intent`, with at most 16,384 bytes. `policyVersion`
is the one of the view that the page shows. `ref` is a name of 1 to 64 letters, digits, `-` or
`_` that the page chooses. The answer is `{"type":"outcome","ref":…,"status":…,"body":…}`, as
after a proof. A frame without exactly these fields gets `refused`. Status 403 with "This needs
your passkey or password." means that this action needs a proof now, because the time is over or
because it is never covered. Two covered actions of one browser can wait at the same time. The next one gets 429.

`prove_with` has the field `minutes`: for up to how many minutes this proof also covers other
actions, and 0 for none. `account` has the field `window`, which is null or
`{"until":…,"count":…}`: the latest end by the clock of the service, whose time is in `now`, and
how many actions were covered so far. It never holds the value. Every page of the browser gets an
`account` when the time begins or ends and after each covered action. When a clock was set or the
minutes were changed, it can come up to one beat later.

When the action of the proof itself gets status 401 or 403, the time that `window` began is over again,
and an `account` says so.

`end_window` ends the time for all pages of that browser. It needs no value. An `account` answers
it, also when there was nothing to end.

## Delay

A relay can hold a frame back without breaking a seal. Beats alone do not show it: if
each comes a little later than the one before, the line looks alive for hours. `seen`
closes this.

**When `seen` is read.** When a message is handed to the channel: for an action at the
press, for a view when it is built. A wait for the seal, in the queue or in a frozen tab
makes the message older and never younger. The page drops an action that is not sealed 20
seconds after the press.

**Age.** Each end remembers both clocks for each frame `k` at the moment it was sealed
and given to the socket. `age(k)` is the time since then. In the browser frame 0 is
message 3 of the handshake. The sender of a message had opened frame `seen` before
it made the message, so the message is not older than `age(seen)`. This needs no
common clock.

### Checks of each frame

They run in this order. The number is the one that the vectors name.

| # | Check | Service | Browser |
| --- | --- | --- | --- |
| 1 | Sealed size | 21 to 33,813 | 21 to 65,535 |
| 2 | Tag, with the next number, which is at most 1,048,575 | yes | yes |
| 3 | Kind | only 1, with a body | frame 1: kind 2 without a body. Later: kind 0 with 65,514 bytes, or kind 1 with 1 to 65,514 |
| 4 | `seen` is not below the last one received and not above the number of frames sent | yes | yes |
| 5 | `seen` is not 0 | yes | no |
| 6 | `age(seen)` is at most the bound | 60,000 | its bound at this moment |
| 7 | The frame now counts as opened. The message with this part has at most 1,048,576 bytes. When it is complete, it is UTF-8. Before the first view it is one of the texts that may pass, within the rate and the limits | yes | yes |

Only after check 7 is the body used. An age equal to the bound passes. One millisecond more
does not. That these errors belong to check 7 is **P3**.

### The browser's bound and deadline

The bound is 60,000 ms. It is 120,000 ms from the opening of a first part (kind 0)
until 60,000 ms after the last part of that message was opened. At exactly 60,000 ms the
longer bound is over (**P4**). Once an end has found it over, it stays over, also if a clock is
set back. The first part itself is checked with the bound before it.

The browser also looks at `age(highest seen received)` by a timer and whenever the tab
wakes. Above the bound it ends the connection. A frame that arrives late cannot move this
deadline, because only a higher `seen` does. When the longer bound ends and the age is
above 60,000 ms, the connection ends at once. When a frame arrives, the deadline is looked
at first (**P5**). The browser looks at it again when the frame is opened, and after a seal
before the sealed frame leaves. N5 is not looked at a second time after the seal.

The page calls itself *live* while the age is at most 60,000 ms. Above that, under the
longer bound, it is *updating*, and what it shows can be two minutes old.

### What this gives

| What | Bound |
| --- | --- |
| An action starts | at most 60 seconds after the press that hands it over |
| What the page calls live is behind the service | at most 60 seconds |
| What an updating page shows is behind the service | at most 120 seconds |

A relay can bring about the longer bound whenever it likes: it cuts the connection, and
the next one begins with a large view. A delay below the bounds is not noticed. An
action that has started and hangs is not stopped by any of this.

## A nonce never repeats under one key

1. Each end makes its ephemeral key with the generator of the system, for each
   connection, when it is needed and never ahead of time.
2. Keys and counters live in the memory of one connection. They are not stored,
   resumed or given to another tab. A reconnect makes a new handshake.
3. The queue above gives each frame its number, and each direction has its own key.
4. A connection ends before frame 1,048,576 of either direction. That is below 2^32
   blocks of AES for one key. There is no rekeying.
5. **N5.** Before it seals, an end closes the connection if more than 60,000 ms have passed
   since it last sent something. Exactly 60,000 ms pass. The time starts with the last
   handshake message that this end sent. An open connection sends about every 20 seconds.

An end closes directly after it has sent frame 1,048,575, also in the middle of a message. If that
frame was a `bye`, it counts as one. An end that reaches its last frame or fails N5 closes
without a word. It can seal no `bye`.

The browser's longer bound does not lift N5 (**P10**). While a large message arrives, the
browser reports at most 10 seconds after each frame that it opens. It is silent for more
than a minute only if nothing has arrived for about 50 seconds.

Only the service's fresh key stops a replayed handshake. If it repeated its ephemeral
key, a relay could replay messages 1 and 3 of an old connection, and both transport keys
would return. So the service remembers digests of its last 4,096 ephemeral public
keys, those of channels and of enrolments together, and ends remote access with an error if one
comes again. An open enrolment ends with it. The memory outlives a lost connection to the relay, so a
key from before is noticed after it too. Remote access stays off until the program starts anew, also when
it is turned off and on. Each opening makes a new link object, and all of them share the one memory. The page
at the machine shows it as `broken`. Every sign-in that is stored ends once with it, so each browser needs a
new proof after the restart. That takes open access: when the fault comes in the last words after "Off", the sign-ins
end when access is opened again before the restart, and otherwise they stay. Stored addresses are looked at before each link is made. When they may not be
used there is no link, and the page at the machine shows `bad_address`. Other addresses lead out of that.
Only the start looks at them before it asks the credential store. "On", "Try again" and "Let back in" ask the store
first and then make no link.
A relay can send a recorded message 1 again as often as the
[limits](#what-the-service-allows-a-relay) allow, and each one makes the service remember a new key. So
it can push old digests out. That matters only if the generator of the computer repeats itself.

**Not protected:** a saved state of a running machine that is brought back. Its memory
returns with live keys and counters, and it can seal another frame under a used number.
N5 catches this only if more than a minute has passed. Two running copies of one
process also have the same process id, so neither gives way at the relay. A machine that
was shut down before it was saved is safe.

## The claim

The relay gives the service's place in a room only to the holder of the *room key*, an
Ed25519 key. The relay knows its hash, the *workspace id*:

```
workspace id = SHA-256("AgentRelay room 1" || 0x00 || room public key)
```

It has 32 bytes and is written as 43 characters of base64url without padding.

**The challenge.** The relay gives one to everybody who [asks](#asking-for-a-challenge). It has
56 bytes:

| Offset | Bytes | Content |
| --- | --- | --- |
| 0 | 16 | `random` |
| 16 | 8 | `end`, 30,000 ms ahead, in whole milliseconds of the relay's steady clock since its start (**P6**) |
| 24 | 32 | `mac`, HMAC-SHA-256 over the first 24 bytes, under 32 random bytes that the relay draws at each start |

The relay stores nothing for it. To the service the challenge is 56 bytes without a meaning.

The end, check C3 and the forgetting of used challenges all count by that one steady clock. A
wall clock that is set back could revive a used challenge that was already forgotten. Whoever
asks can read from the end how long the relay has been running. That is no secret.

A relay that starts anew draws a new key for the HMAC. Every challenge that is out then fails at
C2, and the service asks for another. The list of used ones is lost, and nothing needs it.

One case stays open. When a relay is brought back from a saved running state, key, clock and
list go back together. It can accept a claim that was used after the saving once more, within
the time that its challenge had left. Whoever replays it holds the place until the real service
takes it back. He reads nothing.

**The signature** is Ed25519 over these bytes. With a name of `L` bytes they are 196 + `L`.

| Bytes | Content |
| --- | --- |
| 64 | spaces |
| 23 | `AgentRelay room claim 1` |
| 1 | 0 |
| 2 | length of the relay's name |
| `L` | the relay's name, ASCII |
| 32 | workspace id |
| 56 | challenge |
| 16 | process id, drawn at random when the service starts |
| 1 | version of the channel, 1 |
| 1 | takeover: 1 if it may replace the present holder, else 0 |

**The relay's name** is its host in lower case without a trailing dot, with `:port` only
if the port is not 443. Both ends take it from their configuration and never from a
request. It keeps a false relay from passing on a challenge of the real one.

**The fields of a claim.** The service asks for a WebSocket with the subprotocol
`agentrelay.room.1`. The upgrade request carries the claim in one header,
`x-agentrelay-claim`. Its value is base64url of these 170 bytes, so 227 characters.

| Offset | Bytes | Content |
| --- | --- | --- |
| 0 | 32 | `roomPublic`, the room public key |
| 32 | 56 | `challenge`, as the relay gave it |
| 88 | 64 | `signature` |
| 152 | 16 | `process`, the process id |
| 168 | 1 | `version` |
| 169 | 1 | `takeover` |

Nothing of the claim comes in a WebSocket message (**P7**). The relay checks before it answers
the upgrade, in this order. So no stranger holds a socket while the relay waits for him.

| # | Check |
| --- | --- |
| C0 | The header is there exactly once, has 227 characters in the one right spelling, and takeover is 0 or 1 |
| C1 | The hash of the room public key is a workspace id in its configuration |
| C2 | The HMAC of the challenge is its own, compared in constant time |
| C3 | The challenge has not ended, by the same steady clock. At its end it has (**P6**) |
| C4 | The signature is right, over the relay's own name and the fields as they were sent |
| C5 | This challenge was not used |

A challenge is remembered as used when C0 to C5 have passed, also if the answer is then 409, and
until its end. Only an answer of 429 leaves it unused. One that failed a check is not remembered,
or strangers could fill the relay's memory. C5 and the remembering are one step with no wait
between them, so the same claim sent twice at once gives one place.

A room takes 8 right claims at once and one more for every 5 seconds. Beyond that the answer is 429,
nothing is remembered, and the present holder stays. Like a claim that never reached the relay, such
a claim is good until its challenge ends. Claims that fail a check do not count here, so nobody without the room key
can use this up. Whoever has stolen the key fills neither the memory of the relay nor its log: at
most 14 challenges of one room are remembered at any time, and one place taken makes two lines.

**The answer to a claim that is refused** has no body. Its status tells the service what to do
(**P12**):

| Status | When | What the service does |
| --- | --- | --- |
| 403 | C0, C1 or C4 failed | Reports that the room was refused, and waits a minute |
| 401 | C2, C3 or C5 failed | Asks for a new challenge after its usual wait, which begins at one second |
| 409 | All checks passed, but another process holds the room and the claim has no takeover | Waits as a replaced service does |
| 429 | All checks passed, but there were too many right claims for this room | Asks for a new challenge after its usual wait, and after 5 seconds at the earliest |

A 401 carries the line `WWW-Authenticate: AgentRelay-Claim`, because HTTP asks for one.

**Any other answer**, such as 301, 404, 421, 502 or 503, can come from a proxy or the host. So can a
409 to a claim with takeover, because this relay never answers such a claim that way, and it does not
make a replaced service. A 429 counts as in the table, whoever sent it. In all other cases the
service waits its usual wait, and does the same if the connection fails. It follows no redirect with a claim, as with the request for a challenge. A redirect could carry a fresh claim
to another host, which could use it once at the real relay. An answer that is not there 10,000 ms after
the service began to connect for the claim counts as a failed connection.

The *usual wait* is 1 second, doubled up to 60, each with a random part of up to half. It begins
at 1 again after a connection to the relay has held for 60 seconds.

A log or a monitoring library near the relay may record the header. It then holds the room
public key, which opens nothing, and a signature over a challenge that was used or has ended. A
claim that never reached the relay is worth one use within its 30 seconds. Its holder takes the
place without the room key and reads nothing, and the real service takes it back. Hosts should
not log this header. The relay itself writes neither this header nor the offered subprotocols to
a log or into an error.

### Asking for a challenge

The service sends this request over TLS, as it does for the claim (**P11**). It says nothing
about the service or its room.

```
GET /challenge HTTP/1.1
Host: <the relay's name>
Accept-Encoding: identity
```

The relay checks in this order. A refusal has no body.

| # | Check | On failure |
| --- | --- | --- |
| Q1 | There is exactly one `Host`, and it is the relay's name byte by byte | 421 |
| Q2 | The target is exactly `/challenge`, in lower case and without a query | 404 |
| Q3 | The method is `GET` | 405 with `Allow: GET`, also for `HEAD` |

**Another name in Q1.** A relay that runs as its own app answers 421 to every other name. A relay
that is attached to an existing app does not answer requests for other names at all: they belong
to that app and reach it untouched. There 421 is only for a request without a `Host`, with two of
them, or with another form of the relay's own name: capitals, a dot at the end or a wrong port.

**`GET /health`** is the one exception for a relay that runs as its own app. **It is an assumption
that the owner still confirms.** With exactly one `Host`, whatever name that is, the target exactly
`/health` without a query and the method `GET`, the answer is 200. Its body is the two bytes `ok`,
with `Content-Type: text/plain`, `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. It
is the same whether or not a service is connected. A request over http gets it too and is not sent
on to https, because the address would hold a name that somebody else chose. No `Host` or two of
them give 421, as everywhere. Under the relay's own name `/health` with a query gives 404, and
another method 405 with `Allow: GET`, also `HEAD`. Under another name everything but this one
request gives 421. An attached relay has no `/health`: under its name that is a 404.

A relay behind a proxy sends a request that came over http on to https, after Q1. It never reads
a body of the request. The good answer is:

```
HTTP/1.1 200 OK
Content-Type: application/octet-stream
Content-Length: 56
Cache-Control: no-store
X-Content-Type-Options: nosniff
```

Its body is the 56 raw bytes of the challenge, without base64url, line end or compression.
Without `no-store` a proxy could hand out a used one.

The service checks the answer in this order:

| # | Check |
| --- | --- |
| T1 | The status is 200. A redirect is not followed |
| T2 | There is no `Content-Encoding` |
| T3 | The body has exactly 56 bytes. The service stops reading at the 57th |

From the start of the connection to the last byte it may take 5,000 ms. If anything fails, the
service signs nothing and tries again after its usual wait. It does not look into the 56 bytes.
A false relay may choose them, but the signature holds the name of the true one.

### Where an upgrade request goes

Its target is `/`, for a service, a browser and an enrolment alike. Any other target gets 404
before the relay looks at anything of the request but the `Host`.

At `/` the **first** offered subprotocol alone decides what the request is:

| First name | What else must hold |
| --- | --- |
| `agentrelay.room.1` | It is the only name. Then C0 to C5 follow |
| `agentrelay.channel.1` or `agentrelay.enrol.1` | There are exactly three names and no `x-agentrelay-claim` |

Everything else gets 403, also a request with no name or an unknown first one. A request that
failed as one kind is not tried as another: a right claim beside the names of a browser gives no
place.

A browser or an enrolment that offers the same text as workspace id and as knock gets 403 too, also if
the service has that knock in its list. WebSocket libraries refuse a name that comes twice, and with an
answer of their own.

If all offered names together, with the commas and spaces between them, have more than 512
characters, the answer is 403 before the relay looks at any of them. The longest right offer has 110.

### Who holds the room

**When the room is taken.** With takeover the present holder is closed as "replaced", but only
once the new claim has passed everything and its socket still lives.
Without it the claim succeeds only if the room is empty or its holder has the same process
id. A replaced service does not take over again until it is
started anew. It claims without takeover after 5, 10, 20, 40 and then every 60 minutes, and
begins at 5 again once it has held the room. "Replaced" names the
process id of the new holder, see [close codes](#close-codes). A service that finds its own there
was replaced by its own newer connection and ignores it.

**Versions.** If the service's channel version differs from the browser's, the relay may
tell a browser with a valid knock. A relay can forge this hint, so it decides nothing.
It refuses no claim because of the version. Our relay accepts the WebSocket of such a browser,
closes it with 4200 plus the version of the service, and the service hears nothing. Two versions
could not finish a handshake anyway.

## How a browser reaches its service

A browser has 32 random bytes from its enrolment, its *knock*. It asks the relay for a
WebSocket and offers exactly three subprotocols in this order:

1. `agentrelay.channel.1`
2. the workspace id, 43 characters
3. the knock, 43 characters

They are never in the address, because hosts log addresses. The relay takes the 32 bytes of
the knock and compares their SHA-256 with the digests that the service gave it for this
room. The hash is over the bytes and not over their text (**P8**). If the knock is known, the
service is connected and the origin is that of the page, the relay accepts and answers with the
first name only. It gives the same 403 for another number or form of the three names, an unknown
workspace id, an unknown knock, no service and a wrong origin, so nobody learns which it was.
Nothing reaches the service then. The limits of the relay are checked after that and answer
503. They are [below](#limits-of-the-relay).

The relay tells the service the digest with each new browser. The service knows which browser
key belongs to which digest, see H4. An enrolment also offers three names, with
`agentrelay.enrol.1` as the first. The service says for each digest whether it is for a browser or
for an enrolment. With the first name of the other kind a knock counts as unknown.

The relay's WebSocket server offers no extension and accepts none, because both ends of the channel
close when one was agreed. Its own limit for a message is one byte above the relay's, 33,814 for a
browser and 65,541 for a service, so that the relay decides and the close code is the one
[below](#close-codes) and not the 1009 of a library.

### What the page does around the channel

These rules are the page's own. The service and the relay see only their effect.

- It makes no connection inside a frame of another page, and none without the record of an
  enrolment.
- It takes the address of the relay and the workspace ids from the two tags of the page only, and
  checks both again. The address is `wss://` with a host name and perhaps a port. `ws://` is
  allowed for `localhost` and `127.0.0.1` alone. The workspace of the record must be one of the ids.
- It gives a WebSocket 10,000 ms to open. The 10,000 ms of the handshake begin after that. If the
  relay answered with another name than `agentrelay.channel.1`, the page ends the connection before
  it sends a byte.
- After every end it connects again, except after the stop below and after a goodbye for which the
  part of #49 keeps the page from it. The wait is 1,000 ms, doubles with each end up to 60,000 ms,
  and a random part of up to half is added. It begins at 1,000 ms again after a channel was open for
  60,000 ms, counted up to the last message that arrived. No close code and no status of an answer
  changes this. When the operator chooses "Try now", the page connects at once, and the next wait is
  as long as it would have been.
- After five attempts in a row whose first view missed the deadline or the bound of an age, the page
  stops until the operator asks again. It counts them by its own clocks. A view that was there for
  60,000 ms, again up to the last message that arrived, sets the count back.
- What it has sent and what has no answer yet is at most 262,144 bytes, sealed. A text that has no
  answer of its own counts until a `seen` covers it. Above that the page sends beats and
  no other text, and says so.
- When the socket closes, the page first opens what has arrived before and hands it on, in order, and
  then takes the end. So an answer or a sealed goodbye right before the close is not lost. It sends
  nothing after the close. This may take 2,000 ms by either clock, then the end comes anyway.
- While a channel is open the page looks at both clocks at least every 5,000 ms and at each event after
  which the tab may have slept. A computer can sleep without such an event.
- A text that it does not know ends the connection. So does an answer to nothing that it asked, and
  a change of a view before the first view of this connection.

## Between relay and service

One WebSocket, the *link*, carries all browsers of a room. Each message is binary. Its first byte
is the kind, and `n` is the number of a browser in 4 bytes. Nothing protects this envelope: what a
relay does with it is noticed by the sealed frames.

| Kind | Name | Sent by | After the kind | Bytes in all |
| --- | --- | --- | --- | --- |
| 1 | `open` | Relay | `n`, digest of the knock | 37 |
| 2 | `data` | Both | `n`, one message from the browser or for it, at least 1 byte | 6 to 33,818 from the relay, 6 to 65,540 from the service |
| 3 | `closed` | Relay | `n` | 5 |
| 4 | `beat` | Both | nothing | 1 |
| 5 | `admit` | Service | `n` | 5 |
| 6 | `close` | Service | `n`, close code in 2 bytes | 7 |
| 7 | `knocks` | Service | 0 to 64 times a digest of 32 bytes and one byte: 0 for a browser, 1 for an enrolment | 1 to 2,113 |

- **Numbers.** `n` begins at 1 on each link and grows by one with each `open`. The service ends the
  link if it does not. The relay ends it when a browser would need a number above 2^32 - 1.
- **What a browser gets** is the content of `data` and nothing else of the link. Its handshake passes
  as `data` too, before `admit`.
- **`admit`** gives the browser its place, once for each number.
- **`close`** comes after everything the service has sent for that browser. The relay closes its
  socket when all of that has left. It answers nothing.
- **`closed`** comes once for each browser that ended in another way, after everything it had sent
  that still goes to the service. When the relay itself ends a browser, or the memory runs short, what
  was waiting is dropped.
- **`knocks`** is the whole list each time. The service sends it when it has taken the room and after
  each change. Until the first one no browser gets in. A digest that stays keeps its counts. The
  browsers of one that is gone are closed. So for each of them the service sends its goodbye, then
  `close`, and then the new list. Without the `close` a goodbye has 5 seconds to leave and not 30.
  An `open` that was on its way may still name a digest that is gone. That is no fault.
- **`admit` and the welcome.** The service sends `admit` before the welcome. A browser answers the
  welcome at once with its third message, and before `admit` the relay closes it for that with 4103.
- **Crossing.** The service may name a browser that has ended without its knowing. The relay ignores
  that. A number that it never told the service ends the link.
- **Faults.** A text message, an unknown kind, a kind of the other side, a wrong length, another
  value than those above, the same digest twice in a list, and a second `admit` for a browser that is
  still there end the link.
- **Turns.** Browsers with waiting messages take turns, one message each. The relay hands the next
  one to the socket of the link only while less than 65,536 bytes wait there.

**The beat.** Relay and service each send `beat` every 20,000 ms. Either ends the link when nothing
has come from the other for 60,000 ms, whatever its kind. At exactly 60,000 ms it ends. The relay
counts by its steady clock. If that gives no number, every bound counts as reached. For browsers the
sealed beat does this, and the relay takes no part.

When the link ends, all its browsers are closed and the digests are forgotten.

### Close codes

They are readable and a relay can forge them. A page may use them for a hint and decides nothing by
them: only a sealed `bye` is a goodbye of the service.

| Code | To | Meaning |
| --- | --- | --- |
| 1000 | Browser | The service has ended it |
| 1001 | Both | The relay stops. It cuts all sockets right after, so the code may not arrive |
| 4000 | Service | Replaced. The reason of the close is the process id of the new holder, 22 characters of base64url |
| 4001 | Service | A fault in the envelope |
| 4002 | Service | Nothing came for 60 seconds |
| 4003 | Service | The numbers are used up |
| 4100 | Browser | The service has gone or was replaced |
| 4101 | Browser | Not admitted in time |
| 4102 | Browser | A text message, an empty one or one that is too long |
| 4103 | Browser | Too many messages or bytes |
| 4104 | Browser | Admitted by the service, but there is no place |
| 4105 | Browser | Its knock is no longer in the list |
| 4200 to 4455 | Browser | The version of the service's channel, plus 4200 |
| 4500 to 4599 | Browser | Free for the service. None has a meaning yet |

In `close` the service may give 1000 and 4500 to 4599. A browser that is cut for the memory it takes
gets no code. Neither does one that goes on sending after its end, beyond its rate or its sizes, or either side
after [too many pings](#limits-of-the-app).
Where a code is sent, the relay cuts the socket if it is still open 5,000 ms later, or 30,000 ms
later after a `close` of the service, because a goodbye may still be on its way on a slow line.

### What the service allows a relay

The service trusts the relay with nothing but the delivery. A relay that keeps to none of these rules
costs it no more than this:

| What | Bound | Beyond it |
| --- | --- | --- |
| Handshakes that are not finished, for one digest | 4 | The new `open` is answered with `close` |
| `open` for one digest | 8 at once, one more each second. A new link begins with 8 | The same |
| `open` that names an unknown digest, or a link that is not open yet or not any more, or is refused by the two rows above | 200 in 10 seconds | The link ends |
| `data` and `closed` for a browser that has ended | 89,120 in 10 seconds, more than an honest relay can bring about | The link ends |
| A number that does not follow the last one, or one that was never told | none | The link ends |
| One message of the relay | 33,818 bytes, in at most 64 fragments | The link ends |
| Bytes of `data` that wait in the socket | 262,144. Beyond that nothing is sealed | The browsers' messages wait in front of the seal |
| Bytes of all other messages that wait there | 1,048,576 | The link ends |
| Time in which no whole message leaves, while one waits | 60,000 ms | The link ends |
| Answers to WebSocket pings that wait to be written | 10 | The next ping ends the link |
| Bytes that wait for one browser's page, and for all together | 2 MiB, and 64 MiB | That page is told `slow`. For all together, the page with most is cut |
| A goodbye behind a full window | 10,000 ms | The page is cut |
| Goodbyes to the browsers of digests that are gone, before the new list leaves | 2,000 ms | They are cut, and the list leaves |
| Enrolments that have finished the handshake | 1 | When the new one is accepted and still there, the older one is closed, and then the new one is admitted. Otherwise the older one stays |

Each waiting message counts 128 bytes more than its length. While a digest is on its way out, an `open` for
it is refused at once, before the relay has the new list. The service sends a list only when it differs
from the last one of this link.

An enrolment has the bounds of every digest: 4 handshakes that are not finished, 8 `open` at once and one
more each second. An unfinished one takes no place from anybody. The list names one enrolment at most. When
one ends, its digest stays in the list until its last message is out, or for 2,000 ms. A new link opens only
then, and until then its knock is unknown. The new list can also have to wait for the goodbye of a browser that
is removed meanwhile, so together it can take up to 4,000 ms. Its end is not a `bye`: a page that is too slow, or that is gone
from the list, is cut without a word. Nothing in the shipped program makes a link yet.

When access ends, by "Off" or a revoke, no list follows. The pages hear their goodbye, and 2,000 ms later
the service closes its connection to the relay. One that is not connected at that moment, or is lost meanwhile, is given
up at once. After "Revoke all" from a page they count from the answer to that
page, which can wait 8,000 ms for the credential store. Whoever turns access on again before that gets a new
connection, once the old one is gone. There are never two. A list that cannot be used ends remote access until the
program starts anew, because with the old one a removed browser would keep its place at the relay.

When the service ends a browser, what that browser had sent already still comes. The relay lets a browser
send 120 messages at once, so a low bound would let one enrolled browser end the link for all others.
The bound is therefore twice the worst that 8 browsers can do through a relay that keeps to its own limits.
Each has 26 connections in 10 seconds with 120 messages at once, and 60 a second in its 4 places. The 200
refused `open` add two messages each. The design had 1,000 here, which 9 connections of one browser passed
in about a second. An open enrolment is a ninth digest, and with it the bound is about 1.8 times the worst.

The relay of this project sends no WebSocket pings to the service, only `beat`. A proxy in between may send some.
Pings that arrive together count together, also when their answers are read. On a slow line an answer waits behind
the service's own data, for less than 120 seconds: what is being written and what is written next have less than 60
each. So a proxy that pings every 12 seconds or less often does not reach the bound that way. If the line to the
service also stalls, for less than 60 seconds, and then brings its pings at once, the same holds from 18 seconds on.

`beat` has no bound. It costs the service a clock reading, and a relay that sends nothing else gains
nothing by it.

The service lets in 8 browsers with 4 pages each. A fifth page takes the place of the page that has been silent
longest, if that is more than 30,000 ms, and is told `tabs` otherwise.

### Actions without a proof of their own

The limits above count what runs at the same time, and most actions take a few milliseconds. So the service also
counts them over time, before it asks whether the action is allowed and before it records anything.

| Limit | Value | Beyond it |
| --- | --- | --- |
| One browser, all its pages and sign-ins | 20 at once, and one more for every 6 seconds | 429 |
| All browsers together | 30 at once, and one more for every 3 seconds | 429 |

The numbers are the constant `freeActions` in `src/dashboard/host/access.ts`. An action takes one from each, or from
neither when one of the two is empty. So one browser can do 30 in its first minute and 10 in each one after it, and all
together 50 and then 20. The connection stays. The answer names which of the two it was, and that this attempt did
nothing. An earlier attempt of the same action may have worked.

- **What counts:** every action that brings no proof of its own, so also one that an earlier proof covers, one that the
  rule refuses, one that cannot be read, a repeat, and one from before the first view. Pausing or revoking one chat counts.
- **What never counts and is never refused for this:** "Freeze all", an action with its own proof, and `revoke_all`, which
  does not come this way. All three need a sign-in. "Freeze all" and `revoke_all` keep their places.
- The steady clock fills both. A clock that goes back, stands still or gives no number adds nothing. A start of the
  service fills everything.
- The page at the machine has no such limit.

**The same value again.** Each change of a tier, of a role communication limit or of the freeze raises the version of the
access rules, and that ends the approvals given before it. A remote browser that sends the tier or the limit that is
stored already gets its receipt, and the version stays. The page at the machine goes on saying who really set the tier.
"Freeze all" from a remote browser while everything is frozen also keeps the version, and it leaves no row in the
history. So "Revoke all" with a freeze leaves only the record of the revoke when everything was frozen before. At the
machine a repeated freeze raises the version, so a "Resume" dialog that was open before it is out of date.

**Every freeze ends what could lift it.** Wherever it comes from, and also when everything is frozen already, it ends
every time after a proof and every open request for a proof of an action. These requests are only in the memory of the
service, so no new version is needed. A resume that waits for its touch is refused after it, and the page hears that
something changed meanwhile. A request for a sign-in stays, because a sign-in lifts nothing. The messages are told of each
freeze again.

A repeated freeze from a remote browser leaves no receipt, so the same request sent again after a resume freezes again.
The page never resends it by itself. Only the operator does, after a lost answer.

### Limits of the relay

| Limit | Value | Beyond it |
| --- | --- | --- |
| Rooms in the configuration | 1 to 16 | The relay does not start |
| Offered names of an upgrade | 512 characters together | 403 |
| Right claims for one room | 8 at once, and one more for every 5 seconds | 429 |
| Digests in one list | 64 | The link ends |
| Admitted in one room | 32 browsers and 1 enrolment | 503, or 4104 |
| Admitted for one knock | 4, for an enrolment 1 | 4104 |
| Not yet admitted, for one knock | 4 | 503 |
| Time until `admit` | 10,000 ms. At 10,000 it is over | 4101 |
| Before `admit`, from one browser | 2 messages of at most 64 bytes | 4103 for a third, 4102 for a longer one |
| New connections of one knock | 8 at once, and one more for every second | 503 |
| Open connections of browsers in one room | 240, with those that are ending or have another version | 503 |
| Message from an admitted browser | 1 to 33,813 bytes | 4102 |
| Rate from one admitted browser | 120 messages and 524,288 bytes at once, and 60 and 262,144 more for every second | 4103 |
| Waiting for one browser | 524,288 bytes, twice the window | That browser is cut |
| Waiting in one room, in both directions | 16,777,216 bytes | The knock that holds most there loses its largest connection |
| Waiting in the whole relay, in both directions | 67,108,864 bytes | The same, in the room that holds most |
| Waiting for the service, from one browser | 131,072 bytes | The relay stops reading from that browser while its next message might not fit |
| The same, with what was read already | 262,144 bytes | That browser is cut |

**What counts as waiting.** Each message counts 128 bytes more than it is long, or many small ones
would take memory that no limit sees. A full window of 1,024 small frames still fits. What was
already handed to the socket of the link does not count.

**All connections of one knock count together** when a room or the relay is full, also those that
are ending. A browser with one large connection does not pay for two others with many small ones.

**The 240 connections of a room** are a sixteenth of the [WebSockets of the relay](#limits-of-the-app). A
place is free as soon as the service has sent `close`, but the connection may stay for 30 seconds more, and
a new list of knocks begins with fresh rates. Without this bound the holder of one room key could take
every WebSocket and shut out the other rooms. The connections of the service itself do not count, so a
full room does not keep it out. The rate of its claims bounds them.

**Before `admit`** a browser needs messages 1 and 3 of the handshake, and an enrolment has the same
sizes. So it gets no more, and somebody with a stolen knock but no key sends the service 128 bytes
for each connection. The rate of an admitted browser begins with its admission.

**A knock whose four places are taken** still gets a fifth to an eighth connection, each not yet
admitted and with those small limits. Every later one gets 503. When the browser of the new one has
proven its key (message 3 and H4), the service closes the one of that browser that has been silent
longest and admits the new one, or refuses it with a sealed reason. If a room is full with others,
that cannot help, and the answer is 503. **This is a choice that the owner still confirms.** One place
of the design refused the fifth with 503. A phone that returns would then wait up to a minute for
its dead tabs.

A place is free again when the service sent `close` or the relay has handed `closed` to the link. All
rates fill evenly up to their most, by the steady clock. A connection that was refused with 503
takes nothing from the rate. The relay cannot read frames, so the rate is all that junk costs an
admitted browser here. The service ends it at the first text that may not come.

### The relay as its own app

The relay speaks plain HTTP/1.1. Something in front of it ends TLS. These rules stand beside
[Q1 to Q3](#asking-for-a-challenge) and those of an [upgrade](#where-an-upgrade-request-goes).

**One connection, one answer.** Every answer also has the line `Connection: close`, and the connection
ends after it. What else came on it is not looked at. The body of a request is never read, so a request
with a large body may lose its answer: the system resets a connection that ends with unread bytes. A refusal
has `Content-Length: 0` and `Cache-Control: no-store`, and besides these only the lines that this
document names.

**Q1 also covers the target.** One that does not begin with `/` names a host itself, as in
`GET https://...` or `CONNECT`. It gets 421, whatever `Host` says.

**A request that is no right HTTP** gets 400, also one with a header that is folded over two lines. One
that is too large gets 431, and one that is too slow 408. No `Host` was looked at then, and the answer
is as empty as every other refusal.

**An upgrade** is a request with exactly one `Upgrade: websocket`, in any letters, and `upgrade` in
`Connection`. An upgrade to something else, or with two such lines, counts as an ordinary request. After the target and the method, and before the offered names and the claim, the
relay checks that the request is HTTP/1.1 and no other version, that there is exactly one right
`Sec-WebSocket-Key`, exactly one
`Sec-WebSocket-Version` with 13, and neither `Content-Length` nor `Transfer-Encoding`. Else the answer is
400. So nothing of a claim or a rate is used up by a request that could not become a WebSocket.
The claim and the origin count only when each comes in exactly one line.

**Behind a proxy**, if the configuration says so, a request came over https only when it has exactly
one `X-Forwarded-Proto` with `https` or `wss`. Every other one gets 308 to `https://` with the relay's
name, right after Q1, also an upgrade. The address in it has the target of the request only if
the relay serves that target. Otherwise it is `/`. Without that configuration the relay does not read the
header. It reads no other header of a proxy. It neither uses nor keeps the address of a client.

**The page.** The relay reads the folder of the built page once, at its start, and serves each file under
its exact path. The page itself is at `/` only. There is no decoding, no query and no list of files.
Any other path gets 404, and any other method than `GET` 405. A link, a kind of file that it does not
know or a page that is no fresh build keeps the relay from starting. Files whose name begins with a
dot are left out. It has at most 512 files and 67,108,864 bytes. If the page lies on another host, every path of a page is a 404.

The page names the relay and its rooms in two tags, `agentrelay-relay` with the address of the
WebSocket and `agentrelay-workspace` with the workspace ids, separated by spaces. Its first tag is its
policy. Each file comes with these headers:

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | `default-src 'none'`, only the own origin for scripts, styles, pictures, fonts and the manifest, no worker, no base, no form, no frame around it, and `connect-src` with the relay's WebSocket alone |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy` | `same-origin` |
| `Strict-Transport-Security` | `max-age=31536000` |
| `Cache-Control` | `no-store`. For the files directly in `assets/`, which the build names after their content, `private, max-age=31536000, immutable` |

#### Limits of the app

| Limit | Value | Beyond it |
| --- | --- | --- |
| Time for the headers of a request | 5,000 ms, looked at every 1,000 ms | 408 |
| Time for an answer to leave | 30,000 ms | The connection is cut |
| Target and headers of a request | Fewer than 24,576 bytes together, without the `: ` and the line ends | 431 |
| Connections that are no WebSocket | 256 | The oldest without an answer is cut. If more than 128 have an answer on its way, the oldest of those |
| WebSockets | 3,840 | 503 |
| Connections in all | 4,352 | The new one is closed without an answer |
| Files that the system lets the process open | At least 4,500 | The relay does not start |
| Pings and pongs of one WebSocket | 10 at once, and one more for every second | It is cut without a code |
| Pieces of one message | 64 frames, and 1,024 parts as they come from the network | 4102, or 4001 for the service |

**The open files** are one for each connection and some for the program itself. Below that number the
system drops new connections before the relay hears of them. It could neither cut an old one for them nor
log anything. If the system does not tell the number, the relay logs that once and starts.

**Which connection is cut.** Silent ones do not push out a page that is on its way. Answers that nobody
reads give way once they are more than half of the places, so that they do not keep new requests out.

There is no limit for each address. Behind a proxy all clients have the same address, a mobile
network puts many people behind one, and an attacker can have very many.

A frame that is no right WebSocket frame, and a message above the limit of the library, get the same
code as a message that is too long. A side that has closed and does not end its connection is cut
5,000 ms later.

## What the relay sees

| It sees | It cannot learn |
| --- | --- |
| Workspace id, network addresses, type of browser, origin of the page | The view, actions, replies, history |
| Which knock connects. That is a lasting pseudonym of each browser, also for the host that ends TLS | Names and public keys of browsers |
| How many browsers are enrolled, and when one is added or removed | Who they are |
| When an enrolment is open, and which new digest follows it | Whom it is for, and the secret of the link |
| Number, size, direction and time of frames | Kind and content. It can guess: a large burst is a view, a short frame every 20 seconds a beat |
| When the service is connected, so roughly when the computer is on | What the agents do. Many small frames suggest activity |
| The version of the channel | |

There is no padding.

### After a theft

| Stolen | Recorded traffic of the past | From then on |
| --- | --- | --- |
| Service key | Stays sealed | The thief can pose as the service to browsers if he also controls the relay or has the room key. He then also reads what the operator types, in #49 the password too. He cannot pose as a browser |
| Browser key | Stays sealed | With its knock he is that browser until it is removed at the machine. He cannot pose as the service |
| Both | Stays sealed | Both of the above, and so a full man in the middle |
| Keys of an open connection | That connection only | That connection only |
| Knock | Nothing | He can use up the attempts of that one browser. No view, no action |
| Link of an enrolment, while it is open | Stays sealed | He can be the browser that is enrolled, but only if the operator confirms his fingerprint at the machine. When two browsers use the link, it ends for both. With the knock alone he can use up the attempts, and the operator makes a new link |
| Memory of the relay | Nothing | It holds sealed frames on their way, digests, and a knock for the moment of its connection. A digest is worth nothing, a knock what the row above says |
| Room public key | Nothing | Nothing. AgentRelay does not log it. A proxy that keeps the header of a claim has it, which is harmless |
| Room private key | Nothing | He can take the place and hold it, so remote access is lost. He reads nothing. The other rooms of the relay go on. The remedy is a new room key, and with it a new workspace id, a new configuration of the relay and a new enrolment of every browser |

"Stays sealed" rests on X25519. A future quantum computer could open recorded traffic.

## Departures from Noise

The cryptography is unchanged. These things are added, as section 13 of the
specification leaves them to the application:

| Addition | What it means for published analyses of XK |
| --- | --- |
| The header of 5 bytes | It is payload |
| `seen` and the age | They can only end a connection. No published analysis covers them |
| A last frame, and no rekeying | Nothing changes |
| Knock and claim, before Noise | They share no key with the channel. A failure there costs a place |

Such analyses cover the pattern and not our code. They are about `XK`. An enrolment is `XKpsk3`, the same
pattern with a shared key at the end, and this table says nothing about analyses of that one.

## Test vectors

They are in [`tests/ar11-vectors`](../../tests/ar11-vectors). All keys are made up.

| File | Content |
| --- | --- |
| `published.json` | The vectors of cacophony and snow for the protocol name of a channel |
| `published-enrol.json` | The vector of cacophony for that of an enrolment |
| `handshake.json` | One handshake with every value, and messages that must fail with H1 to H4. In `enrol` the same for an enrolment |
| `frames.json` | Frames of that connection in both directions with a message of 1 MiB, and frames that must fail |
| `rules.json` | Window, reports, beats and delay, as events with two clocks |
| `claim.json` | Workspace id, signed bytes, the header of a claim, what a browser offers, and claims that must fail with C0 to C5 |

An implementation passes when it gives every value and refuses every bad input at the
number that is named.

**Frames.** Above 512 bytes only size and SHA-256 are given. The text is written as pieces:
each is repeated as often as the number beside it says. The frames that must fail are each
seen alone, with `lastSeen` as the highest `seen` received before and `sentByReceiver` as the
number of frames the receiver had sent. Their age is 0.

**One fault each.** `madeWith` and `signedAs` hold the value with which a bad message or claim
would have been right. The rows named "Order" have two faults, and the check that comes first must
be the one that fails. In `enrol` the row "Message 1 of a channel" is wrong in several ways: name,
prologue and the mixing of the ephemeral key. A relay can really send it. A second value of `serviceEphemeral` is that of the receiving service.

**Claims.** `now` is the relay's steady clock since its start. It is large so that the end needs
more than four bytes. `holder` is who has the room: nobody, a process, by its id. `status` is the
answer, where 101 stands for a place that was given. `relay` holds sequences with one relay: it
is asked for a challenge (`ask`), gets a `claim` or starts anew (`restart`). There `at` is the
wall clock and the steady clock since the start, and `mac` the key of the HMAC from then on.

**Rules.** `at` is what the wall clock and the steady clock show since this end sent its
last handshake message: message 3 at the browser, message 2 at the service. At each event
the clocks are set first, then the browser looks at its deadline, then the event happens,
then the browser looks whether a report is due. `times` repeats an event at the same moment.

| Event | At | Meaning |
| --- | --- | --- |
| `frame` | both | A frame arrives. `tag: false` means that its tag is wrong, and `beat` that its text is a beat, which a browser answers |
| `time` | browser | Only the clocks change |
| `say` | browser | A message is handed over |
| `hold`, `release` | browser | The queue stops, or goes on and leaves |
| `drop` | browser | A waiting message is dropped from the queue |
| `send` | service | The service tries to send a frame. One that must wait is not kept |
| `door` | service | The door has started |

`then` is the result. `end` is the number of the failed check or N5, and `by` says which
rule it was: `size`, `tag`, `kind`, `seen`, `age`, `deadline`, `messageBytes`, `beats` or
`pause`. `deadline` is check 6 without a frame. `answer` is the `seen` of the answer to a
beat. `reports` lists the `seen` of each report that the browser hands to its queue, `left`
those of all messages that leave it, `seen` that of the message handed over, and `message`
the size of a finished message.

**Not in the vectors.** The step that builds the channel tests these:

- the times of beats, and the end when two were not answered
- `handshakeMs`, `unopenedBytes` and text messages of the WebSocket
- the 32 texts, the 8,192 bytes and the kinds before the first view
- UTF-8 that is wrong only after the parts are joined
- the digests of old ephemeral keys, and a browser key with the knock of another browser (H4)

The order in which several connections send is no part of the protocol.

**Cases for the step that builds the relay.** They need a server, so no vector holds them:

| Case | Expected |
| --- | --- |
| Q1: no `Host`, where Node does not answer 400 by itself, two of them, capitals, a dot at the end, a wrong port | 421 |
| Q1: another name, with the relay as its own app | 421, but for `GET /health` |
| Q1: another name, with the relay attached to an app | The app gets the request untouched, and the relay answers nothing |
| Q2: `/Challenge`, `/challenge/`, `/challenge?`, `/challenge?a=1`, an encoded letter | 404 |
| Q3: `HEAD`, `POST`, `OPTIONS` | 405 with `Allow: GET`, no body |
| Q1 before Q2 and Q2 before Q3: two faults at once | The status of the first |
| A good request, also with a body | 200, the five lines above, 56 bytes. The body of the request is not read |
| T1: 204, 301 to a good answer, 401, 500 | Nothing signed, no second address asked, a new try after the usual wait |
| T2: `Content-Encoding: gzip`, and `identity` | The same |
| T3: 0, 55 and 57 bytes, and a body without an end | The same. Reading stops at the 57th byte |
| An answer whose last byte comes after 5,000 ms, one that never begins, and a connection that is never made | The same |
| An upgrade to `/challenge`, `/x` or `/?a=1` with a right claim or knock | 404, and no place is given |
| An upgrade at `/` with no name, an unknown first one, `agentrelay.room.1` with a second name, or a browser or an enrolment with two or four names. Each with and without a right claim | 403, and no place is given |
| A browser or an enrolment with three right names and a right claim | The same |
| A claim that gets 403, 401, 409 or 429 | No body, and the service waits as the table says. Only the 401 has `WWW-Authenticate: AgentRelay-Claim` |
| A claim that gets 301 to another host, 404, 421, 502 or 503, and one with takeover that gets 409 | The other host hears nothing. A new try with a new challenge after the usual wait |
| The same claim twice at once | One place. The other gets 401 |
| Nine right claims for one room at once | The ninth gets 429. It is not remembered, and the present holder stays |
| Offered names of 513 characters together, and 16,384 that are mostly spaces | 403 |
| Claims that fail at each of C0 to C4, and one that gets 409 | Only the one with 409 is remembered. The list is empty again after 30 seconds |
| A claim with takeover that fails a check, and one whose socket closes before it has the place | The present holder stays |
| Every refusal and error of the relay | The claim header and the offered names are in no log and no error |
| A restart of the relay between challenge and claim | 401, and the service is back after its usual wait |
| The sequences of `relay`, with a wall clock that is moved | As in the file |
| Each reason for which a browser is refused | The same 403, and the service hears nothing |

**Enrolment.** `enrol` in `handshake.json` begins with the secret of a link and what is derived from
it. In its H4 the list holds the browser of the channel in the same file. The published vector covers
the steps of the pattern, with payloads and a prologue of its own. Our prologue, the
derivation from the secret and the messages that must fail are only in our file. They rest on this text,
the generator and the check with `node:crypto`.

### Making them again

```
python3 -I tests/ar11-vectors/generate.py
python3 -I tests/ar11-vectors/generate.py --check
```

The second form only compares. It needs Python 3.9 or newer, Node on the PATH and no
package, and takes less than a minute. No test starts it.

The generator shares no code with the product. X25519, Ed25519 and AES-256-GCM are written
out in it. Before it writes, it must reproduce the examples of RFC 7748 with its 1,000
rounds, two of RFC 8032, three of the GCM specification and the three published Noise vectors. Then
it compares each of the three with `node:crypto` on 1,000 random inputs. If anything differs,
it writes nothing. Change it from this document and never from the TypeScript code.

`tests/ar11-vectors.test.ts` reads the files and checks them with `node:crypto`. It also
compares the numbers of this document with `channel.ts`.

## Decided points

The design allowed two readings at these points or said nothing. They are decided as they stand
above.

| # | Point | Taken | Turned down |
| --- | --- | --- | --- |
| P1 | Last frame. One place says at most 2^20, another that the connection ends before frame 2^20 | The highest number is 1,048,575 | 1,048,576 |
| P2 | Clock for the rate of early beats | The steady clock alone. A wall clock that is set ahead earns nothing | The larger of both, as for ages |
| P3 | Number of the check for a message that is too large, for bad UTF-8 and for a beat too many. The table of checks named none | 7, the use of the body | 3 for the message that is too large. It ends the connection either way |
| P4 | The longer bound at exactly 60,000 ms after the last part | It is over | It still holds, as an age of 60,000 ms passes |
| P5 | A frame with a newer `seen` arrives after the deadline, but before the timer ran | The connection ends | The frame moves the deadline |
| P6 | The end of a challenge: clock, unit and last moment | The relay's steady clock since its start, in milliseconds, for the end, for C3 and for forgetting. Over at its end | The wall clock. Set back, it could revive a used challenge |
| P7 | How the fields of a claim travel. The design says "in" the WebSocket | In one header of the upgrade request | As the first message. Strangers could then fill waiting places |
| P8 | What the digest of a knock is over | The 32 bytes | The text of 43 characters |
| P9 | Where the shared values live. The relay's package imports nothing from `src/` | One file without imports in `dashboard/src/live/contracts/`, for all three | A copy in the relay's package |
| P10 | N5 while the browser's longer bound holds | 60,000 ms, as always | The bound of that moment, so 120,000 ms |
| P11 | Path and form of the answer that gives a challenge, and the target of an upgrade | `/challenge`, 56 raw bytes, and `/` | The design said nothing |
| P12 | What a refused claim is told | 403, 401, 409 or 429. After 429 the service asks for a new challenge after its usual wait, and after 5 seconds at the earliest | One status for all. A service would then wait a minute after a restart of the relay |
