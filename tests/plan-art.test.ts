import { expect, test } from 'claude-code/testing'

import { ACCENT, MUTED, USAGE_SCALE, WARN } from '../hooks/cache-art'
import { applyPlan, currentOf } from '../hooks/plan'
import { MIN_SEG_PX, PILL_PAD, PILL_SHARE, pillText, pillWords, planBarSvg, segPx, textPx } from '../hooks/plan-art'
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

/** The list with this label on its current step. */
const labelled = (plan: Plan, label: string): Plan => {
  const current = currentOf(plan)
  return { ...plan, steps: plan.steps.map(s => (s === current ? { ...s, label } : s)) }
}

const segs = (source: string): string[] => source.match(/<rect class="seg[^>]*>/g) ?? []
const num = (tag: string, name: string): number => Number(tag.match(new RegExp(` ${name}="([^"]*)"`))![1])
const fill = (source: string): string => source.match(/<rect class="fill"[^>]*>/)![0]
const pill = (source: string): string => source.match(/<rect class="pill"[^>]*>/)![0]
/** What the pill shows, its label's tag and all. */
const pillShown = (source: string): string => source.match(/<text class="pill-text"[^>]*>(.*?)<\/text>/)![1]!

test('one hover area and one tip per step, sharing the track equally', async () => {
  const source = planBarSvg(planOf(SIX), 600, false).source
  expect(segs(source).map(s => [num(s, 'x'), num(s, 'width')])).toEqual([0, 100, 200, 300, 400, 500].map(x => [x, 100]))
  expect(source.match(/<title>/g)?.length).toBe(6)
})

test('a mark at each step boundary', async () => {
  const marks = planBarSvg(planOf(SIX), 600, false).source.match(/<circle class="mark"[^>]*>/g) ?? []
  expect(marks.map(m => num(m, 'cx'))).toEqual([100, 200, 300, 400, 500])
})

test('the fill is the share done', async () => {
  for (const [plan, width] of [[planOf(SIX), 0], [planOf(SIX, 2), 200], [finished(SIX, 18 * MIN), 600]] as const) {
    const tag = fill(planBarSvg(plan, 600, false).source)
    expect(num(tag, 'x')).toBe(0)
    expect(num(tag, 'width')).toBe(width)
  }
})

test('the dots fill only what is done, sparse at the left and dense at the pill', async () => {
  const dotsOf = (plan: Plan): number[] => {
    const paths = planBarSvg(plan, 600, false).source.match(/<path class="dots[^>]*>/g) ?? []
    expect(paths.length).toBeGreaterThan(0)
    return paths.flatMap(p => [...p.matchAll(/M(\d+) \d+h0/g)].map(m => Number(m[1])))
  }
  expect(dotsOf(planOf(SIX))).toEqual([])
  const xs = dotsOf(planOf(SIX, 3))
  expect(Math.max(...xs)).toBeLessThan(300)
  const left = xs.filter(x => x < 100).length
  const right = xs.filter(x => x >= 200).length
  expect(left).toBeGreaterThan(0)
  expect(right).toBeGreaterThan(left * 2)
})

test('one step: the left edge, then all of it', async () => {
  const open = planBarSvg(planOf(['Only step']), 400, false).source
  expect(num(fill(open), 'width')).toBe(0)
  expect(num(pill(open), 'x')).toBeLessThanOrEqual(1)
  expect(num(fill(planBarSvg(finished(['Only step'], 5 * MIN), 400, false).source), 'width')).toBe(400)
})

test('the pill rides the end of the fill, inside the track', async () => {
  const at = (advances: number): string => pill(planBarSvg(labelled(planOf(SIX, advances), 'Final checks'), 600, false).source)
  const mid = at(3)
  expect(Math.abs(num(mid, 'x') + num(mid, 'width') / 2 - 300)).toBeLessThanOrEqual(1)
  for (const tag of [at(0), at(5)]) {
    expect(num(tag, 'x')).toBeGreaterThanOrEqual(0)
    expect(num(tag, 'x') + num(tag, 'width')).toBeLessThanOrEqual(600)
  }
})

test('the pill names the current step by position', async () => {
  expect(pillText(planOf(SIX, 4))).toBe('5/6 · Fifth step')
})

test('the finish pill', async () => {
  expect(pillText(finished(SIX, 18 * MIN))).toBe('Done · 6 steps in 18m')
  expect(pillText(finished(['Only step'], 5 * MIN))).toBe('Done · 1 step in 5m')
})

test('the pill carries the number and the label', async () => {
  const plan = labelled(planOf(SIX, 4), 'Fifth')
  expect(pillWords(plan)).toEqual({ number: '5/6', label: 'Fifth' })
  const shown = pillShown(planBarSvg(plan, 600, false).source)
  expect(shown).toContain('5/6')
  expect(shown).toContain('Fifth')

  expect(pillWords(planOf(SIX, 4))).toEqual({ number: '5/6', label: '' })
  expect(planBarSvg(planOf(SIX, 4), 600, false).source).not.toContain('pill-label')
  expect(pillWords(finished(SIX, 18 * MIN))).toEqual({ number: 'Done in 18m', label: '' })
})

test('a pill too wide for its share drops the label', async () => {
  const plan = labelled(planOf(SIX, 4), 'Consensus checks')
  const narrow = planBarSvg(plan, 160, false).source
  expect(pillShown(narrow)).toBe('5/6')
  expect(narrow).not.toContain('pill-label')
  const wide = planBarSvg(plan, 400, false).source
  expect(wide).toContain('pill-label')
  expect(num(pill(wide), 'width')).toBeLessThanOrEqual(400 * PILL_SHARE)
})

// Real widths at 11.5 px semibold Ubuntu Sans, what the desktop draws: the first read off a screenshot too (2026-12-09).
test('words are measured as drawn, lower case or capitals', async () => {
  for (const [words, real] of [['6/7 · Phase C: fix plan in waves', 161], ['1/2 · CHECK ALL MODEL NAMES', 171]] as const) {
    expect(textPx(words)).toBeGreaterThanOrEqual(real - 4)
    expect(textPx(words)).toBeLessThanOrEqual(real + 10)
  }
  expect(Math.abs(textPx('Fifth', 23) - 2 * textPx('Fifth'))).toBeLessThan(0.001)
})

test('the pill is as wide as its words', async () => {
  const w = num(pill(planBarSvg(planOf(SIX, 4), 600, false).source), 'width')
  expect(Math.abs(w - textPx('5/6') - 2 * PILL_PAD)).toBeLessThanOrEqual(1)
  const both = num(pill(planBarSvg(labelled(planOf(SIX, 4), 'Fifth'), 600, false).source), 'width')
  expect(both).toBeGreaterThanOrEqual(w + textPx('Fifth'))
})

test('the finish is green and timed', async () => {
  const source = planBarSvg(finished(SIX, 18 * MIN), 400, false).source
  expect(pillShown(source)).toBe('Done in 18m')
  expect(pill(source)).toContain(`fill="${USAGE_SCALE.green}"`)
  expect(fill(source)).toContain(`fill="${USAGE_SCALE.green}"`)
  expect(source).not.toContain(ACCENT)
})

test('asking turns it amber', async () => {
  const source = planBarSvg(labelled(planOf(SIX, 4), 'Fifth'), 600, false, { isAsking: true }).source
  expect(pill(source)).toContain(`fill="${WARN}"`)
  expect(fill(source)).toContain(`fill="${WARN}"`)
  expect(pillShown(source).startsWith('? 5/6')).toBe(true)

  const end = finished(SIX, 18 * MIN)
  expect(planBarSvg(end, 600, false, { isAsking: true }).source).toBe(planBarSvg(end, 600, false).source)
})

test('waiting turns it grey, and it says so', async () => {
  const plan = labelled(planOf(SIX, 4), 'Fifth')
  const { source, alt } = planBarSvg(plan, 600, false, { isWaiting: true })
  expect(pill(source)).toContain(`fill="${MUTED}"`)
  expect(fill(source)).toContain(`fill="${MUTED}"`)
  expect(source).not.toContain(ACCENT)
  expect(pillShown(source)).toMatch(/^5\/6<tspan[^>]*>Waiting<\/tspan>$/)
  expect(source).toContain('<title>Fifth step, waiting</title>')
  expect(source).toContain('<title>Sixth step, next</title>')
  expect(alt).toBe('5/6 · Fifth step, waiting, 4 of 6 steps done')
  // Where the word does not fit, the number alone.
  expect(pillShown(planBarSvg(plan, 160, false, { isWaiting: true }).source)).toBe('5/6')
})

test('what asks for the person is amber though it waits, and a finished list stays green', async () => {
  const open = labelled(planOf(SIX, 4), 'Fifth')
  for (const plan of [open, finished(SIX, 18 * MIN)]) {
    expect(planBarSvg(plan, 600, false, { isAsking: true, isWaiting: true })).toEqual(planBarSvg(plan, 600, false, { isAsking: true }))
  }
  const end = finished(SIX, 18 * MIN)
  expect(planBarSvg(end, 600, false, { isWaiting: true })).toEqual(planBarSvg(end, 600, false))
})

test('text is escaped', async () => {
  const source = planBarSvg(labelled(planOf(['a <b> & "c"']), '<i> & "d"'), 400, false).source
  expect(source).toContain('<title>a &lt;b&gt; &amp; &quot;c&quot;, running</title>')
  expect(pillShown(source)).toContain('&lt;i&gt; &amp; &quot;d&quot;')
  expect(source).not.toContain('<b>')
  expect(source).not.toContain('<i>')
})

// Titles are model-written: a control character or a lone surrogate would make the SVG ill-formed.
test('characters XML 1.0 forbids are dropped; tab, line breaks and whole emoji stay', async () => {
  const source = planBarSvg(labelled(planOf(['a\u0000b\u0001c\u001fd\ud800e\udc00fg\th\ni\u{1F600}j\u{FFFE}k\u{FFFF}l']), 'm\u0000n\ud800o\u{1F600}'), 400, false).source
  expect(source).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u{FFFE}\u{FFFF}]/u)
  expect(source).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/)
  expect(source).toContain('<title>abcdefg\th\ni\u{1F600}jkl, running</title>')
  expect(pillShown(source)).toContain('mno\u{1F600}')
})

