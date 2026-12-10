// One row per running subagent or nested session, drawn as one image: a dot, what it is for, its model, the tool
// it uses or how it ended, and its time. Pure: returns an SVG string the band hands to Svg. The
// source depends only on the rows, the width and the time it is given.

import { runAtOf } from './agents'
import { ACCENT, ERROR, MUTED, svgDoc, TEXT, USAGE_SCALE, WARN } from './cache-art'
import { esc, textPx } from './plan-art'
import { fmtSpan, shortName } from './running'
import type { AgentRun, AgentStatus } from '../types'

/** More rows than this become one line that counts them. */
export const MAX_ROWS = 3
export const ROW_H = 22
export const ROW_GAP = 3

const FONT = 12
/** From the row's left and right edge to what is drawn on it. */
const PAD = 12
/** Between one text and the next, and between the last of them and the time. */
const GAP = 12
const DOT_R = 3.5
const RADIUS = 6
/** The row is its colour at this opacity, on the band. */
const TINT = 0.16
/** Where the description starts, after the dot. */
const TEXT_X = PAD + 2 * DOT_R + 8
/** The description keeps this much room, or its own width if less, whatever the names beside it: about 18 letters. */
const DESC_KEEP_PX = 120
/** A model name takes at most this much: `Sonnet 5.5` with room to spare. */
const MODEL_MAX_PX = 80
/** The state word takes at most this much: about 30 letters of a tool name, so a very long one does not crowd the description out of a wide row. */
const STATE_MAX_PX = 200

/** Two decimals, so float noise stays out of the source. */
const px = (v: number): number => Math.round(v * 100) / 100

// `anthropic.claude-opus-4-8-v1:0`, `claude-opus-4-7@20260101` and `claude-sonnet-5-5[1m]` all hold `claude-<family>-<major>[-<minor>]`.
// A minor is one or two digits; eight digits after the major are a date, not a minor.
const MODEL_ID = /claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?/

/** A model id as its name and version: `Opus 5.5`. An id of another shape stays as it is. */
export const modelName = (id: string): string => {
  const m = MODEL_ID.exec(id.toLowerCase())
  if (!m) return id
  const [, family, major, minor] = m
  return `${family![0]!.toUpperCase()}${family!.slice(1)} ${major}${minor === undefined ? '' : `.${minor}`}`
}

const ENDED_WORD = { failed: 'Failed', stopped: 'Stopped', done: 'Done' } as const

/**
 * What stands where the tool does: the tool it uses, `Starting` before the first, or how it ended. A run that ended is read
 * by that, even if it still waits. Of a nested session only whether it works or waits is known.
 */
export const stateWord = (run: AgentRun): string => {
  if (run.status !== 'running') return ENDED_WORD[run.status]
  if (run.isSession) return run.isWaiting ? 'Needs you' : 'Working'
  return run.isWaiting ? 'Needs approval' : (run.tool && shortName(run.tool)) || 'Starting'
}

const COLOUR: Record<AgentStatus, string> = { running: ACCENT, failed: ERROR, stopped: MUTED, done: USAGE_SCALE.green }
const colourOf = (run: AgentRun): string => (run.status === 'running' && run.isWaiting ? WARN : COLOUR[run.status])

/** One line: titles are model-written, so a break or a tab in one must not stand in for a space of its own width. */
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim()

// The types promise both as strings; a list stored by another version, or an engine that breaks its word, may hold neither.
/** What the run is for, one line; empty when it has none. */
const descOf = (run: AgentRun): string => plain(run.description ?? '')
/** The model's name; empty when it has none. */
const modelOf = (run: AgentRun): string => modelName(run.model ?? '')

/** The text cut to fit in `max` px and ended with `…`; empty when not even the dots fit. */
const clip = (text: string, max: number): string => {
  if (textPx(text, FONT) <= max) return text
  const room = max - textPx('…', FONT)
  if (room < 0) return ''
  let kept = ''
  let used = 0
  for (const c of text) {
    used += textPx(c, FONT)
    if (used > room) break
    kept += c
  }
  return `${kept.trimEnd()}…`
}

