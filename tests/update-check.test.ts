/**
 * The npm version check: one request a day, silent on every failure, and a
 * staged-publishing placeholder is not treated as a release.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeUpdateCheck } from '../src/host/update.ts'

/** A registry stand-in that counts calls and answers with the next reply. */
function registry(replies: Array<() => Response | Promise<Response>>): {
  fetch: typeof fetch
  calls: () => number
} {
  let calls = 0
  const fetchImpl = (async () => {
    const reply = replies[Math.min(calls, replies.length - 1)] ?? replies[0]
    calls += 1
    return await (reply?.() ?? new Response('{}', { status: 200 }))
  }) as unknown as typeof fetch
  return { fetch: fetchImpl, calls: () => calls }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

test('the published version is read from npm', async () => {
  const fake = registry([() => json({ version: '1.0.9' })])
  const check = makeUpdateCheck({ fetch: fake.fetch })
  assert.equal((await check()).latest, '1.0.9')
  assert.equal(fake.calls(), 1)
})

test('a staged-publishing placeholder is not a release', async () => {
  const fake = registry([() => json({ version: '1.0.9', stub: true })])
  assert.equal((await makeUpdateCheck({ fetch: fake.fetch })()).latest, null)
})

test('a failed check stays silent instead of throwing', async () => {
  const broken = registry([() => json({ error: 'nope' }, 404)])
  assert.equal((await makeUpdateCheck({ fetch: broken.fetch })()).latest, null)

  const offline = (async () => {
    throw new Error('offline')
  }) as unknown as typeof fetch
  assert.equal((await makeUpdateCheck({ fetch: offline })()).latest, null)

  const junk = registry([() => json({ version: 'not a version' })])
  assert.equal((await makeUpdateCheck({ fetch: junk.fetch })()).latest, null)
})

test('one good answer stands for a day', async () => {
  let now = Date.UTC(2026, 11, 3)
  const fake = registry([() => json({ version: '1.0.9' })])
  const check = makeUpdateCheck({ fetch: fake.fetch, now: () => now })
  await check()
  now += 23 * 60 * 60 * 1000
  await check()
  assert.equal(fake.calls(), 1, 'the panel can ask on every mount; npm sees one request')
  now += 2 * 60 * 60 * 1000
  await check()
  assert.equal(fake.calls(), 2, 'a day later it asks again')
})

test('a miss is remembered for an hour, not a day', async () => {
  let now = Date.UTC(2026, 11, 3)
  const fake = registry([() => json({}, 500), () => json({ version: '1.0.9' })])
  const check = makeUpdateCheck({ fetch: fake.fetch, now: () => now })
  assert.equal((await check()).latest, null)
  now += 30 * 60 * 1000
  assert.equal((await check()).latest, null, 'a short outage does not retry on every open')
  assert.equal(fake.calls(), 1)
  now += 31 * 60 * 1000
  assert.equal((await check()).latest, '1.0.9', 'an hour later the answer can be corrected')
})
test('a manual check ignores the cache and replaces it', async () => {
  let now = Date.UTC(2026, 11, 3)
  const fake = registry([() => json({ version: '1.0.9' }), () => json({ version: '1.1.0' })])
  const check = makeUpdateCheck({ fetch: fake.fetch, now: () => now })
  assert.equal((await check()).latest, '1.0.9')
  assert.equal((await check()).latest, '1.0.9', 'a cached answer is reused')
  assert.equal(fake.calls(), 1)
  assert.equal((await check({ force: true })).latest, '1.1.0', 'asking again reaches npm')
  assert.equal(fake.calls(), 2)
  assert.equal((await check()).latest, '1.1.0', 'the forced answer becomes the cache')
})
// ── 更新说明随版本清单回来 ──

test('notes ride along with the version manifest', async () => {
  const fake = registry([() => json({ version: '1.0.9', dshStudy: { changelog: '## 1.0.9 · 2026-12-03\n\n- 新' } })])
  const status = await makeUpdateCheck({ fetch: fake.fetch })()
  assert.equal(status.latest, '1.0.9')
  assert.equal(status.notes?.includes('1.0.9'), true)
  assert.equal(fake.calls(), 1, 'one request carries both')
})

test('a manifest without notes still reports the version', async () => {
  const fake = registry([() => json({ version: '1.0.9' })])
  const status = await makeUpdateCheck({ fetch: fake.fetch })()
  assert.equal(status.latest, '1.0.9')
  assert.equal(status.notes, null)
})

test('junk instead of notes is dropped, not rendered', async () => {
  const fake = registry([() => json({ version: '1.0.9', dshStudy: { changelog: '404: Not Found' } })])
  assert.equal((await makeUpdateCheck({ fetch: fake.fetch })()).notes, null)
})

test('a staged placeholder carries neither version nor notes', async () => {
  const fake = registry([() => json({ version: '1.0.9', stub: true, dshStudy: { changelog: '## 1.0.9' } })])
  const status = await makeUpdateCheck({ fetch: fake.fetch })()
  assert.equal(status.latest, null)
  assert.equal(status.notes, null)
})
