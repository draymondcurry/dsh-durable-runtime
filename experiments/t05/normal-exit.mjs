// Usage: node normal-exit.mjs <isolated DSH build root> <pwsh.exe> sdk|headless [--force-host-only]
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

assert.equal(process.platform, 'win32')
const src = resolve(process.argv[2])
const pwsh = resolve(process.argv[3])
const cli = join(src, 'apps/cli/lib/bin.js')
assert.ok(existsSync(cli) && existsSync(pwsh) && !existsSync(join(src, '.git')))
const { messagesResponse } = await import(pathToFileURL(join(src, 'apps/cli/tests/profiles/sdk/fixtures/messages-response.ts')))
const profile = process.argv[4]
assert.ok(['sdk','headless'].includes(profile))
const force = process.argv[5]==='--force-host-only'
assert.equal(process.argv.length,force ? 6 : 5)
const root = mkdtempSync(join(tmpdir(), (force ? 'dsh-t05-force-' : 'dsh-t05-normal-')+profile+'-'))
console.log('Evidence root', root)
const dir = name => { const path = join(root, name); mkdirSync(path); return path }
const evidence = dir('evidence'), cwd = dir('workspace'), home = dir('home')
const temp = dir('temp'), user = dir('user')
copyFileSync(join(import.meta.dirname, 'workload.ps1'), join(cwd, 'workload.ps1'))
const now = () => new Date().toISOString()
const record = (file, data) => appendFileSync(join(evidence, file + '.jsonl'),
  JSON.stringify({ utc:now(), ms:Math.round(performance.now()), ...data }) + '\n')
const save = (file, data) => writeFileSync(join(evidence, file + '.json'), JSON.stringify(data, null, 2))
const check = (value, reason) => { if (!value) throw Error(reason) }
const lines = file => existsSync(file) ? readFileSync(file,'utf8').trim().split(/\r?\n/).filter(Boolean) : []
async function until(read, timeoutMs, label) {
  const end = Date.now()+timeoutMs
  do {
    const value = read()
    if (value) return value
    await sleep(125)
  } while (Date.now()<end)
  throw Error('Timed out: '+label)
}


