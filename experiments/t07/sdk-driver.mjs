// T07-01..23 on Windows. The model response is scripted, HTTP always crosses a process boundary.
import assert from 'node:assert/strict'
import { fork, spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as reservePort } from 'node:net'
import { arch, release, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'
import { cases, refused, verifyFailures } from './batch-2.mjs'
import { recovery, reconnect, removed, directEcho, verifyLifecycle } from './batch-3.mjs'
import { checkPackage } from './package-check.mjs'

const here = import.meta.dirname
const profile = 't07-http', plugin = 'dsh-durable-http-probe', tool = 'durable_http_probe'
const sha = '22a53e17f6b4c38096bfa655da76c46f2f9887b3'
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const read = path => JSON.parse(readFileSync(path,'utf8'))
const key = () => 't07-'+randomBytes(8).toString('hex')
const utc = () => new Date().toISOString()
const check = (value, reason) => { if (!value) throw Error(reason) }
check(process.platform==='win32' && process.version==='v26.15.1','Expected the Windows T01 Node build')
check(process.argv.length===5 && ['--batch-1','--batch-2','--batch-3'].includes(process.argv[4]),
  'Expected <T01 src> <pwsh.exe> --batch-1, --batch-2 or --batch-3')
const batch = Number(process.argv[4].at(-1))
const src = resolve(process.argv[2]), pwsh = resolve(process.argv[3])
const cli = join(src,'apps/cli/lib/bin.js'), deps = join(src,'apps/cli/node_modules/@deepseek-ai')
const guard = new URL('loopback.mjs',import.meta.url).href
const launch = ['--import',guard,cli]
const sdk = [...launch,'--profile',profile]
const root = mkdtempSync(join(tmpdir(),'dsh-t07-'))
console.log('Evidence root',root)
function dir(name) {
  const path = join(root,name)
  mkdirSync(path,{recursive:true})
  return path
}
const evidence = dir('evidence'), cwd = dir('workspace'), home = dir('home'), user = dir('user')
const profileDir = join(home,'profiles',profile), stage = dir('packages/probe')
const installed = join(profileDir,'node_modules',plugin)
const modelKey = randomBytes(16).toString('hex'), token = randomBytes(32).toString('hex')
const refusedToken = randomBytes(32).toString('hex')
const sensitive = [modelKey,token,refusedToken,'T07_PRIVATE_BODY']
function inspect(text) {
  check(!sensitive.some(value=>text.includes(value)),'Credential or restricted response body in output')
  return text
}
const save = (name,value) => writeFileSync(join(evidence,name+'.json'), inspect(JSON.stringify(value,null,2))+'\n')
const log = (name,value) => appendFileSync(join(evidence,name+'.jsonl'),inspect(JSON.stringify({utc:utc(),...value}))+'\n')
const timeline = (event,fields={}) => log('timeline',{event,...fields})
const audits = []
let active, baseline, problem
const remember = error => { problem ??= error }

// T07-04/05. Join by identities, never by arrival order between IPC, stderr and JSON-RPC.
function verifyExchanges(turns,traces,service) {
  assert.equal(turns.length,4)
  assert.equal(audits.length,4)
  assert.equal(new Set(turns.map(t=>t.callId)).size,4)
  assert.equal(new Set(turns.map(t=>t.marker)).size,4)
  assert.equal(new Set(audits.map(a=>a.receipt)).size,4)
  assert.deepEqual(traces.map(t=>t.event),['apply','registered',...turns.flatMap(()=>['execute','request','response'])])
  for (const [i,t] of turns.entries()) {
    const a = audits[i]
    check(a.pid===service.pid && a.ordinal===i+1 && a.method==='POST' && a.path==='/t07/echo' &&
      a.authenticated===true && a.status===200 && a.marker===t.marker && /^r07-[0-9a-f]{16}$/.test(a.receipt),
      'Incomplete service audit')
    const group = traces.slice(2+3*i,5+3*i)
    for (const entry of group) {
      check(entry.callId===t.callId && entry.marker===t.marker,'Unmatched plugin trace')
    }
    check(group[0].agent && group[1].port===service.port && group[2].status===200 &&
      group[2].receipt===a.receipt,'Wrong HTTP exchange')
    assert.deepEqual(JSON.parse(t.returned),{ok:true,marker:t.marker,receipt:a.receipt})
  }
}

// T07-06. Only compare appended SDK receipts to the persisted prefix, after Host exit.
function verifyHistory(mode,sessionId,turns) {
  const sessions = join(home,'sessions')
  const files = readdirSync(sessions,{recursive:true}).filter(f=>
    basename(dirname(f))===sessionId && basename(f)==='session.v4.jsonl.zstd')
  assert.equal(files.length,1)
  const file = join(sessions,files[0]), before = hash(file)
  const raw = inspect(zstdDecompressSync(readFileSync(file)).toString('utf8'))
  const [, ...rows] = raw.trimEnd().split('\n').map(JSON.parse)
  const pairs = rows.filter(row=>row.type==='tool/call' || row.type==='tool/result')
  assert.deepEqual(pairs,turns.flatMap(t=>t.pair))
  const history = JSON.parse(run('read-'+mode,['--permission','--allow-fs-read=*','--allow-addons',
    join(here,'../t05/read-history.mjs'),src,root,sessionId,'','--turns']))
  assert.equal(hash(file),before)
  assert.equal(rows.length,history.count)
  check(history.id===sessionId && history.sameCwd && !history.jobs.length && !history.memoryOnly.length,
    'Unexpected persisted Session')
  assert.deepEqual(history.calls,turns.map(t=>({seq:t.call,callId:t.callId,tool:t.name,input:t.input})))
  assert.deepEqual(history.receipts,turns.map(t=>({seq:t.result,callId:t.callId,error:!!t.expected,
    ...t.info ? {code:t.info.code} : {},text:t.returned})))
  assert.deepEqual(history.turns.map(t=>t.reason),Array(turns.length || 1).fill('completed'))
  save(mode+'-history',history)
  timeline('read-history',{mode,sessionId,count:history.count,receipts:history.receipts.length,
    compressedSha256:before,unchanged:true,credentialsAbsent:true})
}

function textOf(blocks) {
  check(blocks.length===1 && blocks[0].type==='text','Expected one text block')
  return blocks[0].text
}
function verifyTurn(t,events) {
  assert.deepEqual(events.map(e=>e.type),t.callId ? ['tool/call','tool/result','turn/end'] : ['turn/end'])
  assert.equal(events.at(-1).data.reason.kind,'completed')
  assert.equal(t.requests,t.callId ? 2 : 1)
  if (!t.callId) return
  const [call,result] = events
  const msg = result.data.message
  check(call.data.name===t.name && call.data.callId===t.callId && msg.toolCallId===t.callId &&
    result.surfaceOp==='append' && result.data.turn===call.data.turn && result.data.step===call.data.step &&
    call.data.turn===t.index && call.seq<result.seq,'Unmatched tool events')
  assert.deepEqual(result.sourceEventSeqs,[call.seq])
  assert.deepEqual(JSON.parse(call.data.arguments),t.input)
  assert.equal(msg.isError,!!t.expected)
  assert.equal(t.modelError,!!t.expected)
  assert.equal(textOf(msg.content),t.returned)
  t.pair = [call,result]
  t.call = call.seq
  t.result = result.seq
  log('sdk-results',{sessionId:t.sessionId,caseId:t.caseId,callId:t.callId,turn:call.data.turn,step:call.data.step,
    name:t.name,marker:t.marker,call:t.call,result:t.result,sourceEventSeqs:result.sourceEventSeqs,
    error:msg.isError,info:result.data.error,text:textOf(msg.content)})
  // Ordinary transport errors have no native DSH error code.
  assert.deepEqual(result.data.error,t.info)
  if (t.expected) assert.equal(t.returned,t.expected)
}

// The child environment is independent of user credentials, proxy settings and daily profiles.
const { SystemRoot, WINDIR, ComSpec, PATHEXT, ProgramFiles, ProgramData, SystemDrive } = process.env
const temp = dir('temp')
const env = {
  SystemRoot, WINDIR, ComSpec, PATHEXT, ProgramFiles, ProgramData, SystemDrive,
  Path:[dirname(process.execPath),dirname(pwsh),join(SystemRoot,'System32'),SystemRoot].join(';'),
  HOME:user, USERPROFILE:user, APPDATA:dir('appdata'), LOCALAPPDATA:dir('local'), TEMP:temp, TMP:temp,
  DSH_HOME:home, DSH_AGENTS_HOME:dir('agents'), DSH_PRIMARY_RUNTIME:'', DSH_TELEMETRY_DISABLED:'1',
  DSH_PERMISSION_MODE:'workspace-write', GIT_OPTIONAL_LOCKS:'0', GIT_CEILING_DIRECTORIES:root,
}
const opts = {cwd,windowsHide:true}
function run(label,args,childEnv=env) {
  const result = spawnSync(process.execPath,args,{...opts,env:childEnv,encoding:'utf8',maxBuffer:4*1024*1024})
  if (result.error) throw result.error
  const output = inspect(result.stdout), warnings = inspect(result.stderr)
  const blocked = warnings.includes('T07 blocked')
  timeline('command',{label,exit:result.status,blocked,peerWarning:/peer dep/i.test(output+warnings)})
  if (label==='compile' && result.status) console.error(output.replaceAll(src,'<build>').replaceAll(root,'<sample>'))
  check(!blocked && result.status===0 && !warnings.includes('skipping profile bundle'),label+' failed')
  return output
}

function preflight() {
  check(existsSync(pwsh) && !existsSync(join(src,'.git')) && !existsSync(join(src,'.env')) &&
    !existsSync(profileDir) && existsSync(join(src,'node_modules/.bin/pnpm.CMD')),'Invalid isolated build or profile')
  const inputs = ['package.json','pnpm-lock.yaml','vendor/cordis/package.json','apps/cli/package.json',
    'apps/cli/tests/profiles/sdk/fixtures/messages-response.ts','packages/boot/plugin-manager/src/install-spec.ts',
    'packages/boot/plugin-manager/src/operations.ts','packages/bundle/base/cordis.patch.yml',
    'packages/bundle/sdk-app/cordis.patch.yml','packages/core/agent-loop/src/agent.ts',
    ...['index','schema','json-schema','pipeline','batch','contracts'].map(file=>'packages/core/tools/src/'+file+'.ts'),
    'packages/guard/timeout-policy/src/index.ts','packages/guard/timeout-policy/tests/timeout-policy.spec.ts',
    'packages/sdk/protocol/src/types.ts','packages/sdk/server/src/index.ts','packages/sdk/server/src/server.ts',
    'packages/llm/llm-deepseek/src/config.ts','packages/llm/llm-deepseek/src/serialize.ts','packages/jobs/tool-jobs/src/index.ts']
  const hashes = {}
  for (const file of inputs) {
    hashes[file] = hash(join(src,file))
    assert.equal(hashes[file],hash(resolve(here,'../../../deepseek-harness',file)),file)
  }
  const pnpm = hash(join(src,'node_modules/pnpm/dist/pnpm.mjs'))
  assert.equal(pnpm,'e3738fda08262f74611d7a1ffc11b3e87fa52b466c07eb73211d179ebcb98810')
  assert.equal(hash(cli),'d35e3bd512c438ff509e4b0d0a39fc63d07076d340ea9d6a2a848c3a7c7e74ce')
  const version = folder => read(join(src,folder,'package.json')).version
  const versions = {dsh:version(''),cordis:version('vendor/cordis'),pnpm:version('node_modules/pnpm'),
    typescript:version('node_modules/typescript')}
  assert.deepEqual(versions,{dsh:'0.3.0-rc.4',cordis:'4.2.1',pnpm:'11.28.5',typescript:'6.0.3'})
  save('environment',{utc:utc(),batch,os:release(),arch:arch(),node:process.version,...versions,sha,profile,
    controller:process.pid,concurrency:1,toolTimeoutMs:2000,model:'local Messages fixture',inputs:hashes,
    cliHash:hash(cli),pnpmHash:pnpm})
}

function build() {
  const entry = join(stage,'dist/index.js'), config = join(root,'tsconfig.json')
  const declarations = name=>realpathSync(join(deps,name,'lib/types/index.d.ts'))
  writeFileSync(config,JSON.stringify({extends:join(here,'probe/tsconfig.json'),compilerOptions:{
    outDir:dirname(entry),typeRoots:[join(src,'node_modules/@types')],paths:{
      '@deepseek-ai/cordis':[declarations('cordis')],'@deepseek-ai/dsh-tools':[declarations('dsh-tools')],
    },
  }}))
  run('compile',[join(src,'node_modules/typescript/bin/tsc'),'--project',config,'--pretty','false'])
  for (const file of ['package.json','cordis.patch.yml']) copyFileSync(join(here,'probe',file),join(stage,file))
  const files = ['sdk-driver.mjs','batch-2.mjs','batch-3.mjs','package-check.mjs',
    'http-service.mjs','loopback.mjs','probe/tsconfig.json','probe/src/index.ts',
    'probe/package.json','probe/cordis.patch.yml','../t05/read-history.mjs']
  save('build',{sources:Object.fromEntries(files.map(file=>[file,hash(join(here,file))])),entry:hash(entry)})
}

let messagesResponse, parseEntryYaml
function configuration(mode,packageEnv) {
  const init = mode==='baseline' ? ['--from-default-profile','sdk'] : []
  const rows = parseEntryYaml(run(mode+'-dump',[...sdk,...init,'--dump-config'],packageEnv))
  const config = rows.map(r=>[r.id,r.name,!!r.disabled])
  for (const id of ['tools','tool-registry-native','tool-jobs','sdk-jsonrpc-server','timeout-policy']) {
    check(config.some(([key,,disabled])=>key===id && !disabled),'Missing '+id)
  }
  const manifest = read(join(profileDir,'package.json'))
  const bundles = manifest.dsh.profile.bundles, spec = manifest.dependencies?.[plugin]
  const present = mode==='installed'
  assert.deepEqual(config.filter(([id])=>id===plugin),present ? [[plugin,plugin,false]] : [])
  if (present) {
    assert.equal(spec,'file:'+stage.replaceAll('\\','/'))
    check(lstatSync(installed).isDirectory() && !lstatSync(installed).isSymbolicLink(),
      'Expected file: installation in profile')
    assert.equal(hash(join(installed,'dist/index.js')),hash(join(stage,'dist/index.js')))
  } else {
    check(!spec && !existsSync(installed) && !bundles.includes(plugin),'Unexpected baseline package')
  }
  save(mode+'-profile',{config,bundles,installed:present,spec:spec?.replace(root.replaceAll('\\','/'),'<sample>')})
  const packageState = batch===3 ? checkPackage({mode,profileDir,plugin,stage,run,save}) : undefined
  return {config,bundles,packageState}
}

// Serve no tool result here. Only the follow-up request can supply it.
function reply({messages,tools}) {
  const t = active
  check(t && !problem && ++t.requests<=(t.callId ? 2 : 1),'Unexpected model request')
  const names = tools.map(x=>x.name).sort(), offered = tools.find(x=>x.name===tool)
  if (!t.callId) {
    check(!baseline && !offered && names.length===32 && ['job_list','job_output','job_kill'].every(n=>names.includes(n)),
      'Unexpected SDK baseline')
    baseline = names
    save('baseline-tools',{names})
  } else if (t.hostMode==='removed') {
    assert.deepEqual(names,baseline)
    assert.equal(offered,undefined)
    if (t.index===1 && t.requests===1) save('removed-tools',{names})
  } else {
    assert.deepEqual(names,[...baseline,tool].sort())
    assert.deepEqual(offered.input_schema,{type:'object',properties:{marker:{type:'string'}},required:['marker']})
    if (t.index===1 && t.requests===1) save(t.hostMode+'-tools',{names,offered})
  }
  timeline('model',{sessionId:t.sessionId,caseId:t.caseId,index:t.index,callId:t.callId,request:t.requests,tools:names.length,visible:!!offered})
  if (t.requests===1) {
    check(JSON.stringify(messages.at(-1)).includes(t.prompt),'Wrong model prompt')
    if (t.callId) return messagesResponse({type:'tool_use',id:t.callId,name:t.name,input:t.input},'tool_use')
  } else {
    const blocks = role => messages.filter(m=>m.role===role).flatMap(m=>m.content)
    const uses = blocks('assistant').filter(b=>b.type==='tool_use' && b.id===t.callId)
    const results = blocks('user').filter(b=>b.type==='tool_result' && b.tool_use_id===t.callId)
    check(uses.length===1 && uses[0].name===t.name && results.length===1,'Missing model result')
    assert.deepEqual(uses[0].input,t.input)
    t.modelError = results[0].is_error
    t.returned = textOf(results[0].content)
    if (t.name==='job_list') assert.equal(t.returned,'(no background jobs)')
    else if (!t.expected) {
      const value = JSON.parse(t.returned)
      check(value.ok===true && value.marker===t.marker && /^r07-[a-f0-9]{16}$/.test(value.receipt),'Invalid model receipt')
    }
    log('model-results',{sessionId:t.sessionId,caseId:t.caseId,callId:t.callId,marker:t.marker,error:t.modelError,text:t.returned})
  }
  return messagesResponse({type:'text',text:'done'},'end_turn')
}
const model = createServer(async (req,res)=>{
  try {
    check(req.method==='POST' && req.url==='/v1/messages','Unexpected model route')
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    const response = reply(JSON.parse(inspect(body)))
    res.writeHead(200,{'content-type':'text/event-stream'}).end(response)
  } catch (error) {
    remember(error)
    res.writeHead(400).end()
  }
})

async function session(service,plan=[{}],prepare,mode=!service ? 'baseline' : service.pid ? 'installed' : 'refused') {
  const sessionId = key(), events = [], turns = [], traces = [], tcp = []
  const childEnv = {...env,DEEPSEEK_API_KEY:modelKey}
  if (service) Object.assign(childEnv,{T07_HTTP_PORT:String(service.port),
    T07_HTTP_TOKEN:service.pid ? token : refusedToken,T07_TRACE_TCP:batch===1 ? '0' : '1'})
  const host = spawn(process.execPath,sdk,{...opts,env:childEnv})
  const closed = once(host,'close')
  const pending = new Map()
  let ticket = 0
  timeline('host-start',{mode,sessionId,pid:host.pid})
  const fail = error => {
    remember(error)
    for (const rpc of pending.values()) rpc.reject(error)
  }
  host.on('close',()=>{ if (pending.size) fail(Error('Unexpected Host exit')) })
  host.stdin.on('error',fail)
  createInterface({input:host.stderr}).on('line',line=>{
    try {
      inspect(line)
      check(!line.includes('T07 blocked') && !line.includes('skipping profile bundle'),'Blocked connection or skipped package')
      if (line.startsWith('T07_TCP ')) {
        const trace = JSON.parse(line.slice(8))
        check(trace.pid===host.pid && trace.port===service.port,'Unknown TCP connection')
        tcp.push(trace)
        log('tcp',{sessionId,...trace})
        return
      }
      if (!line.startsWith('T07 ')) return
      const trace = JSON.parse(line.slice(4))
      check(trace.pid===host.pid && Number.isFinite(Date.parse(trace.utc)),'Invalid plugin trace')
      if (trace.event==='apply') {
        assert.equal(realpathSync(fileURLToPath(trace.entry)),realpathSync(join(installed,'dist/index.js')))
        assert.equal(realpathSync(fileURLToPath(trace.tools)),realpathSync(join(deps,'dsh-tools/lib/index.js')))
        delete trace.entry
        delete trace.tools
        trace.entryMatches = trace.hostToolsMatch = true
      }
      log('plugin-lifecycle',{sessionId,...trace})
      traces.push(trace)
    } catch (error) { fail(error) }
  })
  createInterface({input:host.stdout}).on('line',line=>{
    try {
      const m = JSON.parse(inspect(line))
      if (m.method==='session.event' && m.params.sessionId===sessionId) {
        const e = m.params.event
        if (['tool/call','tool/result','turn/end'].includes(e.type)) events.push(e)
      } else if (m.method && m.id!==undefined) {
        host.stdin.write(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'not approved'}})+'\n')
        throw Error('Unexpected SDK request')
      } else if (pending.has(m.id)) {
        const p = pending.get(m.id)
        if (m.error) p.reject(Error(p.method+' failed '+m.error.code))
        else p.resolve(m.result)
      }
    } catch (error) { fail(error) }
  })
  async function rpc(method,params={}) {
    const id = ++ticket
    let timer
    try {
      return await new Promise((resolve,reject)=>{
        pending.set(id,{method,resolve,reject})
        timer = setTimeout(()=>reject(Error('SDK timeout '+method)),90000)
        host.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')
      })
    } finally { clearTimeout(timer); pending.delete(id) }
  }
  try {
    if (service) check(host.pid!==service.pid && host.pid!==process.pid,'Process identity collision')
    const init = await rpc('initialize',{cwd,provider:'deepseek-official',model:'deepseek-v4-flash'})
    assert.equal(init.serverInfo.name,'deepseek-harness-sdk-runtime')
    for (const [i,spec] of plan.entries()) {
      const offset = events.length
      const turn = {sessionId,index:i+1,prompt:key(),requests:0,name:tool,hostMode:mode,...spec}
      if (service) {
        turn.callId = key()
        turn.input ??= {marker:key()}
        turn.marker = turn.input.marker
      }
      if (prepare) await prepare(turn)
      active = turn
      await rpc('session/prompt',{sessionId,contentBlocks:[{type:'text',text:turn.prompt}]})
      await rpc('session/wait',{sessionId})
      active = undefined
      if (problem) throw problem
      verifyTurn(turn,events.slice(offset))
      if (service) turns.push(turn)
    }
  } finally {
    active = undefined
    try {
      check(host.exitCode===null && host.stdin.writable,'Host exited before shutdown')
      await rpc('shutdown')
      timeline('shutdown-ack',{mode,pid:host.pid,sessionId})
    } finally {
      host.stdin.end()
      const [code,signal] = await closed
      timeline('host-exit',{mode,pid:host.pid,code,signal})
      assert.deepEqual([code,signal],[0,null])
    }
  }
  if (problem) throw problem
  if (!service) assert.deepEqual(traces,[])
  assert.equal(events.length,service ? 3*plan.length : 1)
  verifyHistory(mode,sessionId,turns)
  return {turns,traces,sessionId,pid:host.pid,tcp}
}

