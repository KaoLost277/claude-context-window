import type { EngineInterface, Register } from 'claude-code'

const LEVELS = ['normal', 'watch', 'high risk']
const MIN_GAP_MS = 5000

let lastRun = 0

// Draws e.g. "health 25/100 normal · ctx 72% · compact 1". Local only: no model or API call.
const refresh = async ($: EngineInterface, isForced: boolean) => {
  const now = await $.clock.now()
  if (!isForced && now - lastRun < MIN_GAP_MS) return
  lastRun = now

  // "summary" is estimated locally. The auto-compact window can be smaller than the model's.
  const { context } = await $.session.usage({ breakdown: 'summary' })
  const window = context.breakdown?.rawMaxTokens || context.window
  const tokens = context.tokens
  const { transcriptPath } = await $.session.info()
  const env = await $.process.hookEnv()
  const { stdout } = await $.process.run(['node', `${env.CLAUDE_PLUGIN_ROOT}/scripts/status.js`], {
    env,
    stdin: JSON.stringify({ sessionId: await $.session.id(), transcriptPath, cwd: await $.session.cwd(), tokens, window }),
    timeoutMs: 10000,
  })
  const s = JSON.parse(stdout) as { score: number; level: number; compactions: number }
  const ctx = tokens === undefined ? '--' : `${Math.round((tokens / window) * 100)}%`
  $.ui.status(`health ${s.score}/100 ${LEVELS[s.level]} · ctx ${ctx} · compact ${s.compactions}`)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await refresh($, true).catch(() => undefined)
    return result
  })
  on('session.measure', async ($, e, next) => {
    await refresh($, false).catch(() => undefined)
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (!e.agentId) await refresh($, true).catch(() => undefined)
    return result
  })
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    await refresh($, true).catch(() => undefined)
    return result
  })
}
