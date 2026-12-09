import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultSettings, normalizeSettings, patchSettings, settingsView, usableTextKind } from '../src/core/settings.ts'
import { LibraryPaths } from '../src/core/paths.ts'
import { SettingsService } from '../src/host/settings.ts'

test('settings mask secrets', () => {
  const settings = normalizeSettings({
    text: { kind: 'openai-compatible', baseURL: 'https://example.test/v1', model: 'm', apiKey: 'secret' },
  })
  const view = settingsView(settings)
  assert.equal(view.text.apiKeySet, true)
  assert.equal('apiKey' in view.text, false)
})

test('omitted key is preserved, empty key clears it', () => {
  const base = patchSettings(defaultSettings(), {
    text: { kind: 'openai-compatible', baseURL: 'https://example.test/v1', model: 'm', apiKey: 'secret' },
  })
  const kept = patchSettings(base, { text: { model: 'm2' } })
  assert.equal(kept.text.apiKey, 'secret')
  assert.equal(kept.text.model, 'm2')
  const cleared = patchSettings(base, { text: { apiKey: '' } })
  assert.equal(cleared.text.apiKey, undefined)
})

test('a surface without its own model cannot stay on dsh', () => {
  assert.equal(usableTextKind('dsh', true), 'dsh')
  assert.equal(usableTextKind('dsh', false), 'openai-compatible')
  assert.equal(usableTextKind('openai-compatible', true), 'openai-compatible')
})

test('study preferences are clamped', () => {
  const settings = normalizeSettings({
    study: { targetRetention: 3, maxIntervalDays: 99999, dailyNewUnits: -1 },
  })
  assert.equal(settings.study.targetRetention, 0.99)
  assert.equal(settings.study.maxIntervalDays, 3650)
  assert.equal(settings.study.dailyNewUnits, 0)
})

test('study preferences keep the panel toggle', () => {
  assert.equal(normalizeSettings({}).study.showInsights, true)
  const off = patchSettings(defaultSettings(), { study: { showInsights: false } })
  assert.equal(off.study.showInsights, false)
  assert.equal(settingsView(off).study.showInsights, false)
  // An omitted field in a later patch must not flip it back.
  assert.equal(patchSettings(off, {}).study.showInsights, false)
})

test('quick actions default to one editable example and survive nesting', () => {
  const fresh = defaultSettings()
  assert.equal(fresh.study.quickActions.length, 1)
  assert.equal(fresh.study.quickActions[0]?.label, '翻译')
  // A stored document without the field gets the same example, not an empty bar.
  assert.equal(normalizeSettings({}).study.quickActions[0]?.label, '翻译')
  // An explicit empty array is the user deleting them all.
  assert.deepEqual(normalizeSettings({ study: { quickActions: [] } }).study.quickActions, [])
})

test('quick actions are trimmed, capped at three and keep their order', () => {
  const settings = normalizeSettings({
    study: {
      quickActions: [
        { label: ' 翻译 ', prompt: ' 翻成中文 ' },
        { label: '解释', prompt: '用一句普通话解释' },
        { label: '找假设', prompt: '找出隐含假设' },
        { label: '第四个', prompt: '不该出现' },
      ],
    },
  })
  assert.deepEqual(settings.study.quickActions, [
    { label: '翻译', prompt: '翻成中文', context: 'expand' },
    { label: '解释', prompt: '用一句普通话解释', context: 'expand' },
    { label: '找假设', prompt: '找出隐含假设', context: 'expand' },
  ])
})

test('quick actions drop empty slots and clamp lengths', () => {
  const settings = normalizeSettings({
    study: {
      quickActions: [
        { label: '', prompt: '没有按钮名' },
        { label: '只有名字' },
        { label: '长'.repeat(20), prompt: '提'.repeat(500) },
      ],
    },
  })
  assert.equal(settings.study.quickActions.length, 1)
  assert.equal(settings.study.quickActions[0]?.label.length, 6)
  assert.equal(settings.study.quickActions[0]?.prompt.length, 400)
})

test('a later study patch replaces the action list', () => {
  const base = defaultSettings()
  const patched = patchSettings(base, { study: { quickActions: [{ label: '翻译', prompt: '译成中文' }] } })
  assert.deepEqual(patched.study.quickActions, [{ label: '翻译', prompt: '译成中文', context: 'expand' }])
  const cleared = patchSettings(patched, { study: { quickActions: [] } })
  assert.deepEqual(cleared.study.quickActions, [])
})

test('the next question is written ahead unless the reader turns it off', () => {
  assert.equal(normalizeSettings({}).study.prefetchQuiz, true, 'an older document keeps the writing ahead')
  assert.equal(normalizeSettings({ study: { prefetchQuiz: false } }).study.prefetchQuiz, false)
  assert.equal(normalizeSettings({ study: { prefetchQuiz: 'no' } }).study.prefetchQuiz, true, 'junk falls back to the default')
  assert.equal(patchSettings(defaultSettings(), { study: { prefetchQuiz: false } }).study.prefetchQuiz, false)
  assert.equal(settingsView(normalizeSettings({ study: { prefetchQuiz: false } })).study.prefetchQuiz, false)
})

test('the passage budget is clamped and defaults to 8000 characters', () => {
  assert.equal(normalizeSettings({}).study.contextChars, 8_000)
  assert.equal(normalizeSettings({ study: { contextChars: 10 } }).study.contextChars, 500)
  assert.equal(normalizeSettings({ study: { contextChars: 999_999 } }).study.contextChars, 32_000)
  assert.equal(normalizeSettings({ study: { contextChars: 3_000 } }).study.contextChars, 3_000)
})

test('each button keeps its own context mode, and junk falls back to expand', () => {
  const settings = normalizeSettings({
    study: {
      askContext: 'pages',
      quickActions: [{ label: '翻译', prompt: '翻成中文', context: 'none' }],
    },
  })
  assert.equal(settings.study.askContext, 'pages')
  assert.equal(settings.study.quickActions[0]?.context, 'none')

  const junk = normalizeSettings({
    study: {
      askContext: '随便',
      quickActions: [{ label: '翻译', prompt: '翻成中文', context: 'everything' }],
    },
  })
  assert.equal(junk.study.askContext, 'expand')
  assert.equal(junk.study.quickActions[0]?.context, 'expand')
})

test('the view carries the settings-file permission state', () => {
  const settings = normalizeSettings({ text: { kind: 'openai-compatible', baseURL: 'https://example.test/v1', model: 'm', apiKey: 'secret' } })
  assert.equal(settingsView(settings).keyFile, 'unverified')
  assert.equal(settingsView(settings, 'owner-only').keyFile, 'owner-only')
})

test('the settings file reports owner-only once it is written', async () => {
  const root = await mkdtemp(join(tmpdir(), 'study-settings-'))
  try {
    const service = new SettingsService(new LibraryPaths(root))
    assert.equal(await service.keyFileMode(), 'missing')
    await service.patch({ text: { kind: 'openai-compatible', baseURL: 'https://example.test/v1', model: 'm', apiKey: 'secret' } })
    // Windows ignores POSIX modes, so the probe can only report "unverified".
    assert.equal(await service.keyFileMode(), process.platform === 'win32' ? 'unverified' : 'owner-only')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