test('the step width the band checks is the one drawn', async () => {
  expect(MIN_SEG_PX).toBe(2)
  for (const [n, w] of [[6, 400], [30, 160], [100, 219]] as const) {
    const titles = Array.from({ length: n }, (_, i) => `Step ${i + 1}`)
    const s = segs(planBarSvg(planOf(titles), w, false).source)
    expect(s.length).toBe(n)
    for (const seg of s) expect(Math.abs(num(seg, 'width') - segPx(n, w))).toBeLessThan(0.02)
  }
})

test('each step carries its tip', async () => {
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

// Seen 2026-12-09: three groups of dots fading together made the whole bar pulse. Many, out of step, keep it level.
test('the twinkle leaves the bar as bright at one moment as at the next', async () => {
  const source = planBarSvg(planOf(SIX, 4), 600, true).source
  const floor = Number(source.match(/@keyframes pb-twinkle\{to\{opacity:([\d.]+)\}\}/)![1])
  const secs = Number(source.match(/animation:pb-twinkle ([\d.]+)s/)![1])
  const groups = [...source.matchAll(/<path class="dots t(\d+)" d="([^"]*)"/g)].map(([, i, d]) => {
    const delay = Number(source.match(new RegExp(`\\.t${i}\\{animation-delay:(-?[\\d.]+)s\\}`))![1])
    return { dots: d!.split('M').length - 1, delay }
  })
  const all = groups.reduce((n, g) => n + g.dots, 0)
  // A fade there and back takes two durations; a cosine stands in for ease-in-out.
  const brightness = (t: number) =>
    groups.reduce((sum, g) => sum + (g.dots / all) * ((1 + floor) / 2 + ((1 - floor) / 2) * Math.cos((Math.PI * (t - g.delay)) / secs)), 0)
  const over = Array.from({ length: 600 }, (_, i) => brightness(i / 5))
  expect(Math.max(...over) - Math.min(...over)).toBeLessThan(0.08)
})

