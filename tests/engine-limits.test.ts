/**
 * The two limits every generation call inherits from the settings: the output
 * budget and the deadline. They used to reach only the custom OpenAI engine, so
 * the default DSH route ignored both — the panel showed a knob that did nothing
 * and a stalled call could wait forever.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeSettings } from '../src/core/settings.ts'
import { judgeQuizAnswer } from '../src/host/generation/chat.ts'
import { extractConcepts } from '../src/host/generation/concepts.ts'
import { moreQuizItems } from '../src/host/generation/quiz.ts'
import { textProviderFrom } from '../src/host/providers/index.ts'
import { ProviderError, type TextProvider, type TextRequest } from '../src/host/providers/types.ts'
import type { GenerationService } from '../src/host/generation.ts'

/** A Host llm stand-in that records the options and streams one text chunk. */
function fakeLlm(seen: Record<string, unknown>[]): { stream(options: Record<string, unknown>): AsyncIterable<unknown> } {
  return {
    async *stream(options) {
      seen.push(options)
      yield { type: 'text-delta', text: '答案' }
    },
  }
}

/** A Host llm stand-in that never answers; only the deadline can end it. */
function stuckLlm(seen: Record<string, unknown>[]): { stream(options: Record<string, unknown>): AsyncIterable<unknown> } {
  return {
    async *stream(options) {
      seen.push(options)
      await new Promise((_, reject) => {
        const signal = options.signal as AbortSignal | undefined
        signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    },
  }
}



test('an unset budget leaves the decision to the model', async () => {
  const seen: Record<string, unknown>[] = []
  const provider = textProviderFrom(normalizeSettings({ text: { kind: 'dsh' } }), {
    llm: fakeLlm(seen),
    selection: () => ({ provider: 'p', model: 'm' }),
  })
  await provider.complete({ user: 'q' })
  assert.equal('maxTokens' in (seen[0] ?? {}), false, 'nothing is passed when the user set nothing')
})

test('the DSH engine honours the configured output budget', async () => {
  const seen: Record<string, unknown>[] = []
  const provider = textProviderFrom(normalizeSettings({ text: { kind: 'dsh', maxTokens: 6_144 } }), {
    llm: fakeLlm(seen),
    selection: () => ({ provider: 'p', model: 'm' }),
  })
  await provider.complete({ user: 'q' })
  assert.equal(seen[0]?.maxTokens, 6_144, 'the setting reaches the model instead of a per-call default')
})

test('the configured budget is a floor, so a longer call keeps its own room', async () => {
  const seen: Record<string, unknown>[] = []
  const provider = textProviderFrom(normalizeSettings({ text: { kind: 'dsh', maxTokens: 2_048 } }), {
    llm: fakeLlm(seen),
    selection: () => ({ provider: 'p', model: 'm' }),
  })
  await provider.complete({ user: 'q', maxTokens: 8_192 })
  assert.equal(seen[0]?.maxTokens, 8_192, 'a call that asks for more is not shrunk by the setting')
})

test('a stuck DSH call is cut off by the configured timeout', { timeout: 5_000 }, async () => {
  const seen: Record<string, unknown>[] = []
  const provider = textProviderFrom(normalizeSettings({ text: { kind: 'dsh', timeoutMs: 1_000 } }), {
    llm: stuckLlm(seen),
    selection: () => ({ provider: 'p', model: 'm' }),
  })
  await assert.rejects(
    provider.complete({ user: 'q' }),
    (error: unknown) => error instanceof ProviderError && error.code === 'timeout',
    'a call that never answers ends with a timeout, not a hang',
  )
})

test('study preferences carry no unused request timeout', () => {
  assert.equal('requestTimeoutMs' in normalizeSettings({}).study, false)
})
/** A service whose only job is to record what the model was asked. */
function captureService(reply: string, seen: TextRequest[]): GenerationService {
  const provider: TextProvider = {
    name: 'fake',
    complete: async request => {
      seen.push(request)
      return { text: reply, usage: {} }
    },
  }
  return {
    textReady: async () => true,
    requireSettings: async () => normalizeSettings({ text: { kind: 'dsh' } }),
    deps: {
      textProvider: () => provider,
      usage: { record: async () => ({}) },
      service: {
        unit: async () => ({
          unit: { uid: 'u', title: '一节', pageStart: 1, pageEnd: 2, concepts: [] },
          material: { title: '书' },
          notes: null,
        }),
        unitMaterial: async () => ({
          text: '原文。',
          node: { title: '一节', pageStart: 1, pageEnd: 2 },
          material: { title: '书' },
          concepts: [],
          truncated: false,
        }),
        concepts: async () => [],
      },
    },
  } as unknown as GenerationService
}

test('judging carries no budget of its own', async () => {
  const seen: TextRequest[] = []
  await judgeQuizAnswer(captureService('{"verdict":"pass","confidence":0.9}', seen), {
    context: '《书》·「一节」',
    question: '这一步为什么成立？',
    type: 'recall',
    rubric: [],
    answer: '因为定义',
  })
  assert.deepEqual(seen.map(request => request.maxTokens), [undefined], 'the judge leaves the budget to the model')
})

test('concept extraction carries no budget of its own', async () => {
  const seen: TextRequest[] = []
  await extractConcepts(captureService('{"concepts":[{"id":"a/b","name":"甲","page":1}]}', seen), {
    material: 'm',
    unit: 'u',
  })
  assert.deepEqual(seen.map(request => request.maxTokens), [undefined], 'extraction leaves the budget to the model')
})

test('writing one more question carries no budget of its own', async () => {
  const seen: TextRequest[] = []
  await moreQuizItems(
    captureService('{"items":[{"type":"recall","question":"为什么？","concepts":["a/b"],"answer":"因为定义"}]}', seen),
    { material: 'm', unit: 'u', count: 1 },
  )
  assert.deepEqual(seen.map(request => request.maxTokens), [undefined], 'writing leaves the budget to the model')
})

test('the DSH engine hands over each text delta', async () => {
  const seen: Record<string, unknown>[] = []
  const llm = {
    async *stream(options: Record<string, unknown>) {
      seen.push(options)
      yield { type: 'text-delta', text: '半' }
      yield { type: 'reasoning-delta', text: '想一下' }
      yield { type: 'text-delta', text: '成品' }
    },
  }
  const provider = textProviderFrom(normalizeSettings({ text: { kind: 'dsh' } }), {
    llm,
    selection: () => ({ provider: 'p', model: 'm' }),
  })
  const pieces: string[] = []
  const result = await provider.complete({ user: 'q', onText: delta => pieces.push(delta) })
  assert.deepEqual(pieces, ['半', '成品'], 'reasoning is not prose')
  assert.equal(result.text, '半成品')
})
