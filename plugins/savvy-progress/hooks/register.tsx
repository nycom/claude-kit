import { atom, read, update } from 'claude-code'
import type { EngineInterface, HookFailure, Register, RenderElement } from 'claude-code'

import type { AgentRun, BackgroundTask, Flow, Palette, Panel, Phase, PlannedTask, SessionNeed } from '../types'
import type { ControlProps } from './controls'
import { DEMO_LENGTH, DEMO_PREFIX, DEMO_QUESTIONS, demoFrame } from './demo'
import type { DemoStyle } from './demo'
import type { MarkProps } from './mark'

const flow = atom({ plugin: 'savvy-progress', key: 'flow' } as const, null)
const agents = atom({ plugin: 'savvy-progress', key: 'agents' } as const, [])
const panel = atom({ plugin: 'savvy-progress', key: 'panel' } as const, {
  isCompact: false,
  isDoneCollapsed: false,
  autoOpenedFor: '',
})
const now = atom({ plugin: 'savvy-progress', key: 'now' } as const, 0)
const theme = atom({ plugin: 'savvy-progress', key: 'theme' } as const, null)
const background = atom({ plugin: 'savvy-progress', key: 'background' } as const, [])
const status = atom({ plugin: 'savvy-progress', key: 'status' } as const, null)
const stagesAtom = atom({ plugin: 'savvy-progress', key: 'stages' } as const, [] as string[])
const mainTurn = atom({ plugin: 'savvy-progress', key: 'mainTurn' } as const, false)
const need = atom({ plugin: 'savvy-progress', key: 'need' } as const, null)
// The atom contract's version, for readers such as clawpit. Missing reads as 1 (builds up to 1.5.0).
// A new number only when an atom changes shape; adding an optional field keeps it.
const CONTRACT = 1
const contract = atom({ plugin: 'savvy-progress', key: 'contract' } as const, CONTRACT)

// Every looping image is redrawn on the page's main thread each frame: only the most recent runs
// of the pane loop, the rest hold their first frame. Which ones changes only as runs start and end.
const LOOPS = 3

const TOOL = 'mcp__savvy-progress__progress'
const STEP_TOOL = 'mcp__savvy-progress__step'
// Added to the end of each savvy worker's brief. Their system prompt words step
// reporting as a condition ("if the step tool appears among your tools") and they
// skip it even with the tool listed; the same request in the brief is followed.
const STEP_BRIEF = `

Progress reporting: before any other work, call \`${STEP_TOOL}\` with \`total\` (your plan in 3-8 steps) and \`done: 0\`; call it again with \`done\` and a few-word \`note\` as each step finishes. When the task is done, make one last call right before your final report with \`done\` equal to \`total\`; if you stop blocked or partially done, leave \`done\` where it is. It only draws a progress bar. When an attempt fails, call it with failed: true, reason (one sentence) and error (the exact error line).`
// stepBrief 'flow': the brief for any other type whose label names a planned task. Conditional, since a type
// with a `tools:` list cannot call the step tool; and a result it was asked for (findings, a red gate) is not a failure.
const STEP_BRIEF_ANY = `

Progress reporting (optional): if \`${STEP_TOOL}\` is in your tool list, call it before other work with \`total\` (your plan in 3-8 steps) and \`done: 0\`, then again with \`done\` and a few-word \`note\` as each step finishes; it only draws a progress bar. If it is not in your tool list, ignore this paragraph and do not mention it. Use \`failed: true\` (with \`reason\` and \`error\`) only when your own attempt at the task failed and you could not complete it. A result you were asked to produce (review findings, a gate you were told to run that came back red, a failing test you were told to report) is not a failure: put it in your answer.`
const PANE = 'savvy-agents'
const PHASES: readonly Phase[] = ['plan', 'design', 'delegate', 'review', 'close']
const TIERS: readonly string[] = ['fable', 'heavy', 'careful', 'medium', 'light']
// The tools' schemas are advice to the model, not a check: what a call may ask
// the band and the panel to draw is bounded here.
const MAX_TASKS = 200
const MAX_AFTER = 20
const MAX_TITLE = 120
// A task's own model or effort.
const MAX_LABEL = 40
const ACCENT = '#8f8cf4'
const DONE = '#5fbf8f'
const THEME_FILE = '.local/state/omarchy/current/theme/colors.toml'
const THEME_POLL_MS = 2000
// No theme file yet: look again once a minute, so one created later is still picked up.
const THEME_IDLE_MS = 60_000

type ProgressInput = {
  title?: string
  total?: number
  done?: number
  phase?: Phase
  finished?: boolean
  tasks?: { title?: string; tier?: string; after?: number[]; model?: string; effort?: string }[]
  blocked?: string
}

// The Omarchy palette, when its file exists; render handlers copy the atom here and
// the drawings read it, so a missing file (null) keeps every default colour.
let pal: Palette | null = null
// A light skin: the palette still colours the terminal rows and the accent, but its dark-only CSS is not drawn.
let lightSkin = false
let paletteStarted = 0
let paletteApplied = 0
let themePoll: { cancel(): void } | null = null
let themeEvery = 0
let clockTick: { cancel(): void } | null = null
let tickMs = 0
let themePath = ''
const accentOf = (): string => pal?.accent ?? ACCENT

// Appended after the default styles (same specificity, later wins), in dark only: the
// palette is a dark one and cards draw on the host's page, so a light host (or skin) keeps the defaults.
// Tile labels turn to the text colour: muted on the selection tile is too faint to read.
// Given the classes a drawing uses, only the rules that name one of them.
const themeCss = (used?: Set<string>): string => {
  if (!pal || lightSkin) return ''
  const rules = [
    pal.foreground && `.t{fill:${pal.foreground}}`,
    pal.muted && `.s,.m,.tk{fill:${pal.muted}}`,
    pal.foreground && `.tl{fill:${pal.foreground};fill-opacity:.7}`,
    pal.selection && `.k{fill:${pal.selection}}`,
    pal.selection && `.ln{stroke:${pal.selection}}`,
    pal.red && `.r{fill:${pal.red}}`,
    // Tiles take the theme's page colour: a quiet card, as the defaults draw it.
    pal.background && `.rt,.tile{fill:${pal.background}}`,
  ].filter((r): r is string => !!r && (!used || (r.split('{')[0] ?? '').split(',').some(sel => used.has(sel.slice(1)))))
  return used && !rules.length ? '' : `<style>@media (prefers-color-scheme: dark){${rules.join('')}}</style>`
}

// Omarchy's keys, first found wins: dim text is `dark_foreground` (`muted` is a border
// tone, too faint for text), tiles the dark background over the plain one.
const THEME_FALLBACK: Record<keyof Palette, string[]> = {
  foreground: ['foreground'],
  accent: ['accent'],
  muted: ['dark_foreground', 'muted'],
  red: ['red'],
  selection: ['selection'],
  background: ['dark_background', 'background'],
}
let themeMtime = 0

// A ui.render hook that fails leaves the engine's own drawing, which names no cause; this line does.
// Plain Box and Text data, so it cannot fail the way the drawing did and needs no `$`.
const failedLine = (what: string, error: HookFailure): RenderElement => ({
  type: 'Box',
  props: { flexDirection: 'column' },
  children: [{ type: 'Text', props: { dimColor: true }, children: [`savvy-progress could not draw this ${what}: ${error.kind}: ${oneLine(error.message).slice(0, 300)}`] }],
})

// The Pane's catch never answers next(e): beneath the Pane is only the engine's blank "has not
// drawn in this pane". It draws the failure line from the error alone, with no `$` call.
export const paneFailed = (_$: unknown, _e: unknown, next: { error: HookFailure }): RenderElement => failedLine('pane', next.error)

// A dark skin's theme (while skins names one) wins over colors.toml. A light skin leaves the file's
// palette alone, as a light host does with no skin: the accent and terminal colours are the user's own
// choice and apply in either mode, and only the dark-mode CSS stays off. skins' `dim` is the text tone
// this palette calls `muted`. Palette and flag change in one step, so a handler mid-draw never sees them apart.
async function paletteOf($: EngineInterface): Promise<void> {
  const mine = ++paletteStarted
  const skin = await read($, { plugin: 'skins', key: 'theme' } as const)
  const useFile = !skin || skin.mode === 'light'
  const file = useFile ? await read($, theme) : null
  // A read overtaken by a later one that has already applied is dropped.
  if (mine < paletteApplied) return
  paletteApplied = mine
  lightSkin = skin?.mode === 'light'
  if (useFile) pal = file
  else {
    const { accent, foreground, dim, red, selection, background } = skin
    pal = { accent, foreground, muted: dim, red, selection, background }
  }
}

// Re-arms the poll only when its cadence changes.
const pollTheme = ($: EngineInterface, ms: number): void => {
  if (ms === themeEvery) return
  themeEvery = ms
  themePoll?.cancel()
  themePoll = $.clock.every(ms, () => void loadTheme($))
}

async function loadTheme($: EngineInterface): Promise<void> {
  let next: Palette | null = null
  try {
    // A stat per poll; the file is read only when it changed.
    const stat = await $.fs.stat(themePath)
    if (stat.kind !== 'file') throw new Error('no theme file')
    pollTheme($, THEME_POLL_MS)
    if (stat.mtimeMs === themeMtime) return
    themeMtime = stat.mtimeMs
    const toml = String(await $.fs.read(themePath))
    const get = (k: string) => toml.match(new RegExp(`^${k}\\s*=\\s*"(#[0-9a-fA-F]{6})"`, 'm'))?.[1]
    const found = Object.fromEntries(
      Object.entries(THEME_FALLBACK).flatMap(([k, keys]) => {
        const hex = keys.map(get).find(Boolean)
        return hex ? [[k, hex]] : []
      }),
    )
    // A light theme keeps the defaults: the palette is drawn for dark hosts only.
    if (Object.keys(found).length && !/^mode\s*=\s*"light"/m.test(toml)) next = found
  } catch {
    // No theme file: the defaults stay.
    themeMtime = 0
    pollTheme($, THEME_IDLE_MS)
  }
  // An atom update redraws every reader, so only write a palette that changed.
  if (JSON.stringify(next) !== JSON.stringify(await read($, theme))) await update($, theme, () => next)
}

// ---------------------------------------------------------------------------
// Language: the `language` option, else Claude Code's `language` setting, else the
// process locale; English when nothing says Russian.

type Lang = 'en' | 'ru'

const STRINGS = {
  en: {
    pane: 'Agents',
    cost: 'Cost',
    tokens: 'Tokens',
    time: 'Time',
    running: 'Running',
    finished: 'Ended',
    planned: 'Planned',
    empty: 'No subagents yet.',
    round: 'round',
    failed: 'error',
    after: 'after',
    tokensWord: 'tokens',
    agentsCount: 'agents',
    isRunning: 'running',
    isFinished: 'finished',
    isPlanned: 'planned',
    opened: 'Agents panel opened.',
    demoStarted: (s: number, hasX: boolean) => `Demo started: ${s} seconds. Stop it with /agents-info demo stop${hasX ? " or the band's ✕" : ''}.`,
    demoStopped: 'Demo stopped; the panel is back to what it showed before.',
    demoIdle: 'No demo is running.',
    demoBusy: 'Agents are running; run the demo again once they end.',
    demoFinished: 'Demo flow finished',
    closed: 'Agents panel closed.',
    done: 'Done',
    plan: 'Plan',
    design: 'Design',
    tasks: 'Tasks',
    review: 'Review',
    busy: 'running',
    doneWord: 'done',
    took: 'took',
    failedAfter: 'failed after',
    isFailed: 'failed',
    stopped: 'stopped',
    stoppedAfter: 'stopped after',
    needsInput: 'Needs input',
    failedFlag: 'Failed',
    agent: 'agent',
    toastInput: 'needs input',
    toastFailed: (n: number) => `failed ${n} times`,
    chip: (n: number) => `⚠ ${n} ${n === 1 ? 'needs' : 'need'} attention`,
    background: 'Background',
    nextIn: (t: string) => `next in ${t}`,
    due: 'due',
    moreRunning: (n: number) => `+${n} more running`,
    morePlanned: (n: number) => `+${n} more planned`,
    moreEnded: (n: number) => `+${n} more ended`,
    stopFailed: (what: string, err: string) => `could not stop ${clip(what, 60)}: ${err}`,
    bootFailed: (err: string) => `savvy-progress did not finish starting: ${clip(err, 120)}. Its progress and step tools or /agents-info may be missing; it tries again with the next prompt.`,
    nextGate: 'next gate',
    kinds: { shell: 'shell', monitor: 'monitor', cron: 'scheduled', wakeup: 'loop wakeup' },
  },
  ru: {
    pane: 'Агенты',
    cost: 'Стоимость',
    tokens: 'Токены',
    time: 'Время',
    running: 'Работают',
    finished: 'Закончили',
    planned: 'Запланированы',
    empty: 'Субагентов пока нет.',
    round: 'раунд',
    failed: 'ошибка',
    after: 'после',
    tokensWord: 'токенов',
    agentsCount: 'агентов',
    isRunning: 'работает',
    isFinished: 'завершён',
    isPlanned: 'запланирована',
    opened: 'Панель агентов открыта.',
    demoStarted: (s: number, hasX: boolean) => `Демо запущено: ${s} секунд. Остановить: /agents-info demo stop${hasX ? ' или ✕ на полосе' : ''}.`,
    demoStopped: 'Демо остановлено; панель вернулась к прежнему виду.',
    demoIdle: 'Демо не запущено.',
    demoBusy: 'Агенты работают; запустите демо, когда они закончат.',
    demoFinished: 'Демо-поток завершён',
    closed: 'Панель агентов закрыта.',
    done: 'Готово',
    plan: 'План',
    design: 'Дизайн',
    tasks: 'Задачи',
    review: 'Ревью',
    busy: 'в работе',
    doneWord: 'готово',
    took: 'заняло',
    failedAfter: 'ошибка через',
    isFailed: 'с ошибкой',
    stopped: 'остановлен',
    stoppedAfter: 'остановлен через',
    needsInput: 'Нужен ответ',
    failedFlag: 'Неудач',
    agent: 'агент',
    toastInput: 'нужен ответ',
    toastFailed: (n: number) => `неудач: ${n}`,
    chip: (n: number) => `⚠ ${n} ${n === 1 ? 'требует' : 'требуют'} внимания`,
    background: 'Фоновые',
    nextIn: (t: string) => `через ${t}`,
    due: 'пора',
    moreRunning: (n: number) => `+${n} ещё работают`,
    morePlanned: (n: number) => `+${n} ещё запланированы`,
    moreEnded: (n: number) => `+${n} ещё закончили`,
    stopFailed: (what: string, err: string) => `не удалось остановить ${clip(what, 60)}: ${err}`,
    bootFailed: (err: string) => `savvy-progress не запустился до конца: ${clip(err, 120)}. Инструментов progress и step или /agents-info может не быть; новая попытка — со следующим запросом.`,
    nextGate: 'следующий шаг',
    kinds: { shell: 'команда', monitor: 'монитор', cron: 'по расписанию', wakeup: 'пробуждение цикла' },
  },
} as const

// Module scope is fine here: boot sets it again on every load and session.
let lang: Lang = 'en'
// The option showCost: false leaves the estimate out of what savvy draws (the cost is still tracked).
let showCost = true
const costPart = (c: number): string => (showCost ? ` · ≈${fmtCost(c)}` : '')
const tr = () => STRINGS[lang]

const isRussian = (v: unknown): boolean => typeof v === 'string' && /^(ru|russian|рус)/i.test(v.trim())

async function detectLang($: EngineInterface, option: unknown): Promise<Lang> {
  if (option === 'en' || option === 'ru') return option
  try {
    const settings = (await $.settings.read()) as Record<string, unknown>
    if (typeof settings.language === 'string' && settings.language.trim()) return isRussian(settings.language) ? 'ru' : 'en'
  } catch {
    // No settings: fall through to the locale.
  }
  const locale = (await $.env.get('LC_ALL')) || (await $.env.get('LC_MESSAGES')) || (await $.env.get('LANG'))
  return isRussian(locale) ? 'ru' : 'en'
}

const blank = (): Flow => ({
  title: 'savvy-flow',
  total: 0,
  done: 0,
  running: 0,
  phase: 'plan',
  isFinished: false,
  tasks: [],
})

// A call with no title carries on the flow it finds, finished or not: the delegate skill's close
// (`done`, then `finished`) lands on a flow the agent labels already finished.
const isNewFlow = (prev: Flow | null, input: ProgressInput): boolean =>
  !prev || (input.title !== undefined && (prev.isFinished || clip(oneLine(input.title), MAX_TITLE) !== prev.title))

// Only a known tier is kept: the name is later a key into the tier tables.
const tierName = (v: string): string => {
  const t = v.replace(/^savvy-/, '').trim().toLowerCase()
  return TIERS.includes(t) ? t : ''
}

// A task's own model or effort, kept only when it names one.
const own = (key: 'model' | 'effort', v: unknown) => (typeof v === 'string' && oneLine(v) ? { [key]: clip(oneLine(v), MAX_LABEL) } : {})

const cleanTasks = (tasks: ProgressInput['tasks']): PlannedTask[] | undefined =>
  tasks
    ?.filter(t => oneLine(t.title))
    .slice(0, MAX_TASKS)
    .map(t => ({
      title: clip(oneLine(t.title), MAX_TITLE),
      tier: tierName(t.tier ?? ''),
      after: (t.after ?? []).filter(n => Number.isInteger(n) && n > 0).slice(0, MAX_AFTER),
      ...own('model', t.model),
      ...own('effort', t.effort),
    }))

const merge = (prev: Flow | null, input: ProgressInput): Flow => {
  // A new title means a new flow: never carry counters over from an earlier one.
  const base = isNewFlow(prev, input) || !prev ? blank() : { ...blank(), ...prev }
  const tasks = cleanTasks(input.tasks) ?? base.tasks
  const total = Math.min(MAX_TASKS, Math.max(0, Math.round(input.total ?? (input.tasks ? tasks.length : base.total))))
  const done = Math.min(total || Infinity, Math.max(0, Math.round(input.done ?? base.done)))
  const phase = input.phase && PHASES.includes(input.phase) ? input.phase : base.phase
  return {
    ...base,
    title: clip(oneLine(input.title) || base.title, MAX_TITLE),
    total,
    done,
    phase: input.finished ? 'close' : phase,
    isFinished: input.finished ?? base.isFinished,
    tasks,
  }
}

const label = (f: Flow): string => {
  const s = tr()
  if (f.isFinished) return s.done
  if (f.phase === 'plan') return s.plan
  if (f.phase === 'design') return s.design
  const count = f.total ? `${f.done}/${f.total}` : `${f.running} ${s.busy}`
  return `${f.phase === 'review' ? s.review : s.tasks} ${count}`
}

const ratio = (f: Flow): number => (f.isFinished ? 1 : f.total ? f.done / f.total : 0)

// Deterministic noise so the dither does not shimmer between redraws.
const noise = (x: number, y: number): number => {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
  return s - Math.floor(s)
}

