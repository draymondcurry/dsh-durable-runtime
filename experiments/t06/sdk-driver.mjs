// Windows T06. Default: overlays. --batch-2: errors and lifecycle. --batch-3: local bundle CLI.
// --t06-13-r1: independent file: acceptance check. --batch-3 still checks link: cleanup.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'

assert.equal(process.platform, 'win32')
const src = resolve(process.argv[2])
const pwsh = resolve(process.argv[3])
assert.ok(process.argv.length===4 || (process.argv.length===5 && ['--batch-2','--batch-3','--t06-13-r1'].includes(process.argv[4])))
const second = process.argv[4]==='--batch-2'
const r1 = process.argv[4]==='--t06-13-r1'
const third = process.argv[4]==='--batch-3' || r1
const profile = r1 ? 't06-file-r1' : third ? 't06-package' : 'sdk'
const cli = join(src,'apps/cli/lib/bin.js')
const deps = join(src,'apps/cli/node_modules/@deepseek-ai')
const here = import.meta.dirname
const tool = 'durable_probe'
const plugin = 'dsh-durable-probe'
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
assert.ok(existsSync(pwsh) && !existsSync(join(src,'.git')) && !existsSync(join(src,'.env')))
assert.equal(hash(cli),'d35e3bd512c438ff509e4b0d0a39fc63d07076d340ea9d6a2a848c3a7c7e74ce')
const { messagesResponse } = await import(pathToFileURL(join(src,'apps/cli/tests/profiles/sdk/fixtures/messages-response.ts')))
const { parseEntryYaml, stringifyEntryYaml } = await import(pathToFileURL(join(deps,'cordis-plugin-include/lib/index.js')))
const root = mkdtempSync(join(tmpdir(),'dsh-t06-'))
console.log('Evidence root',root)
function dir(name) {
  const path = join(root,name)
  mkdirSync(path,{recursive:true})
  return path
}
const evidence = dir('evidence'), cwd = dir('workspace'), home = dir('home'), user = dir('user'), temp = dir('temp')
const profileDir = join(home,'profiles',profile)
const stage = third ? join(root,'packages') : join(profileDir,'t06')
const packageDir = join(stage,'probe')
const entry = join(packageDir,third ? 'dist/index.js' : 'index.js')
const save = (name,value) => writeFileSync(join(evidence,name+'.json'),JSON.stringify(value,null,2))
const record = (name,value) => appendFileSync(join(evidence,name+'.jsonl'),
  JSON.stringify({utc:new Date().toISOString(),...value})+'\n')
const key = () => 't06-'+randomBytes(8).toString('hex')
const check = (value,reason) => { if (!value) throw Error(reason) }
const launcher = ['--import',new URL('../t05/loopback.mjs',import.meta.url).href,cli]
const common = [...launcher,'--profile',profile]
let baseline, active, failure

