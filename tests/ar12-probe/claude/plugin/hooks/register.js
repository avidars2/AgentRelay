// Variant A, a mod. It learns the id of this chat from the result of the chat's
// own join or inbox call, looks for trigger/<id> once a second and submits one
// fixed notice. It never reads the trigger and never submits as the user.
import { config } from './config.js'

const PREFIX = 'mcp__plugin_agentrelay-probe_agentrelay-probe__'
let id = null
let busy = false // a submit is on its way
let asked = false // the notice was submitted for the trigger that exists now
let failed = 0 // submits that threw for this trigger
let held = false // the user pressed Stop: wait for their next input
let entries = []

async function note($, what, detail) {
  entries = [...entries, { t: new Date(await $.clock.now()).toISOString(), what, detail }].slice(-200)
  await $.fs.write(config.dir + '/wakes/mod-' + (id ?? 'unknown') + '.json', JSON.stringify(entries, null, 1))
}

async function tick($) {
  if (id === null || busy || held) return
  busy = true
  try {
    const waits = await $.fs.exists(config.dir + '/trigger/' + id)
    if (!waits) {
      asked = false
      failed = 0
    } else if (!asked) {
      asked = true
      await note($, 'submit')
      let result
      try {
        result = await $.prompt.submit({ text: config.notice })
      } catch (error) {
        // Three tries at most: a submit that threw may still have started a turn.
        if (++failed < 3) asked = false
        throw error
      }
      if (result?.drop) {
        held = true
        asked = false
        await note($, 'dropped', result.drop)
      } else {
        await note($, 'turn started')
      }
    }
  } catch (error) {
    await note($, 'error', String(error?.message ?? error))
  } finally {
    busy = false
  }
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    $.clock.every(1000, () => { void tick($) })
    return result
  })
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if (String(e.tool).startsWith(PREFIX)) {
      const found = /\\*"id\\*":\\*"([0-9a-f]{6})/.exec(JSON.stringify(result) ?? '')
      if (found && found[1] !== id) {
        id = found[1]
        await note($, 'chat known')
      }
    }
    return result
  })
  // Something the user sent ends the hold. A prompt of a mod carries an origin of kind plugin.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin?.kind !== 'plugin') held = false
    return next(e)
  })
}
