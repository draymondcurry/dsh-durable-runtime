// T08-25..30. A policy for these four harmless test operations only.
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-permission-presets'

const prefix = 'durable_identity_'
const denied = 'T08_POLICY_DENIED'

function summary(name: string, args: unknown) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return
  const op = name.slice(prefix.length)
  const fields = Object.keys(args)
  const input = args as Record<string, unknown>
  if (op === 'list') {
    if (fields.length) return
  } else if (op === 'submit') {
    if (fields.length !== 1 || fields[0] !== 'marker' ||
        typeof input.marker !== 'string' || !/^t08-[0-9a-f]{16}$/.test(input.marker)) return
  } else if (op === 'read' || op === 'cancel') {
    if (fields.length !== 1 || fields[0] !== 'recordId' ||
        typeof input.recordId !== 'string' || !/^r08-[0-9a-f]{16}$/.test(input.recordId)) return
  } else return
  return 'T08 local test record: ' + op + ' ' + JSON.stringify(input)
}

export function registerApproval(ctx: Context, mode: string, current: (agent?: Agent) => { instance: string }) {
  if (mode !== 'ask' && mode !== 'restricted') throw new Error('T08_INVALID_CONFIGURATION')
  // The registry creates a fresh non-global symbol for each execution. Neither
  // the model callId nor an earlier decision in Session history is a capability.
  const pending = new WeakMap<symbol, { from: SessionLogOffset, reason: string, instance: string }>()
  function policy(exec: ToolExecution) {
    const presets = ctx.get('permissionPresets')
    if (!presets || !exec.agent || exec.signal.aborted || exec.parent) return
    const name = presets.current(exec.agent.session)
    if (name !== 'workspace-write' && name !== 't08-never') return
    const spec = presets.resolve(name)
    if (spec.sandbox !== 'workspace-write') return
    if (name === 'workspace-write' && spec.approval === 'ask') return 'ask'
    if (name === 't08-never' && spec.approval === 'never') return 'never'
  }

  ctx.on('tools/pre-execute', async (exec, next) => {
    const prior = await next()
    if (!exec.name.startsWith(prefix) || prior.kind !== 'allow') return prior
    const reason = summary(exec.name, exec.arguments)
    if (!reason || !exec.agent || !policy(exec)) return { kind: 'deny', reason: denied }
    const { instance } = current(exec.agent)
    pending.set(exec.token, { from: exec.agent.session.seq, reason, instance })
    return { kind: 'ask', reason }
  })

  ctx.tools.guard(exec => {
    if (!exec.name.startsWith(prefix)) return
    const entry = pending.get(exec.token)
    if (!entry || policy(exec) !== 'ask' || entry.instance !== current(exec.agent).instance ||
        entry.reason !== summary(exec.name, exec.arguments)) return denied
    // A separate, stricter test rule remains binding even after allowed-once.
    if (mode === 'restricted') return 'T08_RESTRICTED'
  })

  return async (exec: ToolExecution, args: unknown) => {
    const entry = pending.get(exec.token)
    pending.delete(exec.token)
    if (!entry || !exec.agent || entry.reason !== summary(exec.name, args)) throw new Error(denied)
    const events = await exec.agent.session.readEvents(entry.from)
    const pairs = events.filter(e => e.type === 'approval/asked' || e.type === 'approval/decided')
    const [ask, decision] = pairs
    if (pairs.length !== 2 || ask.type !== 'approval/asked' || decision.type !== 'approval/decided' ||
        ask.data.callId !== exec.callId || ask.data.toolName !== exec.name || ask.data.reason !== entry.reason ||
        ask.data.id !== decision.data.id || decision.data.outcome !== 'allowed-once') throw new Error(denied)
    const recheck = () => {
      if (policy(exec) !== 'ask' || current(exec.agent).instance !== entry.instance ||
          summary(exec.name, args) !== entry.reason) throw new Error(denied)
    }
    recheck()
    return recheck
  }
}
