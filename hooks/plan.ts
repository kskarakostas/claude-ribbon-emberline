// The task list as the app's update_plan tool last set it. Pure: the mod feeds it
// the tool's input and draws what comes back. The input shapes are the tool's own:
// { items }, { advance: true }, { done: [n], start: n }, steps numbered from 1.

import type { Plan, PlanStep } from '../types'

const STATUSES = ['pending', 'in_progress', 'completed']

const clean = (value: unknown): PlanStep[] | null => {
  if (!Array.isArray(value)) return null
  const steps: PlanStep[] = []
  for (const item of value as { content?: unknown; status?: unknown; session?: unknown }[]) {
    if (typeof item?.content !== 'string' || !STATUSES.includes(item.status as string)) return null
    const step: PlanStep = { content: item.content, status: item.status as PlanStep['status'] }
    if (typeof item.session === 'string' && item.session.trim() !== '') step.session = item.session
    steps.push(step)
  }
  return steps.length > 0 ? steps : null
}

const finishedCount = (steps: PlanStep[]): number => steps.filter(s => s.status === 'completed').length

/** How long a finished list stays on show. */
export const FINISH_SHOW_MS = 30_000

export const isFinished = (plan: Plan): boolean => plan.steps.every(s => s.status === 'completed')

/** Whether the list is drawn: it has an open step, or its last step finished less than FINISH_SHOW_MS ago. */
export const isShown = (plan: Plan | null, now: number): boolean =>
  plan !== null && (!isFinished(plan) || (plan.finishedAt !== undefined && now - plan.finishedAt < FINISH_SHOW_MS))

/** When the last step finished: kept while every step stays done, stamped now when they just all became done, none otherwise. */
const finishedAtOf = (steps: PlanStep[], prev: Plan | null, now: number): number | undefined =>
  steps.every(s => s.status === 'completed') ? (prev?.finishedAt ?? now) : undefined

/** The list continuing `prev`: when the share done differs from `prev`'s it records the move, else it keeps the last one. Moves at the same time are one. */
const continued = (prev: Plan, next: Plan, now: number): Plan =>
  doneShare(next) === doneShare(prev) ? next : { ...next, slid: { from: prev.slid?.at === now ? prev.slid.from : doneShare(prev), at: now } }

export const applyPlan = (prev: Plan | null, value: unknown, now: number): Plan | null => {
  if (typeof value !== 'object' || value === null) return prev
  const input = value as Record<string, unknown>
  if ('items' in input) {
    const steps = clean(input.items)
    if (!steps) return prev
    if (input.scope === 'continuation' && prev) {
      // The same task re-sent: its start, pace, step times and labels carry on, matched by exact title,
      // so a renamed step begins without a time or label of its own.
      for (const step of steps) {
        const old = prev.steps.find(o => o.content === step.content)
        if (old?.spentMs !== undefined) step.spentMs = old.spentMs
        if (old?.label !== undefined) step.label = old.label
      }
      return continued(prev, { ...prev, steps, finishedAt: finishedAtOf(steps, prev, now) }, now)
    }
    // A new list keeps its own pace: the last list's steps say nothing about these.
    return { steps, startedAt: now, stepStartedAt: now, durations: [], finishedAt: finishedAtOf(steps, null, now) }
  }
  if (!prev) return null

  const steps = prev.steps.map(s => ({ ...s }))
  if (input.advance === true) {
    const at = steps.findIndex(s => s.status === 'in_progress')
    if (at >= 0) steps[at]!.status = 'completed'
    // The app starts the next pending step after the current one, so a skipped step stays pending (seen 2026-12-09).
    // shortcut: with none after it, the first one skipped; what the app does then has not been seen.
    const next = steps.find((s, i) => i > at && s.status === 'pending') ?? steps.find(s => s.status === 'pending')
    if (next) next.status = 'in_progress'
  }
  if (Array.isArray(input.done)) {
    for (const n of input.done as number[]) {
      const step = steps[n - 1]
      if (step) step.status = 'completed'
    }
  }
  if (typeof input.start === 'number') {
    for (const s of steps) if (s.status === 'in_progress') s.status = 'pending'
    const step = steps[input.start - 1]
    if (step) step.status = 'in_progress'
  }

  const finished = finishedCount(steps) - finishedCount(prev.steps)
  if (finished <= 0) return continued(prev, { ...prev, steps, finishedAt: finishedAtOf(steps, prev, now) }, now)
  // shortcut: time the model spends waiting on the person counts toward the current step, so the
  // estimate and the Done total include it; count only working time if that misleads.
  const each = (now - prev.stepStartedAt) / finished
  steps.forEach((step, i) => {
    if (step.status === 'completed' && prev.steps[i]?.status !== 'completed') step.spentMs = each
  })
  const next: Plan = {
    ...prev,
    steps,
    stepStartedAt: now,
    durations: [...prev.durations, ...Array<number>(finished).fill(each)],
    finishedAt: finishedAtOf(steps, prev, now),
  }
  return continued(prev, next, now)
}

/** Whether the current step was handed to a side session, whose run the band cannot see. */
export const waitsOnSession = (plan: Plan | null): boolean => {
  const step = plan ? currentOf(plan) : undefined
  return step?.status === 'in_progress' && step.session !== undefined
}

/**
 * What wrap_up leaves: every step ticked, as the app does, unless the current step waits on a
 * side session. Then the app keeps the list open for the turn that session's report wakes
 * (seen 2026-12-09: wrap_up, then that turn's advance onto the last step), so the row does too.
 */
export const wrapUpPlan = (plan: Plan | null, now: number): Plan | null =>
  plan && !waitsOnSession(plan) ? applyPlan(plan, { done: plan.steps.map((_, i) => i + 1) }, now) : plan

export const doneOf = (plan: Plan): number => finishedCount(plan.steps)

/** The share of the steps done, 0 to 1. */
export const doneShare = (plan: Plan): number => doneOf(plan) / plan.steps.length

/** How long the bar's last move stays on show. */
export const SLIDE_SHOW_MS = 1_000

/** Where the bar slides from: the share done before its last move, while that move is less than SLIDE_SHOW_MS old. */
export const slideFrom = (plan: Plan, now: number): number | undefined =>
  plan.slid && now - plan.slid.at < SLIDE_SHOW_MS ? plan.slid.from : undefined

export const currentOf = (plan: Plan): PlanStep | undefined =>
  plan.steps.find(s => s.status === 'in_progress') ?? plan.steps.find(s => s.status === 'pending')

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/** A rough estimate of the time left, or null until a step has finished. */
export const etaMs = (plan: Plan | null, now: number): number | null => {
  if (!plan || plan.durations.length === 0) return null
  const left = plan.steps.length - doneOf(plan)
  if (left <= 0) return 0
  const each = median(plan.durations)
  // A step running past the median costs its own share only, not the steps after it.
  return each * (left - 1) + Math.max(0, each - (now - plan.stepStartedAt))
}
