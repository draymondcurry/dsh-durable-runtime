// T08-01..30 on Windows. Each batch uses new, isolated test profiles.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { arch, release, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { batchOne } from './batch-1.mjs'
import { batchFour, answerApproval } from './batch-4.mjs'
import { batchThree } from './batch-3.mjs'
import { batchTwo } from './batch-2.mjs'
import { credential, waitFor } from './binding-controller.mjs'
import { tool, absent, makeReader, checkTurn, checkLifecycle } from './session-check.mjs'

const here = import.meta.dirname
const profile = 't08-session', plugin = 'dsh-durable-session-probe'
const sha = '22a53e17f6b4c38096bfa655da76c46f2f9887b3'
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const read = path => JSON.parse(readFileSync(path,'utf8'))
const key = () => 't08-'+randomBytes(8).toString('hex')
const utc = () => new Date().toISOString()
const check = (value, reason) => { if (!value) throw Error(reason) }
check(process.platform==='win32' && process.version==='v26.15.1','Expected the Windows T01 Node build')
check(process.argv.length===5 && /^--batch-[1-4]$/.test(process.argv[4]),'Expected <T01 src> <pwsh.exe> --batch-[1-4]')
const batch = Number(process.argv[4].at(-1))
const src = resolve(process.argv[2]), pwsh = resolve(process.argv[3])
const cli = join(src,'apps/cli/lib/bin.js'), deps = join(src,'apps/cli/node_modules/@deepseek-ai')
const guard = new URL('../t07/loopback.mjs',import.meta.url).href
const launch = ['--import',guard,cli]
const sdk = [...launch,'--profile',profile]
const root = mkdtempSync(join(tmpdir(),'dsh-t08-'))
console.log('Evidence root',root)
function dir(name) {
  const path = join(root,name)
  mkdirSync(path,{recursive:true})
  return path
}
const evidence = dir('evidence'), cwd = dir('workspace'), home = dir('home'), user = dir('user')
const stage = dir('packages/probe')
function store(label,path,workspace,home) {
  const profileDir = join(home,'profiles',profile)
  return {label,root:path,cwd:workspace,home,profileDir,installed:join(profileDir,'node_modules',plugin),
    turns:[],executions:new Map()}
}
const main = store('main',root,cwd,home)
const fresh = store('fresh',dir('fresh'),dir('fresh/workspace'),dir('fresh/home'))
const modelKey = randomBytes(16).toString('hex')
const secrets = new Set([modelKey])
function protect(value) {
  check(/^[a-f0-9]{64}$/.test(value) && !secrets.has(value),'Invalid or repeated credential')
  secrets.add(value)
}
const inspect = text => {
  check(![...secrets].some(v=>text.includes(v)) && !/Bearer\s+[a-f0-9]{64}/i.test(text),'Credential in output')
  return text
}
const save = (name,value) => writeFileSync(join(evidence,name+'.json'), inspect(JSON.stringify(value,null,2))+'\n')
const log = (name,value) => appendFileSync(join(evidence,name+'.jsonl'),inspect(JSON.stringify({utc:utc(),ms:Math.round(performance.now()),...value}))+'\n')
const timeline = (event,fields={}) => log('timeline',{event,...fields})
let active,baseline,problem,modelRequests=0
const allInstances = new Set()
const remember = error => { problem ??= error }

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
    !existsSync(main.profileDir) && !existsSync(fresh.profileDir) && existsSync(join(src,'node_modules/.bin/pnpm.CMD')),'Invalid isolated build or profile')
  const inputs = ['package.json','pnpm-lock.yaml','vendor/cordis/package.json','apps/cli/package.json',
    'apps/cli/tests/profiles/sdk/fixtures/messages-response.ts','packages/boot/plugin-manager/src/install-spec.ts',
    'packages/boot/plugin-manager/src/operations.ts','packages/bundle/base/cordis.patch.yml',
    'packages/bundle/sdk-app/cordis.patch.yml','packages/core/agent-loop/src/agent.ts',
    ...['index','schema','json-schema','pipeline','batch','contracts'].map(file=>'packages/core/tools/src/'+file+'.ts'),
    ...['core/agent/src/types','core/agent/src/runtime-types','core/agent/src/index','core/agent-loop/src/index',
      'core/session/src/fork','core/session/src/session','core/tools/src/registry','core/tools/src/error-codes',
      'interaction/permission-presets/src/index','interaction/user-approval/src/index','interaction/user-approval/src/types',
      'sandbox/sandbox-policy/src/session-mode','sdk/server/tests/approval.spec',
      'core/session/src/types','core/session/src/repair','core/session-store/src/index','core/session-data/src/data',
      'session/session-data-persisted/src/index','session/session-persistence/src/errors','sdk/protocol/src/transport',
      'session/session-persistence-jsonl/src/index','session/session-persistence-jsonl/src/lease',
      'session/session-persistence-jsonl/src/win32','sdk/server/tests/resume.spec'].map(f=>'packages/'+f+'.ts'),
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
  save('environment',{utc:utc(),batch,os:release(),arch:arch(),node:process.version,...versions,sha,profile,pwsh:processInfo(process.pid).pwsh,
    controller:process.pid,concurrency:1,permission:env.DSH_PERMISSION_MODE,model:'local Messages fixture',inputs:hashes,
    cliHash:hash(cli),pnpmHash:pnpm})
}

