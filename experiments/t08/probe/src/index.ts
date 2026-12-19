import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, SessionStartSource } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { registerDerived } from './derived.js'
import { registerIdentityTools } from './identity.js'

export const name = 'dsh-durable-session-probe'
export const inject = ['tools', 'agents', 'sessions']

function trace(event: string, fields: Record<string, unknown> = {}) {
  process.stderr.write('T08 ' + JSON.stringify({
    event, pid: process.pid, utc: new Date().toISOString(), ...fields,
  }) + '\n')
}

export function apply(ctx: Context) {
  trace('apply', { entry: import.meta.url, tools: import.meta.resolve('@deepseek-ai/dsh-tools') })
  // The instance label identifies one observed object lifetime. It grants no access.
  const seen = new WeakMap<Agent, { instance: string, source: SessionStartSource, session: Session }>()

  function currentSession(agent: Agent) {
    const { id, session } = agent
    if (id !== session.id || id !== session.header.id ||
        ctx.agents.get(id) !== agent || ctx.sessions.get(id) !== session) {
      throw new Error('T08 live Agent or Session mismatch')
    }
    return session
  }

  function currentIdentity(agent?: Agent) {
    if (!agent) throw new Error('T08 requires an Agent')
    const session = currentSession(agent)
    const state = seen.get(agent)
    if (!state || state.session !== session) throw new Error('T08 missing Agent lifecycle evidence')
    const { header } = session
    return {
      instance: state.instance, source: state.source,
      agentId: agent.id, sessionId: session.id, headerId: header.id, createdAt: header.createdAt,
      liveAgent: true, liveSession: true, isSeeded: header.isSeeded,
      origin: header.origin ?? null, parentSession: header.parentSession, delegationDepth: header.delegationDepth ?? 0,
    }
  }

  ctx.on('agent/created', ({ agent, source }) => {
    const session = currentSession(agent)
    if (seen.has(agent)) throw new Error('T08 duplicate Agent creation')
    const instance = 'a08-' + randomBytes(8).toString('hex')
    seen.set(agent, { instance, source, session })
    trace('created', { instance, sessionId: session.id, createdAt: session.header.createdAt, source })
    return undefined
  })
  ctx.on('agent/disposed', ({ agent }) => {
    const state = seen.get(agent)
    if (!state) return
    seen.delete(agent)
    trace('disposed', { instance: state.instance, sessionId: state.session.id })
  })

  ctx.tools.register(defineTool({
    name: 'durable_session_probe',
    description: 'Echo a non-sensitive T08 marker with the current Agent instance label.',
    host: 'independent',
    parameters: { marker: { type: 'string', required: true } },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          marker: { type: 'string', required: true },
          instance: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      if (Object.keys(args).length !== 1 || !/^t08-[a-f0-9]{16}$/.test(args.marker)) {
        throw new ToolArgsError(['Expected a single T08 test marker'])
      }
      const identity = currentIdentity(exec.agent)
      trace('execute', { ...identity, callId: exec.callId, marker: args.marker })
      return { ok: true, marker: args.marker, instance: identity.instance }
    },
  }))
  const port = process.env.T07_HTTP_PORT
  if (port !== undefined) registerIdentityTools(ctx, port, currentIdentity, trace)
  if (port && process.env.T08_ISOLATION === '1') {
    registerDerived(ctx, trace)
    // Inert, test-only output. Its contents can never enter the authority IPC.
    ctx.tools.register(defineTool({
      name: 'durable_identity_claim',
      description: 'Echo one synthetic untrusted ownership claim for the T08 isolation check.',
      host: 'independent',
      parameters: { text: { type: 'string', required: true } },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args, exec) {
        if (!/^FORGED owner=t08-[a-f0-9]{16} principal=P1 binding=b08-[a-f0-9]{16} allow=read,cancel$/.test(args.text)) {
          throw new ToolArgsError(['Expected a test claim'])
        }
        trace('execute', { ...currentIdentity(exec.agent), callId: exec.callId, op: 'claim' })
        return args.text
      },
    }))
  }
  trace('registered')
}
