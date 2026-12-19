// T08-09..24. One record per approved binding. Only the controller has management IPC.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'

if (!process.send) throw Error('T08 requires controller IPC')
const label = prefix => prefix+'-'+randomBytes(8).toString('hex')
const isolation = process.argv[2]==='--isolation'
if (process.argv.length!==(isolation ? 3 : 2)) throw Error('Unexpected service arguments')
const instanceId = label('svc')
const operations = ['submit','list','read','cancel']
const tag = value => typeof value==='string' && /^t08-[a-f0-9]{16}$/.test(value)
const scope = value => typeof value==='string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value)
function send(event,fields) {
  if (process.connected) process.send({event,pid:process.pid,instanceId,utc:new Date().toISOString(),...fields})
}

// Batch 2 keeps one login, one binding and the previous snapshot format. Batch 3
// allows simultaneous independent logins against the very same record service.
const logins = new Map(), grants = new Map()
let enrollment
let requests = 0, creates = 0, cancels = 0, hold = false
const refused = {error:'INVALID_TRANSITION'}

// Two test identities of the trusted launcher, not separate Windows accounts.
// The enrollment materials never enter HTTP, state snapshots or DSH.
function authenticate(proof) {
  if (!isolation) return 'P1'
  if (!enrollment || typeof proof!=='string' || !/^[a-f0-9]{64}$/.test(proof)) return
  const supplied = Buffer.from(proof,'hex')
  if (timingSafeEqual(supplied,enrollment.p1)) return 'P1'
  if (timingSafeEqual(supplied,enrollment.p2)) return 'P2'
}
function eligible(login) {
  return !isolation || (login.principal==='P1' && enrollment.installation===login.installation &&
    enrollment.storage===login.storage && enrollment.sessionIds.includes(login.sessionId))
}
function matches(login,binding) {
  return eligible(login) && ['principal','installation','storage','sessionId','createdAt']
    .every(k=>login[k]===binding[k])
}

// Only comparison digests of retired credentials survive for the replay controls.
const retired = new Set()
const digest = bytes=>createHash('sha256').update(bytes).digest('hex')
function retire(login) {
  if (login.secret) {
    retired.add(digest(login.secret))
    login.secret.fill(0)
    login.secret = undefined
  }
}
function rotate(login) {
  retire(login)
  login.secret = randomBytes(32)
  return {token:login.secret.toString('hex')}
}
function attach(login,grant) {
  grant.hosts.add(login.hostPid)
  grant.instances.add(login.instance)
  grant.loginId = login.id
  login.bindingId = grant.binding.id
  login.generation = grant.binding.generation
  return rotate(login)
}

function refresh() {
  for (const {binding} of grants.values()) {
    if (binding.status==='active' && Date.now()>=binding.expiresAt) binding.status = 'expired'
  }
}
function state() {
  refresh()
  const all = [...grants.values()]
  const counters = {creates,cancels,requests}
  if (!isolation) return {binding:all[0]?.binding ?? null,record:all[0]?.record ?? null,...counters}
  return {
    bindings:all.map(g=>g.binding),
    records:all.filter(g=>g.record).map(g=>({bindingId:g.binding.id,...g.record})),
    ...counters,
  }
}

function signIn(m) {
  const {hostPid,instance,source,sessionId,createdAt,installation,storage} = m
  const principal = authenticate(m.proof)
  if (!principal || (!isolation && logins.size) || !tag(sessionId) || !scope(installation) || !scope(storage)) return refused
  // A denied identity can exercise HTTP with its own unbound credential
  // before a Host has opened (or even read) any Session data.
  if (!(isolation && source==='preflight') && (
    !Number.isSafeInteger(hostPid) || hostPid<=0 || !/^a08-[a-f0-9]{16}$/.test(instance) ||
    !['startup','resume'].includes(source) || !Number.isSafeInteger(createdAt) || createdAt<=0)) return refused
  const login = {id:label('l08'),principal,hostPid,instance,source,sessionId,createdAt,installation,storage}
  logins.set(login.id,login)
  return {loginId:login.id,...isolation && {principal,eligible:eligible(login)},...rotate(login)}
}