const tag = (force ? 't05-4-' : 't05-3-')+randomBytes(6).toString('hex')
const file = suffix => join(cwd,tag+'.'+suffix)
const heartbeat = () => lines(file('heartbeats')).map(Number)
const ticks = 45
const command = '& .\\workload.ps1 -Tag '+tag+' -Ticks '+ticks
const patch = join(root,'title.patch.yml')
if (profile==='headless') writeFileSync(patch,'- id: session-title-llm\n  disabled: true\n')
let id = profile==='sdk' ? tag : undefined
let jobId, phase, failure, observer, start
const exits = [], live = [], calls = [], receipts = []
function observe(host) {
  start = JSON.parse(lines(file('started'))[0])
  check(start.tag===tag,'Workload identity mismatch')
  const child = spawn(pwsh,['-NoProfile','-NonInteractive','-File',join(import.meta.dirname,'observe.ps1'),
    '-TaskPid',String(start.pid),'-StartedUtc',start.start,'-HostPid',String(host),'-TrackChain',
    ...force ? ['-ObserveHostLoss'] : []],{windowsHide:true})
  child.on('error',e=>{failure = e})
  child.stderr.on('data',b=>{failure ??= Error('Observer: '+b.toString().slice(-300))})
  createInterface({input:child.stdout}).on('line',line=>{
    const sample = JSON.parse(line)
    record('process',sample)
    if (sample.state==='live') live.push(...sample.chain)
    else exits.push(sample)
  })
  observer = new Promise(resolve=>child.on('close',resolve))
}
function ensureLive() {
  if (failure) throw failure
  check(live.at(-1)?.pid===phase.host && exits.length===0 && !phase.settled &&
    heartbeat().length<ticks && !existsSync(file('completed')),'Missed live process window')
}
// Only one POST can advance a step. Demand a matching native receipt before
// sending another tool. A restored Session never receives a shell call.
async function respond(body) {
  const p = phase
  check(p && !p.busy && !p.done && !failure,'Unexpected model request')
  p.busy = true
  const last = JSON.stringify(body.messages.at(-1))
  check(last.includes(p.previous ?? p.marker),'Unrelated model turn')
  if (p.previous) {
    const result = await until(()=>receipts.find(r=>r.callId===p.previous),3000,'native receipt')
    if (!p.resume) {
      check(!result.error,'Live tool failed')
      if (p.tool==='pwsh') {
        jobId = result.text.match(/started background job (pwsh-[\w-]+)/)?.[1]
        check(jobId && id,'Missing Session or Job ID')
        await until(()=>heartbeat().length>=2,15000,'two heartbeats')
        observe(p.host)
        await until(()=>failure || live.length,10000,'CIM observer')
        ensureLive()
      } else if (p.tool==='job_list') {
        check(result.text.includes(jobId+' [pwsh] running'),'Missing running job')
      } else {
        check(result.text.includes('[status: running') && result.text.includes(tag+' stdout 1') &&
          result.text.includes(tag+' stderr 1'),'Missing output from live Job')
        const consumed = heartbeat().length
        await until(()=>heartbeat().length>consumed,5000,'new heartbeat after first read')
        ensureLive()
      }
    }
  }
  const name = p.plan.shift()
  const tools = body.tools.map(t=>t.name)
  if (force && !p.resume && !name) {
    // Keep the final model response pending. Neither profile has ended its turn.
    p.stopFirstHost()
    return
  }
  record('timeline',{resume:p.resume,response:name ?? 'end_turn',tools:tools.length,beats:heartbeat().length})
  p.busy = false
  if (!name) {
    p.done = true
    p.release = Date.now()
    return messagesResponse({type:'text',text:'done'},'end_turn')
  }
  check(tools.includes(name),'Tool unavailable: '+name)
  const input = name==='pwsh' ? {command,description:'Emit numbered lifecycle check markers',run_in_background:true}
    : name==='job_output' ? {job_id:jobId,wait:false} : {}
  p.tool = name
  p.previous = 'control-'+randomBytes(8).toString('hex')
  return messagesResponse({type:'tool_use',name,input,id:p.previous},'tool_use')
}
const mock = createServer(async (req,res)=>{
  if (req.method!=='POST' || req.url!=='/v1/messages') return res.writeHead(404).end()
  try {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    const reply = await respond(JSON.parse(body))
    if (reply===undefined) return
    res.writeHead(200,{'content-type':'text/event-stream'}).end(reply)
  } catch (e) {
    failure ??= e
    res.writeHead(400).end()
  }
})
await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve))
const { SystemRoot, WINDIR, ComSpec, PATHEXT, ProgramFiles, ProgramData, SystemDrive } = process.env
const env = {
  SystemRoot, WINDIR, ComSpec, PATHEXT, ProgramFiles, ProgramData, SystemDrive,
  Path:[dirname(process.execPath),dirname(pwsh),join(SystemRoot,'System32'),SystemRoot].join(';'),
  HOME:user, USERPROFILE:user, APPDATA:dir('appdata'), LOCALAPPDATA:dir('local'), TEMP:temp, TMP:temp,
  DSH_HOME:home, DSH_AGENTS_HOME:dir('agents'), DSH_PRIMARY_RUNTIME:'', DSH_TELEMETRY_DISABLED:'1',
  DSH_PERMISSION_MODE:'workspace-write', GIT_OPTIONAL_LOCKS:'0', GIT_CEILING_DIRECTORIES:root,
  DEEPSEEK_BASE_URL:'http://127.0.0.1:'+mock.address().port,
  DEEPSEEK_API_KEY:randomBytes(16).toString('hex')
}