/** How far a text and its gap push the next one on; nothing for a text that is not there. */
const taken = (text: string): number => (text === '' ? 0 : textPx(text, FONT) + GAP)

/** How long it has run, from this run's start to its end or now. */
const timeOf = (run: AgentRun, now: number): string => fmtSpan(Math.max(0, (run.endedAt ?? now) - runAtOf(run)))

/** The line after the rows: how many more run or ended, and how many of those have finished. */
const restOf = (hidden: readonly AgentRun[]): string => {
  const finished = hidden.filter(r => r.status !== 'running').length
  return `${hidden.length} more${finished > 0 ? `, ${finished} finished` : ''}`
}

const label = (cls: string, x: number, y: number, fill: string, body: string, more = ''): string =>
  body === '' ? '' : `<text class="${cls}" x="${px(x)}" y="${px(y)}" font-size="${FONT}" fill="${fill}"${more}>${esc(body)}</text>`

const rowSvg = (run: AgentRun, y: number, widthPx: number, now: number): string => {
  const colour = colourOf(run)
  const time = timeOf(run, now)
  // What the three texts and the gaps between them may take, up to a gap short of the time.
  const room = widthPx - PAD - textPx(time, FONT) - GAP - TEXT_X
  const desc = descOf(run)
  // The description keeps its room first; the model and the state word share the rest, each clipped to its part.
  const tail = Math.max(0, room - Math.min(textPx(desc, FONT), DESC_KEEP_PX) - 2 * GAP)
  const model = clip(modelOf(run), Math.min(MODEL_MAX_PX, tail))
  const state = clip(stateWord(run), Math.min(STATE_MAX_PX, tail - textPx(model, FONT)))
  const descShown = clip(desc, room - textPx(model, FONT) - textPx(state, FONT) - 2 * GAP)
  const modelX = TEXT_X + taken(descShown)
  const stateX = modelX + taken(model)
  const base = y + ROW_H / 2 + FONT * 0.36
  return (
    `<rect class="row" x="0" y="${y}" width="${widthPx}" height="${ROW_H}" rx="${RADIUS}" fill="${colour}" fill-opacity="${TINT}"/>` +
    `<circle class="dot" cx="${px(PAD + DOT_R)}" cy="${y + ROW_H / 2}" r="${DOT_R}" fill="${colour}"/>` +
    label('desc', TEXT_X, base, TEXT, descShown) +
    label('model', modelX, base, MUTED, model) +
    label('state', stateX, base, colour, state) +
    label('time', widthPx - PAD, base, MUTED, time, ' text-anchor="end"')
  )
}

/**
 * The rows as a drawing, in the order given, at most `MAX_ROWS` of them and then one line for the rest.
 * Called with at least one row. The alt names every row in full, descriptions too, since it is read aloud.
 */
export const agentRowsSvg = (rows: readonly AgentRun[], widthPx: number, now: number): { source: string; w: number; h: number; alt: string } => {
  const shown = rows.slice(0, MAX_ROWS)
  const hidden = rows.slice(MAX_ROWS)
  const lines = shown.length + (hidden.length > 0 ? 1 : 0)
  const h = lines * ROW_H + (lines - 1) * ROW_GAP
  const restY = shown.length * (ROW_H + ROW_GAP)

  const g =
    shown.map((r, i) => rowSvg(r, i * (ROW_H + ROW_GAP), widthPx, now)).join('') +
    (hidden.length > 0
      ? `<rect class="rest" x="0" y="${restY}" width="${widthPx}" height="${ROW_H}" rx="${RADIUS}" fill="${MUTED}" fill-opacity="${TINT / 2}"/>` +
        label('more', TEXT_X, restY + ROW_H / 2 + FONT * 0.36, MUTED, restOf(hidden))
      : '')

  const said = shown.map(r => [descOf(r), modelOf(r), stateWord(r), timeOf(r, now)].filter(Boolean).join(', '))
  const what = rows.some(r => r.isSession) ? 'Running' : 'Subagents'
  const alt = `${what}: ${(hidden.length > 0 ? [...said, restOf(hidden)] : said).join('; ')}`
  return { source: svgDoc(widthPx, h, g, true, false), w: widthPx, h, alt }
}