async function installedSession(packageEnv,initial) {
  const child = fork(join(here,'http-service.mjs'),[],{...opts,env:{...env,T07_HTTP_TOKEN:token},
    execArgv:[],silent:true})
  const closed = once(child,'close')
  let stopped, service, result, pendingReply
  let expectedRequests = 0
  async function exchange(message,expected) {
    check(!pendingReply && child.connected && child.exitCode===null,'Service unavailable')
    pendingReply = Promise.withResolvers()
    const timer = setTimeout(()=>pendingReply.reject(Error('Missing service '+expected)),10000)
    try {
      child.send(message)
      const ack = await pendingReply.promise
      check(ack.event===expected && ack.requests===expectedRequests,'Unexpected service reply or HTTP count')
      return ack
    } finally {
      clearTimeout(timer)
      pendingReply = undefined
    }
  }
  async function arm({caseId,mode,callId}) {
    const ack = await exchange({event:'arm',caseId,mode},'armed')
    check(ack.caseId===caseId && ack.mode===mode,'Unexpected HTTP plan before '+caseId)
    timeline('armed',{caseId,mode,callId,requests:ack.requests})
    if (mode!=='guard') expectedRequests++
  }
  async function snapshot(checkpoint) {
    const status = await exchange({event:'snapshot',checkpoint},'snapshot')
    check(status.checkpoint===checkpoint && status.port===service.port && status.listening===true,
      'Service no longer listening on original port')
    log('service-snapshots',status)
    timeline('snapshot',{checkpoint,pid:status.pid,instanceId:status.instanceId,requests:status.requests})
  }
  for (const stream of [child.stdout,child.stderr]) {
    stream.on('data',()=>remember(Error('Unexpected HTTP service output')))
  }
  child.on('message',msg=>{
    try {
      check(msg.pid===child.pid && Number.isFinite(Date.parse(msg.utc)),'Invalid service process')
      if (service) check(msg.instanceId===service.instanceId && msg.startedAt===service.startedAt,'Service instance changed')
      if (msg.event==='audit') {
        log('http-audit',msg)
        audits.push(msg)
      } else if (msg.event==='armed' || msg.event==='snapshot') {
        check(pendingReply,'Unsolicited service acknowledgement')
        pendingReply.resolve(msg)
      } else if (msg.event==='stopped') {
        stopped = msg
        timeline('service-stopped',{pid:msg.pid,requests:msg.requests,redirectHits:msg.redirectHits})
      } else check(msg.event==='ready' && !service,'Unexpected service IPC')
    } catch (error) {
      remember(error)
      pendingReply?.reject(error)
    }
  })
  try {
    const [ready] = await once(child,'message',{signal:AbortSignal.timeout(10000)})
    service = ready
    check(service.event==='ready' && service.pid!==process.pid && Number.isInteger(service.port) &&
      service.port>0 && service.port!==model.address().port,'Invalid HTTP endpoint')
    assert.match(service.instanceId,/^svc-[a-f0-9]{16}$/)
    assert.equal(new Date(service.startedAt).toISOString(),service.startedAt)
    timeline('service-ready',{pid:service.pid,port:service.port,modelPort:model.address().port,
      instanceId:service.instanceId,startedAt:service.startedAt})
    if (batch===3) {
      await snapshot('before-host')
      const first = await session(service,recovery,arm)
      await snapshot('after-host-exit')
      await arm({caseId:'T07-21',mode:'echo'})
      const direct = await directEcho(service.port,token,key())
      save('controller-echo',direct)
      timeline('controller-echo',direct)
      await snapshot('after-controller')
      const second = await session(service,reconnect,arm,'reconnected')
      await snapshot('after-new-host')
      run('remove',[...launch,'plugin','--profile',profile,'remove',plugin],packageEnv)
      const clean = configuration('removed',packageEnv)
      assert.deepEqual(clean.config,initial.config)
      assert.deepEqual(clean.bundles,initial.bundles)
      await snapshot('after-remove')
      const absent = await session(service,removed,arm,'removed')
      await snapshot('after-removed-host')
      assert.deepEqual(configuration('after-removed',packageEnv),clean)
      result = {first,direct,second,absent}
    } else {
      result = batch===1 ? await session(service,Array(4).fill({})) : await session(service,cases(key,service.port),arm)
    }
  } finally {
    if (child.connected) {
      if (service) child.send({event:'stop'})
      else child.disconnect()
    }
    const [code,signal] = await closed
    timeline('service-exit',{pid:child.pid,code,signal})
    assert.deepEqual([code,signal],[0,null])
  }
  if (problem) throw problem
  assert.equal(stopped?.requests,batch===1 ? 4 : expectedRequests)
  assert.equal(stopped.redirectHits,0)
  if (batch===3) return verifyLifecycle(result,service,audits,save)
  if (batch===1) verifyExchanges(result.turns,result.traces,service)
  else verifyFailures(result,service,audits,log)
  return {host:result.pid,service:service.pid,sessionId:result.sessionId,requests:stopped.requests}
}