function build() {
  const entry = join(stage,'dist/index.js'), config = join(root,'tsconfig.json')
  const declarations = name=>realpathSync(join(deps,name,'lib/types/index.d.ts'))
  writeFileSync(config,JSON.stringify({extends:join(here,'probe/tsconfig.json'),compilerOptions:{
    outDir:dirname(entry),typeRoots:[join(src,'node_modules/@types')],paths:{
      '@deepseek-ai/dsh-agent':[declarations('dsh-agent')],'@deepseek-ai/dsh-session':[declarations('dsh-session')],
      '@deepseek-ai/cordis':[declarations('cordis')],'@deepseek-ai/dsh-tools':[declarations('dsh-tools')],
      '@deepseek-ai/dsh-permission-presets':[join(src,'packages/interaction/permission-presets/lib/types/index.d.ts')],
    },
  }}))
  run('compile',[join(src,'node_modules/typescript/bin/tsc'),'--project',config,'--pretty','false'])
  for (const file of ['package.json','cordis.patch.yml']) copyFileSync(join(here,'probe',file),join(stage,file))
  const files = ['sdk-driver.mjs','batch-1.mjs','batch-2.mjs','batch-3.mjs','session-check.mjs',
    'isolation-check.mjs','probe/src/derived.ts','batch-4.mjs','probe/src/approval.ts','never.patch.yml',
    'binding-controller.mjs','identity-service.mjs','probe/src/identity.ts',
    '../t07/loopback.mjs','probe/tsconfig.json','probe/src/index.ts',
    'probe/package.json','probe/cordis.patch.yml','../t05/read-history.mjs']
  save('build',{sources:Object.fromEntries(files.map(file=>[file,hash(join(here,file))])),entry:hash(entry),
    identity:hash(join(stage,'dist/identity.js')),derived:hash(join(stage,'dist/derived.js')),
    approval:hash(join(stage,'dist/approval.js'))})
}

