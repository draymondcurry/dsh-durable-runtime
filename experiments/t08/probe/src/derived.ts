// T08-23/24. Controller-only calls between turns, never an extra model tool.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import { buildForkSeed, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { ToolBatchInput } from '@deepseek-ai/dsh-tools'

type Trace = (event: string, fields: Record<string, unknown>) => void
type CallId = ToolBatchInput['calls'][number]['id']
const key = () => 't08-' + randomBytes(8).toString('hex')
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function registerDerived(ctx: Context, trace: Trace) {
  let phase = 'start'
  async function run(message: Record<string, unknown>) {
    const { sessionId, recordId } = message
    assert.ok(typeof sessionId === 'string' && /^t08-[0-9a-f]{16}$/.test(sessionId))
    assert.ok(typeof recordId === 'string' && /^r08-[0-9a-f]{16}$/.test(recordId))
    const parent = ctx.agents.get(SessionId(sessionId))
    assert.ok(parent && ctx.sessions.get(parent.id) === parent.session)
    await parent.whenIdle()
    assert.equal(ctx.agents.turnBoundaryOf(parent.session).openTurnStartSeq, null)
    assert.ok(await ctx.sessions.flush(parent.session))
    const events = await parent.session.readEvents()
    const cut = events.findLast(event => event.type === 'turn/end')
    assert.ok(cut && cut.data.reason.kind === 'completed')
    const inherited = SessionLogOffset(cut.seq + 1)
    const prefix = events.slice(0, inherited)
    assert.ok(prefix.some(e => e.type === 'tool/result' && !e.data.message.isError &&
      JSON.stringify(e.data.message.content).includes(recordId)))
    const sourceHash = digest(prefix)
    const ids: string[] = []
    const checks = new Set<CallId>()

    // No log is supplied outside a model step. Verify the registry's actual
    // result, including the rendered error, before emitting a sanitized row.
    async function reject(kind: string, agent: Agent | undefined, reason: string) {
      const active = !!agent && kind !== 'disposed'
      if (agent) {
        assert.equal(ctx.agents.get(agent.id) === agent, active)
        assert.equal(ctx.sessions.get(agent.id) === agent.session, active)
      }
      for (const op of ['list', 'read', 'cancel', 'submit']) {
        phase = kind + '-' + op
        const callId = key() as CallId
        const name = 'durable_identity_' + op
        assert.ok(ctx.tools.get(name, agent) && !checks.has(callId))
        const args = op === 'list' ? {} : op === 'submit' ? { marker: key() } : { recordId }
        const invoke = (signal: AbortSignal) => ctx.tools.execute({
          agent, signal, calls: [{ type: 'tool-call', id: callId, name, arguments: JSON.stringify(args) }],
        })
        const batch = agent && active
          ? await agent.runMaintenance(signal => ctx.agents.withInitiator(agent, () => invoke(signal)))
          : await invoke(AbortSignal.timeout(5000))
        assert.equal(batch.results.length, 1)
        assert.deepEqual(batch.additionalContexts, [])
        const [row] = batch.results
        assert.equal(row.callId, callId)
        assert.equal(row.result.isError, true)
        assert.deepEqual(row.result.error, { message: reason })
        assert.deepEqual(row.result.content, [{ type: 'text', text: 'Error: ' + reason }])
        assert.equal(row.result.value, undefined)
        checks.add(callId)
        const header = agent?.session.header
        trace('derived-check', { kind, sessionId: agent?.id, callId, op, reason, active,
          origin: header?.origin ?? null, isSeeded: header?.isSeeded, depth: header?.delegationDepth ?? 0,
          parentSession: header?.parentSession, inherited: agent?.session.inheritedEventCount,
          createdAt: header?.createdAt, recordId: 'recordId' in args ? recordId : undefined })
      }
    }

    // Use the published Agent factory and the same child metadata used by
    // DSH's local subagent. No model activation or delegated command is needed.
    for (const kind of ['fork', 'subagent', 'side'] as const) {
      phase = kind + '-create'
      const childId = SessionId(key())
      assert.ok(childId !== parent.id && !ids.includes(childId))
      const seeded = kind !== 'subagent'
      const origin = kind === 'fork' ? undefined : kind
      const parentSession: SessionId | undefined = kind === 'fork' ? undefined : parent.id
      const depth = kind === 'subagent' ? 1 : 0
      const handle: AgentHandle = await ctx.agents.withInitiator(parent, () => ctx.agents.create({
        sessionId: childId,
        meta: { cwd: parent.session.header.cwd, isSeeded: seeded, origin, parentSession,
          delegationDepth: depth || undefined },
        ...seeded ? { seed: buildForkSeed(events, cut.seq), inheritedEventCount: inherited,
          parentSource: { sessionId: parent.id, endSeq: inherited } } : {},
      }))
      const child = handle.agent
      try {
        phase = kind + '-verify'
        await child.whenIdle()
        assert.equal(child.id, childId)
        const { header, inheritedEventCount } = child.session
        assert.equal(header.parentSession, parentSession)
        assert.equal(header.origin, origin)
        assert.equal(header.delegationDepth ?? 0, depth)
        assert.equal(header.isSeeded, seeded)
        assert.equal(inheritedEventCount, seeded ? inherited : 0)
        if (seeded) assert.equal(digest(await child.session.readEvents(undefined, inherited)), sourceHash)
        ids.push(childId)
        await reject(kind, child, 'T08_DERIVED_DENIED')
      } finally {
        await handle.dispose()
      }
      assert.equal(ctx.agents.get(childId), undefined)
      assert.equal(ctx.sessions.get(childId), undefined)
      if (kind === 'subagent') await reject('disposed', child, 'T08 live Agent or Session mismatch')
    }
    await reject('missing', undefined, 'T08 requires an Agent')
    assert.equal(checks.size, 20)
    assert.equal(digest(await parent.session.readEvents()), digest(events))
    trace('derived-done', { sessionId, ids, checks: checks.size, inherited, sourceHash })
  }

  function receive(message: unknown) {
    if (!message || typeof message !== 'object' || !('event' in message) || message.event !== 'derived') return
    process.off('message', receive)
    void run(message).catch((error: unknown) => {
      const location = error instanceof Error ? error.stack?.match(/derived\.js:\d+:\d+/)?.[0] : undefined
      trace('derived-failed', { phase, location, assertion: error instanceof assert.AssertionError })
    })
  }
  process.on('message', receive)
  ctx.effect(() => () => { process.off('message', receive) })
}
