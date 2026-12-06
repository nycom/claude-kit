// Subagents grouped under the agent whose loop spawned them (AgentRun.parentId). Pure: the pane and its tests share it.

import type { AgentRun } from '../types'

// Deeper helpers are drawn at this indent, still under their parent.
export const MAX_DEPTH = 3

export type Tree = { roots: AgentRun[]; kids: Map<string, AgentRun[]> }
export type TreeRow = { a: AgentRun; depth: number; kids: number; open: boolean }

// A run nests under the listed run whose agentId is its parentId. One whose parent is not listed
// (the main loop's, or trimmed off the list) is a root, and so is any run on a parent loop.
export const treeOf = (list: AgentRun[]): Tree => {
  const byAgent = new Map(list.flatMap(a => (a.agentId ? [[a.agentId, a] as const] : [])))
  const parentOf = (a: AgentRun) => (a.parentId ? byAgent.get(a.parentId) : undefined)
  const isLoop = (a: AgentRun) => {
    const seen = new Set<AgentRun>([a])
    for (let p = parentOf(a); p; p = parentOf(p)) {
      if (seen.has(p)) return p === a
      seen.add(p)
    }
    return false
  }
  const kids = new Map<string, AgentRun[]>()
  const roots: AgentRun[] = []
  for (const a of list) {
    const p = parentOf(a)
    if (p && !isLoop(a)) kids.set(p.id, [...(kids.get(p.id) ?? []), a])
    else roots.push(a)
  }
  return { roots, kids }
}

export const descendants = (a: AgentRun, t: Tree): AgentRun[] => (t.kids.get(a.id) ?? []).flatMap(k => [k, ...descendants(k, t)])

// What a group's default open state is made from: its helper count and which of them run, since when.
// Any helper starting, resuming or ending changes it.
const stateOf = (a: AgentRun, t: Tree): string => {
  const ds = descendants(a, t)
  return `${ds.length}:${ds.filter(k => k.status === 'running').map(k => `${k.id}@${k.startedAt}`).join(',')}`
}

// Open by default while any helper below runs. A hand toggle is stored with the state it was made
// in and holds only while that state lasts: a new helper opens the group, the last one ending closes it.
export const isOpen = (a: AgentRun, t: Tree, groups: Record<string, string> = {}): boolean => {
  const busy = descendants(a, t).some(k => k.status === 'running')
  return groups[a.id] === stateOf(a, t) ? !busy : busy
}

// The groups map after a press on a's toggle; ids no longer listed are dropped.
export const toggled = (a: AgentRun, t: Tree, groups: Record<string, string> = {}, list: AgentRun[] = []): Record<string, string> => {
  const st = stateOf(a, t)
  const kept = Object.fromEntries(Object.entries(groups).filter(([id]) => id !== a.id && list.some(x => x.id === id)))
  return groups[a.id] === st ? kept : { ...kept, [a.id]: st }
}

// The rows to draw, each root followed by its open groups' helpers, oldest first.
export const rowsOf = (roots: AgentRun[], t: Tree, groups: Record<string, string> = {}): TreeRow[] => {
  const walk = (a: AgentRun, depth: number): TreeRow[] => {
    const ks = t.kids.get(a.id) ?? []
    const open = ks.length > 0 && isOpen(a, t, groups)
    return [{ a, depth: Math.min(depth, MAX_DEPTH), kids: ks.length, open }, ...(open ? ks.flatMap(k => walk(k, depth + 1)) : [])]
  }
  return roots.flatMap(a => walk(a, 0))
}

// A parent's whole subtree, itself included: its own figures stay on its card, this is drawn apart.
export const rollup = (a: AgentRun, t: Tree) =>
  [a, ...descendants(a, t)].reduce((s, x) => ({ cost: s.cost + x.costUsd, tokens: s.tokens + x.tokens }), { cost: 0, tokens: 0 })
