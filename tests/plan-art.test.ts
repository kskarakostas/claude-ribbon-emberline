import { expect, test } from 'claude-code/testing'

import { ACCENT, USAGE_SCALE } from '../hooks/cache-art'
import { applyPlan } from '../hooks/plan'
import { MIN_SEG_PX, PILL_PAD, PILL_SHARE, pillText, planBarSvg, segPx, textPx } from '../hooks/plan-art'
import type { Plan } from '../types'

const MIN = 60_000
const SIX = ['First step', 'Second step', 'Third step', 'Fourth step', 'Fifth step', 'Sixth step']

/** A list of these titles, the first running, then `advances` steps moved on, one a minute. */
const planOf = (titles: string[], advances = 0): Plan => {
  const items = titles.map((content, i) => ({ content, status: i === 0 ? 'in_progress' : 'pending' }))
  let plan = applyPlan(null, { items }, 0)!
  for (let i = 1; i <= advances; i++) plan = applyPlan(plan, { advance: true }, i * MIN)!
  return plan
}
const finished = (titles: string[], at: number): Plan =>
  applyPlan(planOf(titles), { done: titles.map((_, i) => i + 1) }, at)!

const segs = (source: string): string[] => source.match(/<rect class="seg[^>]*>/g) ?? []
const num = (tag: string, name: string): number => Number(tag.match(new RegExp(` ${name}="([^"]*)"`))![1])
const pill = (source: string): string => source.match(/<rect class="pill"[^>]*>/)![0]
const pillWords = (source: string): string => source.match(/<text class="pill-text"[^>]*>([^<]*)<\/text>/)![1]!
/** The body of the pattern a segment fills with, or '' for a plain fill. */
const patternOf = (source: string, seg: string): string => {
  const id = seg.match(/fill="url\(#([^)]*)\)"/)?.[1]
  return id ? source.match(new RegExp(`<pattern id="${id}"[\\s\\S]*?</pattern>`))![0] : ''
}

test('one segment per step', async () => {
  expect(segs(planBarSvg(planOf(SIX), 400, false).source).length).toBe(6)
})

test('segment states: done dotted in the accent, the current one apart, the rest plain; all green when finished', async () => {
  const source = planBarSvg(planOf(SIX, 4), 400, false).source
  const s = segs(source)
  for (const seg of s.slice(0, 4)) expect(patternOf(source, seg)).toContain(`fill="${ACCENT}"`)
  const done = s[0]!.match(/fill="([^"]*)"/)![1]
  for (const seg of s.slice(1, 4)) expect(seg).toContain(`fill="${done}"`)
  expect(s[4]).not.toContain(`fill="${done}"`)
  expect(patternOf(source, s[4]!)).toContain(`fill="${ACCENT}"`)
  expect(patternOf(source, s[5]!)).toBe('')

  const end = planBarSvg(finished(SIX, 18 * MIN), 400, false).source
  for (const seg of segs(end)) expect(patternOf(end, seg)).toContain(`fill="${USAGE_SCALE.green}"`)
  expect(pill(end)).toContain(`stroke="${USAGE_SCALE.green}"`)
  expect(end).not.toContain(ACCENT)
})

test('the pill names the current step by position', async () => {
  expect(pillText(planOf(SIX, 4))).toBe('5/6 · Fifth step')
})

test('the finish pill', async () => {
  expect(pillText(finished(SIX, 18 * MIN))).toBe('Done · 6 steps in 18m')
  expect(pillText(finished(['Only step'], 5 * MIN))).toBe('Done · 1 step in 5m')
})

test('the pill clips to 45% of the track', async () => {
  const words = pillWords(planBarSvg(planOf(['x'.repeat(200)]), 400, false).source)
  const room = 400 * PILL_SHARE - 2 * PILL_PAD
  expect(textPx(words)).toBeLessThanOrEqual(room)
  // One more letter would not have fitted.
  expect(textPx(`x${words}`)).toBeGreaterThan(room)
  expect(words.endsWith('…')).toBe(true)
})

// Real widths at 11.5 px semibold Ubuntu Sans, what the desktop draws: the first read off a screenshot too (2026-12-09).
test('the pill is as wide as its words, lower case or capitals', async () => {
  const seven = ['One', 'Two', 'Three', 'Four', 'Five', 'Phase C: fix plan in waves', 'Seven']
  for (const [plan, real] of [[planOf(seven, 5), 161], [planOf(['CHECK ALL MODEL NAMES', 'Two']), 171]] as const) {
    const w = num(pill(planBarSvg(plan, 640, false).source), 'width')
    expect(w).toBeGreaterThanOrEqual(real + 2 * PILL_PAD - 4)
    expect(w).toBeLessThanOrEqual(real + 2 * PILL_PAD + 10)
  }
})

test('a title that fits is not clipped', async () => {
  // 161 px of words fit the 173 px a 420 px track gives them; at 6.2 px a letter they did not.
  const seven = ['One', 'Two', 'Three', 'Four', 'Five', 'Phase C: fix plan in waves', 'Seven']
  expect(pillWords(planBarSvg(planOf(seven, 5), 420, false).source)).toBe('6/7 · Phase C: fix plan in waves')
})

