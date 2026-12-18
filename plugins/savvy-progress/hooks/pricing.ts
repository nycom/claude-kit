// Model ids, prices and context windows: what a run's cost and context bar are read from.
import type { AgentRun } from '../types'

// USD per million tokens: input, output, cache read, and a cache write at the 1-hour rate (2x input).
// The first row that matches a model id wins, so a release sits above its family.
// The engine reports tokens, not money, so the panel's cost is an estimate.
type Price = [input: number, output: number, cacheRead: number, cacheWrite: number]
// A cache write at the 5-minute rate, as a multiple of the input price: the same on every model.
const FIVE_MINUTE_WRITE = 1.25

const PRICES: [RegExp, Price][] = [
  [/(fable|mythos)-5-1/, [10, 50, 0.25, 20]],
  [/fable|mythos/, [10, 50, 1, 20]],
  [/opus-5-5/, [4, 20, 0.2, 8]],
  [/opus/, [5, 25, 0.5, 10]],
  [/sonnet-5-5/, [2, 10, 0.1, 4]],
  [/sonnet-5/, [2, 10, 0.2, 4]],
  [/sonnet/, [3, 15, 0.3, 6]],
  [/haiku-5-5/, [0.1, 0.5, 0.01, 0.2]],
  [/haiku/, [1, 5, 0.1, 2]],
]

// Haiku 5.5 is priced by prompt length: a request whose prompt (input, cache reads and
// cache writes together) is over 100,000 tokens pays these prices instead.
const HAIKU_LONG_PROMPT = 100_000
const HAIKU_LONG: Price = [0.5, 2.5, 0.05, 1]

export type Usage = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
  // The parts of the cache writes made for 5 minutes and for 1 hour, where the host reports them:
  // read through this type, as older hosts' types have no such fields.
  ephemeral_5m_input_tokens?: number
  ephemeral_1h_input_tokens?: number
}

const priceOf = (model: string, prompt: number): Price => {
  const id = model.toLowerCase()
  if (prompt > HAIKU_LONG_PROMPT && /haiku-5-5/.test(id)) return HAIKU_LONG
  return PRICES.find(([re]) => re.test(id))?.[1] ?? [4, 20, 0.2, 8]
}

// `isRequest` says the usage is one model request, which is what a prompt-length price
// is set by; a turn's sum is priced at the model's ordinary prices.
// Only agents are priced here: the main session's cost is the host's own. An agent writes
// 5-minute entries unless it asks for 1-hour ones, so only the part the usage marks 1-hour
// (never more than the whole) pays the 1-hour rate; the rest, a write with no lifetime
// included, pays the 5-minute rate, as /cost prices it.
export const costOf = (model: string, u: Usage, isRequest: boolean): number => {
  const prompt = isRequest ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : 0
  const [i, o, r, w] = priceOf(model, prompt)
  const writes = u.cache_creation_input_tokens || 0
  const hour = Math.min(u.ephemeral_1h_input_tokens || 0, writes)
  return (
    ((u.input_tokens || 0) * i +
      (u.output_tokens || 0) * o +
      (u.cache_read_input_tokens || 0) * r +
      (writes - hour) * i * FIVE_MINUTE_WRITE +
      hour * w) /
    1e6
  )
}

// Haiku 4.5 and the Claude 3 models have a 200K window; the rest, Haiku 5.5 included, 1M.
const windowOf = (model: string): number => (/haiku-4|claude-3/i.test(model) ? 200_000 : 1_000_000)

// What a bar measures against: the compaction window, the one that runs out, as clawpit's context dial reads it,
// so the two show one number for the same tokens. `b` is the main session's /context breakdown, whose
// `rawMaxTokens` is that window for every source. It holds for an agent on the main session's model; for
// another model only an `env` window applies (settings, catalog and experiment windows are per model), never
// above the agent's own. Anything else: the model's own window.
export type Compaction = { rawMaxTokens: number; autoCompactThreshold?: number; isAutoCompactEnabled: boolean; autocompactSource: string; model?: string }
const bareModel = (m: string): string => m.replace(/\[[^\]]*\]/g, '').trim().toLowerCase()
export const windowFor = (model: string, b?: Compaction | null, mainModel?: string): number => {
  const w = windowOf(model)
  if (!b?.rawMaxTokens) return w
  const main = mainModel || b.model
  if (main && bareModel(main) === bareModel(model)) return b.rawMaxTokens
  if (b.autocompactSource === 'env') return Math.min(w, b.rawMaxTokens)
  return w
}

// A model id read for its family, version and long-window suffix, in either order the ids
// come in: `claude-opus-4-1-20250805` or the older `claude-3-5-sonnet-20241022`, with `-` or
// `.` between major and minor. A number of more than two digits is a date, never a version.
export const modelOf = (raw: string): Required<Pick<AgentRun, 'modelFamily' | 'modelVersion'>> & Pick<AgentRun, 'modelLong'> => {
  const id = (raw ?? '').trim().toLowerCase()
  const core = id.replace(/\[1m\]/g, '')
  const family = /fable|mythos|opus|sonnet|haiku/.exec(core)?.[0] ?? ''
  const m = family
    ? (new RegExp(`${family}-(\\d{1,2})(?!\\d)(?:[-.](\\d{1,2})(?!\\d))?`).exec(core) ??
      new RegExp(`(?<![\\d.])(\\d{1,2})(?:[-.](\\d{1,2}))?-${family}`).exec(core))
    : null
  const [, major = '', minor] = m ?? []
  return { modelFamily: family, modelVersion: minor ? `${major}.${minor}` : major, modelLong: core !== id || undefined }
}

export const modelName = (id: string): string => {
  const { modelFamily: family, modelVersion: version } = modelOf(id)
  const core = id.trim().toLowerCase().replace(/\[1m\]/g, '')
  // An exact family word (an alias) or a family then a date reads as the family alone.
  const isFamilyOnly = !!family && (core === family || new RegExp(`^(?:claude-)?${family}-\\d{8}$`).test(core))
  if (version || isFamilyOnly) return `${family.charAt(0).toUpperCase()}${family.slice(1)}${version ? ' ' + version : ''}`
  // Any other id reads as it always has.
  const m = /(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2})(?!\d))?/i.exec(id)
  const [, f = '', major = '', minor] = m ?? []
  if (!f) return id.replace(/^claude-/, '').replace(/\[.*\]$/, '') || '—'
  return `${f.charAt(0).toUpperCase()}${f.slice(1).toLowerCase()} ${major}${minor ? '.' + minor : ''}`
}

// `model` is the id as the engine gave it; the fields beside it are read from it each time it is written.
// The API reports an id without its `[1m]`, so a prior reading that was long, of the same family
// and the same version (or none, as for an alias), keeps the run long.
type ModelReading = Pick<AgentRun, 'modelFamily' | 'modelVersion' | 'modelLong'>
export const withModel = (run: AgentRun, raw: string, ...priors: (ModelReading | undefined)[]): AgentRun => {
  const got = modelOf(raw)
  const isSame = (p: ModelReading) => p.modelFamily === got.modelFamily && (p.modelVersion === '' || p.modelVersion === got.modelVersion)
  const isLong = got.modelLong || priors.some(p => p?.modelLong && isSame(p))
  return { ...run, model: (raw ?? '').trim(), ...got, modelLong: isLong || undefined }
}
