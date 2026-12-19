// T08-09..16. The model controls only the non-sensitive record parameters.
import { request, type IncomingMessage } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { registerApproval } from './approval.js'

type Operation = 'submit' | 'list' | 'read' | 'cancel'
type Identity = { instance: string, sessionId: string, createdAt: number, source: string,
  isSeeded: boolean, origin: string | null, delegationDepth: number, parentSession?: string }
type TestRecord = { id: string, marker: string, status: 'open' | 'cancelled' }
type Result = { ok: true, record: TestRecord } | { ok: true, records: TestRecord[] }
type Input = Record<string, string>
const markerPattern = /^t08-[0-9a-f]{16}$/
const idPattern = /^r08-[0-9a-f]{16}$/

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// IPC is inherited from the trusted launcher. Keep credentials local to one call.
function credential(identity: Identity, callId: string, op: Operation, signal: AbortSignal) {
  const { instance, sessionId, createdAt, source } = identity
  return new Promise<string | null>((resolve, reject) => {
    function cleanup() {
      signal.removeEventListener('abort', fail)
      process.off('disconnect', fail)
      process.off('message', receive)
    }
    function fail() {
      cleanup()
      reject(new Error('T08_CREDENTIAL_UNAVAILABLE'))
    }
    function receive(reply: unknown) {
      if (!object(reply) || reply.event !== 'credential' || reply.callId !== callId) return
      const { token } = reply
      if (token !== null && (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token))) return fail()
      cleanup()
      resolve(token)
    }
    if (signal.aborted || !process.connected || !process.send) return fail()
    process.once('disconnect', fail)
    process.on('message', receive)
    signal.addEventListener('abort', fail, { once: true })
    try {
      process.send({ event: 'credential', pid: process.pid, instance, sessionId, createdAt, source, callId, op },
        (error: Error | null) => { if (error) fail() })
    } catch { fail() }
  })
}

function validRecord(row: unknown): row is TestRecord {
  return object(row) && Object.keys(row).length === 3 &&
    typeof row.id === 'string' && idPattern.test(row.id) &&
    typeof row.marker === 'string' && markerPattern.test(row.marker) &&
    (row.status === 'open' || row.status === 'cancelled')
}

function validated(status: number, body: unknown, op: Operation, args: Input): Result {
  if (!object(body)) throw new Error('T08_INVALID_RESPONSE')
  if (status !== 200) {
    const tag = body.error
    if (Object.keys(body).length === 1 && typeof tag === 'string' && (
      (status === 401 && tag === 'UNAUTHENTICATED') ||
      (status === 403 && ['NOT_BOUND', 'EXPIRED', 'REVOKED', 'OUT_OF_SCOPE'].includes(tag)) ||
      (status === 404 && tag === 'NOT_FOUND')
    )) throw new Error('T08_' + tag)
    throw new Error('T08_INVALID_RESPONSE')
  }
  if (body.ok !== true || Object.keys(body).length !== 2) throw new Error('T08_INVALID_RESPONSE')
  if (op === 'list') {
    if (!Array.isArray(body.records) || body.records.length > 1 || !body.records.every(validRecord)) {
      throw new Error('T08_INVALID_RESPONSE')
    }
    return { ok: true, records: body.records }
  }
  const row = body.record
  if (!validRecord(row) || (op === 'submit' ? row.marker !== args.marker || row.status !== 'open' : row.id !== args.recordId) ||
      (op === 'cancel' && row.status !== 'cancelled')) throw new Error('T08_INVALID_RESPONSE')
  return { ok: true, record: row }
}

async function exchange(port: number, op: Operation, args: Input, callId: string, token: string | null, signal: AbortSignal) {
  let status: number, body: unknown
  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = request({
        hostname: '127.0.0.1', port, method: 'POST', path: '/t08/' + op, agent: false, signal,
        headers: { 'Content-Type': 'application/json', 'X-T08-Call': callId,
          ...(token === null ? {} : { Authorization: 'Bearer ' + token }) },
      }, resolve)
      req.on('error', reject)
      req.end(JSON.stringify(args))
    })
    const chunks: Buffer[] = []
    let bytes = 0
    for await (const chunk of response) {
      bytes += chunk.length
      if (bytes > 4096) throw new Error()
      chunks.push(chunk)
    }
    if (!response.complete || response.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error()
    status = response.statusCode ?? 0
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    // Never propagate raw HTTP errors or untrusted response text into tool history.
    throw new Error('T08_EXCHANGE_FAILED')
  }
  return validated(status, body, op, args)
}

export function registerIdentityTools(ctx: Context, rawPort: string,
  current: (agent?: Agent) => Identity, trace: (event: string, fields: Record<string, unknown>) => void) {
  const port = Number(rawPort)
  if (!/^[1-9][0-9]{0,4}$/.test(rawPort) || port > 65535 || !process.connected || !process.send) {
    throw new Error('T08_INVALID_CONFIGURATION')
  }
  // Only the earlier identity experiments explicitly select their original mode.
  const mode = process.env.T08_APPROVAL ?? 'ask'
  const approve = mode === 'identity-only' ? undefined : registerApproval(ctx, mode, current)
  for (const op of ['submit', 'list', 'read', 'cancel'] as const) {
    const field = op === 'submit' ? 'marker' : op === 'list' ? undefined : 'recordId'
    const parameters: Record<string, { type: 'string', required: true }> = {}
    if (field) parameters[field] = { type: 'string', required: true }
    ctx.tools.register(defineTool({
      name: 'durable_identity_' + op,
      description: 'T08 isolated test record operation: ' + op,
      host: 'independent',
      parameters,
      output: {
        schema: { type: 'json' },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args, exec) {
        const callId = exec.callId
        const identity = current(exec.agent)
        if (identity.isSeeded || identity.origin || identity.parentSession || identity.delegationDepth ||
            !['startup', 'resume'].includes(identity.source)) throw new Error('T08_DERIVED_DENIED')
        if (Object.keys(args).length !== (field ? 1 : 0) ||
            (field && !(field === 'marker' ? markerPattern : idPattern).test(args[field]))) {
          trace('execute', { ...identity, callId, op, localReject: true, marker: args.marker })
          throw new ToolArgsError(['Expected only the T08 operation parameters'])
        }
        if (!markerPattern.test(callId)) throw new Error('T08_INVALID_CALL')
        trace('execute', { ...identity, callId, op, ...(op === 'submit' ? { marker: args.marker } : {}) })
        const recheck = await approve?.(exec, args)
        const signal = AbortSignal.any([exec.signal, AbortSignal.timeout(20_000)])
        const token = await credential(identity, callId, op, signal)
        const live = current(exec.agent)
        if (signal.aborted || live.instance !== identity.instance || live.sessionId !== identity.sessionId ||
            live.createdAt !== identity.createdAt || live.source !== identity.source) throw new Error('T08_INACTIVE_AGENT')
        recheck?.()
        return exchange(port, op, args, callId, token, signal)
      },
    }))
  }
}