// Simulate only the model. Never return a tool result from this server.
function reply({messages,tools}) {
  const turn = active
  check(turn && !failure && ++turn.requests <= (turn.callId ? 2 : 1),'Unplanned model request')
  const names = tools.map(t=>t.name).sort()
  const offered = tools.find(t=>t.name===tool)
  if (!baseline) {
    check(turn.mode==='baseline' && !offered,'Unexpected baseline')
    baseline = names
    save('baseline-tools',{names})
  }
  if (second || third) for (const name of ['job_list','job_output','job_kill']) check(names.includes(name),'Missing '+name)
  if (turn.hidden) {
    assert.deepEqual(names,baseline)
  } else if (turn.callId) {
    assert.deepEqual(names,[...baseline,tool].sort())
    check(offered.description && offered.input_schema.type==='object','Incomplete tool declaration')
    assert.deepEqual(offered.input_schema.required,['marker'])
    assert.deepEqual(Object.keys(offered.input_schema.properties),['marker'])
    assert.equal(offered.input_schema.properties.marker.type,'string')
    if (turn.index===1 && turn.requests===1) save(turn.mode+'-tools',{names,offered})
  }
  record('timeline',{mode:turn.mode,sessionId:turn.sessionId,callId:turn.callId,index:turn.index,request:turn.requests,tools:names.length,visible:!!offered})
  if (turn.requests===1) {
    check(JSON.stringify(messages.at(-1)).includes(turn.prompt),'Wrong prompt')
    if (turn.callId) return messagesResponse({type:'tool_use',id:turn.callId,name:turn.name,input:turn.input},'tool_use')
  } else {
    const blocks = role=>messages.filter(m=>m.role===role).flatMap(m=>m.content)
    const uses = blocks('assistant').filter(b=>b.type==='tool_use' && b.id===turn.callId)
    const results = blocks('user').filter(b=>b.type==='tool_result' && b.tool_use_id===turn.callId)
    check(uses.length===1 && uses[0].name===turn.name && results.length===1,'Missing tool exchange in follow-up')
    assert.deepEqual(uses[0].input,turn.input)
    turn.returned = textOf(results[0].content)
    record('model-results',{mode:turn.mode,callId:turn.callId,error:!!results[0].is_error,text:turn.returned})
    assert.equal(!!results[0].is_error,!!turn.code)
    if (turn.code) check(turn.returned.length>0,'Empty rejection')
    else if (turn.name==='job_list') assert.equal(turn.returned,'(no background jobs)')
    else assert.deepEqual(JSON.parse(turn.returned),{ok:true,marker:turn.input.marker,source:tool})
  }
  return messagesResponse({type:'text',text:'done'},'end_turn')
}
function textOf(blocks) {
  check(blocks.length===1 && blocks[0].type==='text','Expected one text block')
  return blocks[0].text
}
const mock = createServer(async (req,res)=>{
  if (req.method!=='POST' || req.url!=='/v1/messages') return res.writeHead(404).end()
  try {
    let body = ''
    req.setEncoding('utf8')
    for await (const part of req) body += part
    const message = reply(JSON.parse(body))
    res.writeHead(200,{'content-type':'text/event-stream'}).end(message)
  } catch (error) {
    failure ??= error
    res.writeHead(400).end()
  }
})
await new Promise(resolve=>mock.listen(0,'127.0.0.1',resolve))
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

const opts = {cwd,env,windowsHide:true}
const safe = value=>String(value).replaceAll(env.DEEPSEEK_API_KEY,'[redacted]').replaceAll(root,'<sample>').replaceAll(root.replaceAll('\\','/'),'<sample>').replaceAll(src,'<build>')
function run(args,label) {
  const result = spawnSync(process.execPath,args,{...opts,encoding:'utf8',maxBuffer:4*1024*1024})
  if (result.error) throw result.error
  if (result.status!==0) throw Error(label+' failed: '+safe(result.stderr || result.stdout).slice(0,1200))
  return result.stdout
}
function build() {
  // Only map declarations for tsc. Emitted ESM must resolve the host package on its own.
  mkdirSync(dirname(entry),{recursive:true})
  const config = join(root,'tsconfig.json')
  const declarations = name=>realpathSync(join(deps,name,'lib/types/index.d.ts'))
  writeFileSync(config,JSON.stringify({
    extends:join(here,'probe/tsconfig.json'),
    compilerOptions:{outDir:dirname(entry),typeRoots:[join(src,'node_modules/@types')],paths:{
      '@deepseek-ai/cordis':[declarations('cordis')],
      '@deepseek-ai/dsh-tools':[declarations('dsh-tools')],
    }},
  }))
  run([join(src,'node_modules/typescript/bin/tsc'),'--project',config,'--pretty','false'],'TypeScript')
  copyFileSync(join(here,'probe/package.json'),join(packageDir,'package.json'))
  if (third) {
    copyFileSync(join(here,'probe/cordis.patch.yml'),join(packageDir,'cordis.patch.yml'))
  } else {
    copyFileSync(join(here,'overlay.patch.yml'),join(stage,'relative.yml'))
    writeFileSync(join(stage,'absolute.yml'),stringifyEntryYaml([{insert:[{id:plugin,name:entry}]}]))
  }
  save('build',{node:process.version,cli:hash(cli),source:hash(join(here,'probe/src/index.ts')),entry:hash(entry)})
  console.log('TypeScript compiled',hash(entry))
}
function overlay(mode) {
  const args = ['--patch',join(stage,mode+'.yml')]
  const rows = parseEntryYaml(run([...common,...args,'--dump-config'],'dump-config'))
  const selected = ['tools','tool-registry-native','tool-jobs','sdk-jsonrpc-server',plugin].map(id=>{
    const matches = rows.filter(row=>row.id===id)
    check(matches.length===1 && !matches[0].disabled,'Missing, disabled or duplicate config row '+id)
    const name = matches[0].name
    if (id===plugin) assert.equal(name,pathToFileURL(entry).href)
    return {id,name:id===plugin ? 'file:<profile>/t06/probe/index.js' : name}
  })
  save(mode+'-config',{rows:rows.length,selected})
  console.log('T06-02',mode,'config rows',rows.length)
  return args
}