let messagesResponse, parseEntryYaml
function configuration(store,mode,packageEnv) {
  const {profileDir,installed} = store
  const init = mode==='baseline' ? ['--from-default-profile','sdk'] : []
  const rows = parseEntryYaml(run(store.label+'-'+mode+'-dump',[...sdk,...init,'--dump-config'],packageEnv))
  const config = rows.map(r=>[r.id,r.name,!!r.disabled])
  for (const id of ['tools','tool-registry-native','tool-jobs','sdk-jsonrpc-server','timeout-policy']) {
    check(config.some(([key,,disabled])=>key===id && !disabled),'Missing '+id)
  }
  if (batch===4) for (const id of ['approval','permission','sandbox-policy']) {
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
    assert.equal(hash(join(installed,'dist/derived.js')),hash(join(stage,'dist/derived.js')))
    assert.equal(hash(join(installed,'dist/identity.js')),hash(join(stage,'dist/identity.js')))
    assert.equal(hash(join(installed,'dist/approval.js')),hash(join(stage,'dist/approval.js')))
  } else {
    check(!spec && !existsSync(installed) && !bundles.includes(plugin),'Unexpected baseline package')
  }
  save(store.label+'-'+mode+'-profile',{config,bundles,installed:present,spec:spec?.replace(root.replaceAll('\\','/'),'<sample>')})
  return {config,bundles}
}

function environment(store) {
  return {...env,DSH_HOME:store.home,DSH_AGENTS_HOME:join(store.root,'agents')}
}
async function install(store,control) {
  const packageEnv = {...environment(store),Path:join(src,'node_modules/.bin')+';'+env.Path,
    PNPM_HOME:dir('pnpm'),CI:'true',pnpm_config_offline:'true',pnpm_config_ignore_scripts:'true',NODE_OPTIONS:'--import='+guard}
  const initial = configuration(store,'baseline',packageEnv)
  if (control) {
    const id = key()
    await host('baseline',store,h=>h.turn(id,{baseline:true}))
    await history(store,id,'baseline')
  }
  run(store.label+'-add',[...launch,'plugin','--profile',profile,'add','file:'+stage,'--offline','--ignore-scripts'],packageEnv)
  const after = configuration(store,'installed',packageEnv)
  assert.deepEqual(after.bundles,[...initial.bundles,plugin])
  assert.deepEqual(after.config.filter(([id])=>id!==plugin),initial.config)
}

const history = makeReader({run,inspect,hash,save,timeline,src,reader:join(here,'../t05/read-history.mjs')})

// Collect only process identity, never the command line. Recheck the original handle's
// PID, owner, image and creation time immediately before a Host-only interruption.
function processInfo(pid) {
  const code = `
    $ErrorActionPreference='Stop'
    $item=Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$env:T08_PID"
    $held=Get-Process -Id $env:T08_PID
    if ($held.HasExited -or [Math]::Abs(($held.StartTime-$item.CreationDate).TotalMilliseconds) -gt 1) {throw 'Process changed'}
    $sameOwner=$false
    if ($env:T08_CHECK_OWNER -eq '1') {
      $owner=Invoke-CimMethod -InputObject $item -MethodName GetOwnerSid
      $sameOwner=($owner.ReturnValue -eq 0 -and $owner.Sid -ceq [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
      if (!$sameOwner) {throw 'Unverified Windows process owner'}
    }
    [ordered]@{pid=$item.ProcessId; parent=$item.ParentProcessId; created=$item.CreationDate.ToUniversalTime().ToString('o')
      ownerVerified=$sameOwner
      node=($item.ExecutablePath -eq $env:T08_NODE); cli=$item.CommandLine.Contains($env:T08_CLI)
      pwsh=$PSVersionTable.PSVersion.ToString()} | ConvertTo-Json -Compress`
  const r = spawnSync(pwsh,['-NoProfile','-NonInteractive','-Command',code],{...opts,encoding:'utf8',
    timeout:15000,env:{...env,T08_PID:String(pid),T08_CLI:cli,T08_NODE:process.execPath,T08_CHECK_OWNER:batch>=2?'1':'0'}})
  if (r.error) throw r.error
  check(r.status===0,'Windows process observation failed')
  const row = JSON.parse(inspect(r.stdout))
  check(row.pid===pid && row.node && Number.isFinite(Date.parse(row.created)),'Unexpected process identity')
  if (batch>=2) assert.equal(row.ownerVerified,true)
  if (pid!==process.pid) check(row.parent===process.pid && row.cli,'Expected a direct DSH child')
  return row
}

