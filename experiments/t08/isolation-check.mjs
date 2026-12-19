// Independent HTTP caller and pre-resume continuity checks for batch three.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { request } from 'node:http'
import { dirname, join, relative, sep } from 'node:path'
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { sessionFiles } from './session-check.mjs'

export async function directRequest(port,callId,op,body,token) {
  const response = await new Promise((resolve,reject)=>{
    const req = request({hostname:'127.0.0.1',port,method:'POST',path:'/t08/'+op,agent:false,
      signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json',
        'X-T08-Call':callId,Authorization:'Bearer '+token}},resolve)
    req.on('error',()=>reject(Error('Direct HTTP control failed')))
    req.end(JSON.stringify(body))
  })
  let text = ''
  response.setEncoding('utf8')
  for await (const chunk of response) {
    text += chunk
    assert.ok(text.length<=4096)
  }
  assert.ok(response.complete && response.headers['content-type']==='application/json')
  return {callId,status:response.statusCode,text}
}

const digest = bytes=>createHash('sha256').update(bytes).digest('hex')
export function storageControls({main,key,readControl,save,log},registry,id) {
  const root = realpathSync(main.root)
  const file = ()=>{
    registry.check()
    const paths = sessionFiles(main,id)
    assert.equal(paths.length,1)
    const path = realpathSync(paths[0])
    assert.ok(path.startsWith(join(root,'home','sessions')+sep) && dirname(path).endsWith(sep+id))
    const stat = lstatSync(path)
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink===1)
    return path
  }
  let early,bytes
  const keep = (path,data)=>writeFileSync(path,data,{flag:'wx'})
  function remember(disk) {
    early = disk
    bytes = readFileSync(file())
    keep(join(root,'earlier.zstd'),bytes)
  }
  function preflight(actor,expected) {
    let result = 'INELIGIBLE',disk
    // Access to the history itself must be granted before the reader is called.
    if (actor.eligible && actor.registration===registry && actor.id===id) {
      const prior = digest(readFileSync(file()))
      disk = readControl(root,id,actor.name)
      assert.equal(digest(readFileSync(file())),prior)
      result = disk.sameCwd && disk.createdAt===expected.createdAt && disk.count===expected.count &&
        disk.prefixHash===expected.prefixHash && disk.id===id ? 'MATCH' : 'HISTORY_MISMATCH'
      save(actor.name+'-observed',disk)
    }
    log('storage-checks',{actor:actor.name,loginId:actor.loginId,principal:actor.principal,sessionId:id,
      storage:actor.registration.storage,result,historyOpened:!!disk,expectedCount:expected.count,
      observedCount:disk?.count,expectedHash:expected.prefixHash,observedHash:disk?.prefixHash})
    return result
  }
  function clone(expected) {
    // Only this trusted test setup inspects the byte copy. No candidate Agent
    // or provider is given the copied history.
    const src = file(),targetRoot = join(root,'clone')
    const target = join(targetRoot,relative(root,src))
    mkdirSync(targetRoot)
    mkdirSync(dirname(target),{recursive:true})
    assert.ok(realpathSync(dirname(target)).startsWith(targetRoot+sep))
    const current = readFileSync(src)
    keep(target,current)
    const disk = readControl(targetRoot,id,'copy')
    assert.equal(digest(readFileSync(target)),digest(current))
    assert.deepEqual(disk,{...expected,sameCwd:false})
    const storage = key()
    save('copy-observed',{storage,original:registry.storage,compressedSha256:digest(current),
      id,createdAt:disk.createdAt,prefixHash:disk.prefixHash,count:disk.count,sameCwd:disk.sameCwd})
    return {installation:registry.installation,storage}
  }
  function rollback(actor,expected) {
    // Closed private test file only. Preserve both verified versions outside
    // sessions, keep the same file identity, then restore before the positive run.
    assert.ok(actor.eligible && early.count<expected.count && early.createdAt===expected.createdAt)
    const path = file(),current = readFileSync(path)
    const backup = join(root,'before-rollback.zstd')
    keep(backup,current)
    assert.equal(digest(readFileSync(backup)),digest(current))
    assert.deepEqual(readControl(root,id,'before-rollback'),expected)
    assert.equal(file(),path)
    try {
      writeFileSync(path,bytes,{flag:'w'})
      assert.equal(file(),path)
      assert.deepEqual(readControl(root,id,'shorter'),early)
      assert.equal(preflight(actor,expected),'HISTORY_MISMATCH')
    } finally {
      assert.equal(file(),path)
      writeFileSync(path,current,{flag:'w'})
      assert.equal(digest(readFileSync(path)),digest(current))
    }
    save('rollback-proof',{earlier:digest(bytes),latest:digest(current),restored:digest(readFileSync(path)),
      oldCount:early.count,count:expected.count,sameFileIdentity:true})
  }
  return {remember,clone,rollback,preflight}
}
