import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ask } from '../src/host/generation/chat.ts'
import { ancestorTitles, contextPages, windowPages } from '../src/core/library.ts'
import type { GenerationService } from '../src/host/generation.ts'
import type { MaterialManifest, SelectionContext, StudyPreferences, StudySettings } from '../src/core/types.ts'
import { ProviderError, type TextProvider } from '../src/host/providers/types.ts'

/** One unitMaterial call as the fake saw it. */
interface MaterialCall {
  chars?: number
  context?: { mode: SelectionContext; page?: number }
}

function fakeService(
  capture: { system: string; user: string; maxTokens?: number }[],
  reply: { text: string; truncated?: boolean; pieces?: string[] } = { text: '答案' },
  seen: MaterialCall[] = [],
  study: Partial<StudyPreferences> = {},
  firstError?: ProviderError,
): GenerationService {
  const provider: TextProvider = {
    name: 'fake',
    complete: async input => {
      capture.push({ system: input.system ?? '', user: input.user, maxTokens: input.maxTokens })
      if (firstError !== undefined && capture.length === 1) throw firstError
      for (const piece of reply.pieces ?? []) input.onText?.(piece)
      return { text: reply.text, usage: {}, ...(reply.truncated === true ? { truncated: true } : {}) }
    },
  }
  return {
    requireSettings: async () =>
      ({ study: { contextChars: 8_000, askContext: 'expand', ...study } }) as unknown as StudySettings,
    deps: {
      service: {
        unitMaterial: async (_m: string, _u: string, maxChars?: number, context?: { mode: SelectionContext; page?: number }) => {
          seen.push({ chars: maxChars, context })
          return {
            material: { title: '测试资料', structure: [] },
            node: { title: '测试一节', pageStart: 10, pageEnd: 40 },
            // 'none' really sends nothing; the fake has to behave the same way.
            text: context?.mode === 'none' ? '' : '这一节的原文。',
            truncated: false,
          }
        },
      },
      textProvider: () => provider,
      usage: { record: async () => ({}) },
    },
  } as unknown as GenerationService
}