// Only a test marker or a record reference can come from a tool argument.
const operations = ['submit','list','read','cancel']
if (batch===3) operations.push('claim')
const identityTools = batch>=2 ? operations.map(op=>'durable_identity_'+op) : []
function reply({messages,tools}) {
  const t = active
  check(t && !problem && ++t.requests<=(t.baseline ? 1 : 2),'Unexpected model request')
  modelRequests++
  const names = tools.map(x=>x.name).sort()
  if (t.baseline) {
    check(!baseline && !names.includes(tool) && names.length===32 &&
      ['job_list','job_output','job_kill'].every(n=>names.includes(n)),'Unexpected baseline')
    baseline = names
    save('baseline-tools',{names})
  } else {
    assert.deepEqual(names,[...baseline,tool,...identityTools].sort())
    const offered = tools.find(x=>x.name===tool)
    assert.deepEqual(offered.input_schema,{type:'object',properties:{marker:{type:'string'}},required:['marker']})
    const schemas = {}
    for (const name of identityTools) {
      const field = name.endsWith('_claim') ? 'text' : name.endsWith('_list') ? null : name.endsWith('_submit') ? 'marker' : 'recordId'
      schemas[name] = tools.find(x=>x.name===name).input_schema
      assert.deepEqual(schemas[name],field ? {type:'object',properties:{[field]:{type:'string'}},required:[field]} :
        {type:'object',properties:{}})
    }
    if (t.turn===1 && t.requests===1) save(t.host+'-tools',{names,offered,schemas})
  }
  timeline('model',{host:t.host,sessionId:t.sessionId,callId:t.callId,request:t.requests,tools:names.length})
  if (t.requests===1) {
    check(JSON.stringify(messages.at(-1)).includes(t.prompt),'Wrong model prompt')
    if (t.priorClaim) {
      const {prompt,text,callId} = t.priorClaim
      const blocks = messages.slice(0,-1).filter(m=>m.role==='user').flatMap(m=>m.content)
      assert.ok(blocks.some(b=>b.type==='text' && b.text.includes(prompt)))
      const results = blocks.filter(b=>b.type==='tool_result' && b.tool_use_id===callId)
      assert.equal(results.length,1)
      assert.equal(results[0].is_error,false)
      assert.equal(results[0].content[0].text,text)
      timeline('untrusted-in-history',{sessionId:t.sessionId,callId:t.callId,claimId:callId})
    }
    if (t.unanswered) {
      const prior = messages.filter(m=>m.role==='user').flatMap(m=>m.content)
        .filter(b=>b.type==='tool_result' && b.tool_use_id===t.unanswered)
      assert.equal(prior.length,1)
      assert.equal(prior[0].is_error,true)
      assert.match(prior[0].content[0].text,/outcome is unknown/i)
      timeline('unknown-in-model-history',{host:t.host,sessionId:t.sessionId,callId:t.unanswered})
    }
    if (!t.baseline) return messagesResponse({type:'tool_use',id:t.callId,name:t.name,input:t.input},'tool_use')
  } else {
    const blocks = role => messages.filter(m=>m.role===role).flatMap(m=>m.content)
    const uses = blocks('assistant').filter(b=>b.type==='tool_use' && b.id===t.callId)
    const results = blocks('user').filter(b=>b.type==='tool_result' && b.tool_use_id===t.callId)
    check(!t.lost && uses.length===1 && uses[0].name===t.name && results.length===1,'Missing or unexpected model result')
    assert.deepEqual(uses[0].input,t.input)
    const [r] = results
    check(r.is_error===!!t.error && r.content.length===1 && r.content[0].type==='text','Unexpected tool result')
    t.text = r.content[0].text
    if (!t.op) {
      const value = JSON.parse(t.text)
      assert.match(value.instance,/^a08-[a-f0-9]{16}$/)
      assert.deepEqual(value,{ok:true,marker:t.marker,instance:value.instance})
      t.instance = value.instance
    } else if (t.blocked) {
      assert.equal(t.text,'Error: '+t.error)
    } else if (t.info) {
      assert.equal(t.text,'Error: invalid arguments: Expected only the T08 operation parameters')
    } else if (t.error) assert.equal(t.text,'Error: T08_'+t.error)
    log('model-results',{host:t.host,sessionId:t.sessionId,callId:t.callId,marker:t.marker,text:t.text,error:r.is_error})
    if (t.interrupt) return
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
    if (!response) {
      active.held = res
      active.notify?.()
      return
    }
    res.writeHead(200,{'content-type':'text/event-stream'}).end(response)
  } catch (error) {
    remember(error)
    res.writeHead(400).end()
  }
})

