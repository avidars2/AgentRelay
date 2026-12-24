// Wakes this chat when a message waits for it. Holds the connector's own tool
// `listen` open, which costs no model turn. When that says that a message
// waits, submits the same fixed notice as a prompt of this plugin. Nothing else
// is ever submitted, logged or kept, and the environment is never read.
const NOTICE = 'AgentRelay: a message waits. Call the inbox tool of agentrelay.'
const TICK_MS = 1000
// Ticks without a call after any other answer, so at least five seconds.
const PAUSE = 6
// A submit that threw may still have started a turn.
const TRIES = 3

const isNotice = result => !!result && !result.isError && result.content?.length === 1 &&
  result.content[0].type === 'text' && result.content[0].text === NOTICE

export function register(on) {
  let busy = false // a call or a submit is on its way
  let pause = 0 // ticks to wait before the next call
  let owed = 0 // tries left for a notice that has not entered the chat yet
  let held = false // the user pressed Stop: nothing before their next prompt

  async function submit($) {
    owed--
    const result = await $.prompt.submit({ text: NOTICE })
    if (result?.drop) {
      held = true
      owed = 1
    } else owed = 0
  }

  // From a timer and never from a hook of a turn: a submit waits until the chat
  // is idle, so a turn that waited for it would never end.
  async function tick($) {
    if (busy || held) return
    if (pause > 0) return void pause--
    busy = true
    try {
      if (!owed) {
        const link = await $.mcp.connect('agentrelay')
        if (link.isConnected && isNotice(await $.mcp.call(link.server, 'listen', {}))) owed = TRIES
        else pause = PAUSE
      }
      if (owed) await submit($)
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
