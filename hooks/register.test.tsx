import { expect, test } from 'claude-code/testing'

const band = (bodyColumns: number) =>
  ({
    plugin: 'context-window',
    component: 'AbovePrompt',
    requestId: 'x',
    props: { hasSurvey: false, bodyColumns },
    surface: 'terminal',
  }) as any

// `box.context` is what the engine answers next; null makes the call fail.
const start = async ($: any, on: any, box: { context: any }) => {
  const toasts: string[] = []
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('ui.toast', (_: any, e: any) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('command.register', () => ({ value: { command: 'ctx' } }))
  on('session.usage', () => {
    if (box.context === null) throw new Error('no usage')
    return { value: { startedAt: 0, context: box.context, rateLimits: [] } }
  })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  on('session.measure', (_: any, e: any) => ({ changed: e.changed }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  return toasts
}

const line = async ($: any, columns = 120) => {
  const ui = await $.ui.mount(band(columns))
  const row = await ui.find({ type: 'Text', text: /[█░]/ })
  await ui.unmount()
  return row?.text
}

const at = (tokens: number | undefined, extra: any = {}) => ({
  tokens,
  window: 1000000,
  breakdown: {
    rawMaxTokens: 400000,
    isAutoCompactEnabled: true,
    autoCompactThreshold: 387000,
    ...extra,
  },
})
const B = (n: number, of = 20) => '█'.repeat(n) + '░'.repeat(of - n)

test('shows room before compaction', async ($, on) => {
  await start($, on, { context: at(200000) })
  expect(await line($)).toBe(`Context ${B(10)} 50%  200k / 400k  (compact in 187k)`)
})

test('auto-compact off falls back to room left', async ($, on) => {
  await start($, on, { context: at(200000, { isAutoCompactEnabled: false }) })
  expect(await line($)).toBe(`Context ${B(10)} 50%  200k / 400k  (200k left)`)
})

test('unknown fill, and no breakdown', async ($, on) => {
  await start($, on, { context: { window: 1000000 } })
  expect(await line($)).toBe(`Context ${B(0)} -- / 1M`)
})

test('narrow terminals shorten to one row', async ($, on) => {
  await start($, on, { context: at(200000) })
  expect(await line($, 40)).toBe(`Context ${B(10)} 50%`)
  expect(await line($, 20)).toBe(`${B(5, 10)} 50%`)
})

test('a failed reading at start does not break the session', async ($, on) => {
  const box = { context: null as any }
  await start($, on, box)
  expect(await line($)).toBe(undefined)
  box.context = at(100000)
  await ($ as any).session.measure({ context: box.context, rateLimits: [], changed: ['context'] })
  expect(await line($)).toBe(`Context ${B(5)} 25%  100k / 400k  (compact in 287k)`)
})

test('a tool call moves the bar and keeps the window', async ($, on) => {
  const box = { context: at(100000) as any }
  await start($, on, box)
  box.context = { tokens: 200000, window: 1000000 }
  await ($ as any).tool.call({ tool: 'Bash', command: 'ls' })
  expect(await line($)).toBe(`Context ${B(10)} 50%  200k / 400k  (compact in 187k)`)
})

test('/ctx hides and shows', async ($, on) => {
  await start($, on, { context: at(200000) })
  const run = () => ($ as any).command.run({ command: 'ctx', args: '' })
  expect((await run()).text).toBe('Context bar hidden')
  expect(await line($)).toBe(undefined)
  expect((await run()).text).toBe('Context bar shown')
  expect(await line($)).toBe(`Context ${B(10)} 50%  200k / 400k  (compact in 187k)`)
})

test('toasts once per approach, again after compaction', async ($, on) => {
  const box = { context: at(300000) as any }
  const toasts = await start($, on, box)
  const call = async (tokens: number | undefined) => {
    box.context = at(tokens)
    await ($ as any).tool.call({ tool: 'Bash', command: 'ls' })
  }
  expect(toasts.length).toBe(0)
  await call(340000)
  await call(350000)
  expect(toasts).toEqual(['Context 85% full, compact in 47k. Wrap up or run /compact.'])
  await call(undefined)
  await call(345000)
  expect(toasts.length).toBe(2)
})
