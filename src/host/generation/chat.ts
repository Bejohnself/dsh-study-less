/**
 * Conversational generation: ask, questions and judging a written answer.
 *
 * Free functions over GenerationService; the class keeps the signatures and forwards
 * here. Bodies are the original methods, with this. turned into svc.
 */
import { parseJsonObject, quizJudgePrompt } from '../generate/prompts.ts'
import { textProviderFrom } from '../providers/index.ts'
import { normalizeVerdict } from './normalize.ts'
import { ancestorTitles } from '../../core/library.ts'
import { SELECTION_CONTEXTS, type QuizItem, type SelectionContext } from '../../core/types.ts'
import type { QuizJudgePromptInput } from '../generate/prompts.ts'
import { StudyError } from '../service.ts'
import type { GenerationService, JudgeResult } from '../generation.ts'
import type { GeneratedQuestion } from './shared.ts'
import type { UsageCallView } from '../../core/views.ts'
import { asRecord } from './normalize.ts'
import { ACTION_SYSTEM, ASK_SYSTEM, completeStructured } from './shared.ts'

export async function ask(
  svc: GenerationService,
  input: { material: string; unit: string; page?: number; question?: string; quote?: string; action?: string; context?: string },
  options: { signal?: AbortSignal; onText?: (delta: string) => void } = {},
): Promise<{ answer: string; truncated?: boolean; usage: UsageCallView }> {
  const question = (input.question ?? '').trim()
  // A quick action is a one-shot instruction, not a question: it gets its own
  // system prompt so "translate this" is not squeezed into a 120-character answer.
  const action = (input.action ?? '').trim()
  if (question.length === 0 && action.length === 0) throw new StudyError('invalid', '问题或动作不能为空')
  // The selected passage is context, not part of the question. It gets its own
  // bounded block so selecting a long paragraph cannot trip the 400-char cap.
  // 10k: a judged question plus its reference answer still fits; past that a
  // prompt is cheaper to narrow than to send.
  const quote = input.quote?.trim().slice(0, 10_000) ?? ''
  const settings = await svc.requireSettings()
  const provider = textProviderFrom(settings, svc.deps)
  // The reader picks one of four ranges per button; the budget is a setting.
  const asked = input.context?.trim() ?? ''
  const mode = asked.length === 0
    ? settings.study.askContext
    : (SELECTION_CONTEXTS as readonly string[]).includes(asked)
      ? (asked as SelectionContext)
      : null
  if (mode === null) throw new StudyError('invalid', `未知的上下文范围：${asked}`)
  // Reading on p27 of a thirty-page section: send the pages around p27, not the
  // section's head. The whole section used to ride along and get cut at 8k chars,
  // which silently answered from the wrong end of the section.
  const material = await svc.deps.service.unitMaterial(
    input.material,
    input.unit,
    settings.study.contextChars,
    input.page === undefined ? { mode } : { mode, page: input.page },
  )
  // No budget of our own: a long translation and a one-line answer both fit
  // inside the model's limit, and a guessed number is what used to starve the
  // answer. The retry in completeStructured still doubles it when a call hits it.
  const at = input.page === undefined ? '' : `（正在读 p${String(input.page)}）`
  // "第二章 › 2.1 数列的概念" instead of a bare section title: with a page window
  // the model needs to know where in the book it is looking.
  const trail = ancestorTitles(material.material, input.unit)
  const where = trail.length > 0 ? trail.join(' › ') : material.node.title
  const seen = [...material.text.matchAll(/\[p(\d+)\]/g)].map(match => Number(match[1]))
  const first = seen[0]
  const last = seen[seen.length - 1]
  const span = first === undefined
    ? ''
    : `（p${String(first)}–p${String(last)}${material.truncated ? `，本节共 p${String(material.node.pageStart)}–p${String(material.node.pageEnd)}` : ''}）`
  const request = {
    system: action.length > 0 ? ACTION_SYSTEM : ASK_SYSTEM,
    user: [
      `《${material.material.title}》·「${where}」${at}`,
      '',
      // 'none' sends the passage alone; an empty heading would only confuse.
      ...(material.text.length === 0 ? [] : [`## 这一节的原文${span}`, material.text]),
      ...(quote.length === 0 ? [] : ['', '## 读者选中的原文', quote]),
      '',
      action.length > 0 ? '## 读者的要求' : '## 读者的问题',
      action.length > 0 ? action : question,
    ].join('\n'),
    temperature: 0.3,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.onText === undefined ? {} : { onText: options.onText }),
  }
  // A retried stream would repeat what the reader has already seen, so a streamed
  // ask goes straight to the engine; the retry stays for the one-shot calls.
  const result = options.onText === undefined
    ? await completeStructured(provider, request)
    : await provider.complete(request)
  return {
    answer: result.text.trim(),
    ...(result.truncated === true ? { truncated: true } : {}),
    usage: await svc.deps.usage.record(result.usage),
  }
}

