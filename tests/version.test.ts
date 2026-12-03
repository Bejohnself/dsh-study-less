/**
 * Which published version is worth pointing at: strictly newer only. A local
 * build ahead of npm is the normal state during development, not a problem.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isNewer } from '../src/core/version.ts'

test('a newer published version is pointed at', () => {
  assert.equal(isNewer('1.0.4', '1.0.5'), true)
  assert.equal(isNewer('1.0.4', '1.1.0'), true)
  assert.equal(isNewer('1.9.0', '1.10.0'), true)
  // Numeric, not textual: 1.0.10 is above 1.0.9.
  assert.equal(isNewer('1.0.9', '1.0.10'), true)
  assert.equal(isNewer('v1.0.4', 'v1.0.5'), true)
})

test('an equal or older npm version produces no hint', () => {
  assert.equal(isNewer('1.0.4', '1.0.4'), false)
  // Unpublished local changes: the build is ahead, which is not an error.
  assert.equal(isNewer('1.1.0', '1.0.4'), false)
  assert.equal(isNewer('2.0.0', '1.9.9'), false)
})

test('pre-releases and non-versions never nag', () => {
  assert.equal(isNewer('1.0.4', '1.0.5-beta.1'), false)
  assert.equal(isNewer('1.0.5-beta.1', '1.0.5'), false)
  assert.equal(isNewer('dev', '1.0.5'), false)
  assert.equal(isNewer('1.0.4', 'latest'), false)
})