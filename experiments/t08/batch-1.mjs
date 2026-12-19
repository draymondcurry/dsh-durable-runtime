// Windows T08-01..08. Each restored ID is opened explicitly, never created on failure.
import assert from 'node:assert/strict'

export async function batchOne({key,main,fresh,install,host,history,absent,save}) {
  const A = key(), B = key(), F = key(), missing = key()
  assert.equal(new Set([A,B,F,missing]).size,4)
  save('sessions',{A,B,F,missing})
  await install(main,true)
  const rejected = []
  async function deny(h,id,kind,message) {
    const start = h.activity()
    await h.denied('session/resume',id,message)
    if (kind!=='duplicate') await h.denied('session/wait',id,'unknown SDK session: '+id)
    assert.deepEqual(h.activity(),start)
    rejected.push({host:h.label,id,kind,message})
  }

  // Real Windows exclusive writer. Test this only after seeing a materialized log.
  const owners = await host('original',main,async h=>{
    await deny(h,missing,'missing','session "'+missing+'" not found')
    absent(main,missing)
    for (const id of [A,A,A,B,A,B]) await h.turn(id)
    const active = await history(main,A,'owned-live')
    await host('contender',main,async other=>{
      await deny(other,A,'occupied','session "'+A+'" is already owned by an active write handle')
    })
    const stillOwned = await history(main,A,'owned-recheck')
    assert.deepEqual(stillOwned,active)
    await h.turn(A) // prove the rejected open left the first writer functional
  })
  absent(main,missing)
  const before = await history(main,A,'normal-before')
  const b = await history(main,B,'other')
  assert.equal(before.calls.length,5)
  assert.equal(b.calls.length,2)
  assert.notEqual(owners.instances[A],owners.instances[B])
  const resumed = await host('normal-resume',main,async h=>{
    await h.resume(A)
    await deny(h,A,'duplicate','SDK session is already open or opening: '+A)
    await h.turn(A)
  })
  const after = await history(main,A,'normal-after',before)
  assert.deepEqual(await history(main,B,'other-recheck'),b)
  const normal = continuity(before,after,owners,resumed,false)
  save('normal',normal)

  // Separate ID and Host. The last model response remains unsent during the crash.
  let live
  const victim = await host('interrupted',main,async h=>{
    await h.turn(F)
    await h.turn(F,{interrupt:async ()=>{
      live = await history(main,F,'force-live',undefined,true)
      assert.equal(live.receipts.length,2)
    }})
  })
  const cold = await history(main,F,'force-before',undefined,true)
  assert.deepEqual(cold,live)
  const recovered = await host('force-resume',main,async h=>{
    await h.resume(F)
    await h.turn(F)
  })
  const repaired = await history(main,F,'force-after',cold)
  const forced = continuity(cold,repaired,victim,recovered,true)
  save('forced',forced)

  // Same SDK-supplied string in a second empty store, distinct from the missing ID above.
  // This is an intentional creation, never an automatic fallback from resume.
  await install(fresh,false)
  absent(fresh,A)
  const replacement = await host('same-name',fresh,h=>h.turn(A))
  const created = await history(fresh,A,'same-name')
  assert.equal(created.id,A)
  assert.equal(created.calls.length,1)
  assert.notEqual(created.createdAt,before.createdAt)
  assert.notEqual(created.prefixHash,before.prefixHash)
  assert.ok(!after.calls.some(t=>t.callId===created.calls[0].callId))
  assert.deepEqual(await history(main,A,'normal-recheck',before),after)
  save('negative-controls',{rejected,sameName:{id:A,original:before.createdAt,created:created.createdAt,
    instance:replacement.instances[A],source:'startup',originalUnchanged:true}})
  return {batch:1,passed:['T08-01','T08-02','T08-03','T08-04','T08-05','T08-06','T08-07','T08-08'],
    normal,forced,rejected:rejected.map(r=>r.kind),sameName:created.id}
}

function continuity(first,last,oldHost,newHost,interrupted) {
  const id = first.id
  assert.notEqual(oldHost.pid,newHost.pid)
  assert.notEqual(oldHost.instances[id],newHost.instances[id])
  assert.equal(oldHost.interrupted,interrupted)
  assert.equal(newHost.interrupted,false)
  assert.equal(last.id,id)
  assert.equal(last.createdAt,first.createdAt)
  assert.equal(last.prefixCount,first.count)
  assert.equal(last.prefixHash,first.prefixHash)
  assert.ok(last.count>first.count && last.calls.at(-1).seq>first.receipts.at(-1).seq)
  assert.equal(last.calls.length,first.calls.length+1)
  assert.deepEqual(last.calls.slice(0,-1),first.calls)
  assert.deepEqual(last.receipts.slice(0,-1),first.receipts)
  assert.deepEqual(last.tail.slice(3,3+first.memoryOnly.length),first.memoryOnly)
  assert.deepEqual(last.turns.map(t=>t.reason),[...first.turns.map(t=>t.reason),
    ...interrupted ? ['interrupted'] : [],'completed'])
  return {id,createdAt:first.createdAt,from:oldHost.pid,to:newHost.pid,fromInstance:oldHost.instances[id],
    toInstance:newHost.instances[id],prefixCount:first.count,count:last.count,prefixHash:first.prefixHash,
    closers:first.memoryOnly,appendedCall:last.calls.at(-1).callId}
}
