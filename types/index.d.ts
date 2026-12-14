/** One usage window: which one, how much is used (0 to 100), when it resets. */
export type Window = { kind: string; percentUsed: number; resetsAt?: string }

/**
 * The prompt cache as the band last saw it: when the main thread last sent a
 * request (clock milliseconds), how much context the next request re-sends,
 * the model's context window, and the model.
 */
export type CacheFacts = {
  lastAt: number
  tokens: number
  window: number
  model: string | null
  /** The share of the last main-thread request the cache served, 0 to 100, or null until one reports. */
  hit?: number | null
  /** What the session has cost so far, as /cost totals it, when the host keeps a ledger. */
  costUsd?: number
  /** True when the cache stopped counting before its hour: a model switch, or a resume the engine says outlived it. The next request clears it. */
  isCold?: boolean
}

/** Whether the cache card is open, remembered only for the state it was set in. */
export type Fold = { mode: 'warm' | 'cold'; open: boolean }


/** One step of the app's task list; `session` names the side session the step was handed to, `spentMs` how long it took once done, `label` its short name. */
export type PlanStep = { content: string; status: 'pending' | 'in_progress' | 'completed'; session?: string; spentMs?: number; label?: string }

/** The task list, when it started, when its current step began, how long finished steps took (ms), when its last step finished, and the bar's last move (the share done before it, and when it moved). */
export type Plan = { steps: PlanStep[]; startedAt: number; stepStartedAt: number; durations: number[]; finishedAt?: number; slid?: { from: number; at: number } }

/** A shell command or connector call in flight. */
export type ToolRun = { id: number; name: string; startedAt: number }

/** Background work in flight, its kind (`shell`, `monitor`, …), and when the band first saw it. */
export type BackgroundRun = { id: string; label: string; kind: string; seenAt: number }

/** A nested session that works, or waits for the person, and when the band first saw it so. */
export type NestedRun = { id: string; title: string; isWaiting: boolean; seenAt: number; progress?: Progress }

/** How far a nested session has got: its last tool, and while it has a task list, the steps done, all of them, the current one's place from 1 and its short name. */
export type Progress = { tool?: string; list?: { done: number; total: number; step: number; label?: string } }

/** What occupies the context, by category, against the window. */
export type ContextMix = { rows: { name: string; tokens: number }[]; window: number }

export type AgentStatus = 'running' | 'done' | 'failed' | 'stopped'

/**
 * One subagent of this session; `costUsd` is null when its model has no list price here.
 * `startedAt` is the first start, kept across resumes; `runAt` is when the current run began.
 */
export type AgentRun = {
  id: string
  description: string
  model: string
  status: AgentStatus
  startedAt: number
  runAt?: number
  endedAt?: number
  /** The tool it last started; it stays when that call has ended. */
  tool?: string
  /** It waits for an approval. */
  isWaiting?: boolean
  /** A workflow script started it: the engine's own list never holds it. */
  isWorkflow?: true
  /** A nested session's row, not a subagent's. */
  isSession?: true
  /** A nested session's, as it saved it. */
  progress?: Progress
  tokens: number
  costUsd: number | null
}

/**
 * Keep-warm for this session: the idle cap (null is off) and the time of the last
 * prompt, or of switching it on.
 */
export type Warm = { capMs: number | null; lastPromptAt: number; untilAt?: number | null }

/** One ping as `$.store` keeps it under `pingLog`: what the cache served of the context it expected. */
export type PingRecord = { at: number; served: number; tokens: number; isServed: boolean }

/**
 * This session's pings: how many, what they cost at list price, and the last one's time and
 * tokens served. `isFloor` is set once a ping's cost could not be known (it timed out or threw).
 */
export type Ledger = { count: number; costUsd: number; lastAt: number; lastServed: number; isFloor: boolean }

/** One usage reading: when, and the share of the window used (0 to 100). */
export type PaceSample = { at: number; used: number }

/**
 * Recent usage readings by window kind, kept across sessions in `$.store` under `paceLog`: the
 * reset they belong to (clock milliseconds) and the readings, oldest first.
 */
export type PaceLog = Record<string, { resetsAt: number; samples: PaceSample[] }>

/** This session's open park as the Control Room ledger's `ribbon` subcommand reports it. */
export type CrParked = {
  park_id: string
  waiting_on: string
  expecting: string
  wake_at: string
  wake_kind: 'date' | 'review'
  wake_mode: 'remind' | 'fire'
  status: string
}

/** A relay this session sent, with the reply to it so far (null until one comes). */
export type CrRelay = { park_id: string; title: string; reply: 'accept' | 'decline' | 'landed' | null }

/** What the ledger's `ribbon` subcommand answers: this session's park and other open items, the due count over all sessions. */
export type CrView = {
  parked: CrParked | null
  mine: { note: number; handoff: number; relay: CrRelay[] }
  due: number
}

/** Which Control Room form is open in the expanded view. */
export type CrForm = 'park' | 'note' | 'handoff' | 'task'

/** How a park is saved: a reminder, an automatic restart, or a fresh session. */
export type CrMode = 'remind' | 'fire' | 'fresh'

/** The text of the Control Room forms, kept as it is typed so a failed save loses nothing. */
export type CrFields = { who: string; what: string; when: string; mode: CrMode; text: string; close: string; folder: string }

declare module 'claude-code' {
  interface PluginState {
    'emberline': {
      windows: Window[]
      cache: CacheFacts | null
      fold: Fold | null
      /** The expanded view shows the context table, not the bar alone. */
      contextOpen: boolean
      plan: Plan | null
      agents: AgentRun[]
      tools: ToolRun[]
      background: BackgroundRun[]
      nested: NestedRun[]
      mix: ContextMix | null
      warnedFor: number
      warm: Warm
      ttl: number
      ledger: Ledger | null
      endedFor: number
      seenFor: number
      autoOff: boolean
      hits: number[]
      pace: PaceLog
      /** The version plugin.json declares, read at session start, for the card. */
      version: string | null
      /** The Control Room ledger's view of this session, or null when there is no ledger or it did not answer. */
      crView: CrView | null
      /** Whether Control Room's gtask.py was there at the last read, so the row offers Task. */
      crHasTask: boolean
      /** The Control Room form open in the expanded view, if any. */
      crForm: CrForm | null
      /** What the Control Room forms hold. */
      crFields: CrFields
    }
  }
}