async function awaitCheck(traces,sessionId,index) {
  for (let retry=0;retry<200;retry++) {
    if (failure) throw failure
    const failed = traces.find(t=>t.event==='failed')
    if (failed) throw Error('Lifecycle check '+index+': '+failed.message)
    if (traces.some(t=>t.event==='ready' && t.index===index && t.sessionId===sessionId)) return
    await new Promise(resolve=>setTimeout(resolve,25))
  }
  throw Error('No lifecycle acknowledgement for turn '+index)
}

async function session(mode,args,plan,boot=common,expectedEntry=entry) {
  const sessionId = key()
  const host = spawn(process.execPath,[...boot,...args],opts)
  const pending = new Map(), events = [], traces = []
  let ticket = 0, diagnostic = ''
  const skips = []
  record('timeline',{mode,sessionId,host:host.pid})
  const closed = new Promise(resolve=>host.on('close',(code,signal)=>{
    record('timeline',{mode,host:host.pid,code,signal})
    for (const req of pending.values()) req.reject(Error('Unexpected SDK closure'))
    resolve({code,signal})
  }))
  host.on('error',e=>{failure ??= e})
  host.stdin.on('error',e=>{failure ??= e})
  createInterface({input:host.stderr}).on('line',line=>{
    if (!line.startsWith('T06 ')) {
      if (third && line.includes('skipping profile bundle')) {
        skips.push(safe(line))
        record('package-cli',{mode,host:host.pid,warning:safe(line)})
      }
      if (line.includes('T05 blocked')) failure ??= Error('Network guard triggered')
      diagnostic = (diagnostic+'\n'+safe(line)).slice(-1100)
      return
    }
    try {
      const trace = JSON.parse(line.slice(4))
      check(trace.pid===host.pid,'Trace from wrong process')
      if (trace.event==='apply') {
        assert.equal(realpathSync(fileURLToPath(trace.entry)),realpathSync(expectedEntry))
        assert.equal(realpathSync(fileURLToPath(trace.tools)),realpathSync(join(deps,'dsh-tools/lib/index.js')))
        delete trace.entry
        delete trace.tools
        trace.entryMatches = trace.hostToolsMatch = true
      }
      record('plugin-lifecycle',{mode,...trace})
      traces.push(trace)
    } catch (e) { failure ??= e }
  })
  createInterface({input:host.stdout}).on('line',line=>{
    try {
      const m = JSON.parse(line)
      if (m.method==='session.event' && m.params.sessionId===sessionId) {
        const e = m.params.event
        if (['tool/call','tool/result','turn/end'].includes(e.type)) events.push(e)
      } else if (m.method && m.id!==undefined) {
        host.stdin.write(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'not approved'}})+'\n')
        throw Error('Unexpected SDK request')
      } else if (pending.has(m.id)) {
        const req = pending.get(m.id)
        if (m.error) req.reject(Error(req.method+' failed '+m.error.code))
        else req.resolve(m.result)
      }
    } catch (e) { failure ??= e }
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

  const patched = mode!=='baseline'
  const calls = [], receipts = []
  try {
    const init = await rpc('initialize',{cwd,provider:'deepseek-official',model:'deepseek-v4-flash'})
    assert.equal(init.serverInfo.name,'deepseek-harness-sdk-runtime')
    for (let index=1; index<=plan.length; index++) {
      const offset = events.length
      const turn = active = {mode,sessionId,index,requests:0,prompt:key(),callId:patched ? key() : undefined,...plan[index-1]}
      await rpc('session/prompt',{sessionId,contentBlocks:[{type:'text',text:turn.prompt}]})
      await rpc('session/wait',{sessionId})
      if (mode==='lifecycle') await awaitCheck(traces,sessionId,index)
      active = undefined
      if (failure) throw failure
      const batch = events.slice(offset)
      assert.deepEqual(batch.map(e=>e.type),patched ? ['tool/call','tool/result','turn/end'] : ['turn/end'])
      assert.equal(batch.at(-1).data.reason.kind,'completed')
      assert.equal(turn.requests,patched ? 2 : 1)
      if (!patched) continue
      const [call,result] = batch
      const {callId,name,input,code} = turn
      const msg = result.data.message
      check(call.data.name===name && call.data.callId===callId && msg.toolCallId===callId &&
        call.data.step===result.data.step && call.data.turn===result.data.turn &&
        result.surfaceOp==='append','Unmatched SDK tool events')
      record('sdk-results',{mode,sessionId,callId,name,input,call:call.seq,result:result.seq,
        turn:call.data.turn,step:call.data.step,error:!!msg.isError,info:result.data.error,text:textOf(msg.content)})
      assert.equal(!!msg.isError,!!code)
      assert.equal(result.data.error?.code,code)
      if (!code) assert.equal(result.data.error,undefined)
      if (code==='INVALID_ARGS') assert.equal(result.data.error.name,'ToolArgsError')
      assert.deepEqual(result.sourceEventSeqs,[call.seq])
      assert.deepEqual(JSON.parse(call.data.arguments),input)
      assert.equal(textOf(msg.content),turn.returned)
      calls.push({seq:call.seq,callId,tool:name,input})
      receipts.push({seq:result.seq,callId,error:!!code,...code ? {code} : {},text:turn.returned})
    }
  } catch (e) {
    console.error('SDK diagnostics',diagnostic)
    throw failure ?? e
  } finally {
    active = undefined
    if (host.exitCode===null && host.stdin.writable) await rpc('shutdown')
    assert.deepEqual(await closed,{code:0,signal:null})
  }
  if (failure) throw failure
  const successes = calls.filter((c,i)=>c.tool===tool && !receipts[i].error)
  assert.equal(new Set(calls.map(c=>c.callId)).size,calls.length)
  assert.equal(new Set(successes.map(c=>c.input.marker)).size,successes.length)
  const executions = traces.filter(t=>t.event==='execute')
  assert.equal(executions.length,successes.length)
  for (const [i,c] of successes.entries()) {
    const t = executions[i]
    const count = mode==='lifecycle' ? [1,2,1][i] : i+1
    check(t.agent && t.callId===c.callId && t.marker===c.input.marker && t.count===count,'Plugin execution mismatch')
  }
  if (third) {
    assert.equal(skips.length,Number(mode==='skipped'))
    if (skips.length) assertMismatch(skips[0],'engines.dsh')
    const installed = r1 ? /^cycle-[0-3]-installed$/.test(mode) : ['installed','file-installed'].includes(mode)
    assert.deepEqual(traces.map(t=>t.event),installed ? ['apply','registered','execute','execute'] : [])
  } else if (mode==='errors') {
    assert.deepEqual(traces.map(t=>t.event),['apply','registered','reject','reject','reject','reject','execute'])
    assert.deepEqual(traces.filter(t=>t.event==='reject').map(t=>[t.callId,t.reason]),
      calls.filter((_,i)=>plan[i].guard).map(c=>[c.callId,'arguments']))
  } else if (mode==='lifecycle') {
    assert.deepEqual(traces.filter(t=>t.event==='check').map(t=>t.test),
      ['missing-tools','duplicate','no-agent','unregister','stale-step','dispose'])
    assert.deepEqual(traces.filter(t=>!['check','ready'].includes(t.event)).map(t=>t.event),
      ['apply','registered','execute','apply','reject','execute','apply','registered','execute'])
    const rejection = traces.find(t=>t.event==='reject')
    assert.equal(rejection.reason,'no-agent')
    assert.equal(rejection.callId,'t06-no-agent')
    assert.deepEqual(traces.filter(t=>t.event==='ready').map(t=>t.index),plan.map((_,i)=>i+1))
  } else {
    assert.deepEqual(traces.map(t=>t.event),patched ? ['apply','registered','execute','execute'] : [])
  }
  const history = JSON.parse(run(['--permission','--allow-fs-read=*','--allow-addons',
    join(here,'../t05/read-history.mjs'),src,root,sessionId,'','--turns'],'read-history'))
  check(history.sameCwd && history.id===sessionId && !history.memoryOnly.length,'Unclosed Session')
  assert.deepEqual(history.calls,calls)
  assert.deepEqual(history.receipts,receipts)
  assert.deepEqual(history.turns.map(t=>t.reason),plan.map(()=>'completed'))
  assert.deepEqual(history.jobs,[])
  save(mode+'-history',history)
  console.log(mode,sessionId,'calls',calls.length,'refusals',receipts.filter(r=>r.error).length,
    'successful probes',successes.length,'persisted events',history.count)
}