// The row is drawings at fixed pixel widths in a gapless row Box, so nothing wraps: title, bar
// and percent are layers at one origin, the crab beside them; only the count and the dismiss
// are Buttons. The host gives a Button a margin-block of
// (band line − control)/2 and lays it from the row's top, so its centre is band line / 2:
// the images are the band line's height (23, as skins' band) and draw on H / 2.
const H = 23
const BAR_H = 16
const CRAB_W = 32
const CELL = 3
const FONT = "-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',sans-serif"

const xml = (s: string): string =>
  s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)

const clip = (s: string, max: number): string => (s.length > max ? s.slice(0, Math.max(1, max - 1)) + '…' : s)

// CJK, fullwidth forms and emoji advance about 1em; at 0.56em a Chinese title was sized at half its width and the bar drew over it.
// 中日韩文字、全角标点和 emoji 约占 1em；按 0.56em 算时中文标题宽度被低估近一半，进度条会压到标题上。
const WIDE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF01-\uFF60\uFFE0-\uFFE6\u{1F300}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u

// Rough advance of system UI text, in em; good enough to size the title's slot.
const charEm = (ch: string): number =>
  WIDE.test(ch) ? 1 : /[\s.,:;'|!il1()[\]]/.test(ch) ? 0.3 : /[A-ZА-ЯЁmwшщжюМШЩЖЮ@%]/.test(ch) ? 0.72 : 0.56

export const textWidth = (s: string, size: number): number => [...s].reduce((w, ch) => w + charEm(ch) * size, 0)

// Cuts `s` to fit `maxW` pixels, with an ellipsis when it had to cut.
const fitText = (s: string, size: number, maxW: number): string => {
  if (textWidth(s, size) <= maxW) return s
  let out = ''
  for (const ch of s) {
    if (textWidth(out + ch + '…', size) > maxW) break
    out += ch
  }
  return out + '…'
}

// A desktop Svg is an image, and a changed source is a new image whose animations start over.
// So every looping drawing has a source of slow state only (size, colour, costume, status),
// never the time, tokens or progress: a redraw hands the host the same string and its image runs
// on. What changes is drawn beside or over it. Kept by their inputs; the oldest go past 256.
const drawings = new Map<string, string>()
const constant = (key: string, draw: () => string): string => {
  const k = `${key}|${themeCss()}`
  let source = drawings.get(k)
  if (source === undefined) {
    source = draw()
    drawings.set(k, source)
    if (drawings.size > 256) drawings.delete(drawings.keys().next().value ?? '')
  }
  return source
}

// The desktop band's bar is Boxes the app lays out (see the AbovePrompt hook); these are its few
// images. The app gives a mod no light/dark signal, so the empty track is a grey wash that reads on
// both, or a dark skin's own selection colour.
const trackColor = (): string => (pal?.selection && !lightSkin ? pal.selection : '#80808033')
const trackPaint = (): string => (pal?.selection && !lightSkin ? `fill="${pal.selection}"` : 'fill="#808080" fill-opacity="0.2"')
// Handed to workers: the fill's colour, lighter.
const runColor = (color: string): string => (/^#[0-9a-f]{6}$/i.test(color) ? `${color}4d` : color)
// The app draws a Box at least one row tall, so the track and every image in it are the band line tall.
const TRACK_H = H
const R = TRACK_H / 2

// The dot, the title and the bar's rounded left end, in the fill's colour.
const bandTitleText = (f: Flow, maxW: number): string => fitText(f.title, 13, maxW)
const bandTitleW = (f: Flow, maxW: number): number => Math.round(16 + textWidth(bandTitleText(f, maxW), 13) + 12 + R)
const bandTitleSvg = (f: Flow, maxW: number, color: string): string => {
  const W = bandTitleW(f, maxW)
  return svg(
    W,
    H,
    `<circle cx="5" cy="${H / 2}" r="4" fill="${color}"/>
<text class="t" x="16" y="${H / 2 + 4.5}" font-family="${FONT}" font-size="13" font-weight="500">${xml(bandTitleText(f, maxW))}</text>
<path d="M${W} 0A${R} ${R} 0 0 0 ${W} ${TRACK_H}Z" fill="${color}"/>`,
  )
}

// The phase pill at the fill's head: square where the fill meets it, round where the track starts;
// square both sides on a full bar, where the fill's own right end follows it.
const bandPillW = (text: string): number => Math.round(18 + text.length * 6.6 + R / 2)
const bandPillSvg = (text: string, color: string, isFinished: boolean, isFull: boolean): string => {
  const W = bandPillW(text)
  return svg(
    W,
    TRACK_H,
    `${isFull ? `<rect width="${W}" height="${TRACK_H}" fill="${color}"/>` : `<rect width="${W}" height="${TRACK_H}" ${trackPaint()}/>
<path d="M0 0H${W - R}A${R} ${R} 0 0 1 ${W - R} ${TRACK_H}H0Z" fill="${color}"/>`}
<text x="${(W - 4) / 2}" y="${TRACK_H / 2 + 4}" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="600" fill="${isFinished ? '#0f2a1c' : '#1f1e1d'}">${xml(text)}</text>`,
  )
}

// The bar's rounded right end: the track's colour, or the fill's once the bar is full.
const bandCapSvg = (fill: string | null): string =>
  svg(R, TRACK_H, `<path d="M0 0A${R} ${R} 0 0 1 0 ${TRACK_H}Z" ${fill ? `fill="${fill}"` : trackPaint()}/>`)

// Animated while work runs: a soft glow just past the pill. One constant drawing, the same for
// every flow, so the clock, tokens, steps and done never restart it; the layout moves it.
const GLOW_W = 24
const bandGlowSvg = (): string =>
  constant(`band-glow|${trackPaint()}`, () =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${GLOW_W}" height="${TRACK_H}" viewBox="0 0 ${GLOW_W} ${TRACK_H}">
<defs><radialGradient id="g"><stop offset="0" stop-color="#ffffff" stop-opacity=".6"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>
<style>.gl{animation:gl 1.6s ease-in-out infinite}@keyframes gl{0%,100%{opacity:.25}50%{opacity:1}}@media (prefers-reduced-motion: reduce){.gl{animation:none}}</style>
<rect width="${GLOW_W}" height="${TRACK_H}" ${trackPaint()}/><rect class="gl" width="${GLOW_W}" height="${TRACK_H}" fill="url(#g)"/></svg>`,
  )

// The band's crab, beside the layers, walking while an agent runs.
const bandCrabSvg = (isWorking: boolean): string =>
  constant(`band-crab|${isWorking}`, () => `<svg xmlns="http://www.w3.org/2000/svg" width="${CRAB_W}" height="${H}" viewBox="0 0 ${CRAB_W} ${H}">${crabCss(isWorking ? ['other'] : [])}${crab(1, crabTop('other', SMALL_CRAB_SCALE), 'other', false, isWorking, SMALL_CRAB_SCALE)}</svg>`)

const barText = (f: Flow, width: number): string => {
  const filled = Math.round(width * ratio(f))
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled))
}

// ---------------------------------------------------------------------------
// Agents panel: every subagent of the session, plus the tasks the flow planned.

const TIER_COLOR: Record<string, string> = {
  fable: '#7F77DD',
  heavy: '#D85A30',
  careful: '#BA7517',
  medium: '#378ADD',
  light: '#1D9E75',
  other: '#888780',
}

// The same hues darkened (light theme) and lightened (dark) for 11px text: >= 4.5:1
// on #faf9f5 and #262624. The fills above stay for crabs and bars.
const TIER_TEXT: Record<string, [string, string]> = {
  fable: ['#6a62cc', '#9d97ea'],
  heavy: ['#b44a22', '#e2754f'],
  careful: ['#94600f', '#d18f2c'],
  medium: ['#2a6fb8', '#5ea2e6'],
  light: ['#177f5e', '#3fb88d'],
  other: ['#6e6d68', '#a3a29c'],
}

// Attention flag red: text >= 4.5:1 on both host backgrounds, and pill text on the fill.
const RED = '#b3261e'

// What each savvy tier runs on, for planned tasks that have no run yet.
const colorOf = (tier: string): string => TIER_COLOR[tier] ?? '#888780'

const TIER_MODEL: Record<string, string> = {
  fable: 'Fable · high',
  heavy: 'Opus · xhigh',
  careful: 'Opus · high',
  medium: 'Opus · medium',
  light: 'Opus · low',
}

// USD per million tokens: input, output, cache read, cache write. The first row that
// matches a model id wins, so a release sits above its family.
// The engine reports tokens, not money, so the panel's cost is an estimate. It reports
// one cache-write count with no split by lifetime; writes are priced at the 1-hour
// rate (2x input), which is what Claude Code writes on a subscription.
type Price = [input: number, output: number, cacheRead: number, cacheWrite: number]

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

type Usage = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

const priceOf = (model: string, prompt: number): Price => {
  const id = model.toLowerCase()
  if (prompt > HAIKU_LONG_PROMPT && /haiku-5-5/.test(id)) return HAIKU_LONG
  return PRICES.find(([re]) => re.test(id))?.[1] ?? [4, 20, 0.2, 8]
}

// `isRequest` says the usage is one model request, which is what a prompt-length price
// is set by; a turn's sum is priced at the model's ordinary prices.
const costOf = (model: string, u: Usage, isRequest: boolean): number => {
  const prompt = isRequest ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : 0
  const [i, o, r, w] = priceOf(model, prompt)
  return (
    ((u.input_tokens || 0) * i +
      (u.output_tokens || 0) * o +
      (u.cache_read_input_tokens || 0) * r +
      (u.cache_creation_input_tokens || 0) * w) /
    1e6
  )
}

// Haiku 4.5 and the Claude 3 models have a 200K window; the rest, Haiku 5.5 included, 1M.
const windowOf = (model: string): number => (/haiku-4|claude-3/i.test(model) ? 200_000 : 1_000_000)

// What a bar measures against, so it reads 100% where auto-compact fires. `b` is the main session's
// /context breakdown, whose `rawMaxTokens` is already the compaction window for every source and whose
// threshold sits a fixed buffer below it. It holds for an agent on the main session's model; for another
// model only an `env` window applies (settings, catalog and experiment windows are per model), so the
// agent's own window less the same buffer. Anything else: the model's own window, as before.
type Compaction = { rawMaxTokens: number; autoCompactThreshold?: number; isAutoCompactEnabled: boolean; autocompactSource: string; model?: string }
const bareModel = (m: string): string => m.replace(/\[[^\]]*\]/g, '').trim().toLowerCase()
export const windowFor = (model: string, b?: Compaction | null, mainModel?: string): number => {
  const w = windowOf(model)
  const t = b?.isAutoCompactEnabled ? b.autoCompactThreshold : undefined
  if (!b || !t || !b.rawMaxTokens) return w
  const main = mainModel || b.model
  if (main && bareModel(main) === bareModel(model)) return t
  if (b.autocompactSource === 'env') return Math.max(1, Math.min(w, b.rawMaxTokens) - (b.rawMaxTokens - t))
  return w
}
// The host's compaction settings: undefined until read (and again after each main turn, as they may
// change), null when the host gives none. `mainModel` is the session's model, from the last spawn.
let compaction: Compaction | null | undefined
let mainModel: string | undefined
const compactionOf = async ($: EngineInterface): Promise<Compaction | null> => {
  if (compaction !== undefined) return compaction
  try {
    compaction = (await $.session.usage({ breakdown: 'summary' })).context.breakdown ?? null
  } catch {
    compaction = null
  }
  return compaction
}

// A savvy worker, by its name past one optional `<plugin>:` prefix: the plugin is named
// `savvy-flow` itself, so `savvy-flow:general-purpose` is not one and `x:savvy-medium` is.
export const isSavvy = (type: string): boolean => type.replace(/^[^:]*:/, '').startsWith('savvy-')

// `savvy-careful`, or `savvy-flow:savvy-careful` when the agents ship in a plugin.
const tierOf = (type: string): string => {
  const t = type.replace(/^[^:]*:/, '').replace(/^savvy-/, '').toLowerCase()
  return isSavvy(type) && Object.hasOwn(TIER_COLOR, t) ? t : 'other'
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

const modelName = (id: string): string => {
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
const withModel = (run: AgentRun, raw: string, ...priors: (ModelReading | undefined)[]): AgentRun => {
  const got = modelOf(raw)
  const isSame = (p: ModelReading) => p.modelFamily === got.modelFamily && (p.modelVersion === '' || p.modelVersion === got.modelVersion)
  const isLong = got.modelLong || priors.some(p => p?.modelLong && isSame(p))
  return { ...run, model: (raw ?? '').trim(), ...got, modelLong: isLong || undefined }
}

const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const fmtTokens = (n: number): string =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${Math.round(n)}`

const fmtCost = (usd: number): string => `$${usd < 10 ? usd.toFixed(2) : usd.toFixed(1)}`

const fmtTime = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

const elapsed = (a: { startedAt: number; endedAt?: number }, at: number): number => (a.endedAt ?? Math.max(at, a.startedAt)) - a.startedAt

type Planned = PlannedTask & { n: number }

// The task an agent description belongs to: it equals the title or starts with it as a whole word.
// Of several titles that fit, the longest wins, so "kit-pr2 review" is kit-pr2's and not kit's.
const titleOf = (titles: string[], description: string): string | undefined => {
  const d = norm(description)
  return titles.map(norm).filter(t => d === t || d.startsWith(`${t} `)).sort((a, b) => b.length - a.length)[0]
}

// What a spawn's prompt gets appended: savvy-* workers keep today's rule in every mode; under stepBrief
// 'flow', a fresh agent whose label names a task of the unfinished flow gets the conditional brief.
type SpawnLike = { subagentType: string; prompt: string; description: string; resume?: unknown; fork?: boolean; isTeammate?: boolean }
export const briefFor = (e: SpawnLike, f: Flow | null, mode: unknown): string => {
  if (e.prompt.includes(STEP_TOOL)) return ''
  if (isSavvy(e.subagentType)) return STEP_BRIEF
  if (mode !== 'flow' || e.resume || e.fork || e.isTeammate || !f || f.isFinished || !f.tasks?.length) return ''
  return titleOf(f.tasks.map(t => t.title), e.description) ? STEP_BRIEF_ANY : ''
}

// Labels move the bar on their own: "<task> <word> ...". The words come from the `stages` option, entries
// "word=phase[+done][+finish]": `+done` counts the task done when such an agent answers, `+finish` finishes
// the flow when an agent whose last word it is answers after every task is done. Only labels that name a
// planned task move it; a coordinator call still overwrites.
type Stage = { phase: Phase; isDone: boolean; isFinish: boolean }
let stages: Record<string, Stage> = {}
let stageEntries: string[] = []
let stageIgnored: string[] = []
// The manifest's default words, for an option that is not a list.
const DEFAULT_STAGES = ['implement=delegate', 'review=review', 'fix=review', 'validate=review', 'recheck=review', 'merge=close+done', 'docs=close+finish']
const parseStages = (list: readonly string[]): void => {
  const table = new Map<string, Stage & { entry: string }>()
  const ignored: string[] = []
  for (const raw of list) {
    const [head = '', ...marks] = String(raw).toLowerCase().split('+').map(m => m.trim())
    const [w = '', phase = ''] = head.split('=')
    const word = norm(w)
    const stage = { phase: phase.trim() as Phase, isDone: marks.includes('done'), isFinish: marks.includes('finish') }
    if (!word || word.includes(' ') || head.split('=').length !== 2 || !PHASES.includes(stage.phase) || marks.some(m => m !== 'done' && m !== 'finish')) {
      ignored.push(String(raw))
      continue
    }
    if (table.has(word)) ignored.push(`${table.get(word)?.entry} (replaced by a later "${word}")`)
    table.set(word, { ...stage, entry: `${word}=${stage.phase}${stage.isDone ? '+done' : ''}${stage.isFinish ? '+finish' : ''}` })
  }
  stages = Object.fromEntries([...table].map(([k, { entry: _, ...v }]) => [k, v]))
  stageEntries = [...table.values()].map(v => v.entry)
  stageIgnored = ignored
}
const stageOf = (titles: string[], description: string): { task: string; word: string } | undefined => {
  const task = titleOf(titles, description)
  return task === undefined ? undefined : { task, word: norm(description).slice(task.length).trim().split(' ')[0] ?? '' }
}
const isFinishing = (a: AgentRun): boolean => stages[norm(a.description).split(' ').pop() ?? '']?.isFinish === true
// A configured word that neither ticks nor finishes: such an agent works on its task.
const isWorkStage = (word: string): boolean => {
  const stage = stages[word]
  return !!stage?.phase && !stage.isDone && !stage.isFinish
}

// `run` is the agent that just spawned or ended. Phase only moves forward; done drops only when work
// starts again on a ticked task (a merge that was sent back).
const autoFlow = (f: Flow | null, list: AgentRun[], run: AgentRun | undefined): Flow | null => {
  if (!f || f.isFinished || !f.tasks?.length || !run) return f
  const titles = f.tasks.map(t => t.title)
  if (run.status === 'running') {
    const at = stageOf(titles, run.description)
    const phase = stages[at?.word ?? '']?.phase
    const moved = phase && PHASES.indexOf(phase) > PHASES.indexOf(f.phase) ? { ...f, phase } : f
    // A file's checked boxes stand.
    if (f.source || !at || !isWorkStage(at.word) || !f.doneTitles?.includes(at.task)) return moved
    return { ...moved, done: Math.max(0, f.done - 1), doneTitles: f.doneTitles.filter(t => t !== at.task) }
  }
  // A file flow counts its checked boxes only: an agent that ends can neither lift nor finish it.
  if (f.source) return f
  // A ticked title stays ticked after its agent leaves the list. A +done agent still listed ticks only
  // if no work on its task started after it ended.
  const isRedone = (task: string, since: number) =>
    list.some(a => {
      const at = stageOf(titles, a.description)
      return at?.task === task && isWorkStage(at.word) && a.startedAt > since
    })
  const ticked = list.filter(a => {
    const at = a.status === 'done' ? stageOf(titles, a.description) : undefined
    return at && stages[at.word]?.isDone && !isRedone(at.task, a.endedAt ?? Infinity)
  })
  const merged = new Set([...(f.doneTitles ?? []), ...ticked.map(a => stageOf(titles, a.description)?.task)])
  const doneTitles = [...merged] as string[]
  const done = Math.max(f.done, Math.min(f.total, merged.size))
  const isFinished =
    done > 0 && done === f.total && isFinishing(run) && run.status === 'done' && !list.some(a => a.status === 'running' && (isFinishing(a) || titleOf(titles, a.description) !== undefined))
  return done === f.done && doneTitles.length === (f.doneTitles?.length ?? 0) && !isFinished ? f : { ...f, done, ...(doneTitles.length ? { doneTitles } : {}), ...(isFinished ? { isFinished, phase: 'close' as const } : {}) }
}

// Running savvy workers, read from the agent list. A worker runs in the background by default, so the
// Agent call returns as it starts: a count kept around that call never saw one running.
const withRunning = (f: Flow | null, list: AgentRun[]): Flow | null => {
  if (!f) return f
  const running = list.filter(a => a.status === 'running' && isSavvy(a.type)).length
  return running === f.running ? f : { ...f, running }
}

// A savvy worker raises the band even before a plan is reported, and moves a planning flow on.
const raised = (f: Flow | null, type: string): Flow | null => {
  if (!isSavvy(type)) return f
  const base = f && !f.isFinished ? { ...blank(), ...f } : blank()
  return base.phase === 'plan' ? { ...base, phase: 'delegate' } : base
}

const plannedOf = (f: Flow | null, list: AgentRun[]): Planned[] => {
  if (!f || f.isFinished) return []
  const tasks = f.tasks ?? []
  const started = new Set([...(f.doneTitles ?? []), ...list.map(a => titleOf(tasks.map(t => t.title), a.description))])
  return tasks.map((t, i) => ({ ...t, n: i + 1 })).filter(t => !started.has(norm(t.title)))
}

// Plan files: the option `watch` lists globs of files whose checkboxes, after a main-session Edit or Write,
// are the flow; with `statusWords` a file with none may be a `key: status` map instead. A relative glob is
// the session directory's, and matches nothing when the engine gives none.
type Parsed = { title: string; tasks: { title: string; isDone: boolean }[]; phase?: Phase; isCut?: boolean }
let watch: string[] = []
let statusWords = new Map<string, 'done' | 'skip' | Phase>()
const GLOB_PART: Record<string, string> = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' }
const globToRegExp = (glob: string): RegExp => {
  const body = glob.replace(/\*\*\/|\*\*|[*?]|[.+^$|()[\]{}\\]/g, t => GLOB_PART[t] ?? `\\${t}`)
  return new RegExp(`^${body}$`)
}
// Paths and globs are matched with '/' separators; a drive letter or a leading separator makes one absolute.
const slashed = (p: string): string => p.replace(/\\/g, '/')
const globPath = (glob: string, cwd: string): string => {
  const g = slashed(glob)
  return /^(?:[A-Za-z]:)?\//.test(g) ? g : cwd ? `${slashed(cwd).replace(/\/$/, '')}/${g.replace(/^\.\//, '')}` : ''
}
// The first watch entry the path matches, -1 for none: earlier entries outrank later ones.
const watchRank = (path: string, cwd: string): number =>
  watch.findIndex(g => {
    const p = globPath(g, cwd)
    return !!p && globToRegExp(p).test(path)
  })
const fileTitle = (text: string, path: string): string => clip(oneLine(/^# (.+)$/m.exec(text)?.[1]) || path.split('/').pop() || path, MAX_TITLE)

const BOX = /^(\s*)[-*+] \[( |x|X)\] (.+)$/
// Boxes at the shallowest indent are the tasks; deeper ones are their detail.
const parseChecklist = (text: string, path: string): Parsed | null => {
  const boxes = text.split(/\r?\n/).map(l => BOX.exec(l)).filter((m): m is RegExpExecArray => m !== null)
  const indent = Math.min(...boxes.map(m => m[1]?.length ?? 0))
  const all = boxes
    .filter(m => m[1]?.length === indent)
    .map(m => ({ title: clip(oneLine(m[3]), MAX_TITLE), isDone: m[2] !== ' ' }))
    .filter(t => t.title)
  const tasks = all.slice(0, MAX_TASKS)
  return tasks.length ? { title: fileTitle(text, path), tasks, isCut: all.length > MAX_TASKS } : null
}

const parseStatusWords = (list: readonly string[]): Map<string, 'done' | 'skip' | Phase> => {
  const words = new Map<string, 'done' | 'skip' | Phase>()
  for (const raw of list) {
    const [word = '', to = '', ...rest] = String(raw).toLowerCase().split('=').map(p => p.trim())
    if (/^[\w-]+$/.test(word) && !rest.length && (to === 'done' || to === 'skip' || PHASES.includes(to as Phase))) words.set(word, to as 'done' | 'skip' | Phase)
  }
  return words
}
// A block (one parent, one indent) of `key: word` lines is a status map when one of its words is configured:
// each entry is a task, done or left out as its word maps; the phase is the furthest one a task not done maps to.
const ENTRY = /^(\s*)([\w.-]+):\s*([\w-]+)\s*(#.*)?$/
const PARENT = /^\s*[\w.-]+:\s*(#.*)?$/
const parseStatusMap = (text: string, path: string): Parsed | null => {
  const parents: { indent: number; id: number }[] = []
  const blocks = new Map<string, { key: string; word: string }[]>()
  let parentCount = 0
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    const indent = line.length - line.trimStart().length
    while ((parents.at(-1)?.indent ?? -1) >= indent) parents.pop()
    const m = ENTRY.exec(line)
    const block = `${parents.at(-1)?.id ?? 0}:${indent}`
    if (m) blocks.set(block, [...(blocks.get(block) ?? []), { key: m[2] ?? '', word: (m[3] ?? '').toLowerCase() }])
    else if (PARENT.test(line)) parents.push({ indent, id: ++parentCount })
  }
  const tasks: Parsed['tasks'] = []
  let phase: Phase | undefined
  for (const entries of blocks.values()) {
    if (!entries.some(e => statusWords.has(e.word))) continue
    for (const { key, word } of entries) {
      const to = statusWords.get(word)
      if (to === 'skip') continue
      tasks.push({ title: clip(oneLine(key), MAX_TITLE), isDone: to === 'done' })
      if (to && to !== 'done' && (!phase || PHASES.indexOf(to) > PHASES.indexOf(phase))) phase = to
    }
  }
  return tasks.length ? { title: fileTitle(text, path), tasks: tasks.slice(0, MAX_TASKS), phase, isCut: tasks.length > MAX_TASKS } : null
}

// A read of the same file carries its flow on: done never drops, the phase only moves forward until the file
// is finished, and a new unchecked task reopens it. Another file's read starts afresh.
const fileFlow = (prev: Flow | null, parsed: Parsed, path: string): Flow => {
  const same = prev?.source === path ? prev : null
  const checked = parsed.tasks.filter(t => t.isDone).map(t => norm(t.title))
  const total = parsed.tasks.length
  const doneTitles = [...new Set([...(same?.doneTitles ?? []), ...checked])]
  const done = Math.min(total, Math.max(same?.done ?? 0, checked.length))
  const isFinished = checked.length === total && !parsed.isCut
  const found: Phase = isFinished ? 'close' : (parsed.phase ?? (done ? 'delegate' : 'plan'))
  const was = same && !same.isFinished ? same.phase : 'plan'
  return {
    ...blank(),
    ...same,
    title: parsed.title,
    total,
    done,
    phase: PHASES.indexOf(was) > PHASES.indexOf(found) ? was : found,
    isFinished,
    tasks: parsed.tasks.map(t => ({ title: t.title, tier: '', after: [] })),
    source: path,
    ...(doneTitles.length ? { doneTitles } : {}),
  }
}
// A flow reported through `progress` (no source) wins until it is finished; another file takes over a file
// flow only once that one is finished or came from a later watch entry.
const isTakenBy = (prev: Flow | null, path: string, rank: number, cwd: string): boolean =>
  !prev || prev.isFinished || prev.source === path || (prev.source !== undefined && watchRank(prev.source, cwd) > rank)

const sessionCwd = async ($: EngineInterface): Promise<string> => {
  try {
    return await $.session.cwd()
  } catch {
    return ''
  }
}
// The file is read at the path as given; it is matched, named and kept as `source` with '/' separators.
async function readWatched($: EngineInterface, file: string): Promise<void> {
  const cwd = await sessionCwd($)
  const path = slashed(file)
  const rank = watchRank(path, cwd)
  if (rank < 0) return
  const text = String(await $.fs.read(file))
  const parsed = parseChecklist(text, path) ?? (statusWords.size ? parseStatusMap(text, path) : null)
  if (parsed) await updateRealFlow($, prev => (isTakenBy(prev, path, rank, cwd) ? fileFlow(prev, parsed, path) : prev))
}
// At session start, so a resumed session shows its plan before the next edit; wildcard globs wait for one.
async function readLiterals($: EngineInterface): Promise<void> {
  const cwd = await sessionCwd($)
  for (const g of watch.filter(g => !/[*?]/.test(g))) {
    const path = globPath(g, cwd)
    if (path && (await $.fs.exists(path))) await readWatched($, path).catch(() => undefined)
  }
}

const totals = (list: AgentRun[], at: number) => {
  const cost = list.reduce((s, a) => s + a.costUsd, 0)
  const tokens = list.reduce((s, a) => s + a.tokens, 0)
  const start = Math.min(...list.map(a => a.startedAt))
  const end = Math.max(...list.map(a => a.endedAt ?? Math.max(at, a.startedAt)))
  return { cost, tokens, time: list.length ? end - start : 0 }
}

// --- desktop drawings: each row is a few SVGs side by side, as the band above the prompt is.

// Each pane class's light and dark rule. A drawing carries only the classes it uses: the host
// counts every character of every drawing against the whole pane's bound.
const PANE_TONES: [cls: string, light: string, dark: string][] = [
  ['t', 'fill:#1f1f1f', 'fill:#ececec'],
  ['s', 'fill:#6b6b68', 'fill:#a8a8a4'],
  ['m', 'fill:#73736f', 'fill:#9d9d98'],
  ['k', 'fill:#ecebe8', 'fill:#2c2c2b'],
  ['ln', 'stroke:#e4e4e1', 'stroke:#333331'],
  ['tile', 'fill:#f4f3f0', 'fill:#262625'],
  ['r', `fill:${RED}`, 'fill:#ff8a80'],
  ['rt', 'fill:#ffffff', 'fill:#1f1e1d'],
  ...Object.entries(TIER_TEXT).map(([k, [light, dark]]): [string, string, string] => [`tc-${k}`, `fill:${light}`, `fill:${dark}`]),
]
const SPIN_CSS = '.spin{animation:spin 1.8s linear infinite}@keyframes spin{to{transform:rotate(1turn)}}@media (prefers-reduced-motion: reduce){.spin{animation:none!important}}'

const classesOf = (body: string): Set<string> => new Set([...body.matchAll(/class="([^"]*)"/g)].flatMap(m => (m[1] ?? '').split(' ')))

const paneCss = (used: Set<string>): string => {
  const tones = PANE_TONES.filter(([cls]) => used.has(cls))
  const rules = tones.length
    ? `${tones.map(([cls, light]) => `.${cls}{${light}}`).join('')}@media (prefers-color-scheme: dark){${tones.map(([cls, , dark]) => `.${cls}{${dark}}`).join('')}}`
    : ''
  const css = `${rules}${used.has('spin') ? SPIN_CSS : ''}`
  return css && `<style>${css}</style>`
}

// Pixel Clawd from DockCrab (Clawdy): a 24×18 crab on a 30×28 grid, one costume per tier.
// The body keeps the brand clay; the tier's color lives in the costume's accent.
const CLAY = '#D97757'
const INK = '#1F1E1D'

// `cls` puts a pixel in a named group: `bd` (the default) is the body and its
// costume, `la`/`lb` the leg pairs, anything else a prop with its own motion.
type Fill = (x: number, y: number, w: number, h: number, c: string, cls?: string) => void

const stamp = (f: Fill, x: number, y: number, rows: string[], map: Record<string, string>, cls?: string): void =>
  rows.forEach((row, dy) => [...row].forEach((ch, dx) => map[ch] && f(x + dx, y + dy, 1, 1, map[ch] ?? '', cls)))

// `armCls` lets a raised claw travel with the prop it holds.
const crabBody = (f: Fill, armFront = 0, armCls?: string): void => {
  f(7, 10, 16, 12, CLAY)
  f(3, 14, 4, 4, CLAY)
  f(23, 14 + armFront, 4, 4, CLAY, armCls)
  f(9, 12, 2, 2, INK)
  f(19, 12, 2, 2, INK)
  f(7, 22, 2, 4, CLAY, 'la')
  f(17, 22, 2, 4, CLAY, 'la')
  f(11, 22, 2, 4, CLAY, 'lb')
  f(21, 22, 2, 4, CLAY, 'lb')
}

// Pure CSS in an image, so each frame is drawn on the page's main thread; fixed offsets only, so
// the source never changes. Every crab walks (the '' rules); each costume adds its prop's own
// motion on top. A drawing takes the rules of the costumes that walk in it and the keyframes
// those name; a crab standing still takes none.
const CRAB_MOTION: Record<string, string> = {
  '': '.run .la{animation:st .5s steps(1) infinite}.run .lb{animation:st .5s steps(1) infinite -.25s}.run .bd{animation:bob .5s steps(1) infinite -.125s}.run g{transform-box:fill-box}',
  fable:
    '.c-fable.run{animation:float 1s ease-in-out infinite}.c-fable.run .la,.c-fable.run .lb,.c-fable.run .bd{animation:none}.c-fable.run .ant{animation:blink 1s steps(1) infinite}.c-fable.run .star{animation:blink .5s steps(1) infinite -.25s}',
  heavy: '.c-heavy.run .it{animation:scan 1s steps(1) infinite}.c-heavy.run .gl{animation:blink 1s steps(1) infinite -.5s}',
  careful: '.c-careful.run .it{transform-origin:100% 100%;animation:twist .5s ease-in-out infinite}',
  medium: '.c-medium.run .pan{transform-origin:0 50%;animation:tilt 1s ease-in-out infinite}.c-medium.run .egg{animation:flip 1s ease-in-out infinite}',
  light: '.c-light.run .la{animation-duration:.25s}.c-light.run .lb{animation-duration:.25s;animation-delay:-.125s}.c-light.run .flag{transform-origin:0 50%;animation:wave .25s steps(1) infinite}',
  explore: '.c-explore.run .it{transform-origin:50% 100%;animation:fence .5s ease-in-out infinite}',
  implement: '.c-implement.run .c1{animation:blink .5s steps(1) infinite}.c-implement.run .c2{animation:blink .5s steps(1) infinite -.25s}',
  review: '.c-review.run .chk{animation:blink 1s steps(1) infinite}.c-review.run .chk2{animation:blink 1s steps(1) infinite -.5s}',
  design: '.c-design.run .it{transform-origin:0 100%;animation:paint .5s ease-in-out infinite}',
  test: '.c-test.run .bub{animation:blink .5s steps(1) infinite}.c-test.run .bub2{animation:blink .5s steps(1) infinite -.25s}',
}
const CRAB_KEYFRAMES: Record<string, string> = {
  st: '50%{transform:translateY(-1px)}',
  bob: '50%{transform:translateY(1px)}',
  float: '50%{transform:translateY(-2px)}',
  blink: '50%{opacity:.15}',
  scan: '25%{transform:translate(-1px,1px)}50%{transform:translate(-2px,2px)}75%{transform:translate(-1px,1px)}',
  twist: '50%{transform:rotate(-35deg)}',
  tilt: '20%,40%{transform:rotate(-12deg)}',
  flip: '30%{transform:translateY(-5px) scaleY(-1)}60%{transform:translateY(0)}',
  wave: '50%{transform:skewY(-12deg) scaleX(.85)}',
  fence: '50%{transform:rotate(25deg)}',
  paint: '50%{transform:rotate(-20deg)}',
}
const crabCss = (walking: string[]): string => {
  if (!walking.length) return ''
  const rules = ['', ...new Set(walking)].map(c => CRAB_MOTION[c] ?? '').join('')
  const frames = [...new Set([...rules.matchAll(/animation:(\w+)/g)].map(m => m[1] ?? ''))].filter(n => n in CRAB_KEYFRAMES)
  return `<style>${rules}${frames.map(n => `@keyframes ${n}{${CRAB_KEYFRAMES[n]}}`).join('')}@media (prefers-reduced-motion: reduce){.run,.run g{animation:none!important}}</style>`
}

export const COSTUMES: Record<string, (f: Fill, t: string) => void> = {
  // Fable: astronaut in a glass dome; floats instead of walking, the antenna and the star blink.
  fable: (f, t) => {
    crabBody(f)
    f(6, 7, 18, 1, '#E6E8EE'); f(5, 8, 1, 14, '#E6E8EE'); f(24, 8, 1, 14, '#E6E8EE'); f(6, 22, 18, 1, '#C9CCD2')
    f(6, 8, 18, 14, 'rgba(169,214,245,.32)'); f(8, 9, 2, 1, '#fff'); f(8, 10, 1, 2, '#fff')
    f(14, 4, 2, 3, '#C9CCD2'); f(14, 2, 2, 2, t, 'ant'); f(13, 18, 4, 2, t)
    f(27, 3, 1, 3, '#F5C542', 'star'); f(26, 4, 3, 1, '#F5C542', 'star')
  },
  // Heavy: detective with a deerstalker; the magnifier sweeps and glints.
  heavy: (f, t) => {
    crabBody(f, -4, 'it')
    stamp(f, 6, 3, ['......bbbbbb......', '....bbcbbcbbbb....', '...bbbbbbbbbbbb...', '..bcbbcbbcbbcbbb..', '.bbbbbbbbbbbbbbbb.', 'dddddddddddddddddd'], { b: '#7A4A26', c: '#A0703F', d: '#5A3519' })
    f(6, 9, 18, 1, t)
    stamp(f, 23, 1, ['.kkk.', 'k...k', 'k...k', 'k...k', '.kkk.'], { k: '#3A3A3C' }, 'it')
    f(24, 2, 3, 3, 'rgba(169,214,245,.7)', 'it'); f(25, 6, 1, 4, '#7A4A26', 'it'); f(24, 2, 1, 1, '#fff', 'gl')
  },
  // Careful: engineer in a hard hat; the wrench turns a bolt.
  careful: (f, t) => {
    crabBody(f)
    stamp(f, 6, 4, ['.....yyyyyyyy.....', '...yyyyyhhyyyyy...', '..yyyyyyhhyyyyyy..', '..yyyyyyhhyyyyyy..', '.yyyyyyyhhyyyyyyy.', 'dddddddddddddddddd'], { y: '#F5C542', h: '#FBE08A', d: '#C99A1E' })
    f(13, 5, 4, 2, t)
    stamp(f, 0, 10, ['.s.s', 'sss.', '.s..', '.s..'], { s: '#8E929A' }, 'it')
  },
  // Medium: chef, the toque traced from DockCrab's Sprites.chefHat; tosses the omelette.
  medium: (f, t) => {
    crabBody(f, -4, 'pan')
    stamp(f, 6, 0, ['........lll.......', '.......lllll......', '.wwwwgwwwwwwgwwwww', 'wwwwwwwwwwwwwwwwww', 'wwwwwwwwwwwwwwwwww', 'wwwwwgwwwwwggwwwww', '.wwwwgwwwwwggwwwww', '.dddbbbbbbbbbbbbb.', '.dddbbbbbbbbbbbbb.', '.dddbbbbbbbbbbbbb.'], { w: '#F4F3EE', l: '#F7F6F2', g: '#D2D1C8', b: t, d: '#B45F43' })
    f(22, 8, 7, 2, '#4A4A48', 'pan'); f(26, 10, 1, 1, '#4A4A48', 'pan'); f(24, 7, 3, 1, '#F5B731', 'egg')
  },
  // Light: racer in a helmet; runs at double pace, the checkered flag flutters.
  light: (f, t) => {
    crabBody(f, -4)
    stamp(f, 6, 5, ['....rrrrrrrrrr....', '..rrrrrrwwrrrrrr..', '.rrrrrrrwwrrrrrrr.', '.rrrrrrrwwrrrrrrr.', '.rrrrrrrwwrrrrrrr.', '.kkkkkkkkkkkkkkkkr'], { r: t, w: '#F8F6F1', k: INK })
    f(25, 1, 1, 9, '#8E929A')
    stamp(f, 26, 1, ['wkwk', 'kwkw', 'wkwk'], { w: '#F8F6F1', k: INK }, 'flag')
  },
  // Explore: pirate scouting the code; the cutlass fences.
  explore: f => {
    crabBody(f)
    stamp(f, 5, 3, ['.kk..............kk.', '.kkk....kkkk....kkk.', '..kkkkkkkwwkkkkkkk..', '..kkkkkkkkkkkkkkkk..', '.gggggggggggggggggg.'], { k: '#55514C', w: '#F8F6F1', g: '#F5C542' })
    f(7, 11, 11, 1, INK); f(18, 11, 4, 3, INK)
    f(27, 6, 1, 9, '#C9CCD2', 'it'); f(26, 15, 3, 1, '#7A4A26', 'it')
  },
  // Implementer: developer in a beanie at a laptop; the code lines type.
  implement: (f, t) => {
    crabBody(f)
    stamp(f, 7, 4, ['......pp........', '....kkkkkkkk....', '..kkkkkkkkkkkk..', '.kkkkkkkkkkkkkk.', 'rrrrrrrrrrrrrrrr', 'rrrrrrrrrrrrrrrr'], { p: t, k: '#3E4A61', r: '#56637E' })
    stamp(f, 22, 12, ['kkkkkkkk', 'kssssssk', 'kssssssk', 'kssssssk', 'kkkkkkkk', 'gggggggg'], { k: '#3A3A3C', s: '#1F2A36', g: '#8E929A' })
    f(24, 13, 3, 1, t, 'c1'); f(25, 14, 3, 1, '#E6E8EE', 'c2'); f(24, 15, 2, 1, '#7DCFFF', 'c1')
  },
  // Reviewer: round glasses and a clipboard; the ticks go down the list.
  review: (f, t) => {
    crabBody(f, -4)
    stamp(f, 8, 11, ['kkkk......kkkk', 'kllkkkkkkkkllk', 'kllk......kllk', 'kkkk......kkkk'], { k: '#2B2B2E', l: 'rgba(255,255,255,.35)' })
    stamp(f, 22, 7, ['..mmm..', 'bbbbbbb', 'bwwwwwb', 'bwwwwwb', 'bwwwwwb', 'bwwwwwb', 'bwwwwwb', 'bbbbbbb'], { m: '#8E929A', b: '#7A4A26', w: '#F4F3EE' })
    f(24, 10, 1, 1, t, 'chk'); f(25, 11, 1, 1, t, 'chk'); f(26, 10, 1, 1, t, 'chk'); f(27, 9, 1, 1, t, 'chk')
    f(24, 13, 1, 1, t, 'chk2'); f(25, 14, 1, 1, t, 'chk2'); f(26, 13, 1, 1, t, 'chk2'); f(27, 12, 1, 1, t, 'chk2')
  },
  // Designer: beret and a palette; the brush paints.
  design: (f, t) => {
    crabBody(f, -4, 'it')
    stamp(f, 6, 5, ['..........k.......', '...bbbbbbbbbb.....', '.bbbbbbbbbbbbbbb..', 'bbbbbbbbbbbbbbbbbb', '.dddddddddddddddd.'], { k: '#2B2B2E', b: '#C8423B', d: '#9E2F2A' })
    stamp(f, 0, 13, ['.www.', 'wrwyw', 'wwbww', '.ww..'], { w: '#D9B38C', r: '#C8423B', y: '#F5C542', b: '#378ADD' })
    f(25, 3, 1, 7, '#7A4A26', 'it'); f(25, 2, 1, 1, '#C9CCD2', 'it'); f(24, 0, 3, 2, t, 'it')
  },
  // Tester: lab goggles up and a test tube; the bubbles rise.
  test: (f, t) => {
    crabBody(f, -4)
    f(7, 9, 16, 1, '#3A3A3C')
    stamp(f, 8, 6, ['kkkk......kkkk', 'kllk......kllk', 'kkkkkkkkkkkkkk'], { k: '#3A3A3C', l: 'rgba(125,207,255,.75)' })
    stamp(f, 24, 2, ['ggggg', '.g.g.', '.g.g.', '.glg.', '.glg.', '.glg.', '..g..'], { g: '#C9CCD2', l: t })
    f(26, 3, 1, 1, '#E6E8EE', 'bub'); f(26, 1, 1, 1, '#E6E8EE', 'bub2')
  },
  other: f => crabBody(f),
}

// Role costumes, from the type's name first (impeccable-finish-reviewer), then the task's words.
// First match wins, in this order: "fix tests" is a tester, "review the design" a reviewer.
// Whole words with a common ending; a hyphen ends a match too, so `claude-code-guide` is no coder.
const roleWords = (stems: string): RegExp => new RegExp(`\\b(?:${stems})(?:s|es|e?d|ing|e?rs?)?(?![\\w-])`, 'i')
const ROLES: [costume: string, words: RegExp][] = [
  ['review', roleWords('review|audit|grill|verif(?:y|i|ication)|critiqu(?:e|ing)|inspect')],
  ['test', roleWords('test|qa|e2e|repro|reproduc(?:e|ing)')],
  ['design', roleWords('design|ui|ux|mockup|impeccable|visual|styl(?:e|ing)')],
  ['implement', roleWords('implement|build|fix|add|refactor|cod(?:e|ing)|develop|migrat(?:e|ing)|wir(?:e|ing)')],
]
const roleOf = (text: string): string | undefined => ROLES.find(([, words]) => words.test(text))?.[0]

// The pirate is Explore's alone; a role beats the tier's costume, the card keeping the tier's colour.
const costumeOf = (a: { type: string; description?: string }): string =>
  a.type === 'Explore' ? 'explore' : (roleOf(a.type.replace(/^[^:]*:/, '')) ?? roleOf(a.description ?? '') ?? tierOf(a.type))

// Whole device pixels on a 2x screen: cards at 1.5 (3px), everything small at 1 (2px).
const CARD_CRAB_SCALE = 1.5
const SMALL_CRAB_SCALE = 1

// A group's pixels of one colour are one path, painted in the order each colour first appears:
// a row's run of pixels is a rectangle, grown down while the next row repeats it.
const pixelPath = (rows: Map<number, Set<number>>): string => {
  const rects: [x: number, y: number, w: number, h: number][] = []
  let open = new Map<string, (typeof rects)[number]>()
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    const xs = [...(rows.get(y) ?? [])].sort((a, b) => a - b)
    const next = new Map<string, (typeof rects)[number]>()
    for (let i = 0, j = 0; i < xs.length; i = ++j) {
      while (xs[j + 1] === (xs[j] ?? 0) + 1) j++
      const x = xs[i] ?? 0
      const w = j - i + 1
      const key = `${x},${w}`
      const r = open.get(key)
      if (r && r[1] + r[3] === y) {
        r[3]++
        open.delete(key)
        next.set(key, r)
      } else next.set(key, [x, y, w, 1])
    }
    rects.push(...open.values())
    open = next
  }
  rects.push(...open.values())
  return rects.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h-${w}z`).join('')
}

// Body and props nest inside `bd` so a prop rides the bob and adds its own motion;
// legs stay outside it and step on their own.
export const crab = (x: number, y: number, costume: string, dim = false, isWalking = false, scale = SMALL_CRAB_SCALE, tint = colorOf(costume)): string => {
  const groups = new Map<string, Map<string, Map<number, Set<number>>>>([['bd', new Map()]])
  const at = <K, V>(m: Map<K, V>, k: K, make: () => V): V => m.get(k) ?? (m.set(k, make()), m.get(k) as V)
  const f: Fill = (cx, cy, w, h, c, cls = 'bd') => {
    const rows = at(at(groups, cls, () => new Map()), c, () => new Map())
    for (let py = cy; py < cy + h; py++) for (let px = cx; px < cx + w; px++) at(rows, py, () => new Set()).add(px)
  }
  const draw = COSTUMES[costume] ?? ((g: Fill) => crabBody(g))
  draw(f, tint)
  const paths = (cls: string) => [...(groups.get(cls) ?? [])].map(([c, rows]) => `<path d="${pixelPath(rows)}" fill="${c}"/>`).join('')
  const group = (cls: string) => `<g class="${cls}">${paths(cls)}</g>`
  const props = [...groups.keys()].filter(k => k !== 'bd' && k !== 'la' && k !== 'lb')
  const body = `<g class="bd">${paths('bd')}${props.map(group).join('')}</g>`
  return `<g transform="translate(${x},${y}) scale(${scale})" opacity="${dim ? 0.45 : 1}" shape-rendering="crispEdges"><g class="c-${costume}${isWalking ? ' run' : ''}">${body}${group('la')}${group('lb')}</g></g>`
}

// The y that centres a costume's drawn rows, at `scale`, on the row's centre line.
const crabTop = (costume: string, scale: number): number => {
  let top = Infinity
  let bottom = -Infinity
  ;(COSTUMES[costume] ?? ((g: Fill) => crabBody(g)))((_x, y, _w, h) => ((top = Math.min(top, y)), (bottom = Math.max(bottom, y + h))), '')
  return H / 2 - (scale * (top + bottom)) / 2
}

// A running mark is a 33⅓ platter: a faint ring, a marker and its trail turning once per 1.8s,
// a fixed spindle. Each run's phase comes from its id, fixed for its life, so platters never
// turn in step. A held platter keeps its first frame.
const phaseOf = (id: string): string => {
  const hash = [...id].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261) >>> 0
  return `-${(((hash % 1000) / 1000) * 1.8).toFixed(3)}s`
}

const platter = (x: number, y: number, r: number, color: string, id: string, isTurning = true): string =>
  `<g fill="${color}"><circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${color}" opacity=".3"/><g${isTurning ? ` class="spin" style="transform-origin:${x}px ${y}px;animation-delay:${phaseOf(id)}"` : ''}><path d="M${x - r} ${y}A${r} ${r} 0 0 1 ${x} ${y - r}" fill="none" stroke="${color}" opacity=".55"/><circle cx="${x}" cy="${y - r}" r="${r / 3}"/></g><circle cx="${x}" cy="${y}" r="${r / 4}"/></g>`

const statusMark = (x: number, y: number, status: string, color: string, id = ''): string => {
  if (status === 'running') return platter(x, y, 4.59, color, id)
  if (status === 'held') return platter(x, y, 4.59, color, '', false)
  if (status === 'done') return `<path d="M${x - 5} ${y}l3.5 3.5 6.5-7" fill="none" stroke="#3B9C5F" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
  if (status === 'failed') return `<path d="M${x - 4} ${y - 4}l8 8M${x + 4} ${y - 4}l-8 8" stroke="#D0453F" stroke-width="1.8" stroke-linecap="round"/>`
  if (status === 'stopped') return `<rect x="${x - 3.5}" y="${y - 3.5}" width="7" height="7" rx="1.5" fill="#9a9a96"/>`
  return `<circle cx="${x}" cy="${y}" r="5" fill="none" stroke="#9a9a96" stroke-width="1.4"/><path d="M${x} ${y - 2.5}v2.8l1.8 1.2" fill="none" stroke="#9a9a96" stroke-width="1.4" stroke-linecap="round"/>`
}

const svg = (W: number, H: number, body: string): string => {
  const used = classesOf(body)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${paneCss(used)}${themeCss(used)}${body}</svg>`
}

// A card or a background row is three drawings in a row: the crab column (a background row
// has none), the data, and the status mark column; the crab and the mark are constant and draw
// their stretch of the row's bottom line.
const CARD_CRAB_W = 50
// The left edge every row's text shares: cards (after their crab column), planned and background rows.
const TEXT_X = CARD_CRAB_W
const MARK_W = 16
const rowLine = (W: number, h: number): string => `<line class="ln" x1="0" y1="${h - 0.5}" x2="${W}" y2="${h - 0.5}"/>`

const crabColumnSvg = (a: AgentRun, h: number, isWalking: boolean): string => {
  const costume = costumeOf(a)
  const tint = colorOf(tierOf(a.type))
  return constant(`crab|${costume}|${tint}|${isWalking}|${h}`, () => svg(CARD_CRAB_W, h, `${crabCss(isWalking ? [costume] : [])}${crab(0, 14, costume, false, isWalking, CARD_CRAB_SCALE, tint)}\n${rowLine(CARD_CRAB_W, h)}`))
}

const markColumnSvg = (h: number, y: number, status: string, color: string, id: string): string =>
  constant(`mark|${h}|${y}|${status}|${color}|${status === 'running' ? id : ''}`, () => svg(MARK_W, h, `${statusMark(MARK_W / 2, y, status, color, id)}\n${rowLine(MARK_W, h)}`))

// The pane's own title already says "Agents": the header names the flow, if any.
// Under it, the last /status block's header and next gate, if any.
// The flow's title and the /status lines, when there are any; the totals sit on the summary row below.
const headerSvg = (W: number, title: string, lines: string[]): string => {
  const y0 = title ? 35 : 15
  return svg(
    W,
    headerHeight(title, lines),
    `${title ? `<text class="t" x="0" y="15" font-family="${FONT}" font-size="14" font-weight="600">${xml(fitText(title, 14, W))}</text>` : ''}
${lines.map((l, i) => `<text class="s" x="0" y="${y0 + i * 20}" font-family="${FONT}" font-size="12">${xml(fitText(l, 12, W))}</text>`).join('')}`,
  )
}

const headerHeight = (title: string, lines: string[]): number => {
  const n = (title ? 1 : 0) + lines.length
  return n ? n * 20 + 4 : 0
}

// One dim line in place of the three tiles: "3 running · ≈$0.42 · 4:10", "—" until a request reports usage.
const summaryText = (list: AgentRun[], t: ReturnType<typeof totals>): string => {
  const running = list.filter(a => a.status === 'running').length
  const held = list.filter(a => a.status !== 'running' && a.heldDone).length
  // During the finish hold nothing runs: say what is done instead of "0 running".
  const head = running || !held ? `${running} ${tr().busy}` : `${held} ${tr().doneWord}`
  return t.tokens > 0 ? `${head}${costPart(t.cost)} · ${fmtTime(t.time)}` : `${head} · —${showCost ? ' · —' : ''}`
}

const summarySvg = (W: number, text: string): string =>
  svg(W, 20, `<text class="s" x="0" y="14" font-family="${FONT}" font-size="12" font-variant-numeric="tabular-nums">${xml(fitText(text, 12, W))}</text>`)

// The task's own progress when the worker reports steps; a finished run is full.
const progressOf = (a: AgentRun): number | null => {
  if (a.status === 'done') return 1
  if (a.stepTotal) return Math.min(1, (a.stepDone ?? 0) / a.stepTotal)
  return null
}

// Running, or ended and held for the finish moment: drawn in the Running group, never looping once ended.
const isShownRunning = (a: AgentRun): boolean => a.status === 'running' || a.heldDone === true

// An interrupted run (stopped by the user, or a teammate killed) keeps status 'failed' for readers
// but is drawn as stopped, in grey: only an error or a refusal is a red failure.
const shownStatus = (a: AgentRun): string => (a.status === 'failed' && (a.endReason === 'aborted' || a.endReason === 'killed') ? 'stopped' : a.status)

// The band's title: the flow's name; with no flow, "Claude · 2 agents" while any run, then
// "Claude · 2 done · 1:05" while the ended ones are held; '' means no band at all.
const bandTitle = (f: Flow | null, list: AgentRun[], at: number): string => {
  if (f) return f.title
  const s = tr()
  const running = list.filter(a => a.status === 'running').length
  if (running) return `Claude · ${running} ${running === 1 ? s.agent : s.agentsCount}`
  const held = list.filter(a => a.heldDone)
  if (!held.length) return ''
  return `Claude · ${held.length} ${s.doneWord} · ${fmtTime(totals(held, at).time)}`
}

// A running worker waiting on a question, or one whose attempts keep failing; an ended one is history.
const needsAttention = (a: AgentRun): boolean => a.status === 'running' && (!!a.blocked || (a.failedAttempts ?? 0) >= 3)

// An ended run's failed streak, kept in its meta once the flag is gone.
const failedHistory = (a: AgentRun): string =>
  a.status !== 'running' && (a.failedAttempts ?? 0) >= 3 ? `${tr().failedFlag.toLowerCase()} ×${a.failedAttempts}` : ''

type Flagged = Pick<AgentRun, 'description' | 'type' | 'blocked' | 'failedAttempts'>
const flagOf = (a: Flagged): string => (a.blocked ? tr().needsInput : `${tr().failedFlag} ×${a.failedAttempts ?? 0}`)

// The red label: static, no animation.
const pillW = (text: string): number => Math.round(textWidth(text, 10) + 12)
const pill = (x: number, y: number, text: string): string =>
  `<rect class="r" x="${x}" y="${y}" width="${pillW(text)}" height="15" rx="7.5"/><text class="rt" x="${x + pillW(text) / 2}" y="${y + 11}" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="700">${xml(text)}</text>`

const agentHeight = (a: AgentRun): number => (a.blocked ? 82 : 66)

const ctxOf = (a: AgentRun): number => (a.contextMax ? Math.min(100, Math.round((a.contextTokens / a.contextMax) * 100)) : 0)

// The card's numbers, labelled: steps and time on the right; context and cost on one dim line
// ("—" until the first model request reports usage).
const cardStats = (a: AgentRun, at: number): { right: string; dim: string } => {
  const time = fmtTime(elapsed(a, at))
  const s = tr()
  const status = shownStatus(a)
  const when = status === 'done' ? `${s.took} ${time}` : status === 'failed' ? `${s.failedAfter} ${time}` : status === 'stopped' ? `${s.stoppedAfter} ${time}` : time
  const right = a.stepTotal ? `${a.stepDone ?? 0}/${a.stepTotal} · ${when}` : when
  const dim = a.tokens > 0 ? `ctx ${ctxOf(a)}%${costPart(a.costUsd)}` : `ctx —${showCost ? ' · —' : ''}`
  return { right, dim }
}

// The bar means progress only: none for an agent that reports no steps. A plain agent takes the accent.
// A plain agent's bar takes its role's colour (the crab's costume), on hues no tier uses; a savvy
// tier keeps its own; an agent with no role takes the accent.
const ROLE_COLOR: Record<string, string> = { implement: '#1FA8B8', review: '#C4479B', test: '#8AA62A', design: '#E0567A', explore: '#7A8FA8' }
const barFill = (a: AgentRun): { width01: number; color: string } | null => {
  if (!a.stepTotal) return null
  const tier = tierOf(a.type)
  return { width01: progressOf(a) ?? 0, color: tier !== 'other' ? colorOf(tier) : (ROLE_COLOR[costumeOf(a)] ?? accentOf()) }
}

// The card's data, between its crab and its mark: W is the whole card's width.
const agentSvg = (W: number, a: AgentRun, at: number): string => {
  const s = tr()
  const tier = tierOf(a.type)
  const textW = W - CARD_CRAB_W - MARK_W - 6
  const meta = [a.effort ? `${modelName(a.model)} · ${a.effort}` : modelName(a.model)]
  if (a.round > 1) meta.push(`${s.round} ${a.round}`)
  if (a.status === 'failed') meta.push(shownStatus(a) === 'stopped' ? s.stopped : s.failed)
  if (failedHistory(a)) meta.push(failedHistory(a))
  const barW = textW
  const { right, dim } = cardStats(a, at)
  // The meta row shares its line with the dim context/cost text: fit it to what is left.
  const typeLabel = tier === 'other' ? a.type : tier
  const metaLine = fitText(`${typeLabel} · ${meta.join(' · ')}`, 11, Math.max(0, barW - textWidth(dim, 11) - 12))
  const metaHead = metaLine.slice(0, Math.min(metaLine.length, typeLabel.length))
  const metaTail = metaLine.slice(metaHead.length)
  const bar = barFill(a)
  const note = a.stepNote ?? ''
  const noteW = Math.max(0, barW - textWidth(right, 11) - 12)
  const flag = needsAttention(a) ? flagOf(a) : ''
  const title = fitText(a.description || a.type, 13, textW - (flag ? pillW(flag) + 8 : 0))
  const h = agentHeight(a)
  const DW = W - CARD_CRAB_W - MARK_W
  return svg(
    DW,
    h,
    `${flag ? pill(0, 6, flag) : ''}<text class="t" x="${flag ? pillW(flag) + 8 : 0}" y="18" font-family="${FONT}" font-size="13" font-weight="600">${xml(title)}</text>
<text x="0" y="34" font-family="${FONT}" font-size="11"><tspan class="tc-${tier}">${xml(metaHead)}</tspan><tspan class="s">${xml(metaTail)}</tspan></text>
<text class="s" x="${barW}" y="34" text-anchor="end" font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${xml(dim)}</text>
${note && noteW > 30 ? `<text class="t" x="0" y="49" font-family="${FONT}" font-size="11">${xml(fitText(note, 11, noteW))}</text>` : ''}
<text class="t" x="${barW}" y="49" text-anchor="end" font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${xml(right)}</text>
${bar ? `<rect class="k" x="0" y="55" width="${barW}" height="4" rx="2"/><rect x="0" y="55" width="${Math.round(barW * bar.width01)}" height="4" rx="2" fill="${bar.color}"/>` : ''}
${a.blocked ? `<text class="r" x="0" y="75" font-family="${FONT}" font-size="11">${xml(fitText(`↳ ${a.blocked}`, 11, textW))}</text>` : ''}
${rowLine(DW, h)}`,
  )
}

// Compact view: one line per flagged agent, so the label is never hidden.
const flagSvg = (W: number, a: Flagged): string => {
  const flag = flagOf(a)
  const text = `${a.description || a.type}${a.blocked ? ` — ${a.blocked}` : ''}`
  return svg(W, 20, `${pill(0, 2, flag)}<text class="t" x="${pillW(flag) + 8}" y="14" font-family="${FONT}" font-size="12">${xml(fitText(text, 12, W - pillW(flag) - 8))}</text>`)
}

// The main session's question, flagged as a worker's is.
const needRow = (n: SessionNeed): Flagged => ({ description: 'Claude', type: '', blocked: n.text })

const agentAlt = (a: AgentRun): string => {
  const s = tr()
  const shown = shownStatus(a)
  const status = shown === 'running' ? s.isRunning : shown === 'failed' ? s.isFailed : shown === 'stopped' ? s.stopped : s.isFinished
  const flag = needsAttention(a) ? `, ${flagOf(a)}${a.blocked ? `: ${a.blocked}` : ''}` : ''
  return `${a.description}: ${modelName(a.model)}, ${status}${flag}`
}

// A planned task's "Model · effort": each part the task names wins over its tier's.
const plannedModel = (p: PlannedTask, tier: string): string => {
  const [model = '', effort = ''] = (TIER_MODEL[tier] ?? '').split(' · ')
  return [p.model ? modelName(p.model) : model, p.effort ?? effort].filter(Boolean).join(' · ')
}

const plannedSvg = (W: number, p: Planned): string => {
  const tier = p.tier in TIER_COLOR ? p.tier : 'other'
  const color = colorOf(tier)
  const textW = W - TEXT_X - 22
  const meta = [plannedModel(p, tier)]
  if (p.after.length) meta.push(`${tr().after} ${p.after.join(', ')}`)
  return svg(
    W,
    46,
    `${crab(0, 6, tier, true)}
<text class="s" x="${TEXT_X}" y="18" font-family="${FONT}" font-size="13" font-weight="600">${xml(fitText(`${p.n}. ${p.title}`, 13, textW))}</text>
<text x="${TEXT_X}" y="34" font-family="${FONT}" font-size="11"><tspan class="tc-${tier}">${xml(tier)}</tspan><tspan class="m"> · ${xml(meta.filter(Boolean).join(' · '))}</tspan></text>
${statusMark(W - 8, 16, 'planned', color)}
<line class="ln" x1="0" y1="45.5" x2="${W}" y2="45.5"/>`,
  )
}

// Compact view: the crabs, each with its platter or cross, are one constant drawing, as wide as
// they are plus the last platter's overhang; the count of the rest and the totals sit beside it.
const compactIcons = (W: number, list: AgentRun[], planned: Planned[], isLooping: (a: AgentRun) => boolean) => {
  const icons = [
    // Newest first, as in the full pane: a narrow cut keeps the three that loop.
    ...list.filter(isShownRunning).reverse().map(a => ({ k: costumeOf(a), c: colorOf(tierOf(a.type)), s: shownStatus(a), dim: false, id: a.id, run: isLooping(a) })),
    ...list.filter(a => !isShownRunning(a)).map(a => ({ k: costumeOf(a), c: colorOf(tierOf(a.type)), s: shownStatus(a), dim: false, id: a.id, run: false })),
    ...planned.map(p => ({ k: p.tier in TIER_COLOR ? p.tier : 'other', c: colorOf(p.tier), s: 'planned', dim: true, id: '', run: false })),
  ]
  const shown = icons.slice(0, Math.max(1, Math.floor((W - 150) / 36)))
  return { shown, more: icons.length - shown.length, width: shown.length * 36 + 2 }
}

const compactIconsSvg = (shown: ReturnType<typeof compactIcons>['shown']): string => {
  const W = shown.length * 36 + 2
  return constant(`icons|${JSON.stringify(shown.map(ic => (ic.run ? ic : { ...ic, id: '' })))}`, () =>
    svg(
      W,
      32,
      crabCss(shown.filter(ic => ic.run).map(ic => ic.k)) +
        shown
          .map(
            (ic, i) =>
              crab(i * 36, 0, ic.k, ic.dim, ic.run, SMALL_CRAB_SCALE, ic.c) +
              (ic.s === 'running' ? platter(i * 36 + 32, 5.5, 3.94, ic.c, ic.id, ic.run) : ic.s === 'failed' || ic.s === 'stopped' ? statusMark(i * 36 + 30, 5, ic.s, '') : ''),
          )
          .join(''),
    ),
  )
}

const compactSvg = (W: number, more: number, t: ReturnType<typeof totals>): string =>
  svg(
    W,
    32,
    `${more ? `<text class="s" x="2" y="21" font-family="${FONT}" font-size="12">+${more}</text>` : ''}
<text class="s" x="${W}" y="21" text-anchor="end" font-family="${FONT}" font-size="12" font-variant-numeric="tabular-nums">${showCost ? `≈${fmtCost(t.cost)} · ` : ''}${fmtTokens(t.tokens)} · ${fmtTime(t.time)}</text>`,
  )

// --- background work: shells and monitors that run, crons and wakeups that wait.

const isActive = (t: BackgroundTask): boolean => t.status === 'running' || t.status === 'scheduled'

const fmtIn = (ms: number): string => {
  const m = Math.max(0, Math.ceil(ms / 60_000))
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d`
}

const BG_ICON: Record<BackgroundTask['kind'], string> = { shell: '$', monitor: '◉', cron: '⏲', wakeup: '↻' }

const bgTitle = (t: BackgroundTask): string => t.text || tr().kinds[t.kind]

// What runs shows its time so far in whole minutes, "<1m" in the first (the clock may tick
// only once a minute, so a seconds reading would freeze), what waits its countdown, what
// ended its duration.
const bgMeta = (t: BackgroundTask, at: number): string => {
  const s = tr()
  const ms = elapsed(t, at)
  if (t.status === 'running') return `${s.kinds[t.kind]} · ${ms < 60_000 ? '<1m' : fmtIn(Math.floor(ms / 60_000) * 60_000)}`
  if (t.status !== 'scheduled') return `${s.kinds[t.kind]} · ${fmtTime(ms)}`
  return `${s.kinds[t.kind]} · ${t.nextAt ? (t.nextAt > at ? s.nextIn(fmtIn(t.nextAt - at)) : s.due) : (t.schedule ?? '')}`
}

const bgMark = (t: BackgroundTask): string => (t.status === 'scheduled' ? 'planned' : t.status)

// The row Box centres the image and the Stop button's margin box on one line, and the
// button's margin-block is symmetric, so its centre is BG_H / 2: every mark draws there.
const BG_H = 40

// The row's data, beside its mark: W is the whole row's width.
const bgSvg = (W: number, t: BackgroundTask, at: number): string => {
  const failed = t.status === 'failed' ? tr().isFailed : ''
  const title = fitText(bgTitle(t), 13, W - TEXT_X - 22 - (failed ? pillW(failed) + 8 : 0))
  return svg(
    W - MARK_W,
    BG_H,
    `<text class="s" x="14" y="25" text-anchor="middle" font-family="${FONT}" font-size="16">${BG_ICON[t.kind]}</text>
${failed ? pill(TEXT_X, 4, failed) : ''}<text class="t" x="${TEXT_X + (failed ? pillW(failed) + 8 : 0)}" y="16" font-family="${FONT}" font-size="13" font-weight="600">${xml(title)}</text>
<text class="s" x="${TEXT_X}" y="32" font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${xml(bgMeta(t, at))}</text>
${rowLine(W - MARK_W, BG_H)}`,
  )
}

// The clock ticks every second while an agent runs, every minute while only background
// rows show a time (a cron without a next fire shows its schedule), not at all otherwise. One timer: each
// change of pace calls retick where it happens, which cancels it before arming the next.
// The calls run one at a time, so a call that read the state before a change cannot undo
// the one made after it.
let reticking: Promise<void> = Promise.resolve()
function retick($: EngineInterface): Promise<void> {
  const run = reticking.then(() => repace($))
  reticking = run.catch(() => undefined)
  return run
}

async function repace($: EngineInterface): Promise<void> {
  const isRunning = (await read($, agents)).some(a => a.status === 'running')
  const bg = await read($, background)
  const ms = isRunning ? 1000 : bg.some(t => isActive(t) && (t.kind !== 'cron' || t.nextAt !== undefined)) ? 60_000 : 0
  if (ms === tickMs) return
  clockTick?.cancel()
  tickMs = ms
  clockTick = ms ? $.clock.every(ms, () => void $.clock.now().then(at => update($, now, () => at))) : null
}

// The desktop refuses a whole pane past 262144 characters of JSON and shows only "Nothing to
// show yet"; the engine blanks every Client past 1e5 characters of text. Neither says so. So the
// pane draws its items while both totals fit, with margin, and counts the rest on one line.
const HOST_MAX = 200_000
const ENGINE_MAX = 90_000
const ENDED_MAX = 20
// Held finished cards kept in Running; a long unattended run (Hydra, /loop) would otherwise bury live work.
const HELD_MAX = 6

// What the engine's text budget counts of a drawing: a Client's props, an Svg's alt, a key, a
// label and every string; never an Svg's source.
type Counted = { type?: string; props?: { key?: unknown; label?: unknown; alt?: unknown }; children?: unknown[] }
export const engineChars = (n: unknown): number => {
  if (typeof n === 'string') return n.length
  if (!n || typeof n !== 'object') return 0
  const e = n as Counted
  if (e.type === 'Client') return JSON.stringify(e.props ?? null).length
  if (e.type === 'Svg') return String(e.props?.alt ?? '').length
  return String(e.props?.key ?? '').length + String(e.props?.label ?? '').length + (e.children ?? []).reduce((sum: number, c) => sum + engineChars(c), 0)
}

// One pane's running totals. `take` draws items in order while each fits; the first that does
// not stops the rest, so what is drawn is always a prefix.
const budgetOf = () => {
  let host = 0
  let engine = 0
  const add = (el: unknown, isFixed = false): boolean => {
    const h = JSON.stringify(el)?.length ?? 0
    const g = engineChars(el)
    if (!isFixed && (host + h > HOST_MAX || engine + g > ENGINE_MAX)) return false
    host += h
    engine += g
    return true
  }
  const take = <T,>(items: T[], draw: (x: T) => RenderElement): RenderElement[] => {
    const out: RenderElement[] = []
    for (const x of items) {
      const el = draw(x)
      if (!add(el)) break
      out.push(el)
    }
    return out
  }
  return { add, take }
}

// One entry per id, the last: two of one id draw one Client key twice, and the engine refuses the whole pane.
const uniqById = <T extends { id: string }>(list: T[]): T[] => [...new Map(list.map(t => [t.id, t])).values()]

// Writes the list only when it changed: every write redraws the pane.
async function setBackground($: EngineInterface, change: (list: BackgroundTask[]) => BackgroundTask[]): Promise<void> {
  const prev = await read($, background)
  if (JSON.stringify(uniqById(change(prev))) !== JSON.stringify(prev)) await update($, background, list => uniqById(change(list)).slice(-100))
  await retick($)
}

// Ends the active tasks that match, failed when the word says so (`failed`, an error).
async function finishTask($: EngineInterface, isIt: (t: BackgroundTask) => boolean, status: string): Promise<void> {
  const at = await $.clock.now()
  const ended = /fail|error/i.test(status) ? ('failed' as const) : ('done' as const)
  // A failed notification can arrive after the Stop reconcile already ended the task as done.
  const isOpen = (t: BackgroundTask) => isActive(t) || (ended === 'failed' && t.status === 'done')
  await setBackground($, list => list.map(t => (isOpen(t) && isIt(t) ? { ...t, status: ended, endedAt: t.endedAt ?? at } : t)))
}

// A teammate in a pane of its own runs no loop here (its agentId is its address), so no turn.step
// or turn.complete ever reaches its row (#57). Its roster entry is what says it finished: idle once
// its task is done, then gone when the team ends. An in-process one already ends by turn.complete.
async function endGoneTeammates($: EngineInterface): Promise<void> {
  const loose = (await read($, agents)).filter(a => a.status === 'running' && a.teammateId)
  if (!loose.length) return
  const roster = await $.agent.list()
  const ended = new Map<string, Pick<AgentRun, 'status' | 'endReason'>>()
  for (const a of loose) {
    const info = roster.find(i => i.teammateId === a.teammateId)
    // shortcut: an idle teammate woken again by a message stays ended; reopen it here if that matters.
    if (!info || info.status === 'idle' || info.status === 'completed') ended.set(a.id, { status: 'done', endReason: undefined })
    else if (info.status === 'failed' || info.status === 'killed') ended.set(a.id, { status: 'failed', endReason: info.status === 'killed' ? 'killed' : undefined })
  }
  if (!ended.size) return
  const at = await $.clock.now()
  const after = await update($, agents, list =>
    list.map((a): AgentRun => {
      const end = a.status === 'running' ? ended.get(a.id) : undefined
      // Held in Running with its pose until the user's next prompt, as a turn.complete would.
      return end ? { ...a, ...end, endedAt: at, blocked: undefined, heldDone: true } : a
    }),
  )
  await updateRealFlow($, f => withRunning(f, after))
  await retick($)
}

// A notification's status that ends its task: present, and not one that says it still runs.
const isFinal = (status: string | undefined): status is string => !!status && !/^(running|pending|in_progress)$/i.test(status)

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
// A command or description on one line, without the control characters (an ESC from tool
// output) the engine refuses in a Text or an Svg alt: one of them fails the whole drawing.
const oneLine = (v: unknown): string =>
  str(v)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

// The /status skill's block in a turn's last message: its `STATUS ` line and the first item
// under LEFT ('' when that is "nothing left" or there is no LEFT); null when there is no block.
const statusOf = (message: string): { header: string; gate: string } | null => {
  const lines = message.split('\n')
  const at = lines.findIndex(l => l.startsWith('STATUS '))
  if (at < 0) return null
  const left = lines.findIndex((l, i) => i > at && l.trim() === 'LEFT')
  // LEFT ends at a blank line or the next all-caps section header.
  const after = left < 0 ? [] : lines.slice(left + 1)
  const end = after.findIndex(l => !l.trim() || /^[A-Z][A-Z ]*$/.test(l.trim()))
  const gate = oneLine(after.slice(0, end < 0 ? undefined : end).find(l => /^\s*1\.\s/.test(l))).replace(/^1\.\s*/, '')
  return { header: clip(oneLine(lines[at]), 200), gate: /^nothing left\b/i.test(gate) ? '' : clip(gate, 200) }
}

// The engine clips a cron's prompt to 1000 chars and appends "… [+N chars]": true when
// `listed` is `prompt`, whole or clipped.
const isClipOf = (listed: string, prompt: string): boolean => {
  const kept = listed.replace(/\s*…\s*\[\+\d+ chars\]$/, '')
  return kept === listed ? listed === prompt : prompt.startsWith(kept)
}

// An engine time worth counting down to: a positive, finite epoch ms.
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

// Each session cron's next run, as CronList reports it (the scheduler's own time, jitter and
// all), null for a job it lists with no time; empty when the call is refused or fails, so a stop
// never fails over it. Other mods' tool.call hooks see the call, so a stop makes it only when a
// time can have changed.
async function cronTimes($: EngineInterface): Promise<Map<string, number | null>> {
  const times = new Map<string, number | null>()
  try {
    const r = await $.tool.call({ tool: 'CronList' } as never)
    const jobs = r.deny === undefined && !r.isError ? (r.result as { jobs?: unknown } | undefined)?.jobs : undefined
    for (const j of Array.isArray(jobs) ? (jobs as Record<string, unknown>[]) : []) if (str(j?.id)) times.set(str(j.id), isTime(j.nextFireAt) ? j.nextFireAt : null)
  } catch {
    // An unreadable list is no times.
  }
  return times
}

// What a call started in the background, from its input and its result; null when nothing.
const startedTask = (e: Record<string, unknown>, r: Record<string, unknown>): Omit<BackgroundTask, 'startedAt'> | null => {
  if (e.tool === 'Bash' && str(r.backgroundTaskId)) return { id: str(r.backgroundTaskId), kind: 'shell', text: oneLine(e.command), status: 'running' }
  if (e.tool === 'Monitor' && str(r.taskId)) return { id: str(r.taskId), kind: 'monitor', text: oneLine(e.description) || oneLine(e.command), status: 'running' }
  if (e.tool === 'CronCreate' && str(r.id))
    return { id: str(r.id), kind: 'cron', text: oneLine(e.prompt), status: 'scheduled', schedule: oneLine(r.humanSchedule) || oneLine(e.cron), ...(isTime(r.nextFireAt) && { nextAt: r.nextFireAt }) }
  // scheduledFor 0: the wakeup could not be armed.
  if (e.tool === 'ScheduleWakeup' && typeof r.scheduledFor === 'number' && r.scheduledFor > 0 && !r.stopped)
    return { id: `wake:${oneLine(e.prompt)}`, kind: 'wakeup', text: oneLine(e.reason) || oneLine(e.prompt), status: 'scheduled', nextAt: r.scheduledFor }
  return null
}

// TaskStop's answer for a task that is no longer running, with its end status when it says one.
const GONE = /No task found with ID|is not running \(status: (\w+)\)/i

// One press stops it, no confirmation: TaskStop for a shell or a monitor, CronDelete for a
// cron, ScheduleWakeup's `stop` for a dynamic /loop. An error is toasted and the row stays,
// unless TaskStop says the task already ended: then the row ends.
async function stopTask($: EngineInterface, t: BackgroundTask): Promise<void> {
  // A show's row never reaches a real stop, even pressed as the show ends.
  if (t.id.startsWith(DEMO_PREFIX)) {
    demo?.stopped.set(t.id, await $.clock.now())
    await finishTask($, x => x.id === t.id, 'killed')
    return
  }
  const consent = `The user pressed Stop on the background ${t.kind} "${clip(bgTitle(t), 80)}" in the Agents panel.`
  const call = t.kind === 'cron' ? { tool: 'CronDelete', id: t.id } : t.kind === 'wakeup' ? { tool: 'ScheduleWakeup', stop: true } : { tool: 'TaskStop', task_id: t.id }
  try {
    const r = await $.tool.call({ ...call, consent } as never)
    if (r.deny !== undefined || r.isError) {
      const msg = r.deny ?? r.text ?? str(r.result)
      // The task already ended (or the engine forgot it): end the row rather than keep a ■ that can never work.
      const gone = call.tool === 'TaskStop' && r.deny === undefined ? GONE.exec(msg) : null
      if (gone) return await finishTask($, x => x.id === t.id, gone[1] ?? 'completed')
      throw new Error(msg)
    }
  } catch (err) {
    $.ui.toast(tr().stopFailed(bgTitle(t), err instanceof Error ? err.message : String(err)))
    return
  }
  await finishTask($, x => x.id === t.id, 'killed')
}

// --- `/agents-info demo`: plays a scripted flow through the atoms, then puts back what was there.
type Demo = {
  style: DemoStyle
  t0: number
  last: number
  timer: { cancel(): void }
  // The need is not saved: a real one always wins over the show's and is never put back stale.
  saved: { flow: Flow | null; agents: AgentRun[] }
  // Rows the user stopped with ■ during the show, with the time of the press.
  stopped: Map<string, number>
}
let demo: Demo | null = null
// Frames, the stop and real writes that touch what the show replaces run one at a time, so none lands between another's read and write.
let demoChain: Promise<unknown> = Promise.resolve()
const inDemo = <T,>(fn: () => Promise<T>): Promise<T> => {
  const run = demoChain.then(fn)
  demoChain = run.catch(() => undefined)
  return run
}
// While a show plays the atom holds its flow: a real change goes to the saved flow, which the restore puts back.
const updateRealFlow = ($: EngineInterface, change: (f: Flow | null) => Flow | null): Promise<void> =>
  inDemo(async () => {
    if (demo) demo.saved.flow = change(demo.saved.flow)
    else await update($, flow, change)
  })
const readRealFlow = async ($: EngineInterface): Promise<Flow | null> => (demo ? demo.saved.flow : read($, flow))

async function demoTick($: EngineInterface): Promise<void> {
  const d = demo
  if (!d) return
  const at = await $.clock.now()
  const s = Math.floor((at - d.t0) / 1000)
  if (s >= DEMO_LENGTH) return endDemo($)
  if (s === d.last) return
  const t = tr()
  const words = { agent: t.agent, failed: t.toastFailed, input: t.toastInput, finished: t.demoFinished }
  const f = demoFrame(s, d.t0, words, d.style)
  // Toasts of every second since the last frame, in order, so a late tick drops none.
  const earlier: string[] = []
  for (let k = d.last + 1; k < s; k++) earlier.push(...demoFrame(k, d.t0, words, d.style).toasts)
  const toasts = [...earlier, ...f.toasts]
  d.last = s
  await update($, flow, () => f.flow)
  await update($, agents, () => f.agents.map(a => withModel(a, a.model)))
  // Real rows stay in the list beside the show's, so a shell started mid-show survives the restore.
  await update($, background, list => [
    ...list.filter(t => !t.id.startsWith(DEMO_PREFIX)),
    // A row stopped with ■ stays done from the press, whatever the script does with it later.
    ...f.background.map(t => {
      const pressed = d.stopped.get(t.id)
      return pressed === undefined ? t : { ...t, status: 'done' as const, endedAt: pressed }
    }),
  ])
  // A real question (AskUserQuestion, or `progress` blocked) stays up over the show's.
  await update($, need, n => (n && !isDemoNeed(n) ? n : f.need))
  await update($, now, () => at)
  for (const text of toasts) $.ui.toast(text)
  await retick($)
}

async function endDemo($: EngineInterface): Promise<void> {
  const d = demo
  if (!d) return
  demo = null
  d.timer.cancel()
  await update($, flow, () => d.saved.flow)
  await update($, agents, () => d.saved.agents)
  await update($, background, list => list.filter(t => !t.id.startsWith(DEMO_PREFIX)))
  await update($, need, n => (n && isDemoNeed(n) ? null : n))
  const at = await $.clock.now()
  await update($, now, () => at)
  await retick($)
}

const isDemoNeed = (n: SessionNeed): boolean => n.source === 'tool' && DEMO_QUESTIONS.includes(n.text)

// False while a real agent runs: its end would land on the show's list and be lost on the restore.
const startDemo = ($: EngineInterface, style: DemoStyle): Promise<boolean> => {
  let started = false
  return inDemo(async () => {
    await endDemo($)
    const list = await read($, agents)
    if (list.some(a => a.status === 'running')) return
    const t0 = await $.clock.now()
    demo = {
      style,
      t0,
      last: -1,
      stopped: new Map(),
      saved: { flow: await read($, flow), agents: list },
      timer: $.clock.every(250, () => void inDemo(() => demoTick($))),
    }
    started = true
    await demoTick($)
    // While clawpit has taken over, its own pane shows the show (it reads these atoms); savvy's stays shut, as auto-open does.
    if (!(await read($, { plugin: 'clawpit', key: 'takeover' }))) await $.ui.open({ id: PANE, title: tr().pane })
  }).then(() => started)
}

// Always through the chain, so a stop that arrives while a start is setting up still lands. True when a show was running.
const stopDemo = ($: EngineInterface): Promise<boolean> => {
  let was = false
  return inDemo(async () => {
    was = !!demo
    await endDemo($)
  }).then(() => was)
}

const toggleCollapsed = ($: EngineInterface) => update($, panel, prev => ({ ...prev, isDoneCollapsed: !prev.isDoneCollapsed }))
const toggleCompactView = ($: EngineInterface) => update($, panel, prev => ({ ...prev, isCompact: !prev.isCompact }))

// --- terminal drawing: the same rows in text.

const ctxBar = (pct: number, width: number): string => {
  const filled = Math.round((width * pct) / 100)
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled))
}

const STATUS_GLYPH: Record<string, string> = { done: '✓', failed: '✗', stopped: '■', planned: '◷' }
// A running mark turns clockwise a half on each of the clock's ticks, a second or a minute
// apart; the i-th row runs i steps ahead. Halves, so no frame is the planned glyph.
const glyphOf = (status: string, at: number, i = 0): string =>
  status === 'running' ? '◐◓◑◒'.charAt((Math.floor(at / (tickMs || 1000)) + i) % 4) : (STATUS_GLYPH[status] ?? '')

// Opens the agents pane, or closes it when it is up; true when it ends up open.
async function togglePane($: EngineInterface): Promise<boolean> {
  const isOpen = (await $.ui.panes()).some(p => p.id === PANE)
  if (isOpen) {
    await $.ui.close({ id: PANE })
    return false
  }
  const at = await $.clock.now()
  await update($, now, () => at)
  await $.ui.open({ id: PANE, title: tr().pane })
  return true
}

async function autoOpen($: EngineInterface, key: string): Promise<void> {
  if (await read($, { plugin: 'clawpit', key: 'takeover' })) return
  const p = await read($, panel)
  if (p.autoOpenedFor === key) return
  await update($, panel, prev => ({ ...prev, autoOpenedFor: key }))
  void $.ui.open({ id: PANE, title: tr().pane })
}

// Once per load and session: a reload inside a running session fires no session.start, so the
// next prompt, spawn, /agents-info or savvy tool call runs this there, with the options of the new
// load. A reload in the middle of a turn keeps the old schema until one of them runs.
let booted: Promise<void> | null = null
let bootOptions: Record<string, unknown> = {}
// Set by a failed boot and cleared by one that works, so a boot that keeps failing toasts once, not on
// every hook, and a failure after a recovery toasts again.
let bootToasted = false
// A failed boot is forgotten, so the next hook tries again; a newer boot is left in place.
// Logged here, once per failed attempt, and toasted as above: every hook swallows the rethrow.
const boot = ($: EngineInterface): Promise<void> => {
  const mine: Promise<void> = (booted ??= startUp($).then(() => {
    bootToasted = false
  }).catch((err: unknown) => {
    if (booted === mine) booted = null
    const why = err instanceof Error ? err.message : String(err)
    $.ui.log(`savvy-progress: boot failed: ${why}`, { to: 'debug' })
    if (!bootToasted) {
      bootToasted = true
      $.ui.toast(tr().bootFailed(why))
    }
    throw err
  }))
  return mine
}
async function startUp($: EngineInterface): Promise<void> {
  lang = await detectLang($, bootOptions.language)
  await update($, contract, () => CONTRACT)
  await update($, stagesAtom, () => stageEntries)
  await $.tool.register({
    name: 'progress',
    description:
      'Report /savvy-flow progress to the progress bar above the prompt and the agents panel. ' +
      'Call it after presenting the plan (title, total, tasks, phase "delegate"), each time a task is accepted (done), ' +
      'when switching phase or re-planning (tasks), and once at the end with finished: true. Fields left out keep their previous value. ' +
      'For the main session only: a call from a subagent is ignored (workers report with `step`).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short name of the overall task, a few words.' },
        total: { type: 'integer', minimum: 0, description: 'Number of planned worker tasks.' },
        done: { type: 'integer', minimum: 0, description: 'Number of tasks accepted after review.' },
        phase: { type: 'string', enum: [...PHASES] },
        finished: { type: 'boolean', description: 'True once the flow is closed.' },
        tasks: {
          type: 'array',
          description:
            'The planned worker tasks in order, numbered from 1. Each title must equal the Agent tool `description` the task will be delegated with, or start it, so the panel can match runs to tasks.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'A few words; reused verbatim as the Agent description.' },
              tier: { type: 'string', enum: [...TIERS] },
              after: { type: 'array', items: { type: 'integer' }, description: 'Numbers of the tasks this one waits for.' },
              model: { type: 'string', description: "Optional: the model the task runs on (for example sonnet), shown in place of the tier's." },
              effort: { type: 'string', description: "Optional: its effort (for example medium), shown in place of the tier's." },
            },
            required: ['title', 'tier'],
          },
        },
        ...(bootOptions.sessionNeed === 'tool' || bootOptions.sessionNeed === 'both'
          ? { blocked: { type: 'string', description: 'The question you are waiting on the user for; an empty string clears it' } }
          : {}),
      },
    },
  })
  await $.tool.register({
    name: 'step',
    description:
      'For subagents: report progress on your own task to the agents panel. ' +
      'Right after reading the brief, call it with `total` (your plan in 3-8 steps) and `done: 0`; ' +
      'call it again as each step finishes. Cheap and silent: it only draws a bar, unless you flag `failed` or `blocked`. When an attempt fails, call it with failed: true, reason (one sentence) and error (the exact error line).',
    inputSchema: {
      type: 'object',
      properties: {
        done: { type: 'integer', minimum: 0, description: 'Steps finished so far.' },
        total: { type: 'integer', minimum: 1, description: 'Steps planned; may change if the plan changes.' },
        note: { type: 'string', description: 'The step in progress, a few words.' },
        failed: {
          type: 'boolean',
          description:
            'Set true when an attempt at your task failed (test gate red, fix rejected, build broken). Each call with failed:true counts one failed attempt.',
        },
        reason: { type: 'string', description: 'With failed: why this attempt failed, one sentence.' },
        error: { type: 'string', description: 'With failed: the exact error line, copied verbatim.' },
        blocked: {
          type: 'string',
          description:
            'The question you need answered before you can continue. Set it when you need assistance; your next step call without it clears it.',
        },
      },
      required: ['done'],
    },
    // In every agent's tool list, not behind ToolSearch: workers do not go looking for it.
    isDeferred: false,
  })
  await $.command.register({
    name: 'agents-info',
    description: 'Show or hide the panel of subagents: running, finished and planned, with model, context, cost and time',
  })
  if (stageIgnored.length) $.ui.toast(`savvy-progress: ignored stage entry ${stageIgnored.join(', ')}`)

  await retick($)
  themePath = `${(await $.env.get('HOME')) ?? ''}/${THEME_FILE}`
  themePoll?.cancel()
  themeEvery = 0
  themeMtime = 0
  await loadTheme($)
  if (watch.length) await readLiterals($).catch(() => undefined)
}

export const register: Register = (on, options) => {
  bootOptions = options
  booted = null
  bootToasted = false
  showCost = options.showCost !== false
  parseStages(Array.isArray(options.stages) ? options.stages : DEFAULT_STAGES)
  watch = (Array.isArray(options.watch) ? options.watch : []).map(String).filter(g => g.trim())
  statusWords = parseStatusWords(Array.isArray(options.statusWords) ? options.statusWords : [])

  on('session.start', async ($, e, next) => {
    await stopDemo($)
    const started = await next(e)
    booted = null
    await boot($)
    return started
  })

  on('command.run', { command: 'agents-info' }, async ($, e) => {
    await boot($).catch(() => undefined)
    const args = (e.args ?? '').trim().toLowerCase()
    // `demo fun`: the same show with sillier labels.
    if (args === 'demo' || args === 'demo fun') {
      if (!(await startDemo($, args === 'demo fun' ? 'fun' : 'classic'))) return { text: tr().demoBusy }
      // Under clawpit's takeover the desktop draws no savvy band, so there is no ✕ to name.
      return { text: tr().demoStarted(DEMO_LENGTH, !(await read($, { plugin: 'clawpit', key: 'takeover' }))) }
    }
    if (args === 'demo stop' || args === 'stop') return { text: (await stopDemo($)) ? tr().demoStopped : tr().demoIdle }
    // `/agents-info open` opens the panel, or brings it forward from behind another tab, without toggling it.
    if (args === 'open') {
      const at = await $.clock.now()
      await update($, now, () => at)
      await $.ui.open({ id: PANE, title: tr().pane })
      return { text: tr().opened }
    }
    const isOpen = await togglePane($)
    return { text: isOpen ? tr().opened : tr().closed }
  })

  on('tool.call', { tool: TOOL }, async ($, e) => {
    await boot($).catch(() => undefined)
    // Real progress ends the demo first, so its flow never mixes with the show's.
    if (!e.agentId) await stopDemo($)
    // The flow is the main session's: a call from a worker's loop carries its agentId
    // and changes nothing, or any subagent could rename, finish or reset the flow.
    if (e.agentId) return { result: 'ignored: only the main session reports the flow' }
    const input = e as unknown as ProgressInput
    if (input.blocked !== undefined && (options.sessionNeed === 'tool' || options.sessionNeed === 'both')) {
      const text = clip(oneLine(input.blocked), 300)
      const had = await read($, need)
      // The same question again is the same wait: it keeps its age.
      const since = had?.text === text ? had.since : await $.clock.now()
      await update($, need, () => (text ? { text, since, source: 'tool' } : null))
      if (text && had?.text !== text) $.ui.toast(`${tr().toastInput} — ${clip(text, 120)}`)
      // A call carrying only blocked must not start a blank flow.
      if (input.title === undefined && input.total === undefined && input.done === undefined && input.phase === undefined && input.finished === undefined && !input.tasks)
        return { result: text ? 'ok: blocked' : 'ok: cleared' }
    }
    const prev = await read($, flow)
    if (isNewFlow(prev, input) && input.title !== undefined) {
      // A new flow starts with a clean list; agents still running stay.
      await update($, agents, list => list.filter(a => a.status === 'running'))
    }
    const list = await read($, agents)
    const next = await update($, flow, p => withRunning(merge(p, input), list))
    if (next && input.tasks?.length) await autoOpen($, next.title)
    return { result: `ok: ${label(next ?? blank())}` }
  })

  // A worker's own progress: the call runs in the worker's loop, so agentId names it.
  on('tool.call', { tool: STEP_TOOL }, async ($, e) => {
    await boot($).catch(() => undefined)
    const input = e as unknown as { done?: number; total?: number; note?: string; failed?: boolean; blocked?: string; reason?: string; error?: string }
    const agentId = e.agentId
    if (!agentId) return { result: 'ignored: only subagents report steps' }
    let matched = false
    const s = tr()
    const alerts: string[] = []
    await update($, agents, list => {
      alerts.length = 0
      return list.map(a => {
        if (a.agentId !== agentId) return a
        matched = true
        const total = Math.max(0, Math.round(input.total ?? a.stepTotal ?? 0))
        const done = Math.max(0, Math.round(input.done ?? a.stepDone ?? 0))
        const stepDone = total ? Math.min(total, done) : done
        const wasComplete = (a.stepTotal ?? 0) > 0 && (a.stepDone ?? 0) >= (a.stepTotal ?? 0)
        // A successful step ends the failed streak: one that moves done on, or first reaches the total.
        const isProgress = input.failed !== true && (stepDone > (a.stepDone ?? 0) || (total > 0 && done >= total && !wasComplete))
        const run: AgentRun = {
          ...a,
          stepTotal: total,
          stepDone,
          stepNote: oneLine(input.note) || undefined,
          failedAttempts: isProgress ? undefined : (a.failedAttempts ?? 0) + (input.failed === true ? 1 : 0) || undefined,
          blocked: oneLine(input.blocked) || undefined,
          failNote: isProgress ? undefined : a.failNote,
          failLine: isProgress ? undefined : a.failLine,
        }
        // Reason and error are one pair: a failed call that names either replaces both.
        if (input.failed === true && (input.reason !== undefined || input.error !== undefined)) {
          run.failNote = clip(oneLine(input.reason), 200) || undefined
          run.failLine = clip(oneLine(input.error), 300) || undefined
        }
        // Toast on crossings only: a new question, or the third failed attempt.
        if (run.blocked && run.blocked !== a.blocked) alerts.push(`${s.agent} ${run.description}: ${s.toastInput} — ${clip(run.blocked, 120)}`)
        if ((a.failedAttempts ?? 0) < 3 && (run.failedAttempts ?? 0) >= 3) alerts.push(`${s.agent} ${run.description}: ${s.toastFailed(run.failedAttempts ?? 0)}`)
        return run
      })
    })
    for (const alert of alerts) $.ui.toast(alert)
    return { result: matched ? 'ok' : `ignored: no panel row for agent ${agentId}` }
  })

  // sessionNeed ask (or both): the main session's AskUserQuestion is its need while the dialog is up.
  // unasked and off observe nothing. A subagent's question, or a dialog a plugin raised (its $.ui.ask), is not it.
  if (options.sessionNeed === 'ask' || options.sessionNeed === 'both')
    on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
      const by = next.origin?.plugin
      const text = clip(oneLine(e.questions?.[0]?.question), 300)
      if (e.agentId || (by && by !== 'engine') || !text) return next(e)
      const mine: SessionNeed = { text, since: await $.clock.now(), source: 'ask' }
      const prev = await read($, need)
      await update($, need, () => mine)
      if (prev?.text !== text) $.ui.toast(`${tr().toastInput} — ${clip(text, 120)}`)
      try {
        return await next(e)
      } finally {
        // Only this dialog's own need clears; one set since stays, and none set before comes back.
        await update($, need, n => (n?.since === mine.since && n.text === mine.text ? null : n))
      }
    })

  // Plan files, only when some are watched: an empty list registers nothing.
  if (watch.length) {
    on('tool.call', { tool: ['Edit', 'Write'] }, async ($, e, next) => {
      const r = await next(e)
      // The tool has run: a failed read or parse must not fail its call.
      if (!e.agentId && !r.isError && r.deny === undefined) await readWatched($, str(e.file_path)).catch(() => undefined)
      return r
    })
  }

  // Background work, never auto-opening the pane: a shell sent to the background, a monitor,
  // a cron or a wakeup; a wakeup's `stop` ends the waiting wakeups.
  on('tool.call', { tool: ['Bash', 'Monitor', 'CronCreate', 'ScheduleWakeup'] }, async ($, e, next) => {
    const r = await next(e)
    const result = !r.isError && r.result && typeof r.result === 'object' ? (r.result as Record<string, unknown>) : null
    const task = result && startedTask(e as unknown as Record<string, unknown>, result)
    // The tool has run: a failed bookkeeping write must not fail its call.
    const record = async () => {
      if (task) {
        const at = await $.clock.now()
        await setBackground($, list => [...list.filter(t => t.id !== task.id), { ...task, startedAt: at }])
      } else if (e.tool === 'ScheduleWakeup' && result?.stopped) await finishTask($, t => t.kind === 'wakeup', 'killed')
    }
    await record().catch(() => undefined)
    return r
  })

  // A background task's notification ends it: `<task-id>` and `<status>` in its text.
  on('prompt.submit', async ($, e, next) => {
    await boot($).catch(() => undefined)
    // The user's own next prompt (typed, or from the phone) ends the finish moment: held runs move to
    // Ended, which folds once nothing runs. Notifications, schedules and peers never do.
    if (e.origin.kind === 'composer' || e.origin.kind === 'bridge') {
      if (await read($, need)) await update($, need, () => null)
      const list = await read($, agents)
      if (list.some(a => a.heldDone)) {
        const after = await update($, agents, l => l.map(a => (a.heldDone ? { ...a, heldDone: undefined } : a)))
        if (!after.some(a => a.status === 'running')) await update($, panel, prev => ({ ...prev, isDoneCollapsed: true }))
      }
    }
    if (e.origin.kind === 'task-notification') {
      for (const [block] of e.text.matchAll(/<task-notification>[\s\S]*?<\/task-notification>/g)) {
        const tag = (k: string) => new RegExp(`<${k}>([^<]*)</${k}>`).exec(block)?.[1]?.trim()
        const id = tag('task-id')
        const status = tag('status')
        if (isFinal(status)) await finishTask($, t => t.id === id, status).catch(() => undefined)
      }
    }
    return next(e)
  })

  // A new, resumed or cleared session starts with no background rows and no open question; the next
  // stop's reconcile adds back what still runs. A compaction keeps them.
  on('classic.SessionStart', async ($, e, next) => {
    const result = await next(e)
    if (e.source !== 'compact') {
      await setBackground($, () => []).catch(() => undefined)
      if (await read($, need)) await update($, need, () => null)
    }
    return result
  })

  // At each stop the engine lists what is in flight: add what was missed, end what is gone.
  on('classic.Stop', async ($, e, next) => {
    const result = await next(e)
    // A stop without a /status block keeps the last one.
    const block = statusOf(e.last_assistant_message ?? '')
    if (block) await update($, status, () => block).catch(() => undefined)
    await endGoneTeammates($).catch(err => $.ui.log(`savvy-progress: teammate reconcile failed: ${err instanceof Error ? err.message : String(err)}`, { to: 'debug' }))
    if (!e.background_tasks) return result
    // An absent list means the engine did not say, not that there are none: shells and monitors
    // still reconcile, crons and wakeups are left as they are.
    const hasCrons = !!e.session_crons
    const crons = e.session_crons ?? []
    const live = e.background_tasks.filter(t => t.type === 'shell' || t.type === 'monitor')
    const ids = new Set([...live.map(t => t.id), ...crons.map(c => c.id)])
    // A wakeup's row is keyed by its prompt, which the engine may have clipped.
    const isWakeOf = (id: string) => crons.some(c => isClipOf(oneLine(c.prompt), id.slice('wake:'.length)))
    const reconcile = async (at: number, times: Map<string, number | null>) =>
      setBackground($, list => {
        const known = new Set(list.map(t => t.id))
        const wakes = list.filter(t => t.kind === 'wakeup').map(t => t.id.slice('wake:'.length))
        const missed: BackgroundTask[] = [
          ...live
            .filter(t => !known.has(t.id))
            .map(t => ({ id: t.id, kind: t.type as 'shell' | 'monitor', text: oneLine(t.command) || oneLine(t.description), status: 'running' as const, startedAt: at })),
          ...crons
            .filter(c => !known.has(c.id) && !wakes.some(p => isClipOf(oneLine(c.prompt), p)))
            .map(c => ({ id: c.id, kind: 'cron' as const, text: oneLine(c.prompt), status: 'scheduled' as const, startedAt: at, schedule: oneLine(c.schedule) })),
        ]
        const isLive = (t: BackgroundTask) => ids.has(t.id) || (t.kind === 'wakeup' && isWakeOf(t.id)) || (!hasCrons && (t.kind === 'cron' || t.kind === 'wakeup'))
        // A cron takes its next run from the engine, and a run that passed and was replaced becomes
        // lastAt. A job due but not yet fired (the session was busy) lists as now: it stays due.
        const timed = (t: BackgroundTask): BackgroundTask => {
          const upcoming = t.kind === 'cron' && isActive(t) ? times.get(t.id) : undefined
          if (upcoming === undefined || upcoming === t.nextAt || (upcoming !== null && upcoming <= at + 1000)) return t
          if (upcoming === null) {
            const { nextAt: _gone, ...rest } = t
            return rest
          }
          return t.nextAt !== undefined && t.nextAt <= at && upcoming > t.nextAt ? { ...t, nextAt: upcoming, lastAt: t.nextAt } : { ...t, nextAt: upcoming }
        }
        return [...list.map(t => (isActive(t) && !isLive(t) ? { ...t, status: 'done' as const, endedAt: at } : timed(t))), ...missed.map(timed)]
      })
    // Bookkeeping after the hooks have run: a failure here must not fail the stop. Only a
    // recurring cron's next run moves (a wakeup's or a one-shot's is fixed when it is set), and
    // only once it has passed, or when the row has no time yet or is new.
    const sync = async (before: number) => {
      const rows = await read($, background)
      const row = (id: string) => rows.find(t => t.id === id && t.kind === 'cron' && isActive(t))
      const isStale = (c: { id: string; recurring: boolean }) => c.recurring && (row(c.id)?.nextAt ?? 0) <= before
      if (!crons.some(isStale)) return reconcile(before, new Map())
      const times = await cronTimes($)
      // The engine clamps an unfired job to its own now, so the "still due" check needs a clock read after the call.
      return reconcile(await $.clock.now(), times)
    }
    // Logged, not thrown: a silent failure here left every row running for a whole session (#21).
    await $.clock.now().then(sync).catch(err => $.ui.log(`savvy-progress: background reconcile failed: ${err instanceof Error ? err.message : String(err)}`, { to: 'debug' }))
    return result
  })

  on('agent.spawn', async ($, e, next) => {
    await boot($).catch(() => undefined)
    // At the default no flow is read: the spawn path stays as it was. During a show the real flow is the saved one.
    const brief = briefFor(e, options.stepBrief === 'flow' ? await readRealFlow($).catch(() => null) : null, options.stepBrief)
    const started = await next(brief ? { ...e, prompt: e.prompt + brief } : e)
    if (started.deny !== undefined) return started
    mainModel = e.parentModel || mainModel
    const cap = await compactionOf($)
    const at = await $.clock.now()
    // A real agent ends the show and is listed in one step, so no show can start in between and save a list without it.
    // A refused spawn (above) leaves the show playing.
    const spawned = await inDemo(async () => {
      await endDemo($)
      return update($, agents, list => {
      const round = 1 + list.filter(a => norm(a.description) === norm(e.description) && e.description).length
      // A resumed run keeps its model and effort until a request reports new ones.
      const earlier = e.resume ? list.find(a => a.agentId === e.resume?.agentId) : undefined
      const given = (started.model || '').trim()
      const model = earlier?.model || (!given || given === 'inherit' ? e.parentModel : given)
      const run: AgentRun = withModel(
        {
          id: started.agentId ?? e.tool_use_id,
          agentId: started.agentId,
          ...(started.teammateId && { teammateId: started.teammateId }),
          type: e.subagentType,
          description: oneLine(e.description),
          model,
          effort: earlier?.effort,
          status: 'running',
          startedAt: at,
          contextTokens: 0,
          contextMax: windowFor(model, cap, mainModel),
          tokens: 0,
          costUsd: 0,
          steps: 0,
          round,
        },
        model,
        earlier,
      )
      return [...list.filter(a => a.id !== run.id), run].slice(-200)
      })
    })
    await update($, flow, f => withRunning(autoFlow(e.resume ? f : raised(f, e.subagentType), spawned, spawned.find(a => a.id === (started.agentId ?? e.tool_use_id))), spawned))
    await update($, now, () => at)
    await retick($)
    // The default 'any' opens the pane for every subagent; 'savvy' keeps it for savvy workers only.
    if (options.autoOpen !== 'savvy' || isSavvy(e.subagentType)) {
      const f = await read($, flow)
      await autoOpen($, f && !f.isFinished ? f.title : 'savvy-flow')
    }
    return started
  })

  // The engine measures after each main turn: the compaction settings are read again when next needed.
  on('session.measure', ($, e, next) => {
    compaction = undefined
    return next(e)
  })

  // Each model request of a subagent: live context, tokens and cost.
  on('turn.step', async function* ($, e, next) {
    const agentId = e.agentId
    // The main session is working: the band's glow runs from the first request on (written once per turn).
    if (!agentId && !(await read($, mainTurn))) await update($, mainTurn, () => true)
    const result = yield* next(e)
    const usage = result.usage
    if (!agentId || !usage) return result

    const model = usage.model || e.model
    const cap = await compactionOf($)
    await update($, agents, list =>
      list.map((a): AgentRun =>
        a.agentId !== agentId
          ? a
          : withModel({
              ...a,
              effort: typeof e.effort === 'string' ? e.effort : a.effort,
              status: 'running' as const,
              endedAt: undefined,
              endReason: undefined,
              contextTokens:
                (usage.input_tokens || 0) +
                (usage.cache_read_input_tokens || 0) +
                (usage.cache_creation_input_tokens || 0) +
                (usage.output_tokens || 0),
              contextMax: windowFor(model, cap, mainModel),
              // Cache reads are the same context read again on every request: adding them would
              // count the context once per step, so they stay out of the total.
              tokens:
                a.tokens +
                (usage.input_tokens || 0) +
                (usage.output_tokens || 0) +
                (usage.cache_creation_input_tokens || 0),
              costUsd: a.costUsd + costOf(model, usage, true),
              steps: a.steps + 1,
            }, model, modelOf(e.model), a),
      ),
    )
    await retick($)
    return result
  })

  on('turn.complete', async ($, e, next) => {
    const agentId = e.agentId
    if (!agentId && (await read($, mainTurn))) await update($, mainTurn, () => false)
    if (agentId) {
      const at = await $.clock.now()
      let wasRunning = false
      const after = await update($, agents, list =>
        list.map((a): AgentRun => {
          if (a.agentId !== agentId) return a
          wasRunning = a.status === 'running'
          // A run whose steps went unseen still gets the turn's own sum.
          const fallback = a.steps === 0 && e.usage
          const ended: AgentRun = {
            ...a,
            status: e.reason === 'answer' ? ('done' as const) : ('failed' as const),
            endReason: e.reason === 'answer' ? undefined : e.isAborted ? 'aborted' : e.reason,
            endedAt: at,
            // An ended worker can no longer take an answer.
            blocked: undefined,
            // Held in Running with its pose until the user's next prompt; then it moves to Ended.
            heldDone: a.status === 'running' ? true : a.heldDone,
            // A worker that answers often skips its closing step call; a failed or blocked last step stays short.
            ...(e.reason === 'answer' && a.stepTotal && !a.failedAttempts && !a.blocked ? { stepDone: a.stepTotal } : {}),
            ...(fallback && e.usage
              ? {
                  model: e.usage.model || a.model,
                  tokens:
                    e.usage.input_tokens +
                    e.usage.output_tokens +
                    e.usage.cache_creation_input_tokens,
                  costUsd: costOf(e.usage.model || a.model, e.usage, false),
                }
              : {}),
          }
          return fallback ? withModel(ended, ended.model, a) : ended
        }),
      )
      if (wasRunning) await updateRealFlow($, f => withRunning(autoFlow(f, after, after.find(a => a.agentId === agentId)), after))
      await update($, now, () => at)
      await retick($)
    }
    return next(e)
  })

  // A desktop control's click (controls.tsx), named by its Client's key.
  on('ui.message', async ($, e, next) => {
    if (e.requestId !== PANE || (e.data as { press?: unknown } | null)?.press !== true) return next(e)
    if (e.element === 'done') await toggleCollapsed($)
    else if (e.element === 'compact') await toggleCompactView($)
    else if (e.element.startsWith('stop-')) {
      const x = (await read($, background)).find(t => `stop-${t.id}` === e.element && isActive(t))
      if (x) await stopTask($, x)
    } else return next(e)
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const s = tr()
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    await paletteOf($)
    // Deduped again here: a list written before the write sites deduped still draws.
    const list = uniqById(await read($, agents))
    const f = await read($, flow)
    const p: Panel = await read($, panel)
    const bg = uniqById(await read($, background))
    const at = Math.max(await read($, now), ...list.map(a => a.startedAt), ...bg.map(t => t.startedAt), 0)

    const endOf = (x: { startedAt: number; endedAt?: number }) => x.endedAt ?? x.startedAt
    const held = list.filter(a => a.status !== 'running' && a.heldDone).sort((a, b) => endOf(b) - endOf(a)).slice(0, HELD_MAX)
    const running = [...list.filter(a => a.status === 'running').reverse(), ...held]
    const finished = list.filter(a => !running.includes(a)).reverse()
    const planned = plannedOf(f, list)
    const bgActive = bg.filter(isActive).reverse()
    const bgEnded = bg.filter(x => !isActive(x)).reverse()
    const t = totals(list, at)
    // The pane's title says "Agents"; inside, only the flow's own name.
    const title = f && !f.isFinished ? f.title : ''
    const st = await read($, status)
    const statusLines = st ? [st.header, ...(st.gate ? [`${s.nextGate}: ${st.gate}`] : [])] : []

    const doneLabel = `${p.isDoneCollapsed ? '▸' : '▾'} ${s.finished} · ${finished.length + bgEnded.length}`
    const toggleCompact = (
      <Button
        key="compact"
        label={p.isCompact ? '⊞' : '⊟'}
        plain
        onPress={() => toggleCompactView($)}
      />
    )
    const toggleDone = (
      <Button
        key="done"
        label={doneLabel}
        plain
        onPress={() => toggleCollapsed($)}
      />
    )
    const isEmpty = list.length === 0 && planned.length === 0 && bg.length === 0
    const hasEnded = finished.length + bgEnded.length > 0
    const stopButton = (x: BackgroundTask) => <Button key={`stop-${x.id}`} label="■" plain dimColor hover={{ color: pal?.red ?? RED }} onPress={() => stopTask($, x)} />
    const flagged = list.filter(needsAttention)
    const asked = await read($, need)
    const summary = `${showCost ? `≈${fmtCost(t.cost)}, ` : ''}${fmtTokens(t.tokens)} ${s.tokensWord}, ${fmtTime(t.time)}`

    if (e.surface === 'desktop' && 'Svg' in ui && 'Client' in ui) {
      const { Svg, Client } = ui
      // Pane Buttons' presses never land on the desktop: the controls are Clients, pressed by key.
      const control = (key: string, props: ControlProps) => <Client key={key} module="./controls.tsx" props={props} />
      const toggleCompact = control('compact', { label: p.isCompact ? '⊞' : '⊟', dim: true, hover: accentOf() })
      const toggleDone = control('done', { label: doneLabel })
      const stopButton = (x: BackgroundTask) => control(`stop-${x.id}`, { label: '■', dim: true, hover: pal?.red ?? RED })
      const W = Math.max(240, Math.min(900, (e.props.bodyColumns || 40) * 8 - 8))
      const section = (key: string, text: string) => (
        <Text key={key} dimColor>
          {text}
        </Text>
      )
      const needLine = asked && <Svg key="need" source={flagSvg(W, needRow(asked))} alt={`Claude: ${s.needsInput}: ${asked.text}`} width={W} height={20} />
      const statusWord = (status: string) =>
        status === 'running' ? s.isRunning : status === 'failed' ? s.isFailed : status === 'stopped' ? s.stopped : status === 'planned' ? s.isPlanned : s.isFinished
      // The most recent running agents loop, then the most recent background tasks; the rest hold.
      // Agents first: a long-lived server, or a task reconcile found (started "now"), is not work.
      const recent = <T extends { startedAt: number }>(xs: T[]) => [...xs].sort((x, y) => y.startedAt - x.startedAt)
      const looping = new Set<AgentRun | BackgroundTask>(
        [...recent(running.filter(a => a.status === 'running')), ...recent(bg.filter(x => x.status === 'running'))].slice(0, LOOPS),
      )
      // A looping drawing (see `constant`) is a Client (mark.tsx), kept across redraws by its run's key; a still one, an image.
      const drawing = (key: string, isLooping: boolean, props: MarkProps) =>
        isLooping ? <Client key={key} module="./mark.tsx" props={props} /> : <Svg key={key} {...props} />
      const card = (a: AgentRun) => {
        const cardH = agentHeight(a)
        const isLooping = looping.has(a)
        const mark = a.status === 'running' && !isLooping ? 'held' : shownStatus(a)
        return (
          <Box key={a.id} flexDirection="row">
            {drawing(`crab-${a.id}`, isLooping, { source: crabColumnSvg(a, cardH, isLooping), alt: s.agent, width: CARD_CRAB_W, height: cardH })}
            <Svg source={agentSvg(W, a, at)} alt={agentAlt(a)} width={W - CARD_CRAB_W - MARK_W} height={cardH} />
            {drawing(`mark-${a.id}`, isLooping, { source: markColumnSvg(cardH, 16, mark, colorOf(tierOf(a.type)), a.id), alt: statusWord(shownStatus(a)), width: MARK_W, height: cardH })}
          </Box>
        )
      }
      // The Stop button sits beside the drawings: the desktop would wrap anything inside them.
      const bgCard = (x: BackgroundTask) => (
        <Box key={`bg-${x.id}`} flexDirection="row" alignItems="center" gap={1}>
          <Box flexDirection="row">
            <Svg source={bgSvg(W - 56, x, at)} alt={`${bgTitle(x)}: ${bgMeta(x, at)}${x.status === 'failed' ? `, ${s.isFailed}` : ''}`} width={W - 56 - MARK_W} height={BG_H} />
            {drawing(`bgmark-${x.id}`, looping.has(x), {
              source: markColumnSvg(BG_H, BG_H / 2, x.status === 'running' && !looping.has(x) ? 'held' : bgMark(x), accentOf(), x.id),
              alt: statusWord(bgMark(x)),
              width: MARK_W,
              height: BG_H,
            })}
          </Box>
          {isActive(x) ? stopButton(x) : null}
        </Box>
      )

      if (p.isCompact) {
        const icons = compactIcons(W, list, planned, a => looping.has(a))
        return (
          <Box flexDirection="column" gap={1}>
            {needLine}
            <Box flexDirection="row">
              <Client key="icons" module="./mark.tsx" props={{ source: compactIconsSvg(icons.shown), alt: `${list.length} ${s.agentsCount}`, width: icons.width, height: 32 } satisfies MarkProps} />
              <Svg source={compactSvg(W - icons.width, icons.more, t)} alt={summary} width={W - icons.width} height={32} />
            </Box>
            {statusLines.map(l => (
              <Text key={l} wrap="truncate-end">{l}</Text>
            ))}
            {flagged.map(a => (
              <Svg key={`flag-${a.id}`} source={flagSvg(W, a)} alt={agentAlt(a)} width={W} height={20} />
            ))}
            {toggleCompact}
          </Box>
        )
      }
      const named = [title, ...statusLines].filter(Boolean).join(', ')
      const line = summaryText(running, t)
      const header = (
        <Box key="header" flexDirection="column">
          {headerHeight(title, statusLines) > 0 && <Svg source={headerSvg(W, title, statusLines)} alt={named} width={W} height={headerHeight(title, statusLines)} />}
          <Box flexDirection="row" alignItems="center" gap={1}>
            <Svg source={summarySvg(W - 40, line)} alt={line} width={W - 40} height={20} />
            {toggleCompact}
          </Box>
        </Box>
      )
      const planRow = (pl: Planned) => (
        <Svg key={`plan-${pl.n}`} source={plannedSvg(W, pl)} alt={`${pl.n}. ${pl.title}: ${s.isPlanned}`} width={W} height={46} />
      )
      const budget = budgetOf()
      for (const el of needLine ? [needLine, header, toggleDone] : [header, toggleDone]) budget.add(el, true)
      // Running cards first, then planned tasks, then background work; once one does not fit, the rest are a count.
      const runCards = budget.take(running, card)
      const isRunCut = runCards.length < running.length
      const plannedRows = isRunCut ? [] : budget.take(planned, planRow)
      const morePlanned = planned.length - plannedRows.length
      const bgRows = isRunCut || morePlanned > 0 ? [] : budget.take(bgActive, bgCard)
      const moreRunning = running.length + bgActive.length - runCards.length - bgRows.length
      // The newest ended items, agents and rows alike, drawn in the group's order: agents, then rows.
      const newest = new Set<AgentRun | BackgroundTask>([...finished, ...bgEnded].sort((a, b) => endOf(b) - endOf(a)).slice(0, ENDED_MAX))
      const newestCards = p.isDoneCollapsed ? [] : finished.filter(a => newest.has(a))
      const endCards = budget.take(newestCards, card)
      const endRows = p.isDoneCollapsed || endCards.length < newestCards.length ? [] : budget.take(bgEnded.filter(x => newest.has(x)), bgCard)
      const moreEnded = finished.length + bgEnded.length - endCards.length - endRows.length
      const moreRun = section('more-run', s.moreRunning(moreRunning))
      return (
        <Box flexDirection="column">
          {needLine}
          {header}
          {isEmpty && <Text dimColor>{s.empty}</Text>}
          {running.length > 0 && section('h-run', `${s.running} · ${running.length}`)}
          {runCards}
          {isRunCut && moreRun}
          {planned.length > 0 && section('h-plan', `${s.planned} · ${planned.length}`)}
          {plannedRows}
          {morePlanned > 0 && section('more-plan', s.morePlanned(morePlanned))}
          {bgActive.length > 0 && !isRunCut && section('h-bg', `${s.background} · ${bgActive.length}`)}
          {bgRows}
          {!isRunCut && moreRunning > 0 && moreRun}
          {hasEnded && toggleDone}
          {endCards}
          {endRows}
          {!p.isDoneCollapsed && moreEnded > 0 && section('more-ended', s.moreEnded(moreEnded))}
        </Box>
      )
    }

    // Terminal: the same content in text rows.
    const cols = Math.max(24, e.props.bodyColumns || 40)
    const barW = Math.max(6, Math.min(20, cols - 34))
    // Fixed white on RED (the palette's background on its red): the same contrast on any terminal theme.
    const flagText = (a: Flagged) => (
      <Text backgroundColor={pal?.red ?? RED} color={pal?.background ?? '#ffffff'} bold>
        {` ${flagOf(a)} `}
      </Text>
    )
    const row = (a: AgentRun, i: number) => {
      const tier = tierOf(a.type)
      const color = colorOf(tier)
      const ctx = ctxOf(a)
      const progress = progressOf(a)
      const model = a.effort ? `${modelName(a.model)} · ${a.effort}` : modelName(a.model)
      const { right, dim } = cardStats(a, at)
      const stats = `${right}${a.stepNote ? ` · ${a.stepNote}` : ''} · ${dim}`
      return (
        <Box key={a.id} flexDirection="column" marginBottom={1}>
          <Box flexDirection="row" gap={1}>
            <Text color={color}>▣</Text>
            <Text bold wrap="truncate-end">
              {a.description || a.type}
            </Text>
            {needsAttention(a) ? flagText(a) : null}
            <Text color={shownStatus(a) === 'stopped' ? 'gray' : a.status === 'failed' ? 'red' : a.status === 'done' ? 'green' : color}>{glyphOf(shownStatus(a), at, i)}</Text>
          </Box>
          {a.blocked ? <Text wrap="truncate-end">{`  ↳ ${a.blocked}`}</Text> : null}
          <Text dimColor wrap="truncate-end">
            {'  '}
            {tier === 'other' ? a.type : tier} · {model}
            {a.round > 1 ? ` · ${s.round} ${a.round}` : ''}
            {failedHistory(a) ? ` · ${failedHistory(a)}` : ''}
          </Text>
          <Text wrap="truncate-end">
            {'  '}
            {progress === null ? <Text dimColor>{ctxBar(ctx, barW)}</Text> : <Text color={color}>{ctxBar(progress * 100, barW)}</Text>}
            <Text dimColor>{` ${stats}`}</Text>
          </Text>
        </Box>
      )
    }

    const bgRow = (x: BackgroundTask) => (
      <Box key={`bg-${x.id}`} flexDirection="column" marginBottom={1}>
        <Box flexDirection="row" gap={1}>
          <Text color={accentOf()}>{BG_ICON[x.kind]}</Text>
          <Text bold wrap="truncate-end">
            {bgTitle(x)}
          </Text>
          {x.status === 'failed' ? (
            <Text backgroundColor={pal?.red ?? RED} color={pal?.background ?? '#ffffff'} bold>
              {` ${s.isFailed} `}
            </Text>
          ) : null}
          <Text color={x.status === 'failed' ? 'red' : x.status === 'done' ? 'green' : accentOf()}>{glyphOf(bgMark(x), at)}</Text>
          {isActive(x) ? stopButton(x) : null}
        </Box>
        <Text dimColor wrap="truncate-end">
          {'  '}
          {bgMeta(x, at)}
        </Text>
      </Box>
    )

    return (
      <Box flexDirection="column">
        {asked && (
          <Text key="need" wrap="truncate-end">
            {flagText(needRow(asked))} Claude — {asked.text}
          </Text>
        )}
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold wrap="truncate-end">
            {title}
          </Text>
          {toggleCompact}
        </Box>
        {statusLines.map(l => (
          <Text key={l} wrap="truncate-end">
            {l}
          </Text>
        ))}
        <Text dimColor>{summaryText(running, t)}</Text>
        {p.isCompact ? (
          <Box flexDirection="column">
            <Text wrap="truncate-end">
              {[...running, ...finished].map((a, i) => (
                <Text key={a.id} color={shownStatus(a) === 'stopped' ? 'gray' : colorOf(tierOf(a.type))}>
                  {glyphOf(shownStatus(a), at, i)}{' '}
                </Text>
              ))}
              {planned.map(pl => (
                <Text key={`plan-${pl.n}`} dimColor>
                  ◷{' '}
                </Text>
              ))}
            </Text>
            {flagged.map(a => (
              <Text key={`flag-${a.id}`} wrap="truncate-end">
                {flagText(a)} {a.description || a.type}
                {a.blocked ? ` — ${a.blocked}` : ''}
              </Text>
            ))}
          </Box>
        ) : (
          <Box flexDirection="column" marginTop={1}>
            {isEmpty && <Text dimColor>{s.empty}</Text>}
            {running.length > 0 && <Text dimColor>{s.running} · {running.length}</Text>}
            {running.map(row)}
            {planned.length > 0 && <Text dimColor>{s.planned} · {planned.length}</Text>}
            {planned.map(pl => {
              const tier = pl.tier in TIER_COLOR ? pl.tier : 'other'
              return (
                <Box key={`plan-${pl.n}`} flexDirection="column" marginBottom={1}>
                  <Text dimColor wrap="truncate-end">
                    <Text color={colorOf(tier)}>▢</Text> {pl.n}. {pl.title} ◷
                  </Text>
                  <Text dimColor wrap="truncate-end">
                    {'  '}
                    {tier} · {plannedModel(pl, tier)}
                    {pl.after.length ? ` · ${s.after} ${pl.after.join(', ')}` : ''}
                  </Text>
                </Box>
              )
            })}
            {bgActive.length > 0 && <Text dimColor>{s.background} · {bgActive.length}</Text>}
            {bgActive.map(bgRow)}
            {hasEnded && toggleDone}
            {!p.isDoneCollapsed && finished.map(row)}
            {!p.isDoneCollapsed && bgEnded.map(bgRow)}
          </Box>
        )}
      </Box>
    )
  }).catch(paneFailed)

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // clawpit draws only on the desktop, so other surfaces keep savvy's band.
    if (e.surface === 'desktop' && (await read($, { plugin: 'clawpit', key: 'takeover' }))) return next(e)
    await paletteOf($)
    const f = await read($, flow)
    const list = await read($, agents)
    // The main session's own question counts as one more.
    const flagged = list.filter(needsAttention).length + ((await read($, need)) ? 1 : 0)
    // Never reads `now`: the band must not redraw on the clock's tick. Held runs carry their end time.
    const noFlowTitle = f === null ? bandTitle(null, list, 0) : ''
    // With no flow the band still shows up while any agent runs or is held, or one needs attention.
    if ((f === null && !flagged && !noFlowTitle) || e.props.hasSurvey) return next(e)
    // The band sits above what the mods beneath draw (skins' rings, cache-tax), never in its place.
    // Claude Code's own placeholder ({ type: 'engine' }) is never nested: the desktop drops a band that nests it.
    const drawn = await Promise.resolve(next(e)).catch(() => null)
    const theirs = drawn && typeof drawn === 'object' && (drawn as { type?: string }).type !== 'engine' ? drawn : null

    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    // The agents on show (running or held); with none, the whole crew including planned tasks.
    const crew = list.filter(isShownRunning).length || list.length + plannedOf(f, list).length
    const isWorking = list.some(a => a.status === 'running')
    // Button has no accessible-label prop; the visible "N agents" is all a reader gets.
    const crewButton = (
      <Button key="savvy-agents" label={`${crew} ${crew === 1 ? tr().agent : tr().agentsCount}`} plain onPress={() => void togglePane($)} />
    )
    const chipText = tr().chip(flagged)
    const chip = !flagged
      ? null
      : e.surface !== 'terminal' && 'Svg' in ui
        ? <ui.Svg key="savvy-chip" source={svg(pillW(chipText), H, pill(0, (H - 15) / 2, chipText))} alt={chipText} width={pillW(chipText)} height={H} />
        : (
            <Text key="savvy-chip" backgroundColor={pal?.red ?? RED} color={pal?.background ?? '#ffffff'} bold>
              {` ${chipText} `}
            </Text>
          )
    if (f === null) {
      const isDesktop = e.surface !== 'terminal' && 'Svg' in ui
      const titleRow = !noFlowTitle
        ? null
        : isDesktop
          ? (
              <ui.Svg
                key="savvy-noflow"
                source={svg(Math.round(textWidth(noFlowTitle, 13) + 24), H, `<circle cx="5" cy="${H / 2}" r="4" fill="${isWorking ? accentOf() : DONE}"/><text class="t" x="16" y="${H / 2 + 4.5}" font-family="${FONT}" font-size="13" font-weight="500">${xml(noFlowTitle)}</text>`)}
                alt={noFlowTitle}
                width={Math.round(textWidth(noFlowTitle, 13) + 24)}
                height={H}
              />
            )
          : <Text key="savvy-noflow">{noFlowTitle}</Text>
      const crabImg = isDesktop && noFlowTitle ? <ui.Svg key="band-crab" source={bandCrabSvg(false)} alt={tr().agent} width={CRAB_W} height={H} /> : null
      const Client = e.surface === 'desktop' && 'Client' in ui ? ui.Client : null
      const crabRow = isDesktop && noFlowTitle && isWorking && Client
        ? <Client key="band-crab" module="./mark.tsx" props={{ source: bandCrabSvg(true), alt: tr().agent, width: CRAB_W, height: H } satisfies MarkProps} />
        : crabImg
      return (
        <Box flexDirection="column">
          <Box flexDirection="row" alignItems="center" gap={1}>
            {titleRow}
            {crabRow}
            {chip}
            {/* A session need alone draws its chip, not a "0 agents" button. */}
            {crew ? crewButton : null}
          </Box>
          {theirs}
        </Box>
      )
    }
    const percent = `${Math.round(ratio(f) * 100)}%`
    const dismiss = (
      <Button
        key="savvy-dismiss"
        label="✕"
        plain
        role="dismiss"
        onPress={() => (demo ? stopDemo($) : update($, flow, () => null))}
      />
    )

    // The terminal's element table is completed with an `Svg` that draws nothing: test the surface too.
    if (e.surface !== 'terminal' && 'Svg' in ui) {
      const { Svg } = ui
      // The glow runs only while something works: a subagent, or the main session's own turn.
      // Read here, not above: the terminal band has no glow and need not redraw on each turn.
      const isBusy = isWorking || (await read($, mainTurn))
      // A looping drawing is a mark Client where the surface has one (the desktop), else an image.
      const Client = e.surface === 'desktop' && 'Client' in ui ? ui.Client : null
      const loop = (key: string, props: MarkProps) => (Client ? <Client key={key} module="./mark.tsx" props={props} /> : <Svg key={key} {...props} />)
      // The bar is laid out by the app: a track that grows into whatever the row leaves, its
      // segments sharing it by flexGrow (done, handed to workers, left). No px from a column guess.
      const color = f.isFinished ? DONE : accentOf()
      const full = ratio(f) >= 1
      const doneG = full ? 1 : f.done
      const runG = full || !f.total ? 0 : Math.min(f.total, f.done + f.running) - f.done
      const restG = full ? 0 : f.total ? f.total - f.done - runG : 1
      const pillText = label(f)
      const maxTitle = Math.max(60, (e.props.bodyColumns || 100) * 8 * 0.4)
      return (
        <Box flexDirection="column">
          <Box flexDirection="row" alignItems="center">
            <Svg source={bandTitleSvg(f, maxTitle, color)} alt={`${f.title}: ${pillText}, ${percent}`} width={bandTitleW(f, maxTitle)} height={H} />
            <Box flexDirection="row" flexGrow={1} marginRight={1}>
              <Box flexGrow={doneG} backgroundColor={color} />
              <Svg source={bandPillSvg(pillText, color, f.isFinished, full)} alt={pillText} width={bandPillW(pillText)} height={TRACK_H} />
              {/* A finished, full or idle bar holds still. The alt is required and stable, or the glow would restart. */}
              {!f.isFinished && isBusy && !full && loop('band-glow', { source: bandGlowSvg(), alt: f.title, width: GLOW_W, height: TRACK_H })}
              <Box flexGrow={runG} backgroundColor={runColor(color)} />
              <Box flexGrow={restG} backgroundColor={trackColor()} />
              <Svg source={bandCapSvg(full ? color : null)} alt={percent} width={R} height={TRACK_H} />
            </Box>
            <Box flexDirection="row" alignItems="center">
              {isWorking ? (
                loop('band-crab', { source: bandCrabSvg(true), alt: tr().agent, width: CRAB_W, height: H })
              ) : (
                <Svg key="band-crab" source={bandCrabSvg(false)} alt={tr().agent} width={CRAB_W} height={H} />
              )}
              {chip}
              {crewButton}
              {dismiss}
            </Box>
          </Box>
          {theirs}
        </Box>
      )
    }

    const cols = e.props.bodyColumns
    const titleW = Math.max(8, Math.min(30, f.title.length + 2, Math.floor(cols / 3)))
    // The chip takes its text, its two padding cells and the row's gap before it.
    const width = Math.max(6, Math.min(40, cols - titleW - 32 - (flagged ? chipText.length + 4 : 0)))
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={2}>
          <Box width={titleW} flexShrink={0}>
            <Text color={f.isFinished ? DONE : accentOf()}>● </Text>
            <Text wrap="truncate-end">{f.title}</Text>
          </Box>
          <Text color={f.isFinished ? DONE : accentOf()}>{barText(f, width)}</Text>
          <Text bold>{label(f)}</Text>
          <Text dimColor>{percent}</Text>
          <Text color={CLAY}>▣</Text>
          {chip}
          {crewButton}
          {dismiss}
        </Box>
        {theirs}
      </Box>
    )
  }).catch(async ($, e, next) => {
    // Whether or not the hook had called next, next(e) is the bands beneath: they stay under the failure line.
    const theirs = await next(e).catch(() => null)
    const { Box } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {failedLine('band', next.error)}
        {theirs}
      </Box>
    )
  })
}