test('a long selected passage is context, not part of the question length cap', async () => {
  const capture: { system: string; user: string }[] = []
  const quote = '选中的原文。'.repeat(400)
  const result = await ask(fakeService(capture), {
    material: 'm',
    unit: 'u',
    question: '这里为什么这样？',
    quote,
  })

  assert.equal(result.answer, '答案')
  assert.equal(capture.length, 1)
  assert.match(capture[0]!.user, /## 读者选中的原文/)
  assert.match(capture[0]!.user, /选中的原文。/)
  assert.ok(capture[0]!.user.endsWith('## 读者的问题\n这里为什么这样？'))
})

test('a judged question plus its answer fits under the 10k quote cap', async () => {
  const capture: { system: string; user: string }[] = []
  // 8k: a long stem, options and a reference answer still travel whole.
  const quote = '选'.repeat(8_000)
  await ask(fakeService(capture), { material: 'm', unit: 'u', question: '这题为什么？', quote })
  assert.ok(capture[0]!.user.includes(quote), 'a 8k quote reaches the model uncut')
})

test('a long typed question is sent instead of refused', async () => {
  const capture: { system: string; user: string; maxTokens?: number }[] = []
  const question = '问'.repeat(3_000)
  await ask(fakeService(capture), { material: 'm', unit: 'u', question })
  assert.equal(capture.length, 1, 'the question reached the model')
  assert.ok(capture[0]!.user.endsWith(question), 'it is not cut either')
})

test('no output budget is sent, so the model keeps its own limit', async () => {
  const capture: { system: string; user: string; maxTokens?: number }[] = []
  await ask(fakeService(capture), {
    material: 'm',
    unit: 'u',
    question: '把这段翻成中文',
    quote: '选'.repeat(1_600),
  })
  assert.equal(capture[0]!.maxTokens, undefined, 'a guessed number is what used to starve long answers')
})

test('an ask that only returned reasoning is retried once', async () => {
  const capture: { system: string; user: string; maxTokens?: number }[] = []
  const starved = new ProviderError('max-tokens', '模型把输出预算用在了思考过程上，没有返回正文')
  const result = await ask(fakeService(capture, { text: '答案' }, [], {}, starved), {
    material: 'm',
    unit: 'u',
    question: '这一行为什么成立？',
  })
  assert.equal(result.answer, '答案')
  assert.equal(capture.length, 2, 'the ask is retried once instead of erroring out')
  assert.equal(capture[1]!.maxTokens, undefined, 'with no budget of our own there is none to raise')
})

test('the ask prompt allows a full translation instead of capping every answer at 120 characters', async () => {
  const capture: { system: string; user: string; maxTokens?: number }[] = []
  await ask(fakeService(capture), { material: 'm', unit: 'u', question: '翻译这一段', quote: '原文。' })
  const system = capture[0]!.system
  assert.ok(!system.includes('不超过 120 字'), 'the old hard cap is gone')
  assert.match(system, /翻译/)
  assert.match(system, /不要写到一半停住/)
})

test('a partial answer keeps its text and says it was cut off', async () => {
  const capture: { system: string; user: string; maxTokens?: number }[] = []
  const result = await ask(fakeService(capture, { text: '翻到一半', truncated: true }), {
    material: 'm',
    unit: 'u',
    question: '翻译这段',
    quote: '原文。',
  })
  assert.equal(result.answer, '翻到一半')
  assert.equal(result.truncated, true)
})

test('a quick action runs as an instruction, not a question', async () => {
  const capture: { system: string; user: string; maxTokens?: number }[] = []
  const result = await ask(fakeService(capture), {
    material: 'm',
    unit: 'u',
    action: '把这段翻成中文，保留术语',
    quote: '原文。',
  })
  assert.equal(result.answer, '答案')
  assert.equal(capture.length, 1)
  assert.match(capture[0]!.system, /按读者的要求/)
  assert.match(capture[0]!.user, /## 读者的要求\n把这段翻成中文，保留术语$/)
  assert.equal(capture[0]!.user.includes('## 读者的问题'), false)
})

test('an empty question with no action is refused', async () => {
  await assert.rejects(
    ask(fakeService([]), { material: 'm', unit: 'u', question: '   ' }),
    /问题或动作不能为空/,
  )
})

test('the page being read is what the material is windowed around', async () => {
  const capture: { system: string; user: string }[] = []
  const seen: MaterialCall[] = []
  await ask(fakeService(capture, { text: '答案' }, seen), {
    material: 'm',
    unit: 'u',
    page: 12,
    question: '这一步怎么来的？',
  })
  assert.deepEqual(seen[0], { chars: 8_000, context: { mode: 'expand', page: 12 } })
  assert.match(capture[0]!.user, /正在读 p12/)
})

test('a section longer than the budget keeps the pages near the selection, not its head', () => {
  const pages = Array.from({ length: 30 }, (_, at) => ({ page: at + 1, text: '字'.repeat(400) }))
  const window = windowPages(pages, 15, 2_000)
  assert.equal(window.cut, true)
  assert.equal(window.pages.length, 5)
  assert.ok(window.pages.some(page => page.page === 15), 'the page being read survives')
  assert.equal(window.pages.some(page => page.page === 1), false, 'the head of the section is dropped')
  assert.deepEqual(window.pages.map(page => page.page), [...window.pages.map(page => page.page)].sort((a, b) => a - b))
})

test('a section that fits the budget is passed through whole', () => {
  const pages = [{ page: 3, text: '短' }, { page: 4, text: '也短' }]
  assert.deepEqual(windowPages(pages, 3, 8_000), { pages, cut: false })
})

test('one page bigger than the budget still comes back, so the caller can clip it', () => {
  const pages = [{ page: 7, text: '长'.repeat(9_000) }, { page: 8, text: '短' }]
  const window = windowPages(pages, 7, 8_000)
  assert.deepEqual(window.pages.map(page => page.page), [7])
  assert.equal(window.cut, true)
})

test('the mode comes from the settings unless the button overrides it', async () => {
  const fromSetting: MaterialCall[] = []
  await ask(fakeService([], { text: '答案' }, fromSetting, { askContext: 'pages' }), {
    material: 'm',
    unit: 'u',
    page: 12,
    question: '这里？',
  })
  assert.equal(fromSetting[0]?.context?.mode, 'pages')
  assert.match(String(fromSetting[0]?.chars), /^\d+$/)

  const fromButton: MaterialCall[] = []
  await ask(fakeService([], { text: '答案' }, fromButton, { askContext: 'pages' }), {
    material: 'm',
    unit: 'u',
    page: 12,
    question: '这里？',
    context: 'none',
  })
  assert.equal(fromButton[0]?.context?.mode, 'none')
})

test('the character budget comes from the settings, not a constant', async () => {
  const seen: MaterialCall[] = []
  await ask(fakeService([], { text: '答案' }, seen, { contextChars: 2_000 }), {
    material: 'm',
    unit: 'u',
    question: '这里？',
  })
  assert.equal(seen[0]?.chars, 2_000)
})

test('no context still sends the passage, without an empty section block', async () => {
  const capture: { system: string; user: string }[] = []
  await ask(fakeService(capture, { text: '答案' }, [], {}), {
    material: 'm',
    unit: 'u',
    page: 12,
    question: '这段什么意思？',
    quote: '选中的那一段。',
    context: 'none',
  })
  assert.equal(capture[0]!.user.includes('## 这一节的原文'), false)
  assert.match(capture[0]!.user, /## 读者选中的原文\n选中的那一段。/)
})

test('an unknown context mode is refused instead of silently defaulting', async () => {
  await assert.rejects(
    ask(fakeService([]), { material: 'm', unit: 'u', question: '这里？', context: 'everything' }),
    /未知的上下文范围/,
  )
})

test('the four context modes pick their own pages', () => {
  const pages = Array.from({ length: 10 }, (_, at) => ({ page: at + 1, text: '字'.repeat(100) }))
  assert.deepEqual(contextPages(pages, 'none', 5, 8_000).pages, [])
  assert.deepEqual(contextPages(pages, 'pages', 5, 8_000).pages.map(page => page.page), [4, 5, 6])
  assert.deepEqual(contextPages(pages, 'expand', 5, 250).pages.map(page => page.page), [5, 6])
  const section = contextPages(pages, 'section', 8, 350)
  assert.deepEqual(section.pages.map(page => page.page), [1, 2, 3])
  assert.equal(section.cut, true)
  // Everything fits: 'section' hands the whole section over.
  assert.equal(contextPages(pages, 'section', 1, 8_000).cut, false)
})

test('the heading trail names the chapter, not just the section', () => {
  const manifest = {
    structure: [
      { uid: 'c2', kind: 'section', title: '第二章 数列', level: 1 },
      { uid: 'c2s1', kind: 'section', title: '2.1 数列的概念', level: 2 },
      { uid: 'c2s2', kind: 'section', title: '2.2 等差数列', level: 2 },
    ],
  } as unknown as MaterialManifest
  assert.deepEqual(ancestorTitles(manifest, 'c2s2'), ['第二章 数列', '2.2 等差数列'])
})

test('a streamed ask hands each piece over as it arrives', async () => {
  const capture: { system: string; user: string; maxTokens?: number }[] = []
  const pieces: string[] = []
  const result = await ask(
    fakeService(capture, { text: '半成品答案', pieces: ['半', '成品', '答案'] }),
    { material: 'm', unit: 'u', question: '这是什么？' },
    { onText: delta => pieces.push(delta) },
  )
  assert.deepEqual(pieces, ['半', '成品', '答案'])
  assert.equal(result.answer, '半成品答案')
})