// T07-10 uses a separate Host and disposable credential. Release the reserved port
// just before prompting. Never contact a known service or count an HTTP error as refusal.
async function refusedSession() {
  const reservation = reservePort(socket=>socket.destroy())
  reservation.listen(0,'127.0.0.1')
  await once(reservation,'listening')
  const target = {port:reservation.address().port}
  try {
    const result = await session(target,[refused],async turn=>{
      const closed = once(reservation,'close')
      reservation.close()
      await closed
      timeline('port-released',{port:target.port,caseId:turn.caseId,callId:turn.callId})
    })
    verifyFailures(result,target,[],log)
    return {refusedHost:result.pid,refusedSession:result.sessionId}
  } finally {
    if (reservation.listening) reservation.close()
  }
}

async function runBatch() {
  preflight()
  const fixture = await import(pathToFileURL(join(src,'apps/cli/tests/profiles/sdk/fixtures/messages-response.ts')))
  messagesResponse = fixture.messagesResponse
  const yaml = await import(pathToFileURL(join(deps,'cordis-plugin-include/lib/index.js')))
  parseEntryYaml = yaml.parseEntryYaml
  model.listen(0,'127.0.0.1')
  await once(model,'listening')
  env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:'+model.address().port
  const packageEnv = {...env,Path:join(src,'node_modules/.bin')+';'+env.Path,PNPM_HOME:dir('pnpm'),CI:'true',
    pnpm_config_offline:'true',pnpm_config_ignore_scripts:'true',NODE_OPTIONS:'--import='+guard}
  const initial = configuration('baseline',packageEnv)
  const control = await session()
  console.log('T07-01 baseline',baseline.length,'tools')
  build()
  run('add',[...launch,'plugin','--profile',profile,'add','file:'+stage,'--offline','--ignore-scripts'],packageEnv)
  const after = configuration('installed',packageEnv)
  assert.deepEqual(after.bundles,[...initial.bundles,plugin])
  assert.deepEqual(after.config.filter(([id])=>id!==plugin),initial.config)
  const sample = await installedSession(packageEnv,initial)
  const extra = batch===2 ? await refusedSession() : {}
  let passed = ['T07-01','T07-02','T07-03','T07-04','T07-05','T07-06']
  if (batch===2) {
    const results = readFileSync(join(evidence,'case-results.jsonl'),'utf8').trim().split('\n').map(JSON.parse)
    assert.equal(new Set(results.map(r=>r.caseId)).size,26)
    passed = [...new Set(results.map(r=>r.caseId.split('.')[0]))].sort()
    assert.deepEqual(passed,Array.from({length:11},(_,i)=>'T07-'+String(i+7).padStart(2,'0')))
  }
  if (batch===3) passed = ['T07-18','T07-19','T07-20','T07-21','T07-22','T07-23']
  return {batch,passed,baselineHost:control.pid,baselineSession:control.sessionId,...sample,...extra}
}

try {
  const verdict = await runBatch()
  save('verdict',verdict)
  console.log('T07 batch',batch,'PASS',verdict)
} catch (error) {
  const cause = problem ?? error
  const message = sensitive.reduce((text,value)=>text.replaceAll(value,'[redacted]'),String(cause.message))
    .replaceAll(process.execPath,'<node>').replaceAll(root,'<sample>').replaceAll(src,'<build>').split('\n')[0].slice(0,180)
  const location = cause.stack?.match(/(?:sdk-driver|batch-[23]|package-check)\.mjs:\d+:\d+/)?.[0]
  save('verdict',{batch,failed:true,message,location})
  console.error('T07 batch',batch,'failed',message,location)
  process.exitCode = 1
} finally {
  model.close()
  model.closeAllConnections()
}
