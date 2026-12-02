/**
 * The sprite stays inside the window and docks when dropped near an edge.
 *
 * Same rule as the reader's corner whale; the numbers are asserted here so the
 * practice screen cannot drift to its own geometry.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SPRITE_SIZE, clampSpot, dockTop, edgeOf } from '../src/client/guideAnchor.ts'

test('a dragged sprite never leaves the window', () => {
  assert.deepEqual(clampSpot(-40, 900, 1_000, 800), { x: 0, y: 800 - SPRITE_SIZE - 8 })
  assert.deepEqual(clampSpot(2_000, -10, 1_000, 800), { x: 1_000 - SPRITE_SIZE, y: 8 })
  assert.deepEqual(clampSpot(300, 200, 1_000, 800), { x: 300, y: 200 })
})

test('only drops within the slop dock, and each side goes to its own edge', () => {
  assert.equal(edgeOf(12, 1_000), 'left')
  assert.equal(edgeOf(1_000 - SPRITE_SIZE - 10, 1_000), 'right')
  assert.equal(edgeOf(500, 1_000), null)
})

test('a docked sprite keeps its height but stays fully on screen', () => {
  assert.equal(dockTop(-50, 800), 8)
  assert.equal(dockTop(2_000, 800), 800 - SPRITE_SIZE - 8)
  assert.equal(dockTop(240, 800), 240)
})