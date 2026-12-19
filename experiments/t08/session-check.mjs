// Compare independent lifecycle, SDK, follow-up model and disk observations.
import assert from 'node:assert/strict'
import { basename, dirname, join } from 'node:path'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'
import { setTimeout as sleep } from 'node:timers/promises'

export const tool = 'durable_session_probe'

function checkApproval(t,call,result,log) {
  const {outcome,reason,events} = t.approval
  // A pre-execute denial has no audit pair. The SDK request id is separate
  // from the id assigned by the Session to each asked/decided pair.
  assert.deepEqual(events.map(e=>e.type),outcome===null ? [] : ['approval/asked','approval/decided'])
  const [asked,decided] = events
  if (outcome!==null) {
    assert.ok(call.seq<asked.seq && asked.seq<decided.seq && decided.seq<result.seq)
    const {id} = asked.data
    assert.ok(typeof id==='string' && id.length>0)
    assert.deepEqual(asked.data,{id,toolName:t.name,callId:t.callId,reason})
    assert.deepEqual(decided.data,{id,outcome})
  }
  if (outcome!=='allowed-once') assert.equal(t.blocked,true)
  if (t.blocked===true) {
    assert.equal(t.local,'policy')
    assert.equal(t.delivered,undefined)
    assert.equal(result.data.message.isError,true)
  }
  log('approvals',{host:t.host,caseId:t.caseId,sessionId:t.sessionId,turn:t.turn,callId:t.callId,
    toolName:t.name,call:call.seq,asked:asked?.seq,decided:decided?.seq,result:result.seq,
    id:asked?.data.id,reason:asked?.data.reason,outcome,blocked:t.blocked===true})
}

export function checkTurn(t,events,log) {
  const types = t.baseline ? [] : t.lost ? ['tool/call'] : ['tool/call','tool/result']
  if (!t.interrupt) types.push('turn/end')
  assert.deepEqual(events.map(e=>e.type),types)
  assert.equal(t.requests,t.baseline || t.lost ? 1 : 2)
  if (!t.interrupt) assert.equal(events.at(-1).data.reason.kind,'completed')
  if (t.baseline) return
  const [call,result] = events
  assert.equal(call.data.name,t.name)
  assert.equal(call.data.callId,t.callId)
  assert.deepEqual(JSON.parse(call.data.arguments),t.input)
  assert.equal(call.data.turn,t.turn)
  if (t.op) assert.equal(t.delivered,t.local ? undefined : true)
  if (t.lost) {
    t.pair = [call]
    log('sdk-results',{host:t.host,caseId:t.caseId,sessionId:t.sessionId,turn:t.turn,callId:t.callId,
      name:t.name,call:call.seq,instance:t.instance,unanswered:true})
    return
  }
  assert.equal(result.data.turn,t.turn)
  assert.equal(result.data.step,call.data.step)
  assert.ok(result.seq>call.seq && result.surfaceOp==='append')
  assert.deepEqual(result.sourceEventSeqs,[call.seq])
  assert.deepEqual(result.data.error,t.info)
  const msg = result.data.message
  assert.equal(msg.toolCallId,t.callId)
  assert.equal(msg.isError,!!t.error)
  assert.deepEqual(msg.content,[{type:'text',text:t.text}])
  if (t.approval) checkApproval(t,call,result,log)
  else assert.notEqual(t.blocked,true)
  t.pair = [call,result]
  log('sdk-results',{host:t.host,caseId:t.caseId,sessionId:t.sessionId,turn:t.turn,callId:t.callId,marker:t.marker,
    name:t.name,error:msg.isError,info:t.info,
    call:call.seq,result:result.seq,sourceEventSeqs:result.sourceEventSeqs,instance:t.instance,text:t.text})
}