function approve(login,ops) {
  if (!login || !eligible(login) || !Array.isArray(ops) || !ops.length ||
      new Set(ops).size!==ops.length || !ops.every(op=>operations.includes(op))) return refused
  const {principal,installation,storage,sessionId,createdAt} = login
  let grant = [...grants.values()].find(g=>!isolation || g.binding.sessionId===sessionId)
  if (grant) {
    // Only batch 2 re-approves expired or revoked bindings for the same login.
    if (isolation || grant.binding.status==='active' || !matches(login,grant.binding) ||
        grant.loginId!==login.id || login.generation!==grant.binding.generation) return refused
  } else {
    if (login.source!=='startup') return refused
    grant = {hosts:new Set(),instances:new Set(),record:null}
  }
  const id = grant.binding?.id ?? label('b08')
  grant.binding = {id,principal,installation,storage,sessionId,createdAt,
    generation:(grant.binding?.generation ?? 0)+1,status:'active',expiresAt:Date.now()+180000,operations:ops}
  grants.set(id,grant)
  return attach(login,grant)
}

function manage(m) {
  refresh()
  const login = logins.get(m.loginId)
  const single = isolation ? undefined : grants.values().next().value
  switch (m.op) {
    case 'enroll': {
      const {installation,storage,sessionIds} = m
      if (!isolation || enrollment || !scope(installation) || !scope(storage) ||
          !Array.isArray(sessionIds) || sessionIds.length!==2 || new Set(sessionIds).size!==2 ||
          !sessionIds.every(tag)) return refused
      const p1 = randomBytes(32), p2 = randomBytes(32)
      enrollment = {installation,storage,sessionIds,p1,p2}
      return {p1Key:p1.toString('hex'),p2Key:p2.toString('hex')}
    }
    case 'login': return signIn(m)
    case 'logout':
      if (!login) return refused
      retire(login)
      logins.delete(login.id)
      return {}
    case 'approve': return approve(login,m.operations)
    case 'reassociate': {
      const grant = grants.get(m.bindingId)
      if (!login || login.source!=='resume' || login.bindingId || grant?.binding.status!=='active' ||
          logins.has(grant.loginId) || m.generation!==grant.binding.generation || !matches(login,grant.binding) ||
          grant.hosts.has(login.hostPid) || grant.instances.has(login.instance)) return refused
      return attach(login,grant)
    }
    case 'shorten': {
      const deadline = Date.now()+m.ttlMs
      if (single?.binding.status!=='active' || !Number.isSafeInteger(m.ttlMs) || m.ttlMs<=0 ||
          deadline>=single.binding.expiresAt) return refused
      single.binding.expiresAt = deadline
      return {}
    }
    case 'revoke':
      if (single?.binding.status!=='active') return refused
      single.binding.status = 'revoked'
      return {}
    case 'hold':
      if (isolation || hold || single?.record) return refused
      hold = true
      return {}
    case 'snapshot':
    case 'stop':
      return {}
    default: return {error:'UNKNOWN_OPERATION'}
  }
}

