// T0.10 offline inventory. No DSH launch, database connection or dependency install.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { arch, cpus, platform, release, totalmem } from 'node:os'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const dsh = resolve(root, '../deepseek-harness')
const sha = '22a53e17f6b4c38096bfa655da76c46f2f9887b3'
const tag = 'dsh-v0.3.0-rc.4'
const options = { encoding: 'utf8', windowsHide: true, timeout: 10000 }

export function checkReference(ref) {
  const expected = { head: sha, tagCommit: sha, clean: true,
    lockBlob: 'bf3fb01193f56793d6b540e2c0463288ffd777a1' }
  for (const [key, value] of Object.entries(expected)) {
    if (ref[key] !== value) throw new Error('DSH reference mismatch: ' + key)
  }
}

export function toolVersion(result) {
  if (result.error?.code === 'ENOENT') return 'not-on-path'
  if (result.error || result.status !== 0) return 'probe-failed'
  const banner = (result.stdout || result.stderr || '').trim()
  return /^(?:Python|uv|psql \(PostgreSQL\)) (\d+\.\d+(?:\.\d+)?)\b/.exec(banner)?.[1] ?? 'unrecognized'
}

function git(cwd, ...args) {
  const result = spawnSync('git', ['--no-optional-locks', ...args], { ...options, cwd })
  if (result.status !== 0 || result.error) throw new Error('Cannot check local Git reference')
  return result.stdout.trim()
}

function inventory() {
  const ref = {
    head: git(dsh, 'rev-parse', 'HEAD'),
    tagCommit: git(dsh, 'rev-parse', tag + '^{commit}'),
    clean: git(dsh, 'status', '--porcelain', '-uall') === '',
    lockBlob: git(dsh, 'rev-parse', 'HEAD:pnpm-lock.yaml'),
  }
  checkReference(ref)
  const manifest = JSON.parse(readFileSync(resolve(dsh, 'package.json'), 'utf8'))
  const cpu = cpus()
  const version = name => toolVersion(spawnSync(name, ['--version'], options))
  return {
    observedAt: new Date().toISOString(),
    projectHead: git(root, 'rev-parse', 'HEAD'),
    dsh: { ...ref, tag, version: manifest.version, requiredNode: manifest.engines.node,
      requiredPackageManager: manifest.packageManager },
    machine: { platform: platform(), release: release(), arch: arch(),
      model: cpu[0]?.model, logicalCpus: cpu.length, memoryMiB: Math.round(totalmem() / 2 ** 20) },
    processNode: process.version,
    pathTools: { python: version('python'), uv: version('uv'), psqlClient: version('psql') },
    postgresServer: 'not-probed',
  }
}

if (typeof import.meta.main !== 'boolean') {
  throw new Error('This inventory requires a Node build with import.meta.main, e.g. v26.15.1')
}
if (import.meta.main) {
  try {
    console.log(JSON.stringify(inventory(), null, 2))
  } catch (error) {
    console.error(error.message.startsWith('DSH reference mismatch:')
      ? error.message : 'Cannot read the T0.10 baseline. Check Git, sibling DSH and its manifest.')
    process.exitCode = 1
  }
}
