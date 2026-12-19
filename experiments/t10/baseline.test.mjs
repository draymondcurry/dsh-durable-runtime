import assert from 'node:assert/strict'
import test from 'node:test'
import { checkReference, toolVersion } from './baseline.mjs'

const sha = '22a53e17f6b4c38096bfa655da76c46f2f9887b3'
const fixed = {
  head: sha, tagCommit: sha, clean: true,
  lockBlob: 'bf3fb01193f56793d6b540e2c0463288ffd777a1',
}

test('accepts the clean T0.1 source baseline', () => {
  assert.doesNotThrow(() => checkReference(fixed))
})

test('rejects any mismatched or missing reference without printing the value', () => {
  for (const field of Object.keys(fixed)) {
    for (const value of [undefined, 'unexpected', false]) {
      assert.throws(() => checkReference({ ...fixed, [field]: value }),
        error => error.message.includes(field) && !error.message.includes('unexpected'))
    }
  }
})

test('only reports version numbers, including Python on stderr', () => {
  assert.equal(toolVersion({ status: 0, stdout: 'uv 0.9.0 (build details)' }), '0.9.0')
  assert.equal(toolVersion({ status: 0, stderr: 'Python 3.12.1' }), '3.12.1')
  assert.equal(toolVersion({ status: 0, stdout: 'psql (PostgreSQL) 17.12' }), '17.12')
})

test('distinguishes missing, failed and unrecognized version commands', () => {
  assert.equal(toolVersion({ error: { code: 'ENOENT' } }), 'not-on-path')
  assert.equal(toolVersion({ error: { code: 'ETIMEDOUT' } }), 'probe-failed')
  assert.equal(toolVersion({ status: 1, stderr: 'Python 3.12.1' }), 'probe-failed')
  assert.equal(toolVersion({ status: 0, stdout: 'unknown 3.4' }), 'unrecognized')
})