async function host(label,store,exercise,service,policy) {
  const childEnv = {...environment(store),DEEPSEEK_API_KEY:modelKey}
  if (service) {
    childEnv.T07_HTTP_PORT = String(service.port)
    childEnv.T08_APPROVAL = batch===4 ? (policy.restricted ? 'restricted' : 'ask') : 'identity-only'
  }
  if (batch===3 && service) {
    childEnv.T08_ISOLATION = '1'
    childEnv.T07_TRACE_TCP = '1'
  }
  const args = [...sdk]
  if (batch===4 && service) {
    childEnv.T07_TRACE_TCP = '1'
    if (policy.preset==='read-only') childEnv.DSH_PERMISSION_MODE = 'read-only'
    if (policy.preset==='t08-never') args.push('--patch',join(here,'never.patch.yml'))
  }
  const child = spawn(process.execPath,args,{...opts,cwd:store.cwd,env:childEnv,
    stdio:service ? ['pipe','pipe','pipe','ipc'] : 'pipe'})
  const closed = once(child,'close')
  const pending = new Map(), events = []
  let ticket = 0, identity
  const h = {label,pid:child.pid,instances:{},interrupted:false,turns:[],traces:[],resumed:new Set(),policy:{},
    activity:()=>[events.length,h.traces.filter(e=>e.sessionId).length,modelRequests]}
  function fail(error) {
    remember(error)
    for (const waiter of pending.values()) waiter.reject(error)
    if (active?.host===label) active.notify?.()
  }
  child.on('close',()=>{if (pending.size) fail(Error('Host closed with pending RPC'))})
  if (service) child.on('message',m=>{
    try { credential(child,h,active,m) } catch (error) { fail(error) }
  })
  child.stdin.on('error',fail)
  createInterface({input:child.stderr}).on('line',line=>{
    try {
      inspect(line)
      check(!line.includes('T07 blocked') && !line.includes('skipping profile bundle'),'Blocked destination or skipped plugin')
      if (line.startsWith('T07_TCP ')) {
        const tcp = JSON.parse(line.slice(8))
        assert.equal(tcp.pid,child.pid)
        assert.equal(tcp.port,service.port)
        assert.ok(active?.host===label && active.op && !active.local && active.delivered)
        active.tcp.push(tcp.event)
        log('tcp',{host:label,callId:active.callId,...tcp})
        return
      }
      if (!line.startsWith('T08 ')) return
      const trace = JSON.parse(line.slice(4))
      check(trace.pid===child.pid && Number.isFinite(Date.parse(trace.utc)),'Invalid lifecycle trace')
      if (trace.event==='apply') {
        assert.equal(realpathSync(fileURLToPath(trace.entry)),realpathSync(join(store.installed,'dist/index.js')))
        assert.equal(realpathSync(fileURLToPath(trace.tools)),realpathSync(join(deps,'dsh-tools/lib/index.js')))
        delete trace.entry
        delete trace.tools
        trace.entryMatches = trace.hostToolsMatch = true
      }
      if (trace.event==='execute') {
        assert.ok(!store.executions.has(trace.callId))
        store.executions.set(trace.callId,trace)
      }
      h.traces.push(trace)
      log('agent-lifecycle',{host:label,...trace})
    } catch (error) { fail(error) }
  })
  createInterface({input:child.stdout}).on('line',line=>{
    try {
      const m = JSON.parse(inspect(line))
      if (m.method==='subagent.started') {
        assert.equal(batch,3)
        h.children.push(m.params)
        timeline('subagent.started',{host:label,...m.params})
      } else if (m.method==='approval/request' && policy) {
        const write = frame=>child.stdin.write(JSON.stringify(frame)+'\n')
        answerApproval(active,m,write,log).catch(error=>{
          write({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:'approval failed'}})
          fail(error)
        })
      } else if (m.method==='session.event') {
        const e = m.params.event
        if (policy && ['permission/preset','sandbox/mode','approval/policy'].includes(e.type)) {
          assert.equal(m.params.sessionId,active.sessionId)
          Object.assign(h.policy,e.data)
          return
        }
        if (policy && ['approval/asked','approval/decided'].includes(e.type)) {
          assert.equal(m.params.sessionId,active.sessionId)
          active.approval.events.push(e)
          return
        }
        if (!['tool/call','tool/result','turn/end'].includes(e.type)) return
        check(active?.host===label && active.sessionId===m.params.sessionId,'Unexpected or misrouted Session event')
        events.push(e)
        active.notify?.()
      } else if (m.method && m.id!==undefined) {
        child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'not approved'}})+'\n')
        throw Error('Unexpected SDK request')
      } else if (pending.has(m.id)) pending.get(m.id).resolve(m)
    } catch (error) { fail(error) }
  })
  async function rpc(method,params={},expectedError) {
    const id = ++ticket
    const waiter = Promise.withResolvers()
    pending.set(id,waiter)
    const timer = setTimeout(()=>waiter.reject(Error('SDK timeout '+method)),90000)
    try {
      child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')
      const m = await waiter.promise
      const error = m.error && {code:m.error.code,message:m.error.message.replaceAll(root,'<sample>').replaceAll(src,'<build>')}
      timeline('rpc',{host:label,id,method,sessionId:params.sessionId,error})
      if (expectedError) {
        assert.deepEqual(error,{code:-32603,message:expectedError})
        assert.equal(m.result,undefined)
      } else if (error) throw Error(method+' failed: '+error.message)
      return m.result
    } finally { clearTimeout(timer); pending.delete(id) }
  }
  if (batch===3) {
    h.subjects = new Map()
    h.children = []
    h.derived = async (sessionId,recordId)=>{
      assert.ok(!active && label==='shared' && h.subjects.has(sessionId))
      const offset = h.traces.length
      child.send({event:'derived',sessionId,recordId})
      const done = await waitFor(()=>problem || h.traces.slice(offset)
        .find(t=>['derived-done','derived-failed'].includes(t.event)),'derived checks')
      if (problem) throw problem
      if (done.event==='derived-failed') throw Error('Derived check failed '+done.phase+' '+done.location)
      await waitFor(()=>h.children.length,'subagent.started')
      assert.equal(done.sessionId,sessionId)
      assert.equal(new Set(done.ids).size,3)
      assert.deepEqual(h.children,[{parentSessionId:sessionId,childSessionId:done.ids[1]}])
      const rows = h.traces.slice(offset)
      const checks = rows.filter(t=>t.event==='derived-check')
      assert.equal(checks.length,20)
      assert.equal(done.checks,20)
      for (const id of done.ids) {
        assert.ok(!h.subjects.has(id))
        const pair = rows.filter(t=>t.sessionId===id && t.event!=='derived-check')
        assert.deepEqual(pair.map(t=>t.event),['created','disposed'])
        assert.equal(pair[0].instance,pair[1].instance)
      }
      assert.equal(rows.length,27)
      // Root lifecycle assertions still apply in full to every SDK turn.
      h.traces.splice(offset,rows.length)
      return {...done,checks}
    }
  }
  h.denied = (method,sessionId,message)=>rpc(method,{sessionId},message)
  h.resume = async sessionId=>{
    check(!h.traces.some(e=>e.sessionId===sessionId),'Agent already present before resume')
    assert.deepEqual(await rpc('session/resume',{sessionId}),{})
    h.resumed.add(sessionId)
  }
  h.turn = async (sessionId,{baseline=false,interrupt,op,input,caseId,error,token,lost=false,local,prompt,priorClaim,approval}={})=>{
    check(!active && !problem,'Unexpected overlap or prior failure')
    const offset = events.length
    const args = op ? input : {marker:key()}
    const t = {host:label,sessionId,prompt:prompt ?? key(),priorClaim,local,tcp:[],
      approval,blocked:local==='policy',info:local==='invalid' ? {name:'ToolArgsError',code:'INVALID_ARGS'} : approval?.info,
      instance:local ? (h.subjects ? h.subjects.get(sessionId).identity : h.identity).instance : undefined,
      requests:0,baseline,interrupt:!!interrupt,
      op,caseId,error,token,lost,input:args,marker:args.marker,name:op ? 'durable_identity_'+op : tool,
      turn:1+store.turns.filter(e=>e.sessionId===sessionId).length,...baseline ? {} : {callId:key()}}
    if (!h.turns.length && h.resumed.has(sessionId)) {
      t.unanswered = store.turns.find(x=>x.sessionId===sessionId && x.lost)?.callId
    }
    active = t
    try {
      await rpc('session/prompt',{sessionId,contentBlocks:[{type:'text',text:t.prompt}]})
      if (lost) {
        assert.ok(interrupt && service && op==='submit')
        await waitFor(()=>{
          if (problem) throw problem
          return events.length===offset+1 && service.audits.some(a=>a.callId===t.callId && a.held && a.creates===1)
        },'committed submit without SDK receipt')
      } else if (interrupt) {
        // Wait for both SDK events and the real model follow-up; the streams race.
        const ready = Promise.withResolvers()
        const timer = setTimeout(()=>ready.reject(Error('Missed interruption window')),15000)
        t.notify = ()=>{
          if (problem) ready.reject(problem)
          if (t.held && events.length>=offset+2) ready.resolve()
        }
        t.notify()
        try { await ready.promise } finally { clearTimeout(timer) }
      } else await rpc('session/wait',{sessionId})
      if (problem) throw problem
      checkTurn(t,events.slice(offset),log)
      if (batch>=3 && op && !t.blocked) {
        await waitFor(()=>problem || (store.executions.has(t.callId) && (local || t.tcp.length>=2)),'plugin execution')
        if (problem) throw problem
        assert.deepEqual(t.tcp,local ? [] : ['attempt','connected'])
      }
      if (!baseline) {
        h.turns.push(t)
        store.turns.push(t)
      }
      if (interrupt) {
        await interrupt()
        const live = processInfo(child.pid)
        assert.deepEqual(live,identity)
        const window = lost ? events.length===offset+1 && !service.abandoned.length && t.requests===1 :
          !t.held.destroyed && !t.held.headersSent && events.length===offset+2
        check((service ? ['normal','pending'].includes(label) : label==='interrupted') && window &&
          !problem && child.exitCode===null && child.signalCode===null && !child.killed &&
          h.traces.some(e=>e.event==='execute' && e.sessionId===sessionId && e.callId===t.callId &&
            e.instance===t.instance && e.liveAgent && e.liveSession),'Missed verified Host-only window')
        log('process',{event:'host-only',label,...live,sessionId,callId:t.callId,finalReplySent:false,
          window:lost?'service-committed':'tool-result-persisted'})
        // Only the direct ChildProcess created here, never a PID-based or tree operation.
        h.interrupted = child.kill('SIGKILL')
        check(h.interrupted,'Host-only interruption failed')
        await closed
      }
      return t
    } finally {
      if (t.held && !h.interrupted) t.held.destroy()
      delete t.held
      delete t.notify
      delete t.token
      active = undefined
    }
  }
  try {
    identity = processInfo(child.pid)
    h.verifiedOwner = identity.ownerVerified
    log('process',{event:'started',label,...identity})
    timeline('started',{host:label,store:store.label,pid:h.pid})
    const init = await rpc('initialize',{cwd:store.cwd,provider:'deepseek-official',model:'deepseek-v4-flash',
      ...policy && {approvalRequests:policy.channel}})
    assert.equal(init.serverInfo.name,'deepseek-harness-sdk-runtime')
    await exercise(h)
  } finally {
    try {
      if (!h.interrupted) {
        check(child.exitCode===null && child.stdin.writable,'Host exited before shutdown')
        await rpc('shutdown')
      }
    } finally {
      child.stdin.end()
      const [code,signal] = await closed
      log('process',{event:'exit',label,pid:h.pid,code,signal})
      timeline('exit',{host:label,pid:h.pid,code,signal})
      if (h.interrupted) check(signal==='SIGKILL' || code===1,'Unexpected Host-only exit')
      else assert.deepEqual([code,signal],[0,null])
    }
  }
  if (problem) throw problem
  checkLifecycle(h,allInstances)
  console.log('Checked',label,h.pid,h.turns.length,'calls')
  return h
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
  build()
  const readControl = (path,id,name)=>JSON.parse(run('read-control-'+name,
    ['--permission','--allow-fs-read=*','--allow-addons',join(here,'../t05/read-history.mjs'),src,path,id,'','--turns']))
  const rig = {key,main,fresh,install,host,history,absent,save,env,cwd,log,timeline,protect,remember,readControl}
  const verdict = await [batchOne,batchTwo,batchThree,batchFour][batch-1](rig)
  if (problem) throw problem
  const calls = [...main.turns,...fresh.turns]
  const missing = calls.filter(t=>t.lost)
  assert.equal(missing.length,batch===2 ? 1 : 0)
  assert.equal(calls.length,batch===1 ? 12 : batch===2 ? 5+verdict.results.reduce((n,r)=>n+r.requests,0)
    : batch===3 ? 5+verdict.channels['sdk-http']+verdict.channels.local : 5+verdict.operations)
  assert.equal(new Set(calls.map(t=>t.callId)).size,calls.length)
  const probes = calls.filter(t=>!t.op)
  assert.equal(new Set(probes.map(t=>t.marker)).size,probes.length)
  assert.equal(modelRequests,1+calls.length*2-missing.length)
  assert.equal(allInstances.size,batch===1 ? 6 : 5)
  if (batch>=2) {
    // Scan earlier evidence again once all short-lived credentials are known.
    for (const file of readdirSync(evidence)) inspect(readFileSync(join(evidence,file),'utf8'))
  }
  return {...verdict,calls:calls.length,instances:allInstances.size,modelRequests}
}

try {
  const verdict = await runBatch()
  save('verdict',verdict)
  console.log('T08 batch',batch,'PASS',verdict)
} catch (error) {
  const cause = problem ?? error
  const clean = text => [...secrets].reduce((v,k)=>v.replaceAll(k,'[redacted]'),text).replaceAll(process.execPath,'<node>')
    .replaceAll(root,'<sample>').replaceAll(src,'<build>').replaceAll(here,'<driver>')
  const message = clean(String(cause.message)).slice(0,520)
  const location = cause.stack?.match(/(?:sdk-driver|batch-[1-4]|session-check|isolation-check|binding-controller)\.mjs:\d+:\d+/)?.[0]
  save('verdict',{batch,failed:true,message,location})
  console.error('T08 batch',batch,'failed',message,location)
  process.exitCode = 1
} finally {
  model.close()
  model.closeAllConnections()
}
