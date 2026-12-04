export type Stats = {
  turn: number
  speed: number | null
  turnCost: number | null
  total: number
  context: number
  costAtStart: number
}

export type Cache = {
  expiresAt: number | null
  secondsLeft: number | null
  /** Set only when the host reported a prompt cache at the last answer:
   *  'host' = its expiresAt, 'ttl' = its ttl counted from the answer. */
  source?: 'host' | 'ttl'
  /** Seconds from the last answer to the deadline set then. Set together with `source`. */
  armedSeconds?: number
}

declare module 'claude-code' {
  interface PluginState {
    'session-band': { stats: Stats; cache: Cache; isHidden: boolean; isBusy: boolean; warned: number }
  }
}
