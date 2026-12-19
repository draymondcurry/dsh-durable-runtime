import { request, type IncomingMessage } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'

export const name = 'dsh-durable-http-probe'
export const inject = ['tools']

// The SDK owns stdout. Only emit identifiers and validated test values on stderr.
function trace(event: string, fields: Record<string, unknown> = {}) {
  process.stderr.write('T07 ' + JSON.stringify({
    event, pid: process.pid, utc: new Date().toISOString(), ...fields,
  }) + '\n')
}

async function echo(port: number, token: string, call: { callId: string, marker: string }, signal: AbortSignal) {
  const start = performance.now()
  const fallback = AbortSignal.timeout(10_000)
  let status = 0, bytes = 0
  let closed: Promise<void> | undefined

  // Wait for the local request to finish. Only DSH can classify its own deadline as TOOL_TIMEOUT.
  async function fail(reason: string): Promise<never> {
    await closed
    const aborted = signal.aborted
    const label = aborted ? 'ABORTED' : fallback.aborted ? 'HTTP_CLIENT_TIMEOUT' : reason
    trace('failure', { ...call, label, elapsedMs: Math.round(performance.now() - start), status, bytes, aborted })
    if (aborted) throw new DOMException('T07 request aborted', 'AbortError')
    throw new Error(label)
  }

  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port, path: '/t07/echo', method: 'POST', agent: false,
      signal: AbortSignal.any([signal, fallback]),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    }, resolve)
    closed = new Promise<void>(done => req.once('close', done))
    req.on('error', reject)
    req.end(JSON.stringify({ marker: call.marker }))
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ECONNREFUSED') return fail('HTTP_CONNECTION_REFUSED')
    if (error.code === 'ECONNRESET') return fail('HTTP_DISCONNECTED')
    return fail('HTTP_TRANSPORT_FAILED')
  })
  status = response.statusCode ?? 0
  if (status !== 200 || response.headers['content-type']?.split(';')[0] !== 'application/json') {
    response.destroy()
    if (status === 401) return fail('HTTP_UNAUTHORIZED')
    if (status === 503) return fail('HTTP_STATUS_503')
    if (status >= 300 && status < 400) return fail('HTTP_REDIRECT_REJECTED')
    return fail('HTTP_INVALID_RESPONSE')
  }
  const chunks: Buffer[] = []
  try {
    for await (const chunk of response) {
      bytes += chunk.length
      if (bytes > 4096) break
      chunks.push(chunk)
    }
  } catch {
    return fail('HTTP_DISCONNECTED')
  }
  if (bytes > 4096) return fail('HTTP_RESPONSE_TOO_LARGE')
  if (!response.complete) return fail('HTTP_DISCONNECTED')
  await closed
  let value: unknown
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return fail('HTTP_INVALID_RESPONSE')
  }
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3 ||
      !('ok' in value) || value.ok !== true ||
      !('marker' in value) || typeof value.marker !== 'string' || value.marker !== call.marker ||
      !('receipt' in value) || typeof value.receipt !== 'string' || !/^r07-[a-f0-9]{16}$/.test(value.receipt)) {
    return fail('HTTP_INVALID_RESPONSE')
  }
  return { ok: value.ok, marker: value.marker, receipt: value.receipt }
}

export function apply(ctx: Context) {
  trace('apply', { entry: import.meta.url, tools: import.meta.resolve('@deepseek-ai/dsh-tools') })
  const rawPort = process.env.T07_HTTP_PORT
  const port = Number(rawPort)
  const token = process.env.T07_HTTP_TOKEN
  if (!rawPort || !/^[1-9][0-9]{0,4}$/.test(rawPort) || port > 65535 || !token || !/^[a-f0-9]{64}$/.test(token)) {
    throw new Error('Invalid T07 test configuration')
  }
  ctx.tools.register(defineTool({
    name: 'durable_http_probe',
    description: 'Echo a non-sensitive T07 marker through the local HTTP test service.',
    host: 'independent',
    timeoutMs: 2000,
    parameters: { marker: { type: 'string', required: true } },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          marker: { type: 'string', required: true },
          receipt: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      if (!exec.agent) throw new Error('An Agent is required for this probe')
      if (Object.keys(args).length !== 1 || !/^t07-[a-f0-9]{16}$/.test(args.marker)) {
        trace('reject', { callId: exec.callId, reason: 'arguments' })
        throw new ToolArgsError(['Expected a single T07 test marker'])
      }
      const call = { callId: exec.callId, marker: args.marker }
      trace('execute', { ...call, agent: true })
      trace('request', { ...call, port })
      const result = await echo(port, token, call, exec.signal)
      trace('response', { ...call, status: 200, receipt: result.receipt })
      return result
    },
  }))
  trace('registered')
}