async function runHost(resume) {
  const p = phase = {resume,marker:'t05-'+randomBytes(8).toString('hex'),
    plan:resume ? ['job_list','job_output'] : ['pwsh','job_list','job_output']}
  const args = ['--import',new URL('loopback.mjs',import.meta.url).href,cli,'--profile',profile]
  if (profile==='headless') args.push('--patch',patch,'--json',...resume?['--session-id',id]:[],p.marker)
  const host = spawn(process.execPath,args,{cwd,env,windowsHide:true,stdio:'pipe'})
  p.host = host.pid
  if (force && !resume) p.stopFirstHost = () => {
    ensureLive()
    const target = live.at(-1)
    check(phase===p && !p.injected && !p.finished && !host.killed && host.exitCode===null &&
      host.signalCode===null && target.pid===host.pid && target.parent===process.pid &&
      target.entry==='dsh' && target.name.toLowerCase()==='node.exe' && live[0].pid===start.pid,
      'Host identity mismatch')
    check(profile==='sdk' ? p.registered?.owner===id && p.registered?.jobId===jobId : p.session,
      'Session or Job mismatch')
    assert.deepEqual(calls.map(c=>c.tool),['pwsh','job_list','job_output'])
    check(receipts.length===3 && heartbeat().length>=3 && calls[2].input.job_id===jobId,
      'Missing live controls')
    record('timeline',{request:'host-only',controller:process.pid,host:host.pid,created:target.created,
      id,jobId,beats:heartbeat().length,finalReplySent:false})
    p.release = Date.now()
    // Only this controller's original direct ChildProcess. No PID-based or tree operation.
    p.injected = host.kill('SIGKILL')
    check(p.injected,'Host-only termination failed')
  }
  record('timeline',{host:host.pid,resume,sessionId:id})
  const pending = new Map()
  let ticket = 0
  const closed = new Promise(resolve=>host.on('close',(code,signal)=>{
    record('timeline',{host:p.host,closed:code,signal,beats:heartbeat().length})
    for (const req of pending.values()) req.reject(Error('Unexpected SDK close'))
    resolve({pid:p.host,code,signal,exitUtc:p.exitUtc,elapsedMs:p.end-(p.shutdown ?? p.release)})
  }))
  host.on('exit',()=>{p.end=Date.now(); p.exitUtc=now()})
  host.on('error',e=>{failure ??= e})
  host.stdin.on('error',e=>{failure ??= e})
  host.stderr.on('data',b=>{
    const s = b.toString()
    record('timeline',{stderr:b.length,fallback:s.includes('weaker process-tree containment'),
      blocked:s.includes('T05 blocked'),timeout:/timeout|timed out/i.test(s)})
    if (s.includes('T05 blocked')) failure ??= Error('Non-fixture connection attempted')
    p.diagnostic = ((p.diagnostic ?? '')+s).slice(-800)
  })
  function rpc(method,params={}) {
    const key = ++ticket
    return new Promise((resolve,reject)=>{
      pending.set(key,{resolve,reject,method})
      host.stdin.write(JSON.stringify({jsonrpc:'2.0',id:key,method,params})+'\n')
    }).finally(()=>pending.delete(key))
  }
  createInterface({input:host.stdout}).on('line',line=>{
    try {
      const m = JSON.parse(line)
      const e = m.params?.event
      if (pending.has(m.id) && !m.method) {
        const req = pending.get(m.id)
        record('timeline',{rpc:req.method,error:m.error?.code,host:p.host})
        if (m.error) req.reject(Error(req.method+' failed '+m.error.code))
        else req.resolve(m.result)
      } else if (m.method && m.id!==undefined) {
        host.stdin.write(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'not approved'}})+'\n')
        throw Error('Unexpected SDK request')
      } else if (m.type==='session') {
        if (!resume) id = m.sessionId
        check(id && m.sessionId===id && m.cwd===cwd,'Wrong headless session')
        p.session = true
        record('timeline',{sessionId:id,resume})
      } else if (m.type==='final' || e?.type==='turn/end') {
        p.finished = (m.sessionId ?? m.params.sessionId)===id
        record('timeline',{finished:p.finished,reason:(m.reason ?? e?.data.reason)?.kind})
      } else if (e?.type?.startsWith('job/')) {
        record('session-events',{id:m.params.sessionId,...e})
        if (e.type==='job/settled') p.settled = true
        if (e.type==='job/registered') p.registered = e.data
      } else if (m.type==='tool_call' || e?.type==='tool/call') {
        const call = e ? {tool:e.data.name,callId:e.data.callId,input:JSON.parse(e.data.arguments)}
          : {tool:m.tool,callId:m.callId,input:m.input}
        check(call.callId===p.previous && call.tool===p.tool,'Unexpected native tool')
        calls.push(call)
      } else if (m.type==='tool_result' || (e?.type==='tool/result' && e.surfaceOp==='append')) {
        const msg = e?.data.message
        const text = msg ? msg.content.filter(b=>b.type==='text').map(b=>b.text).join('\n') : m.result
        const receipt = {callId:msg?.toolCallId ?? m.callId,error:msg ? !!msg.isError : m.status==='error',
          code:(e?.data.error ?? m.error)?.code,text:text.replaceAll('\r','')}
        check(receipt.callId===calls.at(-1)?.callId,'Unexpected tool result')
        receipts.push(receipt)
        record('tool-results',{resume,id,tool:p.tool,...receipt})
        console.log(p.tool,receipt.code ?? '',receipt.text.slice(0,100))
      }
    } catch (e) { failure ??= e }
  })
  if (profile==='sdk') {
    try {
      const init = await rpc('initialize',{cwd,provider:'deepseek-official',model:'deepseek-v4-flash'})
      check(init.serverInfo.name==='deepseek-harness-sdk-runtime','Wrong SDK')
      if (resume) await rpc('session/resume',{sessionId:id})
      await rpc('session/prompt',{sessionId:id,contentBlocks:[{type:'text',text:p.marker}]})
      try {
        await rpc('session/wait',{sessionId:id})
      } catch (error) {
        if (!p.injected || error.message!=='Unexpected SDK close') throw error
        record('timeline',{rpc:'session/wait',interrupted:true,host:p.host})
      }
      if (!resume && !force) {
        check(p.registered?.jobId===jobId && p.registered?.owner===id,'SDK registration mismatch')
        ensureLive()
      }
    } finally {
      if (!p.injected && host.exitCode===null && host.stdin.writable) {
        record('timeline',{request:'shutdown',host:p.host,beats:heartbeat().length})
        p.shutdown = Date.now()
        await rpc('shutdown')
      }
    }
  }
  const result = await closed
  if (failure) throw failure
  if (force && !resume) {
    check(p.injected && !p.finished && !p.shutdown && (result.signal==='SIGKILL' || result.code===1),
      'Unexpected Host exit')
    return result
  }
  check(result.code===0 && result.signal===null && p.done && p.finished &&
    (profile==='sdk' || p.session),'Unexpected Host end')
  return result
}

