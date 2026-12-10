// The sessions nested under this one, as the desktop app lists them. Pure.

import { rowsOf, runAtOf } from './agents'
import { sameProgress } from './progress'
import type { AgentRun, NestedRun } from '../types'

/** What the app answers in place of an empty list. */
const NO_SESSIONS = 'No other sessions found.'

/** The sessions in the app's answer, or null when it is no list. */
export const sessionsIn = (content: readonly { type: string; text?: string }[]): readonly unknown[] | null => {
  const text = content.find(b => b.type === 'text')?.text
  if (text === undefined) return null
  if (text.trim() === NO_SESSIONS) return []
  try {
    const list: unknown = JSON.parse(text)
    return Array.isArray(list) ? list : null
  } catch {
    return null
  }
}

/** The fields of the app's entry that this reads; another version of the app may lack or change any. */
type Listed = {
  sessionId?: unknown
  title?: unknown
  state?: unknown
  isRunning?: unknown
  nestedUnder?: unknown
  startedBy?: unknown
  sideChat?: unknown
}

/**
 * The nested sessions that show: those directly under `me` that work or wait for the person, the
 * waiting first, then the newest seen. One held already keeps the time it was first seen. Those seen
 * together go by id: the app's own order may change from one answer to the next.
 */
export const nestedFrom = (sessions: readonly unknown[], me: string, held: readonly NestedRun[], now: number): NestedRun[] =>
  sessions
    .flatMap((entry): NestedRun[] => {
      const s = (entry ?? {}) as Listed
      const id = s.sessionId
      // The app gives neither the parent nor the state when its window cannot say: a state with no parent is the top level.
      const parent = s.nestedUnder ?? (s.state === undefined ? s.startedBy : undefined)
      if (typeof id !== 'string' || id === '' || s.sideChat === true || parent !== me) return []
      const state = s.state ?? (s.isRunning === true ? 'working' : undefined)
      if (state !== 'working' && state !== 'needs_input') return []
      const title = typeof s.title === 'string' && s.title !== '' ? s.title : 'Untitled session'
      return [{ id, title, isWaiting: state === 'needs_input', seenAt: held.find(h => h.id === id)?.seenAt ?? now }]
    })
    .sort((a, b) => Number(b.isWaiting) - Number(a.isWaiting) || b.seenAt - a.seenAt || (a.id < b.id ? -1 : 1))

/** Whether two lists show the same, so that an unchanged one is not written and nothing redraws. */
export const sameNested = (a: readonly NestedRun[], b: readonly NestedRun[]): boolean =>
  a.length === b.length &&
  a.every((x, i) => {
    const y = b[i]!
    return x.id === y.id && x.title === y.title && x.isWaiting === y.isWaiting && x.seenAt === y.seenAt && sameProgress(x.progress, y.progress)
  })

const rowOf = (n: NestedRun): AgentRun => ({
  id: n.id,
  description: n.title,
  model: 'Session',
  status: 'running',
  startedAt: n.seenAt,
  runAt: n.seenAt,
  isSession: true,
  isWaiting: n.isWaiting,
  ...(n.progress ? { progress: n.progress } : {}),
  tokens: 0,
  costUsd: null,
})

const ENDED_RANK = 2
const rankOf = (r: AgentRun): number => (r.status !== 'running' ? ENDED_RANK : r.isWaiting ? 0 : 1)

/** The subagents' rows and the nested sessions': waiting, running, ended; the newest first, save that the ended keep their order. */
export const allRows = (crew: readonly AgentRun[], nested: readonly NestedRun[]): AgentRun[] => {
  const rows = rowsOf(crew)
  if (nested.length === 0) return rows
  return [...rows, ...nested.map(rowOf)].sort(
    (a, b) => rankOf(a) - rankOf(b) || (rankOf(a) === ENDED_RANK ? 0 : runAtOf(b) - runAtOf(a)),
  )
}