const valid = ()=>({name:tool,input:{marker:key()}})
const list = {name:'job_list',input:{}}
const missing = ()=>({...valid(),hidden:true,code:'UNKNOWN_TOOL'})
async function batchTwo() {
  const invalid = (input,guard=false)=>({name:tool,input,guard,code:'INVALID_ARGS'})
  await session('errors',overlay('relative'),[
    list, invalid({}), invalid({marker:42}), invalid({marker:key()+'0'},true),
    ...['owner','command','session_id'].map(field=>invalid({marker:key(),[field]:'ignored'},true)),
    valid(), list,
  ])
  const checks = 'registry-checks.mjs'
  copyFileSync(join(here,checks),join(stage,checks))
  const patch = join(stage,'checks.yml')
  writeFileSync(patch,stringifyEntryYaml([{insert:[{id:'t06-registry-checks',name:'./'+checks}]}]))
  // Deliberately request a tool that is no longer offered. DSH must reject each call.
  await session('lifecycle',['--patch',patch],[
    valid(),valid(),missing(),valid(),missing(),{...list,hidden:true},
  ])
}

const mismatch = '999.0.0'
function assertMismatch(text,field) {
  assert.ok(text.includes('Plugin '+plugin+'@0.0.0 is incompatible with dsh 0.3.0-rc.4'))
  assert.ok(text.includes('requirements '+JSON.stringify({[field]:mismatch})))
  assert.ok(text.includes('Exact-version exemption: not active'))
}

