// The task list as one bar: dots fill it to the share of steps done, a solid pill rides
// their end, and all of it is green when the list is finished. Pure: returns an SVG string
// the band hands to Svg. The source depends only on what it is given, never on a clock, so
// a redraw with nothing changed gives the same string and the dots twinkle on.

import { ACCENT, EMPTY, INK, MUTED, svgDoc, USAGE_SCALE, WARN } from './cache-art'
import { currentOf, doneOf, doneShare, isFinished } from './plan'
import { fmtSpan } from './running'
import type { Plan, PlanStep } from '../types'

/** The drawing's height, the track's and the pill's. */
export const BAR_H = 18
/** Under this the band draws the text row instead. */
export const MIN_BAR_PX = 160
/** A step narrower than this cannot be told apart, so the band draws the text row instead. */
export const MIN_SEG_PX = 2
/** The pill with its label takes at most this share of the track. */
export const PILL_SHARE = 0.45

const RADIUS = BAR_H / 2
const DOT_GRID = 4
/** The groups the dots twinkle in: few would fade together and make the whole bar pulse. */
const TWINKLES = 12
/** How long a dot takes to fade one way, in seconds. */
const TWINKLE_S = 2.4
const DOT_R = 1.1
const MARK_R = 1.5
export const PILL_PAD = 8
const PILL_FONT = 11.5
/** Between the pill's number and its label. */
const LABEL_GAP = 5
const SLIDE_S = 0.6

/** What XML 1.0 forbids that a title may carry: C0 controls but tab and line breaks, U+FFFE and U+FFFF, and a surrogate without its pair. */
// Matched by code point (the u flag), so a surrogate pair is one character and only a lone half matches.
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u{FFFE}\u{FFFF}]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/gu
// Titles are model-written, so anything XML cannot carry is dropped rather than left to break the drawing.
export const esc = (text: string): string =>
  text.replace(NOT_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** Two decimals, so float noise stays out of the source. */
const px = (v: number): number => Math.round(v * 100) / 100

/** A step's width for `n` steps across `widthPx`. */
export const segPx = (n: number, widthPx: number): number => widthPx / n

/** How long a finished list took. */
// A finished list always has finishedAt from applyPlan; its last step's start is the same moment otherwise.
// A list stored before startedAt existed (v1.8.7) times from its last step's start instead.
const totalText = (plan: Plan): string => fmtSpan((plan.finishedAt ?? plan.stepStartedAt) - (plan.startedAt ?? plan.stepStartedAt))

/** The current step by position, as `5/6`. */
const numberOf = (plan: Plan, current: PlanStep): string => `${plan.steps.indexOf(current) + 1}/${plan.steps.length}`

/** The alt's words: the current step by position and title, or the finish and its total time. */
export const pillText = (plan: Plan): string => {
  const current = currentOf(plan)
  if (current) return `${numberOf(plan, current)} · ${current.content}`
  const n = plan.steps.length
  return `Done · ${n} step${n === 1 ? '' : 's'} in ${totalText(plan)}`
}

/** What the pill says: the current step's position and its label, if it has one, or the finish and its total time. */
export const pillWords = (plan: Plan): { number: string; label: string } => {
  const current = currentOf(plan)
  return current ? { number: numberOf(plan, current), label: current.label ?? '' } : { number: `Done in ${totalText(plan)}`, label: '' }
}

/** A step's hover text. A reopened step may still carry its old time, so only a completed one shows it. */
export const stepTip = (step: PlanStep, isCurrent: boolean, isWaiting = false): string => {
  if (step.status === 'completed') return `${step.content}, ${step.spentMs !== undefined ? fmtSpan(step.spentMs) : 'done'}`
  return `${step.content}, ${!isCurrent ? 'next' : isWaiting ? 'waiting' : 'running'}`
}

/** How wide words are drawn at `size`, in px. The mod cannot measure text, so each letter counts by its kind, in em. */
// shortcut: set on semibold Ubuntu Sans, what the desktop draws: over 7024 real step titles (2026-12-09) it ran
// 4 px under to 15 px over. Measure again if the app's font changes and words crowd the pill's ends.
export const textPx = (text: string, size = PILL_FONT): number => {
  let em = 0
  for (const c of text) {
    em += " iIjl.,:;'|!·`".includes(c)
      ? 0.27
      : 'frt()[]{}/-"\\'.includes(c)
        ? 0.39
        : 'mwMW@%…'.includes(c)
          ? 0.88
          : c >= 'A' && c <= 'Z'
            ? 0.66
            : // From U+1100 up, the East Asian letters and emoji: full width.
              c >= '\u1100'
              ? 1.1
              : 0.56
  }
  return em * size
}

/** A grid point's fixed number, 0 to 1: which dots are drawn comes from it, so equal inputs draw alike. */
const hash = (x: number, y: number): number => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32
}

/** The dots left of `end`, sparse at the left edge and dense at `end`: in TWINKLES paths, so each can twinkle on its own. */
const dotPaths = (end: number): string => {
  const groups = Array<string>(TWINKLES).fill('')
  for (let x = DOT_GRID - 1; x < end; x += DOT_GRID) {
    const density = 0.22 + 0.78 * (x / end) ** 1.3
    // A dot is a stroke of no length with round caps: the shortest source for one.
    for (let y = DOT_GRID - 1; y < BAR_H; y += DOT_GRID) if (hash(x, y) < density) groups[Math.floor(hash(y, x) * TWINKLES)] += `M${x} ${y}h0`
  }
  return groups.map((d, i) => `<path class="dots t${i}" d="${d}"/>`).join('')
}

