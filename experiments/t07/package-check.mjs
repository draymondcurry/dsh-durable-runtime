// T07-23. Resolve in a fresh Node process without loading any residual plugin code.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const resolveScript = `
  const local = require('node:module').createRequire(process.argv[1])
  try { console.log(local.resolve(process.argv[2])) }
  catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
    console.log(error.code)
  }
`
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex')

export function checkPackage({mode,profileDir,plugin,stage,run,save}) {
  assert.ok(['baseline','installed','removed','after-removed'].includes(mode))
  const installed = mode==='installed'
  const manifest = join(profileDir,'package.json')
  const pkg = JSON.parse(readFileSync(manifest,'utf8'))
  const dependency = pkg.dependencies?.[plugin]
  const lock = join(profileDir,'pnpm-lock.yaml')
  const lockHash = lstatSync(lock,{throwIfNoEntry:false}) ? hash(lock) : null
  // lstat detects a dangling Junction even when existsSync would report absence.
  const dir = join(profileDir,'node_modules',plugin)
  const stat = lstatSync(dir,{throwIfNoEntry:false})
  const kind = !stat ? 'absent' : stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'directory' : 'other'
  const entry = join(dir,'dist/index.js')
  const resolved = run(mode+'-resolve',['--permission','--allow-fs-read=*','--input-type=commonjs',
    '-e',resolveScript,manifest,plugin]).trim()
  const state = {
    manifestHash:hash(manifest),lockHash,
    dependency:dependency===undefined ? null : dependency==='file:'+stage.replaceAll('\\','/') ? 'file:<stage>' : 'other',
    bundleCount:pkg.dsh.profile.bundles.filter(name=>name===plugin).length,
    lockHasProbe:lockHash!==null && readFileSync(lock,'utf8').includes(plugin),
    kind,entryHash:installed && kind==='directory' && resolved===entry ? hash(entry) : null,
    resolution:resolved==='MODULE_NOT_FOUND' ? resolved : resolved===entry ? 'dist/index.js' : 'other',
  }
  save(mode+'-package',state)
  assert.equal(state.dependency,installed ? 'file:<stage>' : null)
  assert.equal(state.bundleCount,installed ? 1 : 0)
  assert.equal(state.lockHasProbe,installed)
  assert.equal(state.kind,installed ? 'directory' : 'absent')
  assert.equal(state.resolution,installed ? 'dist/index.js' : 'MODULE_NOT_FOUND')
  if (installed) assert.equal(state.entryHash,hash(join(stage,'dist/index.js')))
  return state
}
