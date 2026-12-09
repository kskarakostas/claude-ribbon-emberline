// The task list as one bar: a segment per step, a pill riding the bar at the current
// step, green when the list is finished. Pure: returns an SVG string the band hands to
// Svg. The source depends only on the list, the width and the motion flag, never on a
// clock, so a redraw with nothing changed gives the same string and the sweep runs on.

import { ACCENT, EMPTY, svgDoc, TEXT, USAGE_SCALE } from './cache-art'
import { currentOf, doneOf, isFinished } from './plan'
import { fmtSpan } from './running'
import type { Plan, PlanStep } from '../types'

/** The drawing's height: the pill's, with the 14 px track centred in it. */
export const BAR_H = 18
/** Under this the band draws the text row instead. */
export const MIN_BAR_PX = 160
/** A segment narrower than this cannot be told apart, so the band draws the text row instead. */
export const MIN_SEG_PX = 2
/** The pill takes at most this share of the track. */
export const PILL_SHARE = 0.45

const TRACK_Y = 2
const TRACK_H = 14
const RADIUS = 4
const GAP = 3
/** Under this a segment's gaps fall to TIGHT_GAP. */
const ROOMY_SEG = 6
const TIGHT_GAP = 1
const DOT_GRID = 4
const DOT_R = 1.1
export const PILL_PAD = 8
const PILL_FONT = 11.5
const PILL_FILL = '#1e1e1e'
const SWEEP_W = 48
const SWEEP_S = 2.2

