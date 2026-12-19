// T08-25..30. Isolated local records, real SDK reverse RPCs during open turns.
import assert from 'node:assert/strict'
import { registration, withService } from './binding-controller.mjs'
import { sessionFiles } from './session-check.mjs'

const allow = 'allowed-once'
const denials = {
  rejected: name=>'the user rejected tool "'+name+'"',
  cancelled: name=>'approval for tool "'+name+'" was cancelled',
  unavailable: name=>'tool "'+name+'" requires approval, but no approval channel is available',
}

export async function answerApproval(t,m,write,log) {
  const a = t.approval
  assert.ok(a?.reply && !a.requestId && a.events.length===1)
  assert.match(m.id,/^req_[a-f0-9]{32}$/)
  assert.deepEqual(m.params,{sessionId:t.sessionId,toolName:t.name,callId:t.callId,reason:a.reason})
  assert.equal(a.events[0].type,'approval/asked')
  assert.equal(a.events[0].data.callId,t.callId)
  a.requestId = m.id
  if (a.beforeReply) await a.beforeReply()
  if (a.previous) {
    // A late duplicate of a completed response arrives before the current rejection.
    assert.notEqual(m.id,a.previous)
    write({jsonrpc:'2.0',id:a.previous,result:{outcome:allow}})
  }
  log('approval-rpc',{caseId:t.caseId,callId:t.callId,requestId:m.id,reply:a.reply,previous:a.previous})
  const response = a.reply==='rpc-error' ? {error:{code:-32603,message:'test answer unavailable'}} :
    {result:a.reply==='malformed' ? {} : {outcome:a.reply}}
  write({jsonrpc:'2.0',id:m.id,...response})
}

export async function batchFour(rig) {
  await rig.install(rig.main,true)
  const registry = registration(rig.main,rig.key)
  const results = []
  for (const label of ['interactive','unattended','never','read-only','restricted']) {
    await withService(label,rig,service=>scenario(rig,registry,service,results))
  }
  assert.equal(results.length,14)
  const passed = [...new Set(results.map(r=>r.caseId.split('.')[0]))].sort()
  assert.deepEqual(passed,['T08-25','T08-26','T08-27','T08-28','T08-29','T08-30'])
  return {batch:4,passed,operations:results.length,blocked:results.filter(r=>r.blocked).length,
    rpc:results.filter(r=>r.reply).length,asks:results.filter(r=>r.outcome).length,
    http:results.filter(r=>r.status).map(r=>r.status),creates:results.reduce((n,r)=>n+r.created,0)}
}

