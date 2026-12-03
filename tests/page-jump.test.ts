/**
 * The landing rule for a page link, asserted without a browser: the reader may
 * only scroll to a page once the column has a real width, and only once.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { jumpReady } from '../src/client/components/reader/pageJump.ts'

test('a page jump waits for the column to be measured', () => {
  // Pages are 120px placeholders until the column width arrives: scrolling then
  // lands on an offset that is gone a frame later, which is what made `p32`
  // open the section at its top.
  assert.equal(jumpReady(32, 0, null), false, 'no jump while the column is unmeasured')
  assert.equal(jumpReady(32, 640, null), true, 'the jump runs once there is a width')
})

test('a link lands once, and only when one was given', () => {
  assert.equal(jumpReady(undefined, 640, null), false, 'no link means no jump')
  assert.equal(jumpReady(32, 640, 32), false, 'the reader owns the scroll after the first landing')
})