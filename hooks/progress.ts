// How far a nested session has got: what it saves of itself, and how its parent reads that. Pure.

import { currentOf, doneOf, isShown } from './plan'
import { fmtSpan, shortName } from './running'
import type { NestedRun, Plan, Progress } from '../types'

/** Where a session's entry stands in the store, by the app's id for it: one each, so no two sessions write the same. */
export const progressKey = (id: string): string => `progress:${id}`

/** This session's progress: its task list's while that shows, and its last tool. */
export const progressOf = (plan: Plan | null, tool: string | undefined, now: number): Progress => {
  const progress: Progress = tool ? { tool } : {}
  if (!plan || !isShown(plan, now)) return progress
  const current = currentOf(plan)
  const total = plan.steps.length
  const step = current ? plan.steps.indexOf(current) + 1 : total
  return { ...progress, list: { done: doneOf(plan), total, step, ...(current?.label ? { label: current.label } : {}) } }
}

const wordOf = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)
const isCount = (value: unknown, from: number, to: number): value is number => Number.isInteger(value) && (value as number) >= from && (value as number) <= to

/** A saved entry, which another version of Emberline may have written: what is not as it should be is left out. */
export const parseProgress = (value: unknown): Progress | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { tool, list } = value as { tool?: unknown; list?: unknown }
  const name = wordOf(tool)
  const progress: Progress = name ? { tool: name } : {}
  const { done, total, step, label } = (list ?? {}) as Record<string, unknown>
  if (!isCount(total, 1, Infinity) || !isCount(step, 1, total) || !isCount(done, 0, total)) return progress
  const short = wordOf(label)
  return { ...progress, list: { done, total, step, ...(short ? { label: short } : {}) } }
}

/** Whether two entries say the same. */
export const sameProgress = (a: Progress | undefined, b: Progress | undefined): boolean =>
  (a === undefined) === (b === undefined) &&
  a?.tool === b?.tool &&
  a?.list?.done === b?.list?.done &&
  a?.list?.total === b?.list?.total &&
  a?.list?.step === b?.list?.step &&
  a?.list?.label === b?.list?.label

/** The current step, as `4/8 Evaluation`; empty with no list. */
export const stepText = (p: Progress | undefined): string => (p?.list ? `${p.list.step}/${p.list.total}${p.list.label ? ` ${p.list.label}` : ''}` : '')

/** The share of the steps done, 0 to 1; 0 with no list. */
export const shareOf = (p: Progress | undefined): number => (p?.list ? p.list.done / p.list.total : 0)

/** Whether the app's own words on this session say that it is nested under another, or null when they say nothing. */
export const isNestedIn = (content: readonly { type: string; text?: string }[]): boolean | null => {
  let session: unknown
  try {
    session = JSON.parse(content.find(b => b.type === 'text')?.text ?? '')
  } catch {
    return null
  }
  if (typeof session !== 'object' || session === null || Array.isArray(session)) return null
  const s = session as { nestedUnder?: unknown; state?: unknown; parentSessionId?: unknown; detached?: unknown }
  if (typeof s.nestedUnder === 'string') return true
  // As in the list: a state with no parent is the top level, and neither means that the app's window cannot say.
  return s.state === undefined && typeof s.parentSessionId === 'string' && s.detached !== true
}

/** A nested session's line in the Running panel, after its title. */
export const panelWords = (n: NestedRun, now: number): string => {
  const step = stepText(n.progress)
  const tool = n.progress?.tool ? shortName(n.progress.tool) : ''
  const words = n.isWaiting ? ['needs you', step] : [step || 'working', tool]
  return [...words, fmtSpan(now - n.seenAt)].filter(Boolean).join(' · ')
}