/** What XML 1.0 forbids that a title may carry: C0 controls but tab and line breaks, U+FFFE and U+FFFF, and a surrogate without its pair. */
// Matched by code point (the u flag), so a surrogate pair is one character and only a lone half matches.
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u{FFFE}\u{FFFF}]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/gu
// Titles are model-written, so anything XML cannot carry is dropped rather than left to break the drawing.
const esc = (text: string): string =>
  text.replace(NOT_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** Two decimals, so float noise stays out of the source. */
const px = (v: number): number => Math.round(v * 100) / 100

/** The gap between `n` segments across `widthPx`: GAP, or TIGHT_GAP once a segment would fall under ROOMY_SEG. */
const gapOf = (n: number, widthPx: number): number => ((widthPx - GAP * (n - 1)) / n < ROOMY_SEG ? TIGHT_GAP : GAP)
/** A segment's width for `n` steps across `widthPx`. */
export const segPx = (n: number, widthPx: number): number => (widthPx - gapOf(n, widthPx) * (n - 1)) / n

/** What the pill says, unclipped: the current step by position, or the finish and its total time. */
export const pillText = (plan: Plan): string => {
  const current = currentOf(plan)
  if (isFinished(plan) || !current) {
    const n = plan.steps.length
    // A finished list always has finishedAt from applyPlan; its last step's start is the same moment otherwise.
    // A list stored before startedAt existed (v1.8.7) times from its last step's start instead.
    const total = (plan.finishedAt ?? plan.stepStartedAt) - (plan.startedAt ?? plan.stepStartedAt)
    return `Done · ${n} step${n === 1 ? '' : 's'} in ${fmtSpan(total)}`
  }
  return `${plan.steps.indexOf(current) + 1}/${plan.steps.length} · ${current.content}`
}

/** A segment's hover text. A reopened step may still carry its old time, so only a completed one shows it. */
export const stepTip = (step: PlanStep, isCurrent: boolean): string => {
  if (step.status === 'completed') return `${step.content}, ${step.spentMs !== undefined ? fmtSpan(step.spentMs) : 'done'}`
  return `${step.content}, ${isCurrent ? 'running' : 'next'}`
}

/** How wide the pill's words are drawn, in px. The mod cannot measure text, so each letter counts by its kind, in em. */
// shortcut: set on semibold Ubuntu Sans, what the desktop draws: over 7024 real step titles (2026-12-09) it ran
// 4 px under to 15 px over. Measure again if the app's font changes and words crowd the pill's ends.
export const textPx = (text: string): number => {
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
  return em * PILL_FONT
}

/** The dot fill: a dark tint of the colour under dots of it, the dots fainter for the current step. */
const dots = (id: string, colour: string, opacity: number): string =>
  `<pattern id="${id}" width="${DOT_GRID}" height="${DOT_GRID}" patternUnits="userSpaceOnUse">` +
  `<rect width="${DOT_GRID}" height="${DOT_GRID}" fill="${colour}" fill-opacity=".16"/>` +
  `<circle cx="${DOT_GRID / 2}" cy="${DOT_GRID / 2}" r="${DOT_R}" fill="${colour}" fill-opacity="${opacity}"/></pattern>`

/** `embed` carries Outfit inside the drawing: only for one drawn interactive (the desktop), see `svgDoc`. */
export const planBarSvg = (plan: Plan, widthPx: number, isMoving: boolean, embed = false): { source: string; w: number; h: number; alt: string } => {
  const finished = isFinished(plan)
  const colour = finished ? USAGE_SCALE.green : ACCENT
  const current = finished ? undefined : currentOf(plan)
  const n = plan.steps.length
  const gap = gapOf(n, widthPx)
  const seg = segPx(n, widthPx)

  let defs = dots('pb-done', colour, 0.9) + dots('pb-cur', colour, 0.45)
  let g = ''
  let lit = ''
  let litRight = 0
  let pillCentre = widthPx / 2
  plan.steps.forEach((step, i) => {
    const x = px(i * (seg + gap))
    const right = px(i * (seg + gap) + seg)
    const isCurrent = step === current
    const [kind, paint] =
      step.status === 'completed'
        ? ['done', 'fill="url(#pb-done)"']
        : isCurrent
          ? ['current', 'fill="url(#pb-cur)"']
          : ['next', `fill="${EMPTY}" fill-opacity=".55"`]
    const shape = `x="${x}" y="${TRACK_Y}" width="${px(right - x)}" height="${TRACK_H}" rx="${RADIUS}"`
    g += `<g><title>${esc(stepTip(step, isCurrent))}</title><rect class="seg ${kind}" ${shape} ${paint}/></g>`
    if (kind !== 'next') {
      lit += `<rect ${shape}/>`
      litRight = right
    }
    if (isCurrent) pillCentre = (x + right) / 2
  })

  // The sweep: a soft light band crossing the finished and current segments, clipped to them.
  // It moves in a group under the clip, so the clip itself stays put. Hover passes through to the segments.
  if (isMoving && lit) {
    defs +=
      `<clipPath id="pb-lit">${lit}</clipPath>` +
      '<linearGradient id="pb-shine"><stop offset="0" stop-color="#fff" stop-opacity="0"/>' +
      '<stop offset=".5" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>'
    g +=
      `<style>.sweep{animation:pb-sweep ${SWEEP_S}s linear infinite}` +
      `@keyframes pb-sweep{from{transform:translateX(${-SWEEP_W}px)}to{transform:translateX(${px(litRight)}px)}}` +
      '@media (prefers-reduced-motion:reduce){.sweep{animation:none;opacity:0}}</style>' +
      `<g clip-path="url(#pb-lit)" pointer-events="none"><rect class="sweep" x="0" y="${TRACK_Y}" width="${SWEEP_W}" height="${TRACK_H}" fill="url(#pb-shine)"/></g>`
  }

  // The pill: its words clipped so it stays within PILL_SHARE of the track, centred on the
  // current step (the track's centre when finished), then pushed inside the track.
  const words = [...pillText(plan)]
  const room = widthPx * PILL_SHARE - 2 * PILL_PAD
  let shown = words.join('')
  // Clipped a letter at a time, down to `…` alone on a narrow track.
  while (words.length > 0 && textPx(shown) > room) {
    words.pop()
    shown = `${words.join('')}…`
  }
  const pillW = textPx(shown) + 2 * PILL_PAD
  const pillX = Math.min(Math.max(0, pillCentre - pillW / 2), widthPx - pillW)
  // The border is drawn half a pixel in, so its outer edge is the pill's box. Hover passes through to the segments.
  g +=
    '<g pointer-events="none">' +
    `<rect class="pill" x="${px(pillX + 0.5)}" y="0.5" width="${px(pillW - 1)}" height="${BAR_H - 1}" rx="${(BAR_H - 1) / 2}" fill="${PILL_FILL}" stroke="${colour}" stroke-width="1"/>` +
    `<text class="pill-text" x="${px(pillX + pillW / 2)}" y="${px(BAR_H / 2 + PILL_FONT * 0.36)}" font-size="${PILL_FONT}" font-weight="600" fill="${TEXT}" text-anchor="middle">${esc(shown)}</text></g>`

  const alt = `${pillText(plan)}, ${doneOf(plan)} of ${n} steps done`
  return { source: svgDoc(widthPx, BAR_H, `<defs>${defs}</defs>${g}`, true, embed), w: widthPx, h: BAR_H, alt }
}
