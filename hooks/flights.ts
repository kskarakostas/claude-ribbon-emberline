// The tool calls in flight, and which of the subagents' wait for an approval. Pure.

/** No `agentId` is the main session. A call is `held` until it is allowed, `asking` once a prompt came meanwhile. */
type Flight = { agentId: string | undefined; state: 'held' | 'asking' | 'allowed' }

export const newFlights = () => {
  const calls = new Map<string, Flight>()
  /** By subagent, the tool it last started. */
  const tools = new Map<string, string>()
  return {
    start(callId: string, agentId: string | undefined, tool: string): void {
      calls.set(callId, { agentId, state: 'held' })
      if (agentId !== undefined) tools.set(agentId, tool)
    },
    /** The call was allowed, so it is no longer held. */
    allow(callId: string): void {
      const c = calls.get(callId)
      if (c) c.state = 'allowed'
    },
    end(callId: string): void {
      calls.delete(callId)
    },
    clear(agentId: string): void {
      for (const [id, c] of calls) if (c.agentId === agentId) calls.delete(id)
      tools.delete(agentId)
    },
    /**
     * A permission prompt waits, and names no call: every held call of a subagent is marked, or none
     * while the main session holds one, since the prompt is then more likely its own. Returns the
     * subagents marked.
     */
    prompt(): string[] {
      const held = [...calls.values()].filter(c => c.state === 'held')
      if (held.some(c => c.agentId === undefined)) return []
      const marked = new Set<string>()
      for (const c of held) {
        c.state = 'asking'
        if (c.agentId !== undefined) marked.add(c.agentId)
      }
      return [...marked]
    },
    toolOf(agentId: string): string | undefined {
      return tools.get(agentId)
    },
    isAsking(agentId: string): boolean {
      return [...calls.values()].some(c => c.agentId === agentId && c.state === 'asking')
    },
  }
}

export type Flights = ReturnType<typeof newFlights>
