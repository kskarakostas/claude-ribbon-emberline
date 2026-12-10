// Subagent bookkeeping for the panel. Pure.

import type { AgentRun, AgentStatus } from '../types'
import { ratesOf } from './prices'

type Usage = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

/** What usage costs at list price, or null for a model the table does not know. */
export const costOf = (model: string, u: Usage): number | null => {
  const price = ratesOf(model, u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens)
  if (!price) return null
  const [input, output, read, write] = price
  return (
    (u.input_tokens * input +
      u.output_tokens * output +
      u.cache_read_input_tokens * read +
      u.cache_creation_input_tokens * write) /
    1e6
  )
}

export const tokensOf = (u: Usage): number =>
  u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens

export const addUsage = (run: AgentRun, model: string, u: Usage): AgentRun => {
  const cost = costOf(model, u)
  return {
    ...run,
    model,
    tokens: run.tokens + tokensOf(u),
    costUsd: run.costUsd === null || cost === null ? null : run.costUsd + cost,
  }
}

const NOT_RUNNING = 1

/** Running agents first, newest first within each group. */
export const ordered = (list: readonly AgentRun[]): AgentRun[] =>
  [...list].sort(
    (a, b) =>
      (a.status === 'running' ? 0 : NOT_RUNNING) - (b.status === 'running' ? 0 : NOT_RUNNING) ||
      b.startedAt - a.startedAt,
  )

/** When the current run began; a list stored by an older version has no `runAt`. */
export const runAtOf = (a: AgentRun): number => a.runAt ?? a.startedAt

/** A subagent that ended: its status, its end, and no approval left to wait for. */
const ended = (a: AgentRun, status: AgentStatus, now: number): AgentRun => {
  const { isWaiting, ...rest } = a
  return { ...rest, status, endedAt: now }
}

/** A resumed subagent: its first start, totals and description stay; nothing of its last run's end or tool does. */
const resumed = (a: AgentRun, model: string, now: number): AgentRun => {
  const { tool, isWaiting, endedAt, ...kept } = a
  return { ...kept, model, status: 'running', runAt: now }
}

/** A new or resumed subagent, running from `now`. */
export const startRun = (
  list: readonly AgentRun[],
  run: { id: string; description: string; model: string; isWorkflow?: boolean },
  now: number,
): AgentRun[] => {
  const old = list.find(a => a.id === run.id)
  const next: AgentRun = old
    ? resumed(old, run.model, now)
    : {
        id: run.id,
        description: run.description,
        model: run.model,
        status: 'running',
        startedAt: now,
        runAt: now,
        ...(run.isWorkflow ? { isWorkflow: true } : {}),
        tokens: 0,
        costUsd: 0,
      }
  return [...list.filter(a => a.id !== run.id), next].slice(-100)
}

const END_STATUS = { answer: 'done', aborted: 'stopped', refusal: 'failed', error: 'failed' } as const

/** How a turn ended names how its subagent did: an interruption is a stop, not a failure. */
export const endRun = (
  list: readonly AgentRun[],
  id: string,
  reason: keyof typeof END_STATUS,
  now: number,
): AgentRun[] => list.map(a => (a.id === id ? ended(a, END_STATUS[reason], now) : a))

const LIVE = new Set(['pending', 'running', 'waiting'])
/** A run younger than this is left as it is. */
const SETTLE_MS = 30_000
/**
 * A workflow's run, which the list never holds, is left as it is this long: a stalled one's retry is not
 * announced, so something must let its row go. PROPOSED.
 */
const WORKFLOW_SETTLE_MS = 60 * 60_000

/** Ends each running subagent that the engine's own list no longer holds as live; an unlisted one of a workflow's, only after an hour. */
export const reconcile = (
  list: readonly AgentRun[],
  live: readonly { id: string; status: string }[],
  now: number,
): AgentRun[] => {
  const statusOf = new Map(live.map(l => [l.id, l.status]))
  return list.map(a => {
    const s = statusOf.get(a.id)
    const settleMs = a.isWorkflow && s === undefined ? WORKFLOW_SETTLE_MS : SETTLE_MS
    if (a.status !== 'running' || now - runAtOf(a) < settleMs) return a
    if (s !== undefined && LIVE.has(s)) return a
    return ended(a, s === 'failed' ? 'failed' : s === 'killed' ? 'stopped' : 'done', now)
  })
}

const ROW_RANK: Record<AgentStatus, number> = { running: 1, failed: 2, stopped: 3, done: 4 }
const WAITING_RANK = 0

/**
 * What the rows show: the running ones, then those that ended while one that began before
 * them still runs. Waiting, running, failed, stopped, done; newest run first within each.
 * Empty when none runs.
 */
export const rowsOf = (list: readonly AgentRun[]): AgentRun[] => {
  const running = list.filter(a => a.status === 'running')
  if (running.length === 0) return []
  const earliest = Math.min(...running.map(runAtOf))
  const rank = (a: AgentRun) => (a.status === 'running' && a.isWaiting ? WAITING_RANK : ROW_RANK[a.status])
  return list
    .filter(a => a.status === 'running' || (a.endedAt !== undefined && earliest < a.endedAt))
    .sort((a, b) => rank(a) - rank(b) || runAtOf(b) - runAtOf(a))
}
