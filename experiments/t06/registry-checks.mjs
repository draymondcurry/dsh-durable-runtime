// Test-only overlay. The model cannot request lifecycle actions or choose their targets.
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import * as probe from './probe/index.js'

export const name = 't06-registry-checks'
export const inject = ['tools', 'agents']
const tool = 'durable_probe'
// vendor/cordis/src/fiber.ts:177-184 is a const enum, erased in JS.
const PENDING = 0, ACTIVE = 2, FAILED = 3, DISPOSED = 4
function emit(event, fields) {
  process.stderr.write('T06 ' + JSON.stringify({ event, pid: process.pid, ...fields }) + '\n')
}

async function checkMissingService() {
  const empty = new Context()
  try {
    const waiting = await empty.plugin(probe)
    assert.equal(empty.get('tools'), undefined)
    assert.equal(waiting.state, PENDING)
    await waiting.dispose()
    assert.equal(waiting.state, DISPOSED)
    emit('check', { test: 'missing-tools', pending: PENDING, disposed: waiting.state })
  } finally {
    await empty.fiber.dispose()
  }
}

// Calls outside a model step intentionally omit log. Check the batch result directly.
async function rejected(ctx, id, options) {
  const batch = await ctx.tools.execute({
    calls: [{ type: 'tool-call', id, name: tool, arguments: '{"marker":"t06-0123456789abcdef"}' }],
    ...options,
  })
  assert.equal(batch.results.length, 1)
  assert.equal(batch.results[0].callId, id)
  const { result } = batch.results[0]
  assert.equal(result.isError, true)
  return result.error
}

export async function apply(ctx) {
  await checkMissingService()
  let unregister
  let fiber = await ctx.plugin({
    name: 't06-manual',
    inject: probe.inject,
    apply(inner) { unregister = probe.registerProbe(inner) },
  })
  assert.equal(fiber.state, ACTIVE)
  assert.equal(typeof unregister, 'function')

  let owner, first, oldStep, turn = 0
  function inspect(agent, visible) {
    assert.ok(ctx.tools.get('job_list', agent))
    const definition = ctx.tools.get(tool, agent)
    const count = ctx.tools.getAll(agent).filter(t => t.name === tool).length
    assert.equal(count, Number(visible))
    assert.equal(!!definition, visible)
    return definition
  }

  async function afterTurn(session, index) {
    const agent = ctx.agents.get(session.id)
    assert.ok(agent && agent.session === session)
    owner ??= agent
    assert.ok(agent === owner)
    await agent.whenIdle()
    if (index === 1) {
      first = inspect(agent, true)
      const duplicate = ctx.plugin(probe)
      let conflict
      try { await duplicate } catch (error) { conflict = error }
      assert.match(conflict?.message, /tool "durable_probe" is already registered/)
      assert.equal(duplicate.state, FAILED)
      await duplicate.dispose()
      assert.equal(duplicate.state, DISPOSED)
      assert.ok(first === inspect(agent, true))
      emit('check', { test: 'duplicate', failed: FAILED, preserved: true, message: conflict.message })

      const error = await rejected(ctx, 't06-no-agent', { signal: new AbortController().signal })
      assert.equal(error.message, 'An Agent is required for this probe')
      assert.equal(error.info, undefined)
      emit('check', { test: 'no-agent', message: error.message, code: error.info?.code ?? null })
    } else if (index === 2) {
      oldStep = ToolStep.capture(ctx.tools, agent)
      assert.ok(oldStep.declares(first))
      await unregister()
      assert.equal(fiber.state, ACTIVE)
      inspect(agent, false)
      emit('check', { test: 'unregister', state: fiber.state, visible: false })
    } else if (index === 3) {
      inspect(agent, false)
      await fiber.dispose()
      assert.equal(fiber.state, DISPOSED)
      fiber = await ctx.plugin(probe)
      assert.equal(fiber.state, ACTIVE)
      const replacement = inspect(agent, true)
      assert.ok(first !== replacement && !oldStep.declares(replacement))
      const error = await agent.runMaintenance(signal => ctx.agents.withInitiator(agent,
        () => rejected(ctx, 't06-stale-step', { agent, signal, toolStep: oldStep })))
      assert.equal(error.info?.code, 'UNKNOWN_TOOL')
      emit('check', { test: 'stale-step', state: fiber.state, code: error.info.code })
    } else if (index === 4) {
      inspect(agent, true)
      await fiber.dispose()
      assert.equal(fiber.state, DISPOSED)
      assert.equal(fiber.uid, null)
      inspect(agent, false)
      emit('check', { test: 'dispose', state: fiber.state, uid: fiber.uid, visible: false })
    } else {
      inspect(agent, false)
    }
  }

  // Never block the event emitter waiting for idle. The driver waits for this acknowledgement.
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'turn/end') return
    const index = ++turn
    const fields = { index, sessionId: session.id }
    void afterTurn(session, index).then(
      () => emit('ready', fields),
      error => emit('failed', { ...fields, message: String(error.message).slice(0, 240) }),
    )
  })
}
