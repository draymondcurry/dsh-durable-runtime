// Separate read-only process. Snapshot just the persisted prefix before another Host can resume.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const src = resolve(process.argv[2]), root = resolve(process.argv[3])
const load = name => import(pathToFileURL(join(src,name,'lib/index.js')))
const { Context } = await load('vendor/cordis')
const { default: SessionStore } = await load('packages/core/session-store')
const persistence = await load('packages/session/session-persistence-jsonl')
const { default: PersistedData } = await load('packages/session/session-data-persisted')

const id = process.argv[4]
const hash = rows => createHash('sha256').update(JSON.stringify(rows)).digest('hex')
const ctx = new Context()
try {
  await ctx.plugin(SessionStore)
  await ctx.plugin(persistence, { root:join(root,'home','sessions') })
  await ctx.plugin(PersistedData)
  const data = await ctx.sessionData.open(id,{mode:'read'})
  const {createdAt,cwd} = data.header
  assert.equal(data.header.id,id)
  assert.ok(Number.isSafeInteger(data.persistedEventCount))
  const events = await data.readEvents(undefined,data.persistedEventCount)
  const count = events.length
  assert.equal(count,data.persistedEventCount)
  const prefixCount = Number(process.argv[5] || count)
  assert.ok(count >= prefixCount)
  const jobs = events.filter(e=>e.type.startsWith('job/')).map(({type,seq,data})=>({type,seq,data}))
  const calls = events.filter(e=>e.type==='tool/call').map(({seq,data})=>({
    seq,callId:data.callId,tool:data.name,input:JSON.parse(data.arguments)
  }))
  const receipts = events.filter(e=>e.type==='tool/result' && e.surfaceOp==='append').map(({seq,data})=>{
    const m = data.message
    return {seq,callId:m.toolCallId,error:!!m.isError,code:data.error?.code,
      text:m.content.filter(b=>b.type==='text').map(b=>b.text).join('\n').replaceAll('\r','')}
  })
  const types = {}
  for (const event of events) types[event.type] = (types[event.type] ?? 0)+1
  const details = {}
  if (process.argv[6]==='--turns') {
    const describe = ({seq,type,data})=>({seq,type,reason:data.reason?.kind,code:data.error?.code})
    // Keep synthetic closers out of the disk results, including the prefix hash.
    details.memoryOnly = (await data.readEvents(data.persistedEventCount)).map(describe)
    details.tail = events.slice(Math.max(0,prefixCount-3),prefixCount+4).map(describe)
    details.turns = events.filter(e=>e.type==='turn/end').map(describe)
    details.notices = events.filter(e=>e.type==='user/message' && e.data.source?.kind==='tool-jobs').map(e=>e.seq)
  }
  console.log(JSON.stringify({id,createdAt,sameCwd:cwd===join(root,'workspace'),count,types,
    prefixCount,prefixHash:hash(events.slice(0,prefixCount)),jobs,calls,receipts,...details}))
} finally {
  await ctx.fiber.dispose()
}
