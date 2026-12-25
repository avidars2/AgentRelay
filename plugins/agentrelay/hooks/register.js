// Wakes this chat when a message waits for it. Holds the connector's own tool
// `listen` open, which costs no model turn. When that says that a message
// waits, submits the same fixed notice as a prompt of this plugin. After the
// client has shortened the conversation, one more fixed line goes with the next
// prompt, typed or submitted here, because the service cannot see that the chat may
// have lost its role prompt. Nothing but these two is ever submitted, logged or
// kept, and the environment is never read.
//
// Claude Code loads this file only when every function that is given `$` is
// declared at the top of it. A file that it refuses shows the user nothing.
const NOTICE = 'AgentRelay: a message waits. Call the inbox tool of agentrelay.'
const SHORTENED = 'AgentRelay: this conversation was shortened. Call the status tool of agentrelay to read your role prompt again.'
// How the answer begins when a call ends and no message came.
const NOTHING = 'AgentRelay: nothing waits yet'
const TICK_MS = 1000
// Ticks without a call after one that ended sooner than this, so at least five
// seconds. After a longer call the next one follows at once, because no text can
// wake the chat between two calls.
const PAUSE = 6
// Claude Code moves a call that lasts two minutes to the background, and its end
// then starts a model turn. The connector ends each call well before that. If it
// does not, the next call begins after this many ticks and makes it end the old
// one.
const LIMIT = 95
// Calls that may be open at once: the current one and one that was given up.
const MOST = 2
// Ticks without a call after the client itself answered for one that was given
// up. It keeps that call in the background, so the connector is stuck and each
// further call could start a turn when it goes on or ends.
const STUCK = 300
// One notice a minute at most, also where the service allows more wake-ups.
const SUBMIT_MS = 60_000
// The service counts a notice as unread by then.
const OWED_MS = 60 * 60_000

let current = null // the listening that counts, with the ticks of its call and the one at which that began
let open = 0 // listenings that are not over, also one that was given up
let pause = 0 // ticks to wait before the next call
let submitting = false // a submit waits until the chat is idle
let owed = false // a notice that has not entered the chat yet
let since = 0 // when it came
let last = -Infinity // when a notice last did
// The user pressed Stop. Nothing is submitted before their next prompt.
// A prompt that the client makes itself, such as a notice from a background
// task, ends this too. The client then refuses once more, which costs nothing.
let held = false
let joined = false // the connector listens for this chat, as far as its last answer said
let shortened = 0 // how often the client has shortened the conversation of a joined chat
let told = 0 // how many of those the line has reached the chat for
let sent = 0 // the same, also counting a prompt with the line that is still on its way

const isNotice = result => !!result && !result.isError && result.content?.length === 1 &&
  result.content[0].type === 'text' && result.content[0].text === NOTICE

// Every answer of the connector to `listen` begins like this.
const isOurs = result => !!result?.content?.[0]?.text?.startsWith('AgentRelay:')

// Only a chat that joined gets one of these two.
const isListening = result => isNotice(result) || (isOurs(result) && result.content[0].text.startsWith(NOTHING))

// A chat that has not joined, or has no session, is answered at once. So a call that
// stays open is that of a chat that listens, before its first answer says so.
const listens = () => joined || (!!current && current.ticks - current.calls >= PAUSE)

// Whether the next prompt takes the line. It is told only once that prompt got through.
const owesLine = () => shortened > Math.max(told, sent)
function settleLine(count, through) {
  if (through) told = Math.max(told, count)
  // A later prompt with the line may still be on its way.
  else if (sent === count) sent = told
}

async function submit($) {
  const before = last
  // Claude Code skips the hook below for a prompt that this plugin submits, and
  // submit takes no context, so the line stands under the notice.
  const line = owesLine() ? sent = shortened : 0
  let through = false
  submitting = true
  owed = false
  // Also when it throws, because it may still have started a turn.
  last = Date.now()
  try {
    const result = await $.prompt.submit({ text: line ? `${NOTICE}\n${SHORTENED}` : NOTICE })
    through = !result?.drop
    last = result?.drop ? before : Date.now()
    if (result?.drop) held = owed = true
  } catch { /* Not tried again. */ } finally {
    submitting = false
    if (line) settleLine(line, through)
  }
}

function deliver($) {
  if (!held && !submitting && Date.now() - last >= SUBMIT_MS) void submit($)
}

async function listen($) {
  const mine = current = { ticks: 0, calls: Infinity }
  open++
  try {
    while (current === mine && !owed && !held) {
      mine.ticks = 0
      mine.calls = Infinity
      const link = await $.mcp.connect('agentrelay')
      if (current !== mine) return
      if (!link.isConnected) return void (pause = PAUSE)
      let result = null
      mine.calls = mine.ticks
      try { result = await $.mcp.call(link.server, 'listen', {}) } catch { /* Cut off, or no such tool. */ }
      // Not from a call that was given up. A newer one may know that listening ended for good.
      // When it begins again after that, the chat gets its role prompt anyway.
      if (current === mine && isOurs(result)) joined = isListening(result)
      const overdue = current !== mine || mine.ticks >= LIMIT
      if (overdue && result && !isOurs(result)) pause = STUCK
      else if (!overdue) pause = 0
      // It counts also when the call was given up. The connector tells it once.
      if (isNotice(result)) {
        owed = true
        since = Date.now()
        return deliver($)
      } else if (current === mine && mine.ticks < PAUSE) return void (pause = PAUSE)
    }
  } catch {
    if (current === mine) pause = PAUSE
  } finally {
    open--
    if (current === mine) current = null
  }
}

// From a timer and never from a hook of a turn: a submit waits until the chat
// is idle, so a turn that waited for it would never end.
function tick($) {
  if (current && ++current.ticks >= LIMIT && open < MOST) current = null
  if (owed && Date.now() - since >= OWED_MS) owed = false
  if (held) return
  if (owed) return deliver($)
  if (current) return
  if (pause > 0) return void pause--
  void listen($)
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    $.clock.every(TICK_MS, () => { tick($) })
    return result
  })
  // A fault of this plugin holds back no prompt and no compaction. next is outside
  // of the try, so that nothing is passed on twice.
  on('prompt.submit', async ($, e, next) => {
    let passed = e
    let line = 0
    try {
      if (e.origin?.kind !== 'plugin') held = false
      if (owesLine()) {
        passed = { ...e, context: [...(e.context ?? []), SHORTENED] }
        line = sent = shortened
      }
    } catch { /* It goes on as it came. */ }
    // When this throws or drops the prompt, the line goes with the next one.
    let through = false
    try {
      const result = await next(passed)
      try { through = !result?.drop } catch { /* The line comes once more. */ }
      return result
    } finally {
      if (line) settleLine(line, through)
    }
  })
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    try {
      // Not for a subagent, nor for a summary that is only made ahead of time.
      if (listens() && !e.agentId && e.trigger !== 'precompute' && !result?.skip) shortened++
    } catch { /* The chat can still call status. */ }
    return result
  })
}