export async function judgeQuizAnswer(svc: GenerationService, input: QuizJudgePromptInput, signal?: AbortSignal): Promise<JudgeResult> {
  return runJudge(svc, quizJudgePrompt(input), signal, '判分超时：稍后重试，或先自评')
}

/** One model call shared by both judges; the prompts differ, the parsing does not. */
async function runJudge(
  svc: GenerationService,
  prompt: { system: string; user: string },
  signal: AbortSignal | undefined,
  abortMessage: string,
): Promise<JudgeResult> {
  const settings = await svc.requireSettings()
  const provider = textProviderFrom(settings, svc.deps)
  try {
    const result = await completeStructured(provider, {
      system: prompt.system,
      user: prompt.user,
      temperature: 0,
      ...(signal === undefined ? {} : { signal }),
    })
    const usage = await svc.deps.usage.record(result.usage)
    const parsed = asRecord(parseJsonObject(result.text))
    const verdict = normalizeVerdict(parsed.verdict, parsed.confidence)
    const missing = Array.isArray(parsed.missing)
      ? parsed.missing.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 6)
      : []
    const advice = typeof parsed.advice === 'string' && parsed.advice.trim().length > 0 ? parsed.advice.trim() : undefined
    return {
      verdict,
      missing,
      ...(advice === undefined ? {} : { advice }),
      confidence: typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence) ? parsed.confidence : 1,
      engine: provider.name,
      ...(result.model === undefined ? {} : { model: result.model }),
      usage,
    }
  } catch (error) {
    if (signal?.aborted === true) throw new StudyError('unsupported', abortMessage)
    throw error
  }
}

export async function testEngine(svc: GenerationService, kind: 'text' | 'image' | 'animation' | 'embedding'): Promise<Record<string, unknown>> {
  const settings = await svc.deps.settings.current()
  const started = Date.now()
  try {
    if (kind === 'text') {
      const provider = textProviderFrom(settings, svc.deps)
      const result = await provider.complete({ system: '只回复两个字：可用', user: '测试连接' })
      await svc.deps.usage.record(result.usage)
      return {
        ok: true,
        engine: provider.name,
        ...(result.model === undefined ? {} : { model: result.model }),
        latencyMs: Date.now() - started,
        reply: result.text.slice(0, 60),
      }
    }
    if (kind === 'embedding') {
      const { embeddingProviderFrom } = await import('../providers/index.ts')
      const provider = embeddingProviderFrom(settings)
      const vectors = await provider.embed(['study desk'])
      return { ok: true, engine: provider.name, latencyMs: Date.now() - started, dimensions: vectors[0]?.length ?? 0 }
    }
    return { ok: false, engine: kind, message: '该能力将在后续阶段接入；当前只启用文本引擎。' }
  } catch (error) {
    return {
      ok: false,
      engine: kind,
      latencyMs: Date.now() - started,
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
