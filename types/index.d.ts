export type Usage = {
  tokens: number | null
  window: number
  percent: number | null
  /** Tokens at which auto-compaction runs; absent when it is off or unknown. */
  compactAt?: number | null
}

declare module 'claude-code' {
  interface PluginState {
    'context-window': { usage: Usage | null; isHidden: boolean; hasWarned: boolean }
  }
}
