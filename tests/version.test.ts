/**
 * Which published version is worth pointing at: strictly newer only. A local
 * build ahead of npm is the normal state during development, not a problem.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { changelogSince, compareVersions, isNewer } from '../src/core/version.ts'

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
// ── 更新日志 ──

const SAMPLE = `# 更新日志

开头这段不是条目。

## 1.0.5 · 2026-12-03

### 新增

- 甲

## 1.0.4 · 2026-12-02

- 乙

## 1.0.3 · 2026-12-02

- 丙

## 0.8.3 · 2026-11-25

- 丁
`

test('the installed version and later ones, newest first', () => {
  const { entries, dropped } = changelogSince(SAMPLE, '1.0.4')
  assert.deepEqual(
    entries.map(entry => entry.version),
    ['1.0.5', '1.0.4'],
  )
  assert.equal(dropped, 0)
  assert.equal(entries[1]?.date, '2026-12-02')
  assert.match(entries[1]?.body ?? '', /乙/)
})

test('at most three, the newest ones, with the rest counted', () => {
  const { entries, dropped } = changelogSince(SAMPLE, '0.8.3')
  assert.deepEqual(
    entries.map(entry => entry.version),
    ['1.0.5', '1.0.4', '1.0.3'],
  )
  assert.equal(dropped, 1)
})

test('the newest install sees only its own notes', () => {
  const { entries } = changelogSince(SAMPLE, '1.0.5')
  assert.deepEqual(
    entries.map(entry => entry.version),
    ['1.0.5'],
  )
})

test('a dev build has nothing to compare against and gets the head', () => {
  const { entries } = changelogSince(SAMPLE, 'dev')
  assert.equal(entries.length, 3)
})

test('versions compare numerically, and only versions compare', () => {
  assert.equal(compareVersions('1.0.10', '1.0.9'), 1)
  assert.equal(compareVersions('1.0.4', '1.0.4'), 0)
  assert.equal(compareVersions('v1.1.0', '1.0.9'), 1)
  assert.equal(compareVersions('dev', '1.0.0'), null)
})

test('notes for unreleased work are dropped, even from the repo', () => {
  const { entries } = changelogSince(SAMPLE, '1.0.3', { upTo: '1.0.4' })
  assert.deepEqual(
    entries.map(entry => entry.version),
    ['1.0.4', '1.0.3'],
  )
})

test('the manifest carries exactly the changelog on disk', async () => {
  const [changelog, manifest] = await Promise.all([
    readFile(new URL('../CHANGELOG.md', import.meta.url), 'utf8'),
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ])
  const published = JSON.parse(manifest) as { version: string; dshStudy?: { changelog?: string } }
  assert.equal(
    published.dshStudy?.changelog?.trimEnd(),
    changelog.trimEnd(),
    'run `npm run changelog` so the published manifest carries the notes',
  )
  const { entries } = changelogSince(changelog, published.version, { limit: 1 })
  assert.equal(entries[0]?.version, published.version)
  assert.notEqual(entries[0]?.body.trim(), '')
})