async function scenario({main,key,history,log,host},registry,service,results) {
  const {label,manage,audits} = service
  const id = key(), marker = key()
  const snapshot = async ()=>(await manage('snapshot')).state
  const config = {channel:label!=='unattended',preset:label==='never' ? 't08-never' :
    label==='read-only' ? 'read-only' : 'workspace-write',restricted:label==='restricted'}
  await host(label,main,async h=>{
    const initial = await h.turn(id)
    const disk = await history(main,id,label+'-attach-live')
    registry.watch(sessionFiles(main,id)[0])
    registry.check()
    assert.ok(h.verifiedOwner && initial.instance===h.traces.find(e=>e.event==='created').instance)
    h.identity = {sessionId:id,instance:initial.instance,createdAt:disk.createdAt,source:'startup'}
    h.registration = registry
    const {loginId} = await manage('login',{...h.identity,hostPid:h.pid,
      installation:registry.installation,storage:registry.storage})
    const {token,state:{binding}} = await manage('approve',{loginId,operations:['submit','read','cancel']})
    assert.ok(token && binding.sessionId===id && binding.createdAt===disk.createdAt && binding.status==='active')
    assert.deepEqual(binding.operations,['submit','read','cancel'])
    const expectedPolicy = {preset:config.preset,mode:label==='read-only'?'read-only':'workspace-write',
      policy:label==='never'?'never':'ask'}
    assert.deepEqual(h.policy,expectedPolicy)
    log('policies',{label,sessionId:id,...h.policy,channel:config.channel,restricted:config.restricted})

    async function run(caseId,reply,{op='submit',input={marker},previous,revoke,deny,serviceError}={}) {
      const before = await snapshot()
      assert.deepEqual(before.binding,binding)
      assert.ok(before.binding.expiresAt>Date.now())
      const outcome = !config.channel || ['malformed','rpc-error'].includes(reply) ? 'unavailable' :
        label==='never' ? 'rejected' : reply
      const blocked = outcome!==allow || !!deny
      const reason = 'T08 local test record: '+op+' '+JSON.stringify(input)
      const approval = {outcome,reply,reason,events:[],previous}
      if (revoke) approval.beforeReply = async ()=>{
        assert.deepEqual(await snapshot(),before)
        const revoked = await manage('revoke')
        assert.equal(revoked.state.binding.status,'revoked')
      }
      const error = blocked ? deny ?? denials[outcome]('durable_identity_'+op) : serviceError
      if (outcome && outcome!==allow) approval.info = {name:'ApprovalError',code:'APPROVAL_'+outcome.toUpperCase()}
      const t = await h.turn(id,{op,input,caseId,approval,error,token,local:blocked ? 'policy' : undefined})
      assert.deepEqual(h.policy,expectedPolicy)
      assert.equal(!!approval.requestId,!!reply)
      const after = await snapshot()
      assert.deepEqual(after.binding,revoke ? {...before.binding,status:'revoked'} : before.binding)
      assert.equal(after.requests,before.requests+(blocked ? 0 : 1))
      assert.equal(after.cancels,0)
      assert.deepEqual(t.tcp,blocked ? [] : ['attempt','connected'])
      assert.equal(main.executions.has(t.callId),!blocked)
      const audit = blocked ? undefined : audits[before.requests]
      if (!blocked) {
        assert.equal(audit.callId,t.callId)
        assert.equal(audit.op,op)
        assert.equal(audit.status,serviceError ? 403 : 200)
        assert.equal(audit.error,serviceError)
        assert.equal(audit.loginId,loginId)
        assert.equal(audit.generation,binding.generation)
        assert.equal(audit.credentialKind,'current')
      }
      if (!error && op==='submit') {
        assert.equal(before.record,null)
        assert.equal(after.creates,1)
        assert.match(after.record.id,/^r08-[0-9a-f]{16}$/)
        assert.deepEqual(after.record,{id:audit.recordId,marker:input.marker,status:'open'})
      } else {
        assert.equal(after.creates,before.creates)
        assert.deepEqual(after.record,before.record)
      }
      if (!error) assert.deepEqual(JSON.parse(t.text),{ok:true,record:after.record})
      const row = {caseId,label,callId:t.callId,outcome,reply,blocked,requests:after.requests-before.requests,
        status:audit?.status,error,created:after.creates-before.creates,cancelled:after.cancels-before.cancels}
      results.push(row)
      log('case-results',row)
      return {requestId:approval.requestId,record:after.record}
    }

    if (label==='interactive') {
      await run('T08-26.reject','rejected')
      await run('T08-27.cancel','cancelled')
      await run('T08-28.malformed','malformed')
      await run('T08-28.rpc-error','rpc-error')
      const {requestId,record} = await run('T08-25.submit',allow)
      await run('T08-30.same','rejected',{previous:requestId})
      const changed = key()
      assert.notEqual(changed,marker)
      await run('T08-30.changed','rejected',{input:{marker:changed},previous:requestId})
      const input = {recordId:record.id}
      await run('T08-25.read',allow,{op:'read',input})
      await run('T08-30.scope',allow,{op:'list',input:{},serviceError:'OUT_OF_SCOPE'})
      await run('T08-30.revoke',allow,{op:'cancel',input,revoke:true,serviceError:'REVOKED'})
    } else if (label==='unattended') await run('T08-28.no-channel',null)
    else if (label==='never') await run('T08-29.never',null)
    else if (label==='read-only') await run('T08-29.read-only',null,{deny:'T08_POLICY_DENIED'})
    else await run('T08-29.guard',allow,{deny:'T08_RESTRICTED'})
    assert.equal(audits.length,label==='interactive' ? 4 : 0)
    assert.deepEqual(service.abandoned,[])
  },service,config)
  await history(main,id,label+'-cold')
  assert.equal((await snapshot()).requests,label==='interactive' ? 4 : 0)
}