test('twinkle only while moving', async () => {
  expect(planBarSvg(planOf(SIX, 2), 400, true).source).toContain('@keyframes')
  expect(planBarSvg(planOf(SIX, 2), 400, false).source).not.toContain('@keyframes')
})

test('the slide only when asked for', async () => {
  const plan = planOf(SIX, 2)
  expect(planBarSvg(plan, 400, false, { slideFrom: 0 }).source).toContain('class="slide"')
  expect(planBarSvg(plan, 400, true).source).not.toContain('class="slide"')
  const still = planBarSvg(plan, 400, false, { slideFrom: 2 / 6 }).source
  expect(still).toBe(planBarSvg(plan, 400, false).source)
})

test('the slide starts the fill and the pill at the old share, inside the track', async () => {
  // From three of six at 600 px, where the pill is centred on 300, to one of six.
  const back = planBarSvg(planOf(SIX, 1), 600, false, { slideFrom: 0.5 }).source
  expect(back).toContain('from{width:300px}')
  expect(back).toContain('from{transform:translateX(200px)}')
  expect(num(fill(back), 'width')).toBe(100)
  // From none, where the pill sits against the left edge: it moves right by its whole new x.
  const first = planBarSvg(planOf(SIX, 3), 600, false, { slideFrom: 0 }).source
  expect(first).toContain('from{width:0px}')
  expect(first).toContain(`from{transform:translateX(${-num(pill(first), 'x')}px)}`)
})