// Resolve by package name without importing it. A new process avoids cached paths across cycles.
function resolveFromProfile(profileDir) {
  const script = `
    const local = require('node:module').createRequire(process.argv[1])
    try { console.log(local.resolve(process.argv[2])) }
    catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error
      console.log(error.code)
    }
  `
  return run(['--permission','--allow-fs-read=*','--input-type=commonjs','-e',script,
    join(profileDir,'package.json'),plugin],'profile resolution').trim()
}

function profileChecks(profile,packageDir,packageEnv,fileSpec=false) {
  const boot = [...launcher,'--profile',profile]
  const profileDir = join(home,'profiles',profile)
  assert.ok(!existsSync(profileDir))
  const manager = [...launcher,'plugin','--profile',profile]
  const spec = fileSpec ? 'file:'+packageDir : packageDir
  const add = [...manager,'add',spec,'--offline','--ignore-scripts']
  const link = join(profileDir,'node_modules',plugin)
  const remove = [...manager,'remove',plugin]
  function command(mode,args,expected=0) {
    const r = spawnSync(process.execPath,args,{...opts,env:packageEnv,encoding:'utf8',maxBuffer:4*1024*1024})
    if (r.error) throw r.error
    const stderr = safe(r.stderr).trim()
    const isDump = args.includes('--dump-config')
    record('package-cli',{profile,mode,exit:r.status,spec:args===add ? safe(spec) : undefined,
      stderr,stdout:isDump ? undefined : safe(r.stdout).trim()})
    check(!stderr.includes('T05 blocked'),'Network guard triggered')
    check(r.status===expected,mode+' exit '+r.status+' '+stderr+' '+(isDump ? '' : safe(r.stdout)))
    return {stdout:r.stdout,stderr}
  }

  let baseRows, baseBundles
  function inspect(mode,selected,skipped=false) {
    const init = baseRows===undefined ? ['--from-default-profile','sdk'] : []
    const {stdout,stderr} = command(mode+'-dump',[...boot,...init,'--dump-config'])
    const rows = parseEntryYaml(stdout)
    const manifest = JSON.parse(readFileSync(join(profileDir,'package.json'),'utf8'))
    const bundles = manifest.dsh.profile.bundles
    const dependency = manifest.dependencies?.[plugin]
    const stat = lstatSync(link,{throwIfNoEntry:false})
    const present = !!stat
    const kind = !stat ? 'absent' : stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'directory' : 'other'
    const files = {}
    for (const name of ['package.json','pnpm-lock.yaml','pnpm-workspace.yaml','compatibility.json','cordis.patch.yml']) {
      const path = join(profileDir,name)
      files[name] = existsSync(path) ? hash(path) : null
    }
    const config = rows.map(r=>[r.id,r.name,!!r.disabled])
    const target = present ? safe(realpathSync(link)) : null
    const entryHash = present ? hash(join(link,'dist/index.js')) : null
    const lock = join(profileDir,'pnpm-lock.yaml')
    const lockHasProbe = existsSync(lock) && readFileSync(lock,'utf8').includes(plugin)
    const state = {profile,bundles,dependency:safe(dependency ?? ''),present,kind,target,entryHash,lockHasProbe,files,config}
    if (r1) {
      assert.ok(fileSpec)
      state.resolution = safe(resolveFromProfile(profileDir))
    }
    save(mode+'-profile',state)
    if (r1) {
      assert.equal(state.resolution,selected ? safe(join(link,'dist/index.js')) : 'MODULE_NOT_FOUND')
    }
    baseRows ??= config
    baseBundles ??= bundles
    assert.deepEqual(bundles,selected ? [...baseBundles,plugin] : baseBundles)
    // Report a physical removal failure after the runtime and independent compatibility checks.
    if (!['removed','final','file-removed'].includes(mode)) assert.equal(present,selected)
    if (present) {
      assert.equal(kind,fileSpec ? 'directory' : 'link')
      assert.equal(realpathSync(link)===realpathSync(packageDir),!fileSpec)
      assert.equal(entryHash,hash(entry))
    }
    if (selected) {
      assert.match(dependency,fileSpec ? /^file:/ : /^link:/)
    } else assert.equal(dependency,undefined)
    assert.equal(files['compatibility.json'],null)
    assert.equal(lockHasProbe,selected)
    assert.equal(stderr.includes('skipping profile bundle'),skipped)
    if (skipped) assertMismatch(stderr,'engines.dsh')
    assert.deepEqual(config.filter(([id])=>id!==plugin),baseRows)
    assert.deepEqual(config.filter(([id])=>id===plugin),selected && !skipped ? [[plugin,plugin,false]] : [])
    console.log(mode,'rows',rows.length,'entry',kind,'skipped',skipped)
    return state
  }

  return {
    inspect,
    add:(mode,expected)=>command(mode,add,expected),
    remove:mode=>command(mode,remove),
    active:mode=>session(mode,[],[valid(),list,valid()],boot,join(link,'dist/index.js')),
    absent:mode=>session(mode,[],[missing(),{...list,hidden:true}],boot),
    checkExemptions:()=>assert.deepEqual(JSON.parse(command('exemptions',[...manager,'version-exemptions']).stdout),{}),
  }
}

