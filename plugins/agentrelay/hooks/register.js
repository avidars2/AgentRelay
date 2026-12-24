// Wakes this chat when a message waits for it. Holds the connector's own tool
// `listen` open, which costs no model turn. When that says that a message
// waits, submits the same fixed notice as a prompt of this plugin. Nothing else
// is ever submitted, logged or kept, and the environment is never read.
const NOTICE = 'AgentRelay: a message waits. Call the inbox tool of agentrelay.'
const TICK_MS = 1000
// Ticks without a call after any other answer, so at least five seconds. A call
// that failed after a longer time was cut off by the client. The connector may
// not know that, so the next call follows at once and takes over from it.
const PAUSE = 6
// The service allows one wake a minute at most.
const SUBMIT_MS = 60_000
// The service counts a notice as unread by then.
const OWED_MS = 60 * 60_000

const isNotice = result => !!result && !result.isError && result.content?.length === 1 &&
  result.content[0].type === 'text' && result.content[0].text === NOTICE

export function register(on) {
  let busy = false // a call or a submit is on its way
  let ticks = 0 // since it began
  let pause = 0 // ticks to wait before the next call
  let owed = false // a notice that has not entered the chat yet
  let since = 0 // when it came
  let last = -Infinity // when a notice last did
  // The user pressed Stop. Nothing is submitted before their next prompt.
  // A prompt that the client makes itself, such as a notice from a background
  // task, ends this too. The client then refuses once more, which costs nothing.
  let held = false

  async function submit($) {
    owed = false
    const before = last
    // Also when it throws, because it may still have started a turn.
    last = Date.now()
    const result = await $.prompt.submit({ text: NOTICE })
    if (!result?.drop) return
    last = before
    held = true
    owed = true
  }

  async function listen($) {
    const link = await $.mcp.connect('agentrelay')
    if (!link.isConnected) return void (pause = PAUSE)
    let result = null
    try { result = await $.mcp.call(link.server, 'listen', {}) } catch { /* Cut off, or no such tool. */ }
    owed = isNotice(result)
    since = Date.now()
    const failed = !result || result.isError
    if (!owed) pause = failed && ticks >= PAUSE ? 0 : PAUSE
  }

  // From a timer and never from a hook of a turn: a submit waits until the chat
  // is idle, so a turn that waited for it would never end.
  async function tick($) {
    if (busy) return void ticks++
    if (Date.now() - since >= OWED_MS) owed = false
    if (held) return
    if (pause > 0) return void pause--
    busy = true
    ticks = 0
    try {
      if (!owed) await listen($)
      if (owed && Date.now() - last >= SUBMIT_MS) await submit($)
    } catch {
      pause = PAUSE
    } finally {
      busy = false
    }
  }

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    $.clock.every(TICK_MS, () => { void tick($) })
    return result
  })
  on('prompt.submit', ($, e, next) => {
    if (e.origin?.kind !== 'plugin') held = false
    return next(e)
  })
}
