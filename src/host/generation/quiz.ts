/**
 * Quiz generation for one unit.
 *
 * Free functions over GenerationService; the class keeps the signatures and forwards
 * here. Bodies are the original methods, with this. turned into svc.
 */
import type { QuizBank, QuizItem } from '../../core/types.ts'
import type { UsageCallView } from '../../core/views.ts'
import { listConcepts } from '../../core/concepts.ts'
import { type JobContext } from '../jobs.ts'
import { quizPrompt } from '../generate/prompts.ts'
import { textProviderFrom } from '../providers/index.ts'
import { StudyError } from '../service.ts'
import type { GenerationService } from '../generation.ts'
import type { GenerateQuizInput } from './shared.ts'
import { normalizeQuizItems } from './normalize.ts'
import { completeStructuredJson } from './shared.ts'

export async function generateQuiz(svc: GenerationService, input: GenerateQuizInput): Promise<{ jobId: string }> {
  if (!(await svc.textReady())) throw new StudyError('unsupported', '还没有配置文本引擎')
  const job = await svc.deps.jobs.create('quiz', { material: input.material, unit: input.unit }, context =>
    svc.runQuiz(input.material, input.unit, context),
  )
  return { jobId: job.id }
}

export async function runQuiz(svc: GenerationService, material: string, unit: string, context: JobContext): Promise<{ items: number }> {
  const bank = await svc.runQuizInternal(material, unit, context, 0.1)
  context.report(1, `已生成 ${bank.items.length} 题`)
  return { items: bank.items.length }
}

export async function runQuizInternal(svc: GenerationService, materialId: string, unitId: string, context: JobContext, base: number): Promise<QuizBank> {
  const unit = await svc.deps.service.unit(materialId, unitId)
  const node = unit.unit
  // A quiz does not need a 导读: without one, the original pages are the basis.
  const material = await svc.deps.service.unitMaterial(materialId, unitId, 24_000)
  if ((unit.notes ?? '').trim().length === 0 && material.text.trim().length === 0) {
    throw new StudyError('invalid', '这一节抽取不到文字，暂时出不了题')
  }
  const prompt = quizPrompt({
    materialTitle: unit.material.title,
    unitTitle: node.title,
    pageStart: node.pageStart,
    pageEnd: node.pageEnd,
    ...(unit.notes === null ? {} : { notes: unit.notes }),
    source: material.text,
    concepts: [...new Set([...(node.concepts ?? []), ...material.concepts])],
    count: 5,
  })
  context.report(base, '正在出题…')
  let bank: QuizBank | undefined
  await svc.completeJson(context, prompt, async parsed => {
    const items = normalizeQuizItems(parsed)
    bank = await svc.deps.service.writeQuiz(materialId, unitId, items)
  })
  if (bank === undefined) throw new StudyError('invalid', '练习题没有写入')
  return bank
}

/** Input of an on-demand top-up for one active session. */
export interface MoreQuizItemsInput {
  material: string
  unit: string
  count: number
  /** Knowledge points still pending; the new items must cover them. */
  focus?: readonly string[]
  /** Questions already asked, so the top-up does not write them again. */
  avoid?: readonly string[]
  /** Difficulty this question should be written at (practice picks it). */
  difficulty?: 1 | 2 | 3
}

/** What one incremental question may carry of the original text. */
const FOCUS_SOURCE_CHARS = 12_000

/**
 * The original text one incremental question needs.
 *
 * A whole section is up to 24k characters, sent again for every single question
 * while the run only covers up to three points. Those points' own pages are
 * enough, and the section's pages stay the fallback — a point whose page is
 * unknown, or one that spans the section, keeps the wide context.
 */
async function focusText(
  svc: GenerationService,
  input: MoreQuizItemsInput,
  range: { pageStart: number; pageEnd: number },
  whole: string,
): Promise<string> {
  const focus = input.focus ?? []
  if (focus.length === 0) return whole
  try {
    const records = await listConcepts(svc.paths)
    const pages = new Set<number>()
    for (const id of focus) {
      for (const occurrence of records.find(record => record.id === id)?.occurrences ?? []) {
        if (occurrence.material !== input.material || occurrence.unit !== input.unit) continue
        pages.add(Math.min(range.pageEnd, Math.max(range.pageStart, occurrence.page)))
      }
    }
    const pieces: string[] = []
    for (const page of [...pages].sort((left, right) => left - right)) {
      const { pages: read } = await svc.deps.service.readPages(input.material, page, page)
      const text = read[0]?.text.trim() ?? ''
      if (text.length > 0) pieces.push(`[p${String(page)}]\n${text}`)
    }
    const joined = pieces.join('\n\n').slice(0, FOCUS_SOURCE_CHARS)
    return joined.length === 0 || joined.length >= whole.length ? whole : joined
  } catch {
    return whole
  }
}

/**
 * Write a few questions for the knowledge points a run is working on.
 *
 * Not queued: the reader is waiting for the next question. The usage is returned
 * so the page can show what the call cost.
 */
export async function moreQuizItems(
  svc: GenerationService,
  input: MoreQuizItemsInput,
): Promise<{ items: QuizItem[]; usage?: UsageCallView }> {
  if (!(await svc.textReady())) throw new StudyError('unsupported', '还没有配置文本引擎')
  const unit = await svc.deps.service.unit(input.material, input.unit)
  const node = unit.unit
  const material = await svc.deps.service.unitMaterial(input.material, input.unit, 24_000)
  if ((unit.notes ?? '').trim().length === 0 && material.text.trim().length === 0) {
    throw new StudyError('invalid', '这一节抽取不到文字，暂时出不了题')
  }
  const prompt = quizPrompt({
    materialTitle: unit.material.title,
    unitTitle: node.title,
    pageStart: node.pageStart,
    pageEnd: node.pageEnd,
    ...(unit.notes === null ? {} : { notes: unit.notes }),
    // A 导读 already carries the section in full; only a unit without one needs
    // its pages read back for the points in focus.
    source: (unit.notes ?? '').trim().length > 0 ? material.text : await focusText(svc, input, node, material.text),
    concepts: [...new Set([...(node.concepts ?? []), ...material.concepts])],
    count: input.count,
    ...(input.focus === undefined || input.focus.length === 0 ? {} : { focus: input.focus }),
    ...(input.avoid === undefined || input.avoid.length === 0 ? {} : { avoid: input.avoid }),
    ...(input.difficulty === undefined ? {} : { difficulty: input.difficulty }),
  })
  const settings = await svc.requireSettings()
  const provider = textProviderFrom(settings, svc.deps)
  // No budget of our own: the model's limit decides, and a truncated answer
  // still gets one bigger-budget retry inside completeStructuredJson.
  const result = await completeStructuredJson(
    provider,
    {
      system: prompt.system,
      user: prompt.user,
      temperature: 0.4,
    },
    parsed => normalizeQuizItems(parsed).slice(0, input.count),
  )
  const usage = await svc.deps.usage.record(result.usage)
  return { items: result.value, usage }
}