/**
 * `embed` carries Outfit inside the drawing: only for one drawn interactive (the desktop), see `svgDoc`.
 * `slideFrom` is the share done the fill and the pill slide from, once. `isAsking` turns an open list amber.
 * `isWaiting` turns one grey that the session is not working on; one that asks stays amber.
 */
export type BarOptions = { embed?: boolean; slideFrom?: number; isAsking?: boolean; isWaiting?: boolean }

/** The bar as a drawing. `isMoving` twinkles its dots. */
export const planBarSvg = (plan: Plan, widthPx: number, isMoving: boolean, opts: BarOptions = {}): { source: string; w: number; h: number; alt: string } => {
  const { embed = false, slideFrom } = opts
  const finished = isFinished(plan)
  const current = currentOf(plan)
  const isAsking = opts.isAsking === true && !finished
  const isWaiting = opts.isWaiting === true && !finished && !isAsking
  const colour = finished ? USAGE_SCALE.green : isAsking ? WARN : isWaiting ? MUTED : ACCENT
  const n = plan.steps.length
  const share = doneShare(plan)
  const end = px(widthPx * share)
  const slides = slideFrom !== undefined && slideFrom !== share
  const slide = slides ? ' class="slide"' : ''

  // The pill: centred on the fill's end, then pushed inside the track. Its label goes when there is no room for it.
  const words = isWaiting ? { ...pillWords(plan), label: 'Waiting' } : pillWords(plan)
  const number = `${isAsking ? '? ' : ''}${words.number}`
  const bareW = Math.ceil(textPx(number) + 2 * PILL_PAD)
  const fullW = Math.ceil(bareW + LABEL_GAP + textPx(words.label))
  const hasLabel = words.label !== '' && fullW <= widthPx * PILL_SHARE
  const pillW = hasLabel ? fullW : bareW
  const pillAt = (at: number): number => Math.max(0, Math.min(widthPx * at - pillW / 2, widthPx - pillW))
  const pillX = pillAt(share)
  const label = hasLabel ? `<tspan class="pill-label" dx="${LABEL_GAP}">${esc(words.label)}</tspan>` : ''

  // The track clips the fill to its rounded ends, and the fill's own clip is what uncovers the dots as it slides.
  const defs =
    `<clipPath id="pb-track"><rect width="${widthPx}" height="${BAR_H}" rx="${RADIUS}"/></clipPath>` +
    `<clipPath id="pb-fill"><rect${slide} x="0" width="${end}" height="${BAR_H}"/></clipPath>`

  const step = segPx(n, widthPx)
  let marks = ''
  for (let i = 1; i < n; i++) marks += `<circle class="mark" cx="${px(i * step)}" cy="${BAR_H / 2}" r="${MARK_R}" fill="${MUTED}"/>`

  const g =
    `<rect width="${widthPx}" height="${BAR_H}" rx="${RADIUS}" fill="${EMPTY}" fill-opacity=".4"/>` +
    '<g clip-path="url(#pb-track)"><g clip-path="url(#pb-fill)">' +
    `<rect class="fill" x="0" width="${end}" height="${BAR_H}" fill="${colour}" fill-opacity=".16"/>` +
    `<g stroke="${colour}" stroke-width="${2 * DOT_R}" stroke-linecap="round">${dotPaths(end)}</g></g></g>` +
    marks +
    `<g${slide}><rect class="pill" x="${px(pillX)}" y="0" width="${pillW}" height="${BAR_H}" rx="${RADIUS}" fill="${colour}"/>` +
    `<text class="pill-text" x="${px(pillX + pillW / 2)}" y="${px(BAR_H / 2 + PILL_FONT * 0.36)}" font-size="${PILL_FONT}" font-weight="600" fill="${INK}" text-anchor="middle">${esc(number)}${label}</text></g>` +
    // The hover areas, over everything, so each step's tip shows on its share of the track.
    plan.steps
      .map((s, i) => `<rect class="seg" x="${px(i * step)}" y="0" width="${px(step)}" height="${BAR_H}" fill-opacity="0"><title>${esc(stepTip(s, s === current, isWaiting))}</title></rect>`)
      .join('')

  // Where things stand is in the drawing itself: the slide only says where they start, so without it the bar is simply right.
  let css = ''
  if (isMoving) {
    css +=
      `.dots{animation:pb-twinkle ${TWINKLE_S}s ease-in-out infinite alternate}` +
      // One speed, each group started a step later in a whole fade there and back, so as many brighten as dim.
      Array.from({ length: TWINKLES }, (_, i) => `.t${i}{animation-delay:${px((-2 * TWINKLE_S * i) / TWINKLES)}s}`).join('') +
      '@keyframes pb-twinkle{to{opacity:.5}}'
  }
  if (slides) {
    css +=
      `.slide,.fill{animation:pb-fill ${SLIDE_S}s ease-out}g.slide{animation-name:pb-pill}` +
      `@keyframes pb-fill{from{width:${px(widthPx * slideFrom)}px}}@keyframes pb-pill{from{transform:translateX(${px(pillAt(slideFrom) - pillX)}px)}}`
  }
  const style = css ? `<style>@media (prefers-reduced-motion:no-preference){${css}}</style>` : ''

  const alt = `${pillText(plan)}${isWaiting ? ', waiting' : ''}, ${doneOf(plan)} of ${n} steps done`
  return { source: svgDoc(widthPx, BAR_H, `${style}<defs>${defs}</defs>${g}`, true, embed), w: widthPx, h: BAR_H, alt }
}
