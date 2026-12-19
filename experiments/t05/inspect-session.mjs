// Read the two controls from disk without launching a Host or resuming an Agent.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const src = resolve(process.argv[2]), root = resolve(process.argv[3])
const load = name => import(pathToFileURL(join(src,name,'lib/index.js')))
const { Context } = await load('vendor/cordis')
const { default: SessionStore } = await load('packages/core/session-store')
const persistence = await load('packages/session/session-persistence-jsonl')
const { default: PersistedData } = await load('packages/session/session-data-persisted')
const rows = name => readFileSync(join(root,'evidence',name+'.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse)
const live = rows('session-events'), tools = rows('tool-results')
const ctx = new Context()
try {
  await ctx.plugin(SessionStore)
  await ctx.plugin(persistence, { root:join(root,'home','sessions') })
  await ctx.plugin(PersistedData)
  for (const n of [1,2]) {
    const pair = live.filter(e=>e.sessionId.startsWith('t05-'+n+'-'))
    assert.deepEqual(pair.map(e=>e.type), ['job/registered','job/settled'])
    const id = pair[0].sessionId
    const data = await ctx.sessionData.open(id,{mode:'read'})
    assert.equal(data.header.id,id)
    assert.ok(data.persistedEventCount !== undefined)
    const events = await data.readEvents(undefined,data.persistedEventCount)
    const jobs = events.filter(e=>e.type.startsWith('job/'))
    assert.equal(jobs.length,2)
    for (const [i,job] of jobs.entries()) {
      assert.equal(job.type,pair[i].type)
      assert.equal(job.seq,pair[i].seq)
      assert.deepEqual(job.data,pair[i].data)
    }
    const results = events.filter(e=>e.type==='tool/result' && e.surfaceOp==='append')
    const calls = events.filter(e=>e.type==='tool/call')
    const expected = tools.filter(t=>t.sessionId===id)
    assert.equal(results.length,n===1?5:6)
    assert.equal(expected.length,results.length)
    assert.equal(calls.length,results.length)
    assert.equal(jobs[0].data.toolCall.callId,calls[0].data.callId)
    assert.equal(jobs[0].data.owner,id)
    const jobId = jobs[0].data.jobId
    for (const [i,e] of results.entries()) {
      const m = e.data.message
      const call = calls[i].data
      assert.equal(call.callId,m.toolCallId)
      assert.equal(call.name,expected[i].tool)
      const args = JSON.parse(call.arguments)
      if (call.name==='pwsh') assert.equal(args.run_in_background,true)
      if (call.name==='job_output' || call.name==='job_kill') assert.equal(args.job_id,jobId)
      assert.equal(m.toolCallId,expected[i].marker)
      assert.equal(e.seq,expected[i].seq)
      if (call.name==='job_kill') {
        console.log('kill receipt seq',e.seq,'contains stopping:',JSON.stringify(e.data).includes('stopping'))
      }
      const text = m.content.filter(b=>b.type==='text').map(b=>b.text).join('\n').replaceAll('\r','')
      assert.equal(text,expected[i].text)
    }
    console.log('PASS',id,events.length,'stored events, job seq',jobs.map(j=>j.seq),
      jobs[1].data.status,results.length,'tool receipts match')
  }
} finally {
  await ctx.fiber.dispose()
}
