/**
 * The server-sent-event framing the reader relies on: a chunk boundary may fall
 * anywhere, and a frame that does not parse must not eat the ones around it.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { takeFrames } from '../src/client/api.ts'

test('complete frames are split off and the partial tail is kept', () => {
  const first = 'event: delta\ndata: {"text":"半"}\n\nevent: done\ndata: {"truncated":false}\n\nevent: del'
  const cut = takeFrames(first)
  assert.deepEqual(cut.frames, [
    { event: 'delta', data: '{"text":"半"}' },
    { event: 'done', data: '{"truncated":false}' },
  ])
  assert.equal(cut.rest, 'event: del', 'the unfinished frame waits for the next chunk')
})

test('a frame split across two reads reassembles', () => {
  const head = takeFrames('event: delta\ndata: {"text":"')
  assert.deepEqual(head.frames, [])
  const tail = takeFrames(`${head.rest}整句"}\n\n`)
  assert.deepEqual(tail.frames, [{ event: 'delta', data: '{"text":"整句"}' }])
  assert.equal(tail.rest, '')
})

test('a frame without an event name is a plain message', () => {
  assert.deepEqual(takeFrames('data: {"a":1}\n\n').frames, [{ event: 'message', data: '{"a":1}' }])
})