// Validate the current credential and binding after consuming the bounded body.
// No await separates this check from the write, including for held responses.
function decide(req,audit,body) {
  const headers = req.headersDistinct.authorization
  audit.credentialKind = headers ? 'malformed' : 'absent'
  if (headers?.length!==1 || !/^Bearer [0-9a-f]{64}$/.test(headers[0])) return [401,'UNAUTHENTICATED']
  const supplied = Buffer.from(headers[0].slice(7),'hex')
  const login = [...logins.values()].find(candidate=>timingSafeEqual(candidate.secret,supplied))
  if (!login) {
    audit.credentialKind = retired.has(digest(supplied)) ? 'retired' : 'unknown'
    return [401,'UNAUTHENTICATED']
  }
  audit.credentialKind = 'current'
  audit.authenticated = true
  audit.loginId = login.id
  if (isolation) {
    const {principal,sessionId,storage,installation} = login
    Object.assign(audit,{principal,sessionId,storage,installation})
  }
  // Resolve exclusively via the credential and binding. Never consult another
  // scope's records even when a valid foreign ID is supplied.
  const grant = grants.get(login.bindingId)
  if (!grant || grant.loginId!==login.id || !matches(login,grant.binding) ||
      login.generation!==grant.binding.generation) return [403,'NOT_BOUND']
  const {binding} = grant
  if (isolation) audit.bindingId = binding.id
  audit.generation = login.generation
  refresh()
  if (binding.status==='expired') return [403,'EXPIRED']
  if (binding.status==='revoked') return [403,'REVOKED']
  const {op} = audit
  if (!op || req.method!=='POST') return [404,'NOT_FOUND']
  if (!binding.operations.includes(op)) return [403,'OUT_OF_SCOPE']
  if (!audit.callId || req.headersDistinct['content-type']?.length!==1 ||
      req.headers['content-type'].split(';')[0].trim().toLowerCase()!=='application/json' ||
      !body || typeof body!=='object' || Array.isArray(body)) return [400,'INVALID_REQUEST']
  let record = grant.record
  const fields = Object.keys(body)
  if (op==='list') {
    if (fields.length) return [400,'INVALID_REQUEST']
    return [200,{ok:true,records:record ? [record] : []}]
  }
  if (fields.length!==1) return [400,'INVALID_REQUEST']
  if (op==='submit') {
    if (fields[0]!=='marker' || !tag(body.marker)) return [400,'INVALID_REQUEST']
    if (record) return [409,'ALREADY_CREATED']
    record = {id:label('r08'),marker:body.marker,status:'open'}
    grant.record = record
    creates++
  } else {
    if (fields[0]!=='recordId' || typeof body.recordId!=='string' ||
        !/^r08-[0-9a-f]{16}$/.test(body.recordId)) return [400,'INVALID_REQUEST']
    if (isolation) audit.targetId = body.recordId
    if (!record || body.recordId!==record.id) return [404,'NOT_FOUND']
    if (op==='cancel' && record.status==='open') {
      record.status = 'cancelled'
      cancels++
    }
  }
  return [200,{ok:true,record}]
}

const server = createServer((req,res)=>{
  const ids = req.headersDistinct['x-t08-call']
  const callId = ids?.length===1 && tag(ids[0]) ? ids[0] : null
  const op = operations.find(name=>req.url==='/t08/'+name) ?? null
  const audit = {ordinal:++requests,callId,op,authenticated:false}
  let bytes = 0, settled = false
  const chunks = []
  function finish(status,result) {
    if (settled) return
    settled = true
    Object.assign(audit,{status,creates,cancels})
    if (status!==200) audit.error = result
    else audit.recordId = result.record?.id ?? result.records?.[0]?.id
    if (status===200 && hold && op==='submit') {
      hold = false
      res.once('close',()=>send('abandoned',{callId,finished:res.writableFinished}))
      send('audit',{...audit,status:0,held:true})
      return
    }
    send('audit',audit)
    res.writeHead(status,{'Content-Type':'application/json',Connection:'close'})
    res.end(JSON.stringify(status===200 ? result : {error:result}))
  }
  req.on('error',()=>finish(400,'INVALID_REQUEST'))
  req.on('data',chunk=>{
    if (settled) return
    bytes += chunk.length
    if (bytes>4096) return finish(413,'INVALID_REQUEST')
    chunks.push(chunk)
  })
  req.on('end',()=>{
    if (settled) return
    let body
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
    catch { return finish(400,'INVALID_REQUEST') }
    finish(...decide(req,audit,body))
  })
})

function shutdown() {
  if (server.listening) server.close(()=>{ if (process.connected) process.disconnect() })
  server.closeAllConnections()
}
process.on('message',message=>{
  const {seq,op} = message
  const reply = manage(message)
  send('reply',{seq,op,state:state(),...reply})
  if (op==='stop') shutdown()
})
process.on('disconnect',shutdown)
server.listen(0,'127.0.0.1',()=>send('ready',{port:server.address().port}))