export function checkLifecycle(h,allInstances) {
  const {traces,turns,instances,interrupted,resumed} = h
  if (h.label==='baseline') {
    assert.deepEqual(traces,[])
    return
  }
  assert.deepEqual(traces.slice(0,2).map(e=>e.event),['apply','registered'])
  const ids = [...new Set(turns.map(t=>t.sessionId))]
  const expected = ['apply','registered']
  const seen = new Set()
  for (const t of turns) {
    const id = t.sessionId
    if (!seen.has(id)) {
      expected.push('created')
      seen.add(id)
    }
    if (t.blocked!==true) expected.push('execute')
  }
  if (!interrupted) expected.push(...ids.map(()=>'disposed'))
  assert.deepEqual(traces.map(e=>e.event),expected)
  for (const id of ids) {
    const entries = traces.filter(e=>e.sessionId===id)
    const created = entries[0]
    assert.equal(created.event,'created')
    assert.equal(created.source,resumed.has(id) ? 'resume' : 'startup')
    assert.ok(Number.isSafeInteger(created.createdAt))
    assert.match(created.instance,/^a08-[a-f0-9]{16}$/)
    assert.ok(!allInstances.has(created.instance))
    allInstances.add(created.instance)
    instances[id] = created.instance
    assert.ok(entries.every(e=>e.instance===created.instance))
    if (!interrupted) assert.equal(entries.at(-1).event,'disposed')
    const calls = entries.filter(e=>e.event==='execute')
    const sessionTurns = turns.filter(t=>t.sessionId===id)
    assert.deepEqual(calls.map(e=>e.callId),sessionTurns.filter(t=>t.blocked!==true).map(t=>t.callId))
    for (const t of sessionTurns.filter(t=>t.blocked===true)) {
      assert.equal(t.instance,created.instance)
      assert.ok(!traces.some(e=>e.event==='execute' && e.callId===t.callId))
    }
    for (const e of calls) {
      const t = turns.find(x=>x.callId===e.callId)
      assert.equal(e.agentId,id)
      assert.equal(e.headerId,id)
      assert.equal(e.source,created.source)
      assert.equal(e.createdAt,created.createdAt)
      assert.equal(e.liveAgent,true)
      assert.equal(e.liveSession,true)
      assert.equal(e.isSeeded,false)
      assert.equal(e.origin,null)
      assert.equal(e.delegationDepth,0)
      assert.equal(e.marker,t.marker)
      assert.equal(e.op,t.op)
      assert.equal(e.instance,t.instance)
    }
  }
}

export function sessionFiles(store,id) {
  const base = join(store.home,'sessions')
  return existsSync(base) ? readdirSync(base,{recursive:true}).filter(f=>
    basename(dirname(f))===id && basename(f)==='session.v4.jsonl.zstd').map(f=>join(base,f)) : []
}

export function absent(store,id) {
  assert.deepEqual(sessionFiles(store,id),[])
}

