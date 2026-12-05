// Plan files: the pure part of reading a watched file's checklist into a flow.
import type { Flow, Phase } from '../types'
import { blank, MAX_TASKS, MAX_TITLE, PHASES } from './stages'
import { clip, norm, oneLine } from './strings'

export type Parsed = { title: string; tasks: { title: string; isDone: boolean }[]; phase?: Phase; isCut?: boolean }

const GLOB_PART: Record<string, string> = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' }
export const globToRegExp = (glob: string): RegExp => {
  const body = glob.replace(/\*\*\/|\*\*|[*?]|[.+^$|()[\]{}\\]/g, t => GLOB_PART[t] ?? `\\${t}`)
  return new RegExp(`^${body}$`)
}
// Paths and globs are matched with '/' separators; a drive letter or a leading separator makes one absolute.
export const slashed = (p: string): string => p.replace(/\\/g, '/')
export const globPath = (glob: string, cwd: string): string => {
  const g = slashed(glob)
  return /^(?:[A-Za-z]:)?\//.test(g) ? g : cwd ? `${slashed(cwd).replace(/\/$/, '')}/${g.replace(/^\.\//, '')}` : ''
}

export const fileTitle = (text: string, path: string): string => clip(oneLine(/^# (.+)$/m.exec(text)?.[1]) || path.split('/').pop() || path, MAX_TITLE)

const BOX = /^(\s*)[-*+] \[( |x|X)\] (.+)$/
// Boxes at the shallowest indent are the tasks; deeper ones are their detail.
export const parseChecklist = (text: string, path: string): Parsed | null => {
  const boxes = text.split(/\r?\n/).map(l => BOX.exec(l)).filter((m): m is RegExpExecArray => m !== null)
  const indent = Math.min(...boxes.map(m => m[1]?.length ?? 0))
  const all = boxes
    .filter(m => m[1]?.length === indent)
    .map(m => ({ title: clip(oneLine(m[3]), MAX_TITLE), isDone: m[2] !== ' ' }))
    .filter(t => t.title)
  const tasks = all.slice(0, MAX_TASKS)
  return tasks.length ? { title: fileTitle(text, path), tasks, isCut: all.length > MAX_TASKS } : null
}

export const parseStatusWords = (list: readonly string[]): Map<string, 'done' | 'skip' | Phase> => {
  const words = new Map<string, 'done' | 'skip' | Phase>()
  for (const raw of list) {
    const [word = '', to = '', ...rest] = String(raw).toLowerCase().split('=').map(p => p.trim())
    if (/^[\w-]+$/.test(word) && !rest.length && (to === 'done' || to === 'skip' || PHASES.includes(to as Phase))) words.set(word, to as 'done' | 'skip' | Phase)
  }
  return words
}

// A read of the same file carries its flow on: done never drops, the phase only moves forward until the file
// is finished, and a new unchecked task reopens it. Another file's read starts afresh.
export const fileFlow = (prev: Flow | null, parsed: Parsed, path: string): Flow => {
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