test('text is escaped', async () => {
  const source = planBarSvg(planOf(['a <b> & "c"']), 400, false).source
  expect(source).toContain('a &lt;b&gt; &amp; &quot;c&quot;')
  expect(source).not.toContain('<b>')
})

// Titles are model-written: a control character or a lone surrogate would make the SVG ill-formed.
test('characters XML 1.0 forbids are dropped; tab, line breaks and whole emoji stay', async () => {
  const source = planBarSvg(planOf(['a\u0000b\u0001c\u001fd\ud800e\udc00fg\th\ni\u{1F600}j\u{FFFE}k\u{FFFF}l']), 400, false).source
  expect(source).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u{FFFE}\u{FFFF}]/u)
  expect(source).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/)
  expect(source).toContain('abcdefg\th\ni\u{1F600}jkl')
})

test('a pill with no room keeps one character', async () => {
  expect(pillWords(planBarSvg(planOf(SIX), 20, false).source)).toBe('…')
})

test('the segment width the band checks is the one drawn', async () => {
  expect(MIN_SEG_PX).toBe(2)
  for (const [n, w] of [[6, 400], [30, 160], [100, 219]] as const) {
    const titles = Array.from({ length: n }, (_, i) => `Step ${i + 1}`)
    const seg = segs(planBarSvg(planOf(titles), w, false).source)[0]!
    expect(Math.abs(num(seg, 'width') - segPx(n, w))).toBeLessThan(0.02)
  }
})

test('the pill stays inside the track', async () => {
  const long = SIX.map(t => `${t} with a longer title`)
  const first = pill(planBarSvg(planOf(long), 400, false).source)
  expect(num(first, 'x')).toBeGreaterThanOrEqual(0)
  const last = pill(planBarSvg(planOf(long, 5), 400, false).source)
  expect(num(last, 'x') + num(last, 'width')).toBeLessThanOrEqual(400)
})

test('each segment carries its tip', async () => {
  const source = planBarSvg(planOf(['Read the code', 'Write the tests', 'Ship it'], 1), 400, false).source
  expect(source).toContain('<title>Read the code, 1m</title>')
  expect(source).toContain('<title>Write the tests, running</title>')
  expect(source).toContain('<title>Ship it, next</title>')
})

test('a reopened step drops its old time; a step done without one reads done', async () => {
  let plan = planOf(['Read the code', 'Write the tests'], 1)
  plan = applyPlan(plan, { start: 1 }, 2 * MIN)!
  plan = applyPlan(plan, { items: [{ content: 'Read the code', status: 'pending' }, { content: 'New step', status: 'completed' }], scope: 'continuation' }, 3 * MIN)!
  const source = planBarSvg(plan, 400, false).source
  expect(source).toContain('<title>Read the code, running</title>')
  expect(source).toContain('<title>New step, done</title>')
})

test('motion only when moving', async () => {
  expect(planBarSvg(planOf(SIX, 2), 400, true).source).toContain('@keyframes')
  expect(planBarSvg(planOf(SIX, 2), 400, false).source).not.toContain('@keyframes')
})

// The sweep crosses the lit segments: hovering it must still reach the segment's tip under it.
test('the sweep takes no hover', async () => {
  const source = planBarSvg(planOf(SIX, 2), 400, true).source
  expect(source).toMatch(/<g clip-path="url\(#pb-lit\)" pointer-events="none">/)
})

// A list stored by v1.8.7 has no startedAt; after a hot reload its finish must still read a time.
test('a finished list stored without a start times from its last step', async () => {
  const { startedAt: _, ...old } = finished(['Read the code', 'Ship it'], 18 * MIN)
  const plan = { ...old, stepStartedAt: 10 * MIN } as unknown as Plan
  expect(pillText(plan)).toBe('Done · 2 steps in 8m')
  expect(planBarSvg(plan, 400, false).source).not.toContain('NaN')
})

test('equal inputs give an equal drawing', async () => {
  const plan = planOf(SIX, 2)
  expect(planBarSvg(plan, 400, true).source).toBe(planBarSvg(plan, 400, true).source)
  expect(planBarSvg(plan, 400, false).source).toBe(planBarSvg(plan, 400, false).source)
})

test('many steps fit', async () => {
  const titles = Array.from({ length: 30 }, (_, i) => `Step ${i + 1}`)
  const s = segs(planBarSvg(planOf(titles, 10), 160, false).source)
  expect(s.length).toBe(30)
  for (const seg of s) {
    expect(num(seg, 'width')).toBeGreaterThanOrEqual(2)
    expect(num(seg, 'x') + num(seg, 'width')).toBeLessThanOrEqual(160 + 1e-9)
  }
})

test('the alt says the pill and the count done', async () => {
  expect(planBarSvg(planOf(SIX, 4), 400, false).alt).toBe('5/6 · Fifth step, 4 of 6 steps done')
})
