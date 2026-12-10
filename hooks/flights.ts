// Each subagent's tool calls in flight, and which of them wait for an approval. Pure.

type Flight = { agentId: string; tool: string; state: 'started' | 'asking' | 'allowed' }

export const newFlights = () => {
  /** By call id, oldest first. */
  const calls = new Map<string, Flight>()
  return {
    start(callId: string, agentId: string, tool: string): void {
      calls.set(callId, { agentId, tool, state: 'started' })
    },
    /**
     * A permission request names no call, so it is taken as the subagent's oldest of that tool
     * not yet asked about. One already allowed is past asking.
     */
    ask(agentId: string, tool: string): void {
      for (const c of calls.values()) {
        if (c.agentId !== agentId || c.tool !== tool || c.state !== 'started') continue
        c.state = 'asking'
        return
      }
    },
    /** The call was allowed, so it no longer asks. */
    settle(callId: string): void {
      const c = calls.get(callId)
      if (c) c.state = 'allowed'
    },
    end(callId: string): void {
      calls.delete(callId)
    },
    clear(agentId: string): void {
      for (const [id, c] of calls) if (c.agentId === agentId) calls.delete(id)
    },
    isAsking(agentId: string): boolean {
      return [...calls.values()].some(c => c.agentId === agentId && c.state === 'asking')
    },
  }
}

export type Flights = ReturnType<typeof newFlights>