function readHistory(name,prefixCount) {
  const result = spawnSync(process.execPath,['--permission','--allow-fs-read=*','--allow-addons',
    join(import.meta.dirname,'read-history.mjs'),src,root,id,String(prefixCount ?? ''),...force ? ['--turns'] : []],
    {cwd,env,windowsHide:true,encoding:'utf8'})
  if (result.status!==0) throw Error('Cold read failed '+result.stderr?.slice(-500))
  const disk = JSON.parse(result.stdout)
  save(name,disk)
  record('timeline',{snapshot:name,count:disk.count,jobEvents:disk.jobs.map(e=>e.type)})
  check(disk.id===id && disk.sameCwd,'Session header mismatch')
  if (force) {
    // Unflushed calls and results can be lost on a hard exit. Compare only
    // the actual persisted prefix, then require both fresh query receipts.
    const prior = name==='before'
    const diskCalls = disk.calls.filter(c=>prior || c.seq<prefixCount)
    const diskResults = disk.receipts.filter(r=>prior || r.seq<prefixCount)
    assert.deepEqual(diskCalls.map(({seq,...c})=>c),calls.slice(0,diskCalls.length))
    assert.deepEqual(diskResults.map(({seq,...r})=>({...r,code:r.code})),receipts.slice(0,diskResults.length))
    for (const e of disk.jobs) check(e.data.jobId===jobId && e.data.owner===id,'Unexpected Job')
    check(disk.jobs.filter(e=>e.type==='job/registered').length<=1,'Repeated registration')
    if (!prior) {
      assert.deepEqual(disk.calls.filter(c=>c.seq>=prefixCount).map(({seq,...c})=>c),calls.slice(3))
      check(!disk.memoryOnly.length,'Restored Host left a turn open')
      assert.deepEqual(disk.receipts.filter(r=>r.seq>=prefixCount &&
        calls.slice(3).some(c=>c.callId===r.callId)).map(({seq,...r})=>({...r,code:r.code})),receipts.slice(3))
    }
    return disk
  }
  assert.deepEqual(disk.calls.map(({seq,...call})=>call),calls)
  assert.deepEqual(disk.receipts.map(({seq,...result})=>({...result,code:result.code})),receipts)
  const reg = disk.jobs.filter(e=>e.type==='job/registered')
  check(reg.length===1 && reg[0].data.owner===id && reg[0].data.jobId===jobId,'Missing original registration')
  return disk
}
function sample(label) {
  record('timeline',{label,beats:heartbeat().length,completed:existsSync(file('completed')),
    exited:exits.map(e=>e.pid)})
}
try {
  save('environment',{profile,force,node:process.version,permission:env.DSH_PERMISSION_MODE,
    tag,ticks,titlePatch:profile==='headless',provider:'local fixture'})
  const first = await runHost(false)
  sample('closed')
  const before = readHistory('before')
  for (const seconds of [1,3,5,10]) {
    await sleep(Math.max(0,Date.parse(first.exitUtc)+seconds*1000-Date.now()))
    sample('+'+seconds+'s')
  }
  const second = await runHost(true)
  sample('restored host closed')
  const after = readHistory('after',before.count)
  check(first.pid!==second.pid && after.count>before.count && before.createdAt===after.createdAt &&
    before.prefixHash===after.prefixHash,'Session prefix changed or missing')
  assert.deepEqual(calls.map(c=>c.tool),['pwsh','job_list','job_output','job_list','job_output'])
  for (const i of [2,4]) assert.deepEqual(calls[i].input,{job_id:jobId,wait:false})
  check(await observer===0 && exits.length===live.length,'Unresolved process identity or exit')
  if (force) {
    assert.deepEqual(exits.map(e=>e.pid).sort(),live.map(e=>e.pid).sort())
    check(exits.find(e=>e.pid===first.pid).code!==0 && second.code===0,'Unexpected Windows Host exit codes')
    sample('all observed processes stopped')
  }
  const beats = heartbeat()
  assert.deepEqual(beats,Array.from({length:beats.length},(_,i)=>i+1))
  check(lines(file('started')).length===1,'Unexpected duplicate execution')
  const summary = {profile,id,jobId,start,first,second,beats,completed:lines(file('completed')),
    exits,historyPrefix:true,before:before.count,after:after.count,list:receipts[3],output:receipts[4]}
  save('summary',summary)
  console.log('Observations verified',JSON.stringify(summary))
} catch (e) {
  const safe = text=>String(text).replaceAll(env.DEEPSEEK_API_KEY,'[redacted]').replaceAll(user,'<user>')
  console.error('FAILED',safe(failure?.message ?? e.message).slice(0,500),safe(phase?.diagnostic ?? ''))
  record('timeline',{failed:true,reason:safe(failure?.message ?? e.message).slice(0,150)})
  process.exitCode = 1
} finally {
  mock.close()
  mock.closeAllConnections()
}