async function fileCycles(main,initial) {
  // First installation plus three re-installations in the same profile. Never recreate it.
  let firstInstall, firstRemoval
  for (let i=0;i<=3;i++) {
    const cycle = 'cycle-'+i
    main.add(cycle+'-add')
    const installed = main.inspect(cycle+'-installed',true)
    // pnpm re-appends dependencies after removing the last one. Keep the raw hash in
    // the snapshot and compare every manifest field independent of JSON key order.
    const manifest = JSON.parse(readFileSync(join(profileDir,'package.json'),'utf8'))
    record('r1-manifests',{cycle,manifest:JSON.parse(safe(JSON.stringify(manifest)))})
    const comparable = {...installed,files:{...installed.files,'package.json':manifest}}
    firstInstall ??= comparable
    assert.deepEqual(comparable,firstInstall)
    await main.active(cycle+'-installed')
    main.remove(cycle+'-remove')
    const removed = main.inspect(cycle+'-removed',false)
    // pnpm can leave a new lockfile without this dependency after the first removal.
    firstRemoval ??= removed
    assert.deepEqual(removed,firstRemoval)
    for (const name of ['pnpm-workspace.yaml','cordis.patch.yml']) {
      assert.equal(removed.files[name],initial.files[name])
    }
    await main.absent(cycle+'-removed')
    assert.deepEqual(main.inspect(cycle+'-after-host',false),removed)
  }
}

