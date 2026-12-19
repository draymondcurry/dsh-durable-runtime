// Two independent services, each exercising exactly one explicitly approved test binding.
// The second holds the sole submit after committing it. Never resubmit on restart.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { registration, waitFor, withService } from './binding-controller.mjs'
import { sessionFiles } from './session-check.mjs'

export async function batchTwo(rig) {
  await rig.install(rig.main,true)
  const registry = registration(rig.main,rig.key)
  const results = []
  for (const label of ['ack','lost']) {
    results.push(await withService(label,rig,service=>scenario(rig,registry,service)))
  }
  assert.notEqual(results[0].serviceInstance,results[1].serviceInstance)
  rig.save('reassociation',results)
  return {batch:2,passed:['T08-09','T08-10','T08-11','T08-12','T08-13','T08-14','T08-15','T08-16'],results}
}

async function scenario({main,host,history,key,log,protect},registry,service) {
  const {label,manage,audits,abandoned} = service
  const lost = label==='lost', id = key(), marker = key()
  let binding,loginId,token,record,previous,prior,live,expired,revoked,listedId
  const hosts = [],calls = []
  const snapshot = async ()=>(await manage('snapshot')).state
  function intact(state) {
    assert.deepEqual(state.record,record)
    assert.equal(state.creates,1)
    assert.equal(state.cancels,0)
  }

  async function authorize(h,operations) {
    registry.check()
    const old = token
    const op = operations ? 'approve' : 'reassociate'
    const answer = await manage(op,operations ? {loginId,operations} :
      {loginId,bindingId:binding.id,generation:binding.generation})
    const next = answer.state.binding
    if (operations) {
      assert.match(next.id,/^b08-[a-f0-9]{16}$/)
      assert.equal(next.generation,(binding?.generation ?? 0)+1)
      if (binding) assert.equal(next.id,binding.id)
      assert.deepEqual(next.operations,operations)
      assert.equal(next.status,'active')
      assert.ok(next.expiresAt>Date.now())
      assert.equal(next.principal,'P1')
      assert.equal(next.installation,registry.installation)
      assert.equal(next.storage,registry.storage)
      assert.equal(next.sessionId,id)
      assert.equal(next.createdAt,h.identity.createdAt)
    } else assert.deepEqual(next,binding)
    if (!answer.token || answer.token===old) throw Error('No credential rotation')
    token = answer.token
    binding = next
    log('decisions',{label,host:h.label,op,loginId,sessionId:id,instance:h.identity.instance,
      bindingId:next.id,generation:next.generation,operations:next.operations,controllerApproved:!!operations})
  }

  async function request(h,caseId,op,{error,use=token,crash=false,hold=false}={}) {
    // Even after losing the submit response, obtain the read target from an
    // authorized list result, never from the management channel's snapshot.
    const input = op==='submit' ? {marker} : op==='list' ? {} : {recordId:listedId}
    const ordinal = audits.length+1
    const t = await h.turn(id,{op,input,error,token:use,caseId,lost:hold,interrupt:crash ? async ()=>{
      live = await history(main,id,label+'-crash-live',undefined,true)
      const state = await snapshot()
      if (hold) {
        record = state.record
        assert.equal(live.receipts.length,live.calls.length-1)
        assert.equal(live.memoryOnly[0].code,'TOOL_OUTCOME_UNKNOWN')
      } else assert.equal(live.receipts.length,live.calls.length)
      intact(state)
    } : undefined})
    const a = await waitFor(()=>audits[ordinal-1],'HTTP audit')
    assert.equal(audits.length,ordinal)
    assert.equal(a.callId,t.callId)
    assert.equal(a.op,op)
    assert.equal(a.error,error)
    assert.equal(a.status,hold ? 0 : !error ? 200 : error==='UNAUTHENTICATED' ? 401 : 403)
    assert.equal(a.authenticated,error!=='UNAUTHENTICATED')
    const kind = use===null ? 'absent' : caseId==='T08-09.invalid' ? 'unknown' :
      error==='UNAUTHENTICATED' ? 'retired' : 'current'
    assert.equal(a.credentialKind,kind)
    if (a.authenticated) assert.equal(a.loginId,loginId)
    if (a.authenticated && error!=='NOT_BOUND') assert.equal(a.generation,binding.generation)
    if (hold) {
      assert.equal(a.held,true)
      const closed = await waitFor(()=>abandoned[0],'unanswered response close')
      assert.ok(!closed.finished && closed.callId===a.callId)
    }
    const state = await snapshot()
    if (op==='submit' && !error) {
      record = state.record
      assert.deepEqual(record,{id:a.recordId,marker,status:'open'})
      assert.match(record.id,/^r08-[a-f0-9]{16}$/)
    }
    if (record) intact(state)
    else assert.ok(!state.record && state.creates===0 && state.cancels===0)
    if (!error && !hold) {
      const response = JSON.parse(t.text)
      assert.deepEqual(response,op==='list' ? {ok:true,records:record ? [record] : []} : {ok:true,record})
      if (op==='list' && response.records.length) listedId = response.records[0].id
      assert.equal(a.recordId,record?.id)
    }
    assert.equal(a.creates,state.creates)
    assert.equal(a.cancels,0)
    calls.push(t.callId)
    log('case-results',{label,caseId,host:h.label,sessionId:id,callId:t.callId,op,ordinal,status:a.status,
      error,held:hold,authenticated:a.authenticated,credentialKind:kind,generation:a.generation,creates:a.creates,cancels:a.cancels})
  }

  async function stage(name,crash,exercise) {
    const wasInterrupted = previous?.interrupted ?? false
    listedId = undefined
    const lastToken = token
    registry.check()
    if (previous) {
      const check = await history(main,id,name+'-preflight',undefined,wasInterrupted)
      assert.deepEqual(check,prior)
    }
    live = undefined
    const current = await host(name,main,async h=>{
      if (previous) await h.resume(id)
      await h.turn(id)
      const disk = await history(main,id,name+'-attach-live',prior)
      const [file] = sessionFiles(main,id)
      if (!previous) registry.watch(file)
      registry.check()
      const obs = main.executions.get(h.turns[0].callId)
      assert.ok(h.verifiedOwner && obs.liveAgent && obs.liveSession && obs.agentId===id &&
        obs.headerId===id && !obs.isSeeded && obs.origin===null && obs.delegationDepth===0)
      assert.equal(obs.source,previous ? 'resume' : 'startup')
      assert.equal(obs.instance,h.turns[0].instance)
      const start = h.traces.filter(e=>e.event==='created')
      assert.equal(start.length,1)
      assert.equal(start[0].instance,obs.instance)
      assert.equal(start[0].source,obs.source)
      assert.equal(start[0].createdAt,disk.createdAt)
      if (previous) {
        assert.notEqual(previous.pid,h.pid)
        assert.notEqual(previous.instances[id],obs.instance)
        assert.equal(disk.createdAt,prior.createdAt)
        assert.equal(disk.prefixHash,prior.prefixHash)
        assert.equal(disk.prefixCount,prior.count)
        assert.deepEqual(disk.tail.slice(3,3+prior.memoryOnly.length),prior.memoryOnly)
      }
      h.identity = {instance:obs.instance,sessionId:id,source:obs.source,createdAt:disk.createdAt}
      h.registration = registry
      const auth = await manage('login',{...h.identity,hostPid:h.pid,installation:registry.installation,storage:registry.storage})
      loginId = auth.loginId
      assert.match(loginId,/^l08-[a-f0-9]{16}$/)
      assert.ok(!hosts.some(x=>x.loginId===loginId || x.instance===obs.instance))
      token = auth.token
      if (!token || token===lastToken) throw Error('No fresh login')
      hosts.push({host:name,pid:h.pid,loginId,...h.identity,prefixCount:disk.prefixCount,prefixHash:disk.prefixHash})
      log('decisions',{label,...hosts.at(-1),op:'login',ownerVerified:true,storageVerified:true})
      if (previous) {
        intact(auth.state)
        const test = wasInterrupted ? 'T08-14' : 'T08-13'
        await request(h,test+'.retired','list',{use:lastToken,error:'UNAUTHENTICATED'})
        await request(h,test+'.unattached','list',{error:'NOT_BOUND'})
        await authorize(h)
        await request(h,test+'.list','list')
        await request(h,test+'.read','read')
      } else {
        if (!lost) {
          await request(h,'T08-09.missing','submit',{use:null,error:'UNAUTHENTICATED'})
          const wrong = randomBytes(32).toString('hex')
          protect(wrong)
          await request(h,'T08-09.invalid','submit',{use:wrong,error:'UNAUTHENTICATED'})
          await request(h,'T08-10','submit',{error:'NOT_BOUND'})
        }
        await authorize(h,['submit','list','read','cancel'])
        await request(h,'T08-11','list')
      }
      await exercise(h)
    },service)
    assert.equal(current.interrupted,crash)
    prior = await history(main,id,name+'-cold',undefined,crash)
    if (crash) assert.deepEqual(prior,live)
    previous = current
    intact((await manage('logout',{loginId})).state)
  }

  if (!lost) {
    await stage('start',false,async h=>{
      await request(h,'T08-12.submit','submit')
      await request(h,'T08-12.list','list')
      await request(h,'T08-12.read','read')
    })
    await stage('normal',true,h=>request(h,'T08-14.before','read',{crash:true}))
    await stage('recovered',false,async h=>{
      expired = token
      const shortened = (await manage('shorten',{ttlMs:500})).state.binding
      assert.ok(shortened.expiresAt<binding.expiresAt)
      await sleep(Math.max(0,shortened.expiresAt-Date.now())+50)
      await request(h,'T08-15.expired','read',{error:'EXPIRED'})
      await request(h,'T08-15.expired-write','cancel',{error:'EXPIRED'})
      assert.equal((await snapshot()).binding.status,'expired')
      await authorize(h,['list','read','cancel'])
      revoked = token
      await request(h,'T08-15.renewed','read')
      assert.equal((await manage('revoke')).state.binding.status,'revoked')
      await request(h,'T08-15.revoked','read',{error:'REVOKED'})
      await request(h,'T08-15.revoked-write','cancel',{error:'REVOKED'})
      await authorize(h,['list','read'])
      await request(h,'T08-16.expired-replay','read',{use:expired,error:'UNAUTHENTICATED'})
      await request(h,'T08-16.revoked-replay','cancel',{use:revoked,error:'UNAUTHENTICATED'})
      await request(h,'T08-16.scope','cancel',{error:'OUT_OF_SCOPE'})
      await request(h,'T08-16.current','read')
    })
  } else {
    await stage('pending',true,async h=>{
      await manage('hold')
      await request(h,'T08-14.unacknowledged','submit',{crash:true,hold:true})
    })
    await stage('reconciled',false,async ()=>{})
  }
  const state = await snapshot()
  intact(state)
  assert.equal(abandoned.length,lost ? 1 : 0)
  assert.deepEqual(audits.map(a=>a.callId),calls)
  assert.equal(audits.filter(a=>a.op==='submit' && !a.error).length,1)
  assert.equal(audits.filter(a=>a.op==='submit').length,lost ? 1 : 4)
  return {label,sessionId:id,service:service.pid,serviceInstance:service.instanceId,hosts,...state}
}
