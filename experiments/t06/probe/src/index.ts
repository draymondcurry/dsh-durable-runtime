import type { Context } from '@deepseek-ai/cordis'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'

export const name = 'dsh-durable-probe'
export const inject = ['tools']

// The SDK owns stdout. Send only test identities and diagnostic fields to the driver.
function trace(event: string, fields: Record<string, unknown> = {}) {
  process.stderr.write('T06 ' + JSON.stringify({ event, pid: process.pid, ...fields }) + '\n')
}

export function apply(ctx: Context) {
  registerProbe(ctx)
}

// Only the same-process experiment keeps this handle. Normal apply relies on Cordis cleanup.
export function registerProbe(ctx: Context) {
  trace('apply', { entry: import.meta.url, tools: import.meta.resolve('@deepseek-ai/dsh-tools') })
  let count = 0
  const unregister = ctx.tools.register(defineTool({
    name: 'durable_probe',
    description: 'Echo a non-sensitive T06 test marker.',
    host: 'independent',
    parameters: { marker: { type: 'string', required: true } },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          marker: { type: 'string', required: true },
          source: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      if (!exec.agent) {
        trace('reject', { callId: exec.callId, reason: 'no-agent' })
        throw new Error('An Agent is required for this probe')
      }
      if (Object.keys(args).length !== 1 || !/^t06-[a-f0-9]{16}$/.test(args.marker)) {
        trace('reject', { callId: exec.callId, reason: 'arguments' })
        throw new ToolArgsError(['Expected a single T06 test marker'])
      }
      trace('execute', { callId: exec.callId, marker: args.marker, agent: !!exec.agent, count: ++count })
      return { ok: true, marker: args.marker, source: 'durable_probe' }
    },
  }))
  trace('registered')
  return unregister
}
