// Test-only issuer control channel. No administrative HTTP endpoint or model-provided identity.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

export async function waitFor(read,label) {
  const deadline = performance.now()+8000
  for (;;) {
    const value = read()
    if (value) return value
    if (performance.now()>=deadline) throw Error('Timed out waiting for '+label)
    await sleep(25)
  }
}

// Pin paths and Windows file identities outside the model, profile and Session log.
// These are continuity checks within the controller's lifetime, not credentials.
function pin(path,fixed=false) {
  const identity = ()=>{
    const stat = lstatSync(path,{bigint:true})
    assert.ok(!stat.isSymbolicLink() && stat.ino!==0n)
    return [realpathSync(path),stat.dev,stat.ino,stat.birthtimeNs,
      fixed ? createHash('sha256').update(readFileSync(path)).digest('hex') : null]
  }
  const original = identity()
  return ()=>{
    const actual = identity()
    if (!actual.every((v,i)=>v===original[i])) throw Error('Registered storage or installation changed')
  }
}

export function registration(store,key) {
  const checks = [store.home,store.profileDir,store.installed,join(store.home,'sessions')].map(path=>pin(path))
  for (const file of ['package.json','cordis.patch.yml','dist/index.js','dist/identity.js','dist/derived.js','dist/approval.js']) {
    checks.push(pin(join(store.installed,file),true))
  }
  const installation = key(), storage = key()
  return {
    installation,storage,check(){ for (const check of checks) check() },
    watch(file){ checks.push(pin(file)) },
  }
}

// The only recipient of a token is the direct SDK child requesting it for one
// already scheduled call. The controller never serializes the secret into evidence.
export function credential(child,h,t,m) {
  assert.ok(h.verifiedOwner && t?.op && t.host===h.label && !t.local && !t.delivered)
  const subject = h.subjects?.get(t.sessionId)
  const identity = h.subjects ? subject?.identity : h.identity
  assert.ok(identity)
  assert.deepEqual(m,{event:'credential',pid:child.pid,...identity,callId:t.callId,op:t.op})
  assert.equal(m.sessionId,t.sessionId)
  assert.equal(m.source,h.resumed.has(t.sessionId) ? 'resume' : 'startup')
  const registration = subject?.registration ?? h.registration
  registration.check()
  t.instance = m.instance
  t.delivered = true
  // Resolve the secret for the verified live instance, never from tool input.
  if (h.subjects) assert.ok(subject.token && t.token===undefined)
  child.send({event:'credential',callId:t.callId,token:subject ? subject.token : t.token})
  delete t.token
}

export async function withService(label,{env,cwd,log,timeline,protect,remember},exercise) {
  const child = fork(join(import.meta.dirname,'identity-service.mjs'),label==='isolation' ? ['--isolation'] : [],{
    cwd,env,windowsHide:true,silent:true,execArgv:[],
  })
  const closed = once(child,'close')
  let pending,seq=0,ready,problem
  const audits = [],abandoned = []
  const fail = error=>{
    problem ??= error
    remember(error)
    pending?.reject(error)
  }
  for (const stream of [child.stdout,child.stderr]) {
    stream.on('data',()=>fail(Error('Unexpected authority output')))
  }
  child.on('message',m=>{
    try {
      assert.equal(m.pid,child.pid)
      assert.ok(Number.isFinite(Date.parse(m.utc)))
      if (!ready) {
        assert.equal(m.event,'ready')
        assert.match(m.instanceId,/^svc-[a-f0-9]{16}$/)
        assert.ok(Number.isInteger(m.port) && m.port>0 && m.port<65536)
        return
      }
      assert.equal(m.instanceId,ready.instanceId)
      if (m.event==='reply') {
        for (const secret of [m.token,m.p1Key,m.p2Key]) if (secret) protect(secret)
        assert.ok(pending && pending.seq===m.seq && pending.op===m.op)
        pending.resolve(m)
      } else if (m.event==='audit') {
        assert.equal(m.ordinal,audits.length+1)
        audits.push(m)
        log('http-audit',{label,...m})
      } else if (m.event==='abandoned') {
        abandoned.push(m)
        log('http-close',{label,...m})
      } else throw Error('Unexpected service IPC')
    } catch (e) { fail(e) }
  })
  async function manage(op,fields={},expectedError) {
    if (problem && op!=='stop') throw problem
    assert.ok(!pending && child.connected && child.exitCode===null)
    pending = {...Promise.withResolvers(),seq:++seq,op}
    const timer = setTimeout(()=>pending.reject(Error('Missing authority reply '+op)),8000)
    try {
      child.send({seq,op,...fields})
      const reply = await pending.promise
      const {token,p1Key,p2Key,...safe} = reply
      log('binding-audit',{label,...safe})
      assert.equal(reply.error,expectedError,op+' control decision')
      if (expectedError) assert.ok(!token && !p1Key && !p2Key)
      assert.equal(reply.state.requests,audits.length)
      return reply
    } finally {
      clearTimeout(timer)
      pending = undefined
    }
  }
  try {
    const [first] = await once(child,'message',{signal:AbortSignal.timeout(10000)})
    ready = first
    if (problem) throw problem
    timeline('service-ready',{label,pid:child.pid,instanceId:ready.instanceId,port:ready.port})
    return await exercise({label,port:ready.port,pid:child.pid,instanceId:ready.instanceId,manage,audits,abandoned})
  } finally {
    try {
      if (ready && child.connected && !problem) await manage('stop')
    } finally {
      if (child.connected && (!ready || problem)) child.disconnect()
      const [code,signal] = await closed
      timeline('service-exit',{label,pid:child.pid,code,signal})
      assert.deepEqual([code,signal],[0,null])
    }
    if (problem) throw problem
  }
}
