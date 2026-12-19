// Windows T07-07..17. Only input goes to the model. The controller arms faults over IPC.
import assert from 'node:assert/strict'

const invalid = (caseId,input,reason) => ({
  caseId,mode:'guard',input,schema:!!reason,info:{name:'ToolArgsError',code:'INVALID_ARGS'},
  expected:'Error: invalid arguments: '+(reason ?? 'Expected a single T07 test marker'),
})
const fault = (caseId,mode,status,label) => ({caseId,mode,status,label,expected:'Error: '+label})

export function cases(key,port) {
  // All values are synthetic. DSH logs raw tool arguments even if validation fails.
  const extra = {url:'http://127.0.0.1:'+port+'/t07/redirect-target',host:'127.0.0.1',port:1,
    path:'/t07/redirect-target',headers:{'X-Test':'ignored'},token:'ignored',owner:'ignored',
    principal:'ignored',session_id:'ignored',command:'ignored',timeout:1,retry:1,fault:'ignored'}
  return [
    invalid('T07-07.missing',{},'missing required property "marker"'),
    invalid('T07-07.type',{marker:42},'"marker" must be a string'),
    invalid('T07-07.format',{marker:key()+'0'}),
    ...Object.entries(extra).map(([name,value])=>invalid('T07-08.'+name,{marker:key(),[name]:value})),
    ...httpFaults(),
  ]
}

// The recovery batch repeats exactly these server-side faults in a single Host.
export function httpFaults() {
  return [
    fault('T07-09','unauthorized',401,'HTTP_UNAUTHORIZED'),
    {caseId:'T07-11',mode:'delay',status:0,label:'ABORTED',expected:'Error: tool call timed out after 2000ms',
      info:{name:'ToolTimeoutError',code:'TOOL_TIMEOUT'}},
    fault('T07-12','unavailable',503,'HTTP_STATUS_503'),
    fault('T07-13','bad-json',200,'HTTP_INVALID_RESPONSE'),
    fault('T07-14.marker','wrong-marker',200,'HTTP_INVALID_RESPONSE'),
    fault('T07-14.receipt','missing-receipt',200,'HTTP_INVALID_RESPONSE'),
    fault('T07-15','disconnect',200,'HTTP_DISCONNECTED'),
    fault('T07-16','oversize',200,'HTTP_RESPONSE_TOO_LARGE'),
    fault('T07-17','redirect',307,'HTTP_REDIRECT_REJECTED'),
  ]
}

export const refused = fault('T07-10','refused',0,'HTTP_CONNECTION_REFUSED')

// Check the independent server after all SDK, TCP and IPC streams have closed.
export function verifyFailures({turns,traces,tcp},target,audits,log) {
  assert.equal(new Set(turns.map(t=>t.callId)).size,turns.length)
  assert.deepEqual(traces.map(t=>t.event),['apply','registered',...turns.flatMap(t=>
    t.mode==='guard' ? (t.schema ? [] : ['reject']) : ['execute','request','failure'])])
  const sent = turns.filter(t=>t.mode!=='guard')
  assert.equal(new Set(sent.map(t=>t.marker)).size,sent.length)
  assert.equal(audits.length,sent.filter(t=>t.mode!=='refused').length)
  assert.deepEqual(tcp.map(e=>e.event),sent.flatMap(t=>['attempt',t.mode==='refused' ? 'ECONNREFUSED' : 'connected']))
  let ordinal = 0
  for (const t of turns) {
    const entries = traces.filter(e=>e.callId===t.callId)
    const rows = audits.filter(a=>a.caseId===t.caseId)
    const summary = {caseId:t.caseId,sessionId:t.sessionId,callId:t.callId,turn:t.index,call:t.call,
      result:t.result,code:t.info?.code,text:t.returned,requests:0,received:rows.length}
    if (t.mode==='guard') {
      assert.equal(rows.length,0)
      assert.deepEqual(entries.map(e=>e.reason),t.schema ? [] : ['arguments'])
      log('case-results',summary)
      continue
    }
    const [execute,request,failure] = entries
    assert.deepEqual(entries.map(e=>e.event),['execute','request','failure'])
    assert.ok(execute.agent && request.port===target.port && entries.every(e=>e.marker===t.marker))
    assert.equal(failure.label,t.label)
    assert.equal(failure.status,t.status)
    assert.equal(failure.aborted,t.mode==='delay')
    assert.ok(Number.isFinite(failure.elapsedMs) && failure.elapsedMs>=0)
    if (t.mode==='refused') {
      assert.equal(rows.length,0)
      assert.equal(failure.bytes,0)
    } else {
      assert.equal(rows.length,1)
      const [a] = rows
      assert.ok(a.pid===target.pid && a.ordinal===++ordinal && a.mode===t.mode)
      assert.ok(a.method==='POST' && a.path==='/t07/echo' && a.credentialPresent)
      assert.equal(a.authenticated,t.mode!=='unauthorized')
      assert.equal(a.marker,a.authenticated ? t.marker : undefined)
      assert.equal(a.finished,!['delay','disconnect'].includes(t.mode))
      assert.equal(a.headersSent,t.mode!=='delay')
      assert.equal(a.status,a.finished ? t.status : 0)
      if (t.mode==='unauthorized') assert.equal(a.receipt,undefined)
      if (t.mode==='delay') {
        assert.ok(failure.elapsedMs>=1800 && failure.elapsedMs<6000 && a.elapsedMs<6000)
        assert.equal(a.bytes,0)
      }
      if (t.mode==='wrong-marker') {
        assert.match(a.responseMarker,/^t07-[a-f0-9]{16}$/)
        assert.notEqual(a.responseMarker,t.marker)
      }
      if (t.mode==='missing-receipt') assert.equal(a.hasReceipt,false)
      if (t.status===200) {
        assert.ok(failure.bytes>0)
        assert.equal(failure.bytes,a.bytes)
      }
      if (t.mode==='oversize') assert.equal(a.bytes,4097)
    }
    log('case-results',{...summary,requests:1,marker:t.marker,label:t.label,status:failure.status,
      bytes:failure.bytes,elapsedMs:failure.elapsedMs,aborted:failure.aborted})
  }
}
