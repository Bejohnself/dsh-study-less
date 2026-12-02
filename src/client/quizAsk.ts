/**
 * The seed for 「问一问」 on the practice screen.
 *
 * It is only ever built after an answer is judged: before that the client has
 * no reference answer to hand over, and the panel would let a model answer the
 * question for the reader (DESIGN.md: AI 不参与独立尝试).
 *
 * Asking writes nothing — `/ask` has no bookkeeping (DESIGN.md AI 的位置 B).
 */
import type { QuizItem } from '../core/types.ts'
import type { QuizFeedbackView } from '../core/views.ts'

/** The slice of an item the client keeps; `origin` never reaches the reader. */
type AskableItem = Pick<QuizItem, 'type' | 'question' | 'choices'>

/** The `/ask` quote cap; cut here so the panel shows exactly what was sent. */
const LIMIT = 10_000
const LETTERS = 'ABCDEFGH'

export function composeQuizAskSeed(item: AskableItem, feedback: QuizFeedbackView, mine: string): string {
  const lines: string[] = [`题目：${item.question}`]
  const choices = item.choices ?? []
  if (choices.length > 0) {
    lines.push('', ...choices.map((text, index) => `${LETTERS[index] ?? String(index + 1)}. ${text}`))
  }
  const picked = mine.trim()
  const written = item.type === 'choice' && /^\d+$/.test(picked) ? (LETTERS[Number(picked)] ?? picked) : picked
  if (written.length > 0) lines.push('', `我的作答：${written}`)
  lines.push('', `判分：${feedback.correct ? '正确' : '不对'}`)
  if (feedback.expected !== undefined && feedback.expected.trim().length > 0) {
    lines.push(`参考答案：${feedback.expected.trim()}`)
  }
  const missing = feedback.judged?.missing ?? []
  if (missing.length > 0) {
    lines.push('', '判分说漏掉的：', ...missing.map((text, index) => `${String(index + 1)}. ${text}`))
  }
  const advice = feedback.judged?.advice?.trim() ?? ''
  if (advice.length > 0) lines.push('', `判分建议：${advice}`)
  const seed = lines.join('\n')
  return seed.length > LIMIT ? `${seed.slice(0, LIMIT)}…（截断）` : seed
}

/**
 * What the mascot says when it is clicked before judging.
 *
 * The answer is not on the client yet, and asking early would let a model sit
 * in the attempt (DESIGN.md: AI 不参与独立尝试) — so the click answers with a
 * refusal, not a question window.
 */
const FIRST_NUDGE = '先自己想想哦，判分后不会可以问我'

export const QUIZ_NUDGES: readonly string[] = [
  FIRST_NUDGE,
  '我嘴很严的，等你做完再告诉你',
  '答案就在后头，写完这题再看嘛',
  '现在问也算偷看，判完我一直在',
]

/** Never say the same line twice in a row; `roll` is injectable for tests. */
export function pickNudge(last: string | null, roll: () => number = Math.random): string {
  const fresh = QUIZ_NUDGES.filter(line => line !== last)
  const pool = fresh.length === 0 ? QUIZ_NUDGES : fresh
  const index = Math.min(pool.length - 1, Math.floor(roll() * pool.length))
  return pool[Math.max(0, index)] ?? FIRST_NUDGE
}