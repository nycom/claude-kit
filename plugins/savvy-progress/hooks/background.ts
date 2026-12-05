// Background tasks and turn messages: the pure readings of what the engine reports.
import type { BackgroundTask } from '../types'
import { clip, oneLine, str } from './strings'

// A notification's status that ends its task: present, and not one that says it still runs.
export const isFinal = (status: string | undefined): status is string => !!status && !/^(running|pending|in_progress)$/i.test(status)

// The /status skill's block in a turn's last message: its `STATUS ` line and the first item
// under LEFT ('' when that is "nothing left" or there is no LEFT); null when there is no block.
export const statusOf = (message: string): { header: string; gate: string } | null => {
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
export const isClipOf = (listed: string, prompt: string): boolean => {
  const kept = listed.replace(/\s*…\s*\[\+\d+ chars\]$/, '')
  return kept === listed ? listed === prompt : prompt.startsWith(kept)
}

// An engine time worth counting down to: a positive, finite epoch ms.
export const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

// What a call started in the background, from its input and its result; null when nothing.
export const startedTask = (e: Record<string, unknown>, r: Record<string, unknown>): Omit<BackgroundTask, 'startedAt'> | null => {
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
export const GONE = /No task found with ID|is not running \(status: (\w+)\)/i
