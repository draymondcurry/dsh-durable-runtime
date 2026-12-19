// The parent controls faults over IPC only. Without an arm message this is the T07-03..05 echo.
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

const token = process.env.T07_HTTP_TOKEN
if (!process.send || !token || !/^[a-f0-9]{64}$/.test(token)) throw Error('Missing T07 fixture configuration')

// PID alone can be reused. Identify this service instance across Host exits.
const instanceId = 'svc-' + randomBytes(8).toString('hex')
const startedAt = new Date().toISOString()
function notify(event, fields) {
  if (process.connected) process.send({ event, pid: process.pid, instanceId, startedAt, utc: new Date().toISOString(), ...fields })
}

const modes = new Set(['echo','guard','unauthorized','delay','unavailable','bad-json',
  'wrong-marker','missing-receipt','disconnect','oversize','redirect'])
const privateBody = 'T07_PRIVATE_BODY'
const redirectPath = '/t07/redirect-target'
let armed, expectedToken = token, requests = 0, redirectHits = 0
const server = createServer((req, res) => {
  const start = performance.now()
  const plan = armed
  const credentialPresent = req.headersDistinct.authorization?.length === 1 &&
    /^Bearer [a-f0-9]{64}$/.test(req.headers.authorization)
  const authenticated = credentialPresent && req.headers.authorization === 'Bearer ' + expectedToken
  if (req.url === redirectPath) redirectHits++
  const audit = {
    ordinal: ++requests,
    method: req.method === 'POST' ? 'POST' : 'other',
    path: req.url === '/t07/echo' || req.url === redirectPath ? req.url : 'other',
    authenticated,
  }
  let timer, bytes = 0
  // A closed, incomplete exchange must never count as a successful response.
  res.once('close', () => {
    clearTimeout(timer)
    if (plan) Object.assign(audit,plan,{credentialPresent,bytes,finished:res.writableFinished,
      headersSent:res.headersSent,elapsedMs:Math.round(performance.now()-start)})
    notify('audit', { ...audit, status: res.writableFinished ? res.statusCode : 0 })
  })
  function send(status, body) {
    bytes = Buffer.byteLength(body)
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(body)
  }
  res.setHeader('Connection', 'close')
  req.on('error', () => res.destroy())
  if (!authenticated) return res.writeHead(401).end()
  if (audit.method !== 'POST' || audit.path !== '/t07/echo') return res.writeHead(404).end()
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return res.writeHead(415).end()
  }

  const chunks = []
  let requestBytes = 0
  req.on('data', chunk => {
    if (res.writableEnded) return
    requestBytes += chunk.length
    if (requestBytes > 4096) return res.writeHead(413).end()
    chunks.push(chunk)
  })
  req.on('end', () => {
    if (res.writableEnded) return
    let body
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return res.writeHead(400).end()
    }
    if (typeof body?.marker !== 'string' || !/^t07-[a-f0-9]{16}$/.test(body.marker) || Object.keys(body).length !== 1) {
      return res.writeHead(400).end()
    }
    audit.marker = body.marker
    const receipt = () => 'r07-' + randomBytes(8).toString('hex')
    function echo() {
      audit.receipt = receipt()
      send(200,JSON.stringify({ ok:true, marker:audit.marker, receipt:audit.receipt }))
    }
    switch (plan?.mode) {
      case undefined:
      case 'echo': return echo()
      case 'delay':
        timer = setTimeout(echo,6000)
        return
      case 'unavailable': return send(503,JSON.stringify({ detail:privateBody }))
      case 'bad-json': return send(200,'{"detail":"' + privateBody)
      case 'wrong-marker':
        audit.responseMarker = audit.marker.slice(0,-1) + (audit.marker.endsWith('0') ? '1' : '0')
        return send(200,JSON.stringify({ ok:true, marker:audit.responseMarker, receipt:receipt() }))
      case 'missing-receipt':
        audit.hasReceipt = false
        return send(200,JSON.stringify({ ok:true, marker:audit.marker }))
      case 'disconnect': {
        // Commit headers and part of the body, then close this response without end().
        const partial = '{"detail":"' + privateBody
        bytes = Buffer.byteLength(partial)
        res.writeHead(200,{ 'Content-Type':'application/json', 'Content-Length':bytes+2 })
        res.write(partial)
        timer = setTimeout(()=>res.destroy(),100)
        return
      }
      case 'oversize': {
        const oversized = JSON.stringify({ detail:privateBody }).padEnd(4097)
        bytes = Buffer.byteLength(oversized)
        res.writeHead(200,{ 'Content-Type':'application/json', 'Transfer-Encoding':'chunked' })
        res.write(oversized.slice(0,4096))
        return res.end(oversized.slice(4096))
      }
      case 'redirect':
        return res.writeHead(307,{ Location:redirectPath }).end()
      default:
        // A guard case must have zero HTTP requests. An unexpected hit fails closed.
        return res.writeHead(400).end()
    }
  })
})

process.on('message', message => {
  if (message?.event === 'snapshot' && server.listening) {
    const { checkpoint } = message
    if (typeof checkpoint !== 'string' || !/^[a-zA-Z0-9_.-]{1,64}$/.test(checkpoint)) {
      throw Error('Invalid T07 checkpoint label')
    }
    notify('snapshot',{ checkpoint, requests, port: server.address().port, listening: server.listening })
    return
  }
  if (message?.event === 'arm' && server.listening) {
    const { caseId, mode } = message
    if (!modes.has(mode) || typeof caseId !== 'string' || !/^[a-zA-Z0-9_.-]{1,64}$/.test(caseId)) {
      throw Error('Invalid T07 service plan')
    }
    armed = { caseId, mode }
    // Rotate the expected credential for T07-09. Use the same header verifier in every case.
    expectedToken = mode === 'unauthorized' ? randomBytes(32).toString('hex') : token
    notify('armed',{ ...armed, requests })
    return
  }
  if (message?.event !== 'stop' || !server.listening) return
  server.close(() => {
    notify('stopped', { requests, redirectHits })
    if (process.connected) process.disconnect()
  })
})
process.on('disconnect', () => {
  if (server.listening) server.close()
  server.closeAllConnections()
})
server.listen(0, '127.0.0.1', () => notify('ready', { port: server.address().port }))
