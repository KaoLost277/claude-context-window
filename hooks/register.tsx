import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionContextUsage } from 'claude-code'

import type { Usage } from '../types'

const usageAtom = atom({ plugin: 'context-window', key: 'usage' } as const, null)
const isHidden = atom({ plugin: 'context-window', key: 'isHidden' } as const, false)
const hasWarned = atom({ plugin: 'context-window', key: 'hasWarned' } as const, false)

const TITLE = 'Context '
const BAR = 20
const WARN = 0.6
const DANGER = 0.85

// `window` is the auto-compact window, which may be smaller than the model's.
const toUsage = (c: SessionContextUsage, window: number, compactAt: number | null): Usage => ({
  tokens: c.tokens ?? null,
  window,
  percent: c.tokens === undefined ? null : Math.round((c.tokens / window) * 100),
  compactAt,
})

const short = (n: number): string =>
  n >= 1_000_000
    ? `${+(n / 1_000_000).toFixed(2)}M`
    : n >= 1000
      ? `${+(n / 1000).toFixed(1)}k`
      : String(n)

// How near compaction is, 0 to 1 and past it; against the window when it is off.
const nearness = (u: Usage): number =>
  u.tokens === null ? 0 : u.tokens / (u.compactAt || u.window)

const left = (u: Usage): string => {
  const room = short(Math.max(0, (u.compactAt || u.window) - (u.tokens ?? 0)))

  return u.compactAt ? `compact in ${room}` : `${room} left`
}

// Warns once on crossing DANGER, and again only after the fill has dropped.
const save = async ($: EngineInterface, usage: Usage) => {
  await update($, usageAtom, () => usage)

  const isNear = nearness(usage) >= DANGER
  let isFirst = false
  await update($, hasWarned, was => {
    isFirst = isNear && !was

    return isNear
  })

  if (isFirst) {
    $.ui.toast(`Context ${usage.percent}% full, ${left(usage)}. Wrap up or run /compact.`, {
      timeoutMs: 10000,
    })
  }
}

// Full refresh: reads the auto-compact window, estimated locally (no API call).
const refresh = async ($: EngineInterface) => {
  const { context } = await $.session.usage({ breakdown: 'summary' })
  const b = context.breakdown
  const compactAt = b?.isAutoCompactEnabled ? (b.autoCompactThreshold ?? null) : null
  await save($, toUsage(context, b?.rawMaxTokens || context.window, compactAt))
}

// Light refresh: new token count against the window already known.
const refreshTokens = async ($: EngineInterface) => {
  const { context } = await $.session.usage()
  const old = await read($, usageAtom)
  await save($, toUsage(context, old?.window ?? context.window, old?.compactAt ?? null))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await $.command.register({
      name: 'ctx',
      description: 'Show or hide the context window bar',
    })
    await refresh($).catch(() => undefined)

    return result
  })

  on('command.run', { command: 'ctx' }, async $ => {
    const wasHidden = await read($, isHidden)
    await update($, isHidden, () => !wasHidden)
    await refresh($).catch(() => undefined)

    return { text: wasHidden ? 'Context bar shown' : 'Context bar hidden' }
  })

  on('session.measure', async ($, e, next) => {
    await refresh($).catch(() => undefined)

    return next(e)
  })

  // Keeps the bar moving during a long turn; the plain usage call is free.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    await refreshTokens($).catch(() => undefined)

    return result
  })

  // The fill is unknown after compaction until the next response.
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    await refresh($).catch(() => undefined)

    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const usage = await read($, usageAtom)

    if (e.props.hasSurvey || usage === null || (await read($, isHidden))) {
      return next(e)
    }

    const below = await next(e)
    const { Box, Text } = $.ui.resolve(e)
    const columns = e.props.bodyColumns
    const near = nearness(usage)
    const color = near >= DANGER ? 'error' : near >= WARN ? 'warning' : 'success'
    const isKnown = usage.tokens !== null
    const total = `${isKnown ? short(usage.tokens ?? 0) : '--'} / ${short(usage.window)}`
    const full = isKnown ? `${usage.percent}%  ${total}  (${left(usage)})` : total
    const brief = isKnown ? `${usage.percent}%` : '--'

    // Narrow terminals drop the detail first, then the title and half the bar.
    const room = TITLE.length + BAR + 1
    const isTight = columns < room + brief.length
    const label = columns >= room + full.length ? full : brief
    const bar = isTight ? BAR / 2 : BAR
    const filled = Math.min(bar, Math.round(((usage.percent ?? 0) / 100) * bar))

    return (
      <Box flexDirection="column">
        {below}
        <Text wrap="truncate-end">
          <Text dimColor>{isTight ? '' : TITLE}</Text>
          <Text color={color}>{'█'.repeat(filled)}</Text>
          <Text dimColor>{'░'.repeat(bar - filled)}</Text>
          <Text> {label}</Text>
        </Text>
      </Box>
    )
  })
}