// Live snapshots are taken at a quiet boundary or while the final model reply is withheld.
// The T05 reader opens in read mode and counts only persisted events.
export function makeReader({run,inspect,hash,save,timeline,reader,src}) {
  return async function history(store,id,name,prefix,interrupted=false) {
    const turns = store.turns.filter(t=>t.sessionId===id)
    assert.ok(turns.every(t=>t.pair))
    const expected = turns.flatMap(t=>t.pair)
    function readRows(file) {
      return inspect(zstdDecompressSync(readFileSync(file)).toString('utf8'))
        .trimEnd().split('\n').slice(1).map(JSON.parse)
    }
    // The SDK can emit a result before the persistence timer fires. Wait for
    // the post-result boundary itself, not an assumed Windows flush delay.
    if (name.endsWith('-live')) {
      const deadline = performance.now()+10000
      const lost = turns.at(-1).lost
      const boundary = lost ? 'tool/call' : interrupted ? 'step/start' : 'turn/end'
      for (;;) {
        const paths = sessionFiles(store,id)
        assert.ok(paths.length<=1)
        if (paths.length && turns.every(t=>t.blocked===true || store.executions.has(t.callId))) {
          const last = readRows(paths[0]).at(-1)
          if (last?.type===boundary && (lost ? last.seq===expected.at(-1).seq : last.seq>expected.at(-1).seq)) break
        }
        if (performance.now()>=deadline) throw Error('No persisted '+boundary+' after last tool result')
        await sleep(100)
      }
    }
    const files = sessionFiles(store,id)
    assert.equal(files.length,1)
    const file = files[0], before = hash(file)
    const rows = readRows(file)
    const disk = JSON.parse(run('read-'+name,['--permission','--allow-fs-read=*','--allow-addons',
      reader,src,store.root,id,String(prefix?.count ?? ''),'--turns']))
    assert.equal(hash(file),before)
    save(name,disk)
    timeline('read',{name,store:store.label,id,events:disk.count,compressedSha256:before,unchanged:true})
    assert.ok(disk.id===id && disk.sameCwd && disk.count===rows.length)
    for (const t of turns) {
      if (t.blocked===true) {
        assert.ok(!store.executions.has(t.callId))
        continue
      }
      const trace = store.executions.get(t.callId)
      assert.equal(trace.sessionId,id)
      assert.equal(trace.createdAt,disk.createdAt)
      assert.equal(trace.instance,t.instance)
    }
    assert.deepEqual(disk.jobs,[])
    const approvals = rows.filter(e=>e.type==='approval/asked' || e.type==='approval/decided')
    assert.deepEqual(approvals,turns.flatMap(t=>t.approval?.events ?? []))
    const ids = approvals.filter(e=>e.type==='approval/asked').map(e=>e.data.id)
    assert.equal(new Set(ids).size,ids.length)
    // A lost HTTP response has no SDK result. Only a later write-resume can append
    // the synthetic outcome-unknown receipt. Never count it as an observed success.
    const pairs = rows.filter(e=>['tool/call','tool/result'].includes(e.type))
    const receipts = []
    for (const t of turns) {
      if (!t.lost) {
        receipts.push({seq:t.pair[1].seq,callId:t.callId,error:!!t.error,...t.info && {code:t.info.code},text:t.text})
      } else if (!interrupted) {
        const synthetic = pairs.filter(e=>e.data.message?.toolCallId===t.callId)
        assert.equal(synthetic.length,1)
        const [e] = synthetic
        assert.equal(e.type,'tool/result')
        assert.equal(e.data.error.code,'TOOL_OUTCOME_UNKNOWN')
        assert.equal(e.data.message.isError,true)
        assert.deepEqual(e.sourceEventSeqs,[t.pair[0].seq])
        assert.ok(e.seq>t.pair[0].seq)
        receipts.push({seq:e.seq,callId:t.callId,error:true,code:'TOOL_OUTCOME_UNKNOWN',text:e.data.message.content[0].text})
        pairs.splice(pairs.indexOf(e),1)
      }
    }
    assert.deepEqual(pairs,expected)
    assert.deepEqual(disk.calls,turns.map(t=>({seq:t.pair[0].seq,callId:t.callId,tool:t.name,input:t.input})))
    assert.deepEqual(disk.receipts,receipts)
    const reasons = turns.filter(t=>!interrupted || !t.interrupt).map(t=>t.interrupt ? 'interrupted' : 'completed')
    assert.deepEqual(disk.turns.map(t=>t.reason),turns.length ? reasons : ['completed'])
    if (interrupted) {
      const types = disk.memoryOnly.map(t=>t.type).join(',')
      if (turns.at(-1).lost) {
        assert.equal(types,'tool/result,step/end,turn/end')
        assert.equal(disk.memoryOnly[0].code,'TOOL_OUTCOME_UNKNOWN')
      } else assert.ok(['step/end,turn/end','turn/end'].includes(types))
      assert.equal(disk.memoryOnly.at(-1).reason,'interrupted')
    } else assert.deepEqual(disk.memoryOnly,[])
    return disk
  }
}