test('reduced motion stills it all', async () => {
  expect(planBarSvg(planOf(SIX, 2), 400, true, { slideFrom: 0 }).source).toContain('prefers-reduced-motion')
})

// A list stored by v1.8.7 has no startedAt; after a hot reload its finish must still read a time.
test('a finished list stored without a start times from its last step', async () => {
  const { startedAt: _, ...old } = finished(['Read the code', 'Ship it'], 18 * MIN)
  const plan = { ...old, stepStartedAt: 10 * MIN } as unknown as Plan
  expect(pillText(plan)).toBe('Done · 2 steps in 8m')
  expect(planBarSvg(plan, 400, false).source).toContain('Done in 8m')
})

test('a list stored by 1.9.5 draws', async () => {
  const plan: Plan = {
    steps: [{ content: 'Read the code', status: 'completed', spentMs: MIN }, { content: 'Ship it', status: 'in_progress' }],
    startedAt: 0,
    stepStartedAt: MIN,
    durations: [MIN],
  }
  const source = planBarSvg(plan, 400, true).source
  expect(source).not.toContain('NaN')
  expect(source).not.toContain('undefined')
})

test('equal inputs give an equal drawing', async () => {
  const plan = planOf(SIX, 2)
  expect(planBarSvg(plan, 400, true).source).toBe(planBarSvg(plan, 400, true).source)
  expect(planBarSvg(plan, 400, false).source).toBe(planBarSvg(plan, 400, false).source)
})

// With the embedded font, the app's limit on a drawing's source.
test('the widest band stays inside the drawing\'s limit', async () => {
  const titles = Array.from({ length: 12 }, (_, i) => `Step ${i + 1}`)
  const source = planBarSvg(planOf(titles, 11), 2400, true, { slideFrom: 0, embed: true }).source
  expect(source.length).toBeLessThan(131_072)
})

test('the alt says the pill and the count done', async () => {
  expect(planBarSvg(planOf(SIX, 4), 400, false).alt).toBe('5/6 · Fifth step, 4 of 6 steps done')
})