// Only the generated directory under this run's fresh DSH_HOME may be initialized or changed.
async function batchThree() {
  const bin = join(src,'node_modules/.bin')
  assert.ok(existsSync(join(bin,'pnpm.CMD')))
  const pnpm = JSON.parse(readFileSync(join(src,'node_modules/pnpm/package.json'),'utf8')).version
  assert.equal(pnpm,'11.28.5')
  const packageEnv = {
    ...env, Path:bin+';'+env.Path, PNPM_HOME:dir('pnpm'), CI:'true',
    pnpm_config_offline:'true', pnpm_config_ignore_scripts:'true',
    NODE_OPTIONS:'--import='+launcher[1],
  }
  const main = profileChecks(profile,packageDir,packageEnv,r1)
  const initial = main.inspect('initial',false)
  await session('baseline',[],[{}])
  build()
  const manifest = join(packageDir,'package.json')
  const original = readFileSync(manifest)
  const supported = JSON.parse(original)
  const engine = {...supported,engines:{dsh:mismatch}}
  const peer = structuredClone(supported)
  delete peer.engines
  peer.peerDependencies['@deepseek-ai/dsh-tools'] = mismatch
  save('package-inputs',{profile,pnpm,supported,engine,peer,patch:hash(join(packageDir,'cordis.patch.yml'))})

  let removed
  if (r1) await fileCycles(main,initial)
  else {
    main.add('add')
    main.inspect('installed',true)
    await main.active('installed')
    main.remove('remove')
    removed = main.inspect('removed',false)
    await main.absent('removed')
  }
  assert.deepEqual(readFileSync(manifest),original)
  main.checkExemptions()

  const compatDir = dir('packages/compat')
  mkdirSync(join(compatDir,'dist'))
  for (const file of ['dist/index.js','package.json','cordis.patch.yml']) {
    copyFileSync(join(packageDir,file),join(compatDir,file))
  }
  const compat = profileChecks(r1 ? 't06-file-reject' : 't06-compat',compatDir,packageEnv,r1)
  const testManifest = join(compatDir,'package.json')
  const clean = compat.inspect('clean',false)

  // Only change the manifest of this temporary package. Never grant version exemptions.
  for (const [mode,pkg,field] of [['engine',engine,'engines.dsh'],['peer',peer,'@deepseek-ai/dsh-tools']]) {
    try {
      writeFileSync(testManifest,JSON.stringify(pkg))
      const {stderr} = compat.add(mode+'-denied',1)
      assert.match(stderr,/installation rejected/)
      assert.match(stderr,/nothing was installed/)
      assertMismatch(stderr,field)
      assert.deepEqual(compat.inspect(mode+'-denied',false),clean)
      if (r1) {
        await compat.absent(mode+'-denied')
        assert.deepEqual(compat.inspect(mode+'-after-host',false),clean)
      }
    } finally { writeFileSync(testManifest,original) }
  }
  if (r1) {
    assert.deepEqual(readFileSync(testManifest),original)
    compat.checkExemptions()
    return
  }
  await compat.absent('denied')

  // Exercise the separate startup check with an already linked, subsequently incompatible bundle.
  compat.add('reinstall')
  const before = compat.inspect('reinstalled',true)
  try {
    writeFileSync(testManifest,JSON.stringify(engine))
    const skipped = compat.inspect('skipped',true,true)
    assert.deepEqual(skipped.files,before.files)
    await compat.absent('skipped')
  } finally { writeFileSync(testManifest,original) }
  assert.deepEqual(compat.inspect('restored',true),before)
  compat.remove('cleanup')
  const final = compat.inspect('final',false)
  compat.checkExemptions()
  // Same local package, explicit file: instead of the default directory link.
  const file = profileChecks('t06-file',packageDir,packageEnv,true)
  file.inspect('file-initial',false)
  file.add('file-add')
  file.inspect('file-installed',true)
  await file.active('file-installed')
  file.remove('file-remove')
  const fileRemoved = file.inspect('file-removed',false)
  await file.absent('file-removed')
  file.checkExemptions()
  assert.deepEqual(readFileSync(manifest),original)

  const residuals = [removed,final,fileRemoved].filter(s=>s.present).map(s=>s.profile)
  save('uninstall-check',{residuals})
  assert.deepEqual(residuals,[],'T06-13: node_modules entry remains after CLI remove')
}

try {
  if (third) await batchThree()
  else {
    await session('baseline',[],[{}])
    build()
    if (second) await batchTwo()
    else for (const mode of ['absolute','relative']) await session(mode,overlay(mode),[valid(),valid()])
  }
  console.log(r1 ? 'PASS T06-13-R1' : third ? 'PASS T06-12..14' : second ? 'PASS T06-06..11' : 'PASS T06-01..05')
} catch (e) {
  const reason = safe((failure ?? e).message).slice(0,1300)
  record('timeline',{failed:true,reason})
  console.error('FAILED',reason)
  process.exitCode = 1
} finally {
  mock.close()
  mock.closeAllConnections()
}
