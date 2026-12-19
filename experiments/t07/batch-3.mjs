// T07-18..23. Every echo has a new marker. No resume, replay or credential binding.
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { httpFaults } from './batch-2.mjs'

const native = suffix => ({caseId:'T07-19.'+suffix,name:'job_list',input:{},mode:'guard'})
const echo = caseId => ({caseId,mode:'echo'})
export const recovery = [
  native('before'),echo('T07-18.before'),
  ...httpFaults().flatMap(f=>[
    {...f,caseId:'T07-18.'+f.mode},echo('T07-18.after-'+f.mode),
  ]),
  native('after'),
]
export const reconnect = [echo('T07-22'),native('new-host')]
export const removed = [
  {caseId:'T07-23',mode:'guard',expected:'Error: unknown tool "durable_http_probe"',
    info:{name:'ToolNotFoundError',code:'UNKNOWN_TOOL'}},
  native('removed'),
]

// Between Hosts only the controller can send the authenticated POST.
// Do not use the SDK or the plugin's client as the independent witness.
export async function directEcho(port,token,marker) {
  const response = await new Promise((resolve,reject)=>{
    const req = request({hostname:'127.0.0.1',port,path:'/t07/echo',method:'POST',agent:false,
      signal:AbortSignal.timeout(5000),
      headers:{'Content-Type':'application/json',authorization:'Bearer '+token}},resolve)
    req.on('error',reject)
    req.end(JSON.stringify({marker}))
  })
  let body = ''
  for await (const chunk of response) {
    body += chunk
    assert.ok(Buffer.byteLength(body)<=4096)
  }
  assert.ok(response.complete && response.statusCode===200)
  const value = JSON.parse(body)
  assert.match(value.receipt,/^r07-[a-f0-9]{16}$/)
  assert.deepEqual(value,{ok:true,marker,receipt:value.receipt})
  return {caseId:'T07-21',pid:process.pid,mode:'echo',status:response.statusCode,marker,receipt:value.receipt}
}

function verifyHost(host,service) {
  const work = host.turns.filter(t=>t.mode!=='guard')
  assert.deepEqual(host.tcp.map(t=>t.event),work.flatMap(()=>['attempt','connected']))
  const sequence = work.flatMap(t=>['execute','request',t.expected ? 'failure' : 'response'])
  assert.deepEqual(host.traces.map(t=>t.event),work.length ? ['apply','registered',...sequence] : [])
  for (const [i,t] of work.entries()) {
    const group = host.traces.slice(2+i*3,5+i*3)
    assert.ok(group.every(e=>e.callId===t.callId && e.marker===t.marker && e.pid===host.pid))
    const [execute,request,end] = group
    assert.ok(execute.agent && request.port===service.port)
    if (t.expected) {
      assert.equal(end.label,t.label)
      assert.equal(end.status,t.status)
      assert.equal(end.aborted,t.mode==='delay')
    } else {
      assert.equal(end.status,200)
      assert.equal(end.receipt,JSON.parse(t.returned).receipt)
    }
  }
}

// Compare completed streams after the HTTP child has reported its final count and exited.
export function verifyLifecycle({first,direct,second,absent},service,audits,save) {
  const hosts = [first,second,absent]
  assert.equal(new Set([...hosts.map(h=>h.pid),service.pid,process.pid]).size,5)
  assert.equal(new Set(hosts.map(h=>h.sessionId)).size,3)
  for (const host of hosts) verifyHost(host,service)
  const tools = hosts.flatMap(h=>h.turns)
  assert.equal(new Set(tools.map(t=>t.callId)).size,tools.length)
  assert.equal(tools.filter(t=>t.name==='job_list' && t.returned==='(no background jobs)').length,4)
  assert.equal(absent.turns[0].pair[1].data.error.code,'UNKNOWN_TOOL')
  const sent = [...first.turns,direct,...second.turns].filter(t=>t.mode!=='guard')
  assert.equal(sent.length,21)
  assert.equal(audits.length,sent.length)
  assert.equal(new Set(sent.map(t=>t.marker)).size,sent.length)
  const receipts = new Set()
  const recovered = []
  for (const [i,t] of sent.entries()) {
    const a = audits[i]
    assert.ok(a.ordinal===i+1 && a.pid===service.pid && a.instanceId===service.instanceId &&
      a.startedAt===service.startedAt && a.caseId===t.caseId && a.mode===t.mode)
    assert.ok(a.credentialPresent && a.method==='POST' && a.path==='/t07/echo')
    assert.equal(a.authenticated,t.mode!=='unauthorized')
    assert.equal(a.marker,a.authenticated ? t.marker : undefined)
    if (t.expected) {
      assert.equal(a.finished,!['delay','disconnect'].includes(t.mode))
      assert.equal(a.status,a.finished ? t.status : 0)
      const next = sent[i+1]
      assert.equal(next.caseId,'T07-18.after-'+t.mode)
      assert.ok(next.sessionId===first.sessionId && t.sessionId===first.sessionId && next.index===t.index+1)
      recovered.push({fault:t.mode,callId:t.callId,error:t.returned,nextCallId:next.callId,
        marker:next.marker,receipt:JSON.parse(next.returned).receipt})
    } else {
      assert.ok(a.finished && a.status===200)
      const receipt = t===direct ? direct.receipt : JSON.parse(t.returned).receipt
      assert.equal(a.receipt,receipt)
      receipts.add(receipt)
    }
  }
  assert.equal(recovered.length,9)
  assert.equal(receipts.size,12)
  save('recovery',{pid:first.pid,sessionId:first.sessionId,recovered})
  return {host:first.pid,sessionId:first.sessionId,service:service.pid,instanceId:service.instanceId,
    newHost:second.pid,newSession:second.sessionId,removedHost:absent.pid,removedSession:absent.sessionId,
    recovered:recovered.length,requests:sent.length}
}
