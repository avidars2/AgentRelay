# AR11 · The sealed channel between a browser and the service

This is the protocol of [#48](https://github.com/avidars2/AgentRelay/issues/48),
written so that somebody can build a second implementation from it. Two programs
speak it: the page in an enrolled browser away from home, and the local
dashboard service. A relay forwards every byte and can read none of the content.
Follow the [AR11 brief](../milestones/AR11.md) and the
[decision record](../adr/0003-remote-operator-access.md).

Nothing in the product uses this yet. So far there are this document, the shared
values in [`channel.ts`](../../dashboard/src/live/contracts/channel.ts) and the
[test vectors](#test-vectors).

**P1** to **P9** mark places where the design allowed two readings. Where one of
them is stricter, this document takes it. They are listed under
[points to confirm](#points-to-confirm).

## Rules for the whole document

- All numbers in frames are unsigned and big-endian. `||` joins bytes.
- Sizes of frames are those of the **sealed** frame, unless the text says body.
- Times are whole milliseconds.
- Both ends watch two clocks: the wall clock, and a steady clock that nobody can
  set. *Time since* an event is the larger of what the two clocks say, and a
  negative result counts as 0. A phone's steady clock may stop while it sleeps,
  and its wall clock may be set back, so neither is enough alone.
- The first error ends the connection. Nothing is retried or skipped, the other
  side is told no cause, and the keys are dropped.

## Values

| Name | Value | Meaning |
| --- | --- | --- |
| `channelVersion` | 1 | It is part of the labels below. Nothing is negotiated |
| `handshakeMs` | 10,000 | The whole handshake must end within this time |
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
| `unopenedBytes` | 2,359,296 | A browser that has received more than this and not opened it ends the connection. It is 2.25 MiB, nine windows |
| `lastFrame` | 1,048,575 | Highest number of a frame in one direction. **P1** |
| `beatMs` | 20,000 | Time between two beats of the service |
| `ageMs` | 60,000 | Three beats. The bound for an age |
| `largeAgeMs` | 120,000 | Six beats. The browser's bound while a large message arrives |
| `challengeMs` | 30,000 | Life of a challenge of the relay |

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

The room key and the knock belong to the [place at the relay](#the-claim). They
open and seal nothing.

### Prologue

Both ends mix these 53 bytes into the hash before message 1. They are never sent.

| Offset | Bytes | Content |
| --- | --- | --- |
| 0 | 20 | `AgentRelay channel 1` |
| 20 | 1 | 0 |
| 21 | 32 | workspace id, raw |

Another version, another workspace or the label of an enrolment makes message 1
fail. An enrolment (#49) uses the label `AgentRelay enrol 1` and the pattern
`Noise_XKpsk3_25519_AESGCM_SHA256`. #49 describes it.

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

Each is one binary WebSocket message. Payloads are empty.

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

The receiver of a message checks in this order.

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

## Sealed frames

After message 3 each binary WebSocket message is one frame. It is the AES-256-GCM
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
parts carry the same `seen`. Parts of two messages never mix. The receiver joins the
bodies and checks the UTF-8 only then, because a cut can go through a letter. A
message of 1,048,576 bytes makes 17 parts: 16 full ones and a last with 352 bytes. A
part that would make the joined message larger ends the connection.

**Content.** The texts are the JSON frames of
[`wire.ts`](../../dashboard/src/live/contracts/wire.ts). The reasons in a sealed
`bye` are `expired`, `shutdown`, `slow`, `tabs`, `busy`, `locked`, `revoked`,
`removed`, `signed_out`, `off` and `idle`. Only a sealed `bye` is a goodbye of the
service. A closed socket alone says nothing about it.

**No compression**, neither before sealing nor by the WebSocket. It would show
content through sizes.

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
connection. Opening is strictly one frame after another too.

## The window and reports

**The window.** *Unreported* are the frames of the service with a number above the
highest `seen` it has received on this connection. The service sends its next frame
only if the unreported ones and this one together are at most 262,144 bytes and at
most 1,024 frames. Otherwise the connection waits. It is not closed for that.

**A report** is the text `{"type":"beat"}`, exactly these 15 bytes, so 36 sealed. What
it reports is its `seen`. The answer to a beat is the same text and is therefore a report too.

The browser keeps `reported`: the highest `seen` among the frames it has sent or that
wait in its queue. A frame that is dropped from the queue no longer counts. It looks
at the frames it has opened with a number above `reported` and sends a report as soon
as one of these is true:

- their sizes together are at least 131,070
- there are at least 512 of them
- at least 10,000 ms have passed since the first of them was opened

An action carries the `seen` of its press. Frames opened after the press stay
unreported and go on counting. An action takes its place in the queue at the press.
If it joined later, a newer report could leave before it. Then `seen` would fall, and
check 4 would end the connection.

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

Before the door has started, the channel takes every `beat` of the browser for itself.
Eight may come at once, and one more is earned every 5,000 ms of the steady clock
(**P2**), up to eight. One beat beyond that ends the connection, so the ninth at once
does. After the door has started there is no such rate.

### What a browser may send before its first view

| It waits for | What passes | Who takes it |
| --- | --- | --- |
| Its first view, with a session | `intent` | The door, with all its checks |
| Its first view, with a session | `revoke_all`, `sign_out`, `prove_begin`, `prove` | #49 |
| A sign-in, on a locked page | the kinds that #49 names | #49 |
| An enrolment | the kinds that #49 names | #49 |

`beat` always passes, at the rate above. Everything else ends the connection, also
`resync`, `history` and the kinds of another row. An `intent` may be as large as
always, the others have at most 8,192 bytes. A browser may send at most 32 texts
before its first view, beats not counted. This table is not in the vectors.

No view and no history leaves before the door has started. The door decides about an
`intent` in the same way before and after the first view.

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
| 7 | The frame now counts as opened, and its body is used. Ends if the joined message is larger than 1,048,576 bytes, if it is no UTF-8, or at a beat beyond the rate | yes | yes |

An age equal to the bound passes. One millisecond more does not. The place of the last
three errors in check 7 is **P3**.

### The browser's bound and deadline

The bound is 60,000 ms. It is 120,000 ms from the opening of a first part (kind 0)
until 60,000 ms after the last part of that message was opened. At exactly 60,000 ms the
longer bound is over (**P4**). The first part itself is checked with the bound before it.

The browser also looks at `age(highest seen received)` by a timer and whenever the tab
wakes. Above the bound it ends the connection. A frame that arrives late cannot move this
deadline, because only a higher `seen` does. When the longer bound ends and the age is
above 60,000 ms, the connection ends at once. When a frame arrives, the deadline is looked
at first (**P5**).

The page calls itself *live* while the age is at most 60,000 ms. Above that, under the
longer bound, it is *updating*, and what it shows can be two minutes old.

### What this gives

| What | Bound |
| --- | --- |
| An action starts | at most 60 seconds after the press |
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
5. Before it seals, an end closes the connection if more than 60,000 ms have passed since
   it last sent something. An open connection sends about every 20 seconds.

Only the service's fresh key stops a replayed handshake. If it repeated its ephemeral
key, a relay could replay messages 1 and 3 of an old connection, and both transport keys
would return. So the service remembers digests of its last 4,096 ephemeral public
keys and ends remote access with an error if one comes again.

**Not protected:** a saved state of a running machine that is brought back. Its memory
returns with live keys and counters, and it can seal another frame under a used number.
Rule 5 catches this only if more than a minute has passed. Two running copies of one
process also have the same process id, so neither gives way at the relay. A machine that
was shut down before it was saved is safe.

## The claim

The relay gives the service's place in a room only to the holder of the *room key*, an
Ed25519 key. The relay knows its hash, the *workspace id*:

```
workspace id = SHA-256("AgentRelay room 1" || 0x00 || room public key)
```

It has 32 bytes and is written as 43 characters of base64url without padding.

**The challenge.** The service asks the relay for one with a GET. It has 56 bytes:

| Offset | Bytes | Content |
| --- | --- | --- |
| 0 | 16 | random |
| 16 | 8 | its end, 30,000 ms ahead, in milliseconds since 1970 by the relay's wall clock (**P6**) |
| 24 | 32 | HMAC-SHA-256 over the first 24 bytes, under a key that the relay draws at each start |

The relay stores nothing for it. The answer has `Cache-Control: no-store`, or a proxy
could hand out a used one. To the service the challenge is 56 bytes without a meaning.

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

The service then opens a WebSocket with the subprotocol `agentrelay.room.1` and hands
over room public key, challenge, signature, process id, version and takeover. How these
fields travel is still open (**P7**). The relay checks in this order and gives the place
only after the last check:

| # | Check |
| --- | --- |
| C1 | The hash of the room public key is a workspace id in its configuration |
| C2 | The HMAC of the challenge is its own |
| C3 | The challenge has not ended. At its end it has (**P6**) |
| C4 | The signature is right, over the relay's own name and the fields as they were sent |
| C5 | This challenge was not used. A used one is remembered until its end |

**When the room is taken.** With takeover the present holder is closed as "replaced".
Without it the claim succeeds only if the room is empty or its holder has the same process
id. A replaced service does not take over again until it is started anew.

**Versions.** If the service's channel version differs from the browser's, the relay may
tell a browser with a valid knock. A relay can forge this hint, so it decides nothing.

**The knock.** A browser shows the relay 32 random bytes, its knock, and the relay compares
their SHA-256 with the digests that the service gave it. The hash is over the 32 bytes and
not over their text (**P8**). The service knows which browser key belongs to which digest,
see H4.

## What the relay sees

| It sees | It cannot learn |
| --- | --- |
| Workspace id, network addresses, type of browser, origin of the page | The view, actions, replies, history |
| Which knock connects. That is a lasting pseudonym of each browser | Names and public keys of browsers |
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
| Both | Stays sealed | Both of the above |
| Keys of an open connection | That connection only | That connection only |
| Knock | Nothing | He can use up the attempts of that one browser. No view, no action |
| Room public key | Nothing | Nothing. It still belongs in no log |
| Room private key | Nothing | He can take the place and hold it, so remote access is lost. He reads nothing. The remedy is a new room key, and with it a new workspace id, a new configuration of the relay and a new enrolment of every browser |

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

Such analyses cover the pattern and not our code.

## Test vectors

They are in [`tests/ar11-vectors`](../../tests/ar11-vectors). All keys are made up.

| File | Content |
| --- | --- |
| `published.json` | The vectors of cacophony and snow for this protocol name |
| `handshake.json` | One handshake with every value, and messages that must fail with H1 to H4 |
| `frames.json` | Frames of that connection in both directions with a message of 1 MiB, and frames that must fail |
| `rules.json` | Window, reports, beats and delay, as events with two clocks |
| `claim.json` | Workspace id, signed bytes, knock, and claims that must fail with C1 to C5 |

An implementation passes when it gives every value and refuses every bad input at the
number that is named.

**Frames.** Above 512 bytes only size and SHA-256 are given. The text is written as pieces:
each is repeated as often as the number beside it says. The frames that must fail are each
seen alone, with `lastSeen` as the highest `seen` received before and `sentByReceiver` as the
number of frames the receiver had sent. Their age is 0.

**One fault each.** `madeWith` and `signedAs` hold the value with which a bad message or claim
would have been right. A second value of `serviceEphemeral` is that of the receiving service.

**Rules.** `at` is what the wall clock and the steady clock show since message 3 was
sent. At each event the clocks are set first, then the browser looks at its deadline, then
the event happens, then the browser looks whether a report is due. `times` repeats an event at the
same moment.

| Event | At | Meaning |
| --- | --- | --- |
| `frame` | both | A frame arrives. `tag: false` means that its tag is wrong, and `beat` that its text is a beat |
| `time` | browser | Only the clocks change |
| `say` | browser | A message is handed over |
| `hold`, `release` | browser | The queue stops, or goes on and leaves |
| `drop` | browser | A waiting message is dropped from the queue |
| `send` | service | The service tries to send a frame. One that must wait is not kept |
| `door` | service | The door has started |

`then` is the result. `end` is the number of the failed check, and `by` says which rule it was.
`deadline` is check 6 without a frame. `reports` lists the `seen` of each report that the
browser hands to its queue, `left` those of all messages that leave it, `seen` that of the
message handed over, and `message` the size of a finished message.

The order in which several connections send is not in the vectors, and neither are the times
of beats and rule 5 for nonces.

**Enrolment.** `enrol` in `handshake.json` is the place for the `XKpsk3` vectors of
[#49](https://github.com/avidars2/AgentRelay/issues/49). It is empty.

### Making them again

```
python3 -I tests/ar11-vectors/generate.py
python3 -I tests/ar11-vectors/generate.py --check
```

The second form only compares. It needs Python 3.9 or newer, Node on the PATH and no
package, and takes less than a minute. No test starts it.

The generator shares no code with the product. X25519, Ed25519 and AES-256-GCM are written
out in it. Before it writes, it must reproduce the examples of RFC 7748 with its 1,000
rounds, two of RFC 8032, three of the GCM specification and both published Noise vectors. Then
it compares each of the three with `node:crypto` on 1,000 random inputs. If anything differs,
it writes nothing. Change it from this document and never from the TypeScript code.

`tests/ar11-vectors.test.ts` reads the files and checks them with `node:crypto`. It also
compares the numbers of this document with `channel.ts`.

## Points to confirm

The design allowed two readings at these points. Where one is stricter, it stands above.

| # | Point | Taken | The other reading |
| --- | --- | --- | --- |
| P1 | Last frame. One place says at most 2^20, another that the connection ends before frame 2^20 | The highest number is 1,048,575 | 1,048,576 |
| P2 | Clock for the rate of early beats | The steady clock alone. A wall clock that is set ahead earns nothing | The larger of both, as for ages |
| P3 | Number of the check for a message that is too large, for bad UTF-8 and for a beat too many. The table of checks named none | 7, the use of the body | 3 for the message that is too large. It ends the connection either way |
| P4 | The longer bound at exactly 60,000 ms after the last part | It is over | It still holds, as an age of 60,000 ms passes |
| P5 | A frame with a newer `seen` arrives after the deadline, but before the timer ran | The connection ends | The frame moves the deadline |
| P6 | The end of a challenge: unit and last moment | Milliseconds since 1970. At its end it is over | Seconds, or valid at its end too |
| P7 | How the fields of a claim travel. The design says "in" the WebSocket | Open until the relay is built. The place is given only after all checks | In the subprotocol header of the upgrade, or as the first message |
| P8 | What the digest of a knock is over | The 32 bytes | The text of 43 characters |
| P9 | Where the shared values live. The relay's package imports nothing from `src/` | One file without imports in `dashboard/src/live/contracts/`, for all three | A copy in the relay's package |
