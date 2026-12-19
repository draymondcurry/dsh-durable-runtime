// Usage: node sdk-driver.mjs <isolated DSH build root> <pwsh.exe>
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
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
const root = mkdtempSync(join(tmpdir(), 'dsh-t05-'))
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
const required = ['pwsh', 'job_list', 'job_output', 'job_kill']
const events = []
let turn, ticket = 0, inventory, violation
const mock = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/messages') {
    record('timeline', { otherRoute:req.method, models:req.url?.endsWith('/models') })
    res.writeHead(404).end()
    return
  }
  try {
    let bytes = ''
    req.setEncoding('utf8')
    for await (const chunk of req) bytes += chunk
    const body = JSON.parse(bytes)
    const tools = body.tools ?? []
    if (!inventory) {
      inventory = tools.map(t => t.name)
      save('tools', { names:inventory, schemas:tools.filter(t=>required.includes(t.name)).map(t=>({name:t.name,input:t.input_schema})) })
    }
    check(turn && turn.left > 0, 'Unplanned model request')
    const sendTool = turn.left-- === 2
    if (sendTool) {
      check(tools.some(t => t.name === turn.tool), 'Tool not offered for this session')
      check(JSON.stringify(body.messages.at(-1)).includes(turn.marker), 'Unexpected caller')
    }
    record('timeline', { step:turn.marker, response:sendTool ? turn.tool : 'end_turn', tools:tools.length })
    res.writeHead(200, {'content-type':'text/event-stream'})
    res.end(sendTool ? messagesResponse({type:'tool_use', id:turn.marker, name:turn.tool, input:turn.args},'tool_use')
      : messagesResponse({type:'text', text:'done'},'end_turn'))
  } catch (error) {
    violation = error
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
const args = ['--import', new URL('loopback.mjs',import.meta.url).href, cli, '--profile','sdk']
const opts = { cwd, env, windowsHide:true, stdio:'pipe' }
const sdk = spawn(process.execPath, args, opts)
const pending = new Map()
const closed = new Promise(resolve => sdk.once('close', (code,signal) => {
  record('timeline',{ closed:code,signal })
  for (const p of pending.values()) p.reject(Error('Unexpected SDK closure'))
  resolve(code)
}))
let diagnostic = ''
sdk.stderr.on('data', b => {
  const text = b.toString()
  diagnostic = (diagnostic + text).slice(-4000)
  if (text.includes('weaker process-tree containment')) record('timeline',{fallback:true})
  if (text.includes('T05 blocked')) record('timeline',{blocked:true})
})
sdk.on('error', e => { violation = Error('SDK spawn: '+e.code) })
sdk.stdin.on('error', e => { violation = Error('SDK pipe: '+e.code) })
createInterface({input:sdk.stdout}).on('line', line => {
  let m
  try { m = JSON.parse(line) } catch { violation = Error('Non-JSON SDK output'); return }
  if (m.method === 'session.event') {
    const {sessionId,event} = m.params
    if (['job/registered','job/settled','tool/call','tool/result','turn/end'].includes(event.type)) {
      events.push({sessionId,...event})
      if (event.type.startsWith('job/')) record('session-events',{sessionId,...event})
    }
  } else if (m.id !== undefined && m.method) {
    violation = Error('Unexpected SDK request '+m.method)
    sdk.stdin.write(JSON.stringify({jsonrpc:'2.0', id:m.id, error:{code:-32601,message:'not approved'}})+'\n')
  } else if (pending.has(m.id)) {
    const p = pending.get(m.id)
    if (m.error) p.reject(Error(p.method+' '+m.error.code+' '+String(m.error.message).slice(0,300)))
    else p.resolve(m.result)
  }
})
async function rpc(method, params={}) {
  const id = ++ticket
  let timer
  try {
    return await new Promise((resolve,reject)=>{
      pending.set(id,{resolve,reject,method})
      timer = setTimeout(()=>reject(Error('SDK timeout '+method)),90000)
      sdk.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')
    })
  } finally { clearTimeout(timer); pending.delete(id) }
}
async function invoke(sessionId, tool, args={}) {
  const start = events.length
  const marker = 'control-'+randomBytes(8).toString('hex')
  turn = {tool,args,marker,left:tool ? 2 : 1}
  record('timeline',{sessionId, marker, tool:tool ?? 'inventory', host:sdk.pid})
  await rpc('session/prompt',{sessionId,contentBlocks:[{type:'text',text:marker}]})
  await rpc('session/wait',{sessionId})
  if (violation) throw violation
  check(turn.left===0,'Mock script not consumed')
  const batch = events.slice(start).filter(e=>e.sessionId===sessionId)
  check(batch.some(e=>e.type==='turn/end'), 'Missing turn/end')
  if (!tool) return
  const calls = batch.filter(e=>e.type==='tool/call')
  const results = batch.filter(e=>e.type==='tool/result' && e.surfaceOp==='append')
  const msg = results[0]?.data.message
  check(calls.length===1 && calls[0].data.name===tool && calls[0].data.callId===marker &&
    results.length===1 && msg.toolCallId===marker, 'Unmatched tool receipt: '+tool)
  const text = msg.content.filter(c=>c.type==='text').map(c=>c.text).join('\n').replaceAll('\r','')
  record('tool-results',{sessionId,marker,tool,seq:results[0].seq,error:!!msg.isError,text})
  console.log(sessionId,tool,text.slice(0,150))
  check(!msg.isError && !results[0].data.error, 'Native tool failed: '+tool)
  return text
}

async function until(read, timeoutMs, label) {
  const end = Date.now()+timeoutMs
  do {
    const value = read()
    if (value) return value
    await sleep(125)
  } while (Date.now()<end)
  throw Error('Timed out: '+label)
}

function observe(sessionId, start) {
  const child = spawn(pwsh, ['-NoProfile','-NonInteractive','-File',join(import.meta.dirname,'observe.ps1'),
    '-HostPid',String(sdk.pid),'-TaskPid',String(start.pid),'-StartedUtc',start.start], {windowsHide:true})
  const state = {}
  child.on('error', e=>{ state.error=e.code })
  child.stderr.on('data', b=>{ state.error=b.toString().slice(-300) })
  createInterface({input:child.stdout}).on('line', line=>{
    const sample = JSON.parse(line)
    record('process',{sessionId,...sample})
    state[sample.state] = sample
  })
  child.on('close', code=>{ if(code) state.error ??= 'Observer exit '+code })
  return state
}
const jobs = id => events.filter(e=>e.sessionId===id && e.type.startsWith('job/'))
let active
async function control(n) {
  const id = 't05-'+n+'-'+randomBytes(6).toString('hex')
  const file = suffix => join(cwd,id+'.'+suffix)
  const ticks = n===1 ? 16 : 45
  const command = '& .\\workload.ps1 -Tag '+id+' -Ticks '+ticks
  active = { id, until: Date.now()+(ticks+12)*1000 }
  const receipt = await invoke(id,'pwsh',{description:'Emit numbered lifecycle check markers',command,run_in_background:true})
  const job = jobs(id)[0]?.data
  check(job?.owner===id && job.kind==='pwsh' && receipt.includes(job.jobId),'Missing job ID or owner')
  const jobId = job.jobId
  const settled = () => jobs(id).find(e=>e.type==='job/settled')?.data
  const heartbeat = () => lines(file('heartbeats')).map(Number)
  await until(()=>{
    if (settled()) throw Error('Premature settlement: '+settled().detail)
    return heartbeat().length>=2
  },15000,'two heartbeats')
  const start = JSON.parse(lines(file('started'))[0])
  const os = observe(id,start)
  await until(()=>{
    if (os.error) throw Error(os.error)
    return os.live
  },10000,'live process')
  const list = await invoke(id,'job_list')
  check(list.includes(jobId+' [pwsh] running'),'Not in live list')
  const read = wait => invoke(id,'job_output',{job_id:jobId,wait,...wait?{timeout_ms:30000}:{}})
  const first = await read(false)
  check(first.includes(id+' stdout 1') && first.includes(id+' stderr 1'),'Both streams required')
  check(!settled() && !os.exited,'Missed live window')
  if (n===2) {
    const cancel = await invoke(id,'job_kill',{job_id:jobId,reason:'T05 control'})
    check(cancel.includes('requested cancellation of job '+jobId),'Cancellation not acknowledged')
  }
  const last = await read(true)
  await until(()=>settled() && os.exited,8000,'settlement and process exit')
  active = undefined
  const final = settled(), beats = heartbeat()
  const roster = await invoke(id,'job_list')
  await sleep(2200)
  assert.deepEqual(heartbeat(),beats)
  const output = first+'\n'+last
  const stream = name=>[...output.matchAll(new RegExp(id+' '+name+' (\\d+)','g'))].map(m=>Number(m[1]))
  const out = stream('stdout'), err = stream('stderr')
  const summary = {id,host:sdk.pid,jobId,start,beats,stdout:out,stderr:err,settlement:final,exit:os.exited,
    completed:lines(file('completed')),stable:true}
  save(id,summary)
  check(lines(file('started')).length===1 && start.tag===id,'Duplicate or wrong workload')
  check(jobs(id).length===2 && final.jobId===jobId && final.owner===id && final.producerReported,'Lifecycle mismatch')
  check(roster.includes(jobId+' [pwsh] '+final.status),'Missing final roster entry')
  check(!output.includes('output was dropped'),'Truncated output')
  assert.deepEqual(beats,Array.from({length:beats.length},(_,i)=>i+1))
  if (n===1) {
    check(beats.length===ticks && os.exited.code===0 && final.status==='completed' &&
      final.cause==='producer' && final.detail==='exit code: 0','Unexpected natural outcome')
    assert.deepEqual(summary.completed,[id+' '+ticks])
    assert.deepEqual(out,beats)
    assert.deepEqual(err,beats)
  } else {
    check(final.status==='killed' && final.cause==='kill' && !summary.completed.length &&
      beats.length<ticks, 'Missing evidence of cancellation')
  }
  record('timeline',{sessionId:id,host:sdk.pid,pass:true})
  console.log('PASS T05-0'+n,jobId,final.status,'pid',start.pid,'ticks',beats.length)
}
try {
  const init = await rpc('initialize',{cwd,provider:'deepseek-official',model:'deepseek-v4-flash'})
  check(init.serverInfo.name==='deepseek-harness-sdk-runtime','Unexpected SDK server')
  save('environment',{node:process.version,os:process.platform,profile:'sdk',host:sdk.pid,server:init.serverInfo,
    permission:env.DSH_PERMISSION_MODE,provider:'local fixture',started:now()})
  await invoke('inventory-'+randomBytes(6).toString('hex'))
  check(inventory && required.every(t=>inventory.includes(t)),'Incomplete tool inventory')
  const schema = JSON.parse(readFileSync(join(evidence,'tools.json'))).schemas
  check(schema.find(t=>t.name==='pwsh').input.properties.run_in_background.type==='boolean','No background support')
  console.log('Inventory',inventory.length,required.join(' '))
  await control(1)
  await control(2)
  check(!violation && sdk.exitCode===null,'SDK continuity failed')
} catch (error) {
  const safe = text=>text.replaceAll(env.DEEPSEEK_API_KEY,'[redacted]').replaceAll(user,'<user>')
  console.error('FAILED',safe(String(error.message)),safe(diagnostic.slice(-1200)))
  record('timeline',{failed:true,reason:safe(String(error.message)).slice(0,300)})
  process.exitCode=1
} finally {
  // No exit injection. On a diagnostic failure let the bounded workload finish first.
  while (active && Date.now()<active.until && !jobs(active.id).some(e=>e.type==='job/settled')) await sleep(500)
  if (sdk.exitCode===null && sdk.stdin.writable) {
    await rpc('shutdown')
    check(await closed===0,'SDK cleanup failed')
  }
  mock.close()
  mock.closeAllConnections()
}
