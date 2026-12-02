/**
 * The seed handed to 「问一问」 on the practice screen.
 *
 * The point of the seed is that the reader who cannot read the answer gets the
 * whole judged item in one go — but nothing about their progress is written.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { QUIZ_NUDGES, composeQuizAskSeed, pickNudge } from '../src/client/quizAsk.ts'
import type { QuizItem } from '../src/core/types.ts'
import type { QuizFeedbackView } from '../src/core/views.ts'

const choice: QuizItem = {
  id: 'q1',
  type: 'choice',
  question: '为什么向量空间要求对加法封闭？',
  choices: ['保证加法有逆元', '保证线性组合仍在空间内', '为了让基唯一'],
  answerIndex: 1,
  concepts: ['linear/space'],
  origin: 'generated',
}

const written: QuizItem = {
  id: 'q2',
  type: 'recall',
  question: '说说为什么拉格朗日乘子法要对约束求梯度？',
  concepts: ['opt/lagrange'],
  origin: 'generated',
}

test('seed carries the item, the picked letter and the reference answer', () => {
  const seed = composeQuizAskSeed(choice, { itemId: 'q1', correct: false, expected: 'B. 保证线性组合仍在空间内' }, '1')
  assert.match(seed, /题目：为什么向量空间要求对加法封闭？/)
  assert.match(seed, /B\. 保证线性组合仍在空间内/)
  assert.match(seed, /我的作答：B/)
  assert.match(seed, /判分：不对/)
  assert.match(seed, /参考答案：B\. 保证线性组合仍在空间内/)
})

test('written answers bring the missing points and the advice of the last judgement', () => {
  const feedback: QuizFeedbackView = {
    itemId: 'q2',
    correct: false,
    expected: '约束梯度与目标梯度在切空间上相等',
    judged: {
      verdict: 'partial',
      missing: ['没有说明切空间', '漏掉约束梯度'],
      advice: '补一句切空间就够了',
      confidence: 0.6,
      engine: 'test',
      at: '2026-12-02T00:00:00.000Z',
    },
  }
  const seed = composeQuizAskSeed(written, feedback, '因为约束是等式')
  assert.match(seed, /我的作答：因为约束是等式/)
  assert.match(seed, /1\. 没有说明切空间/)
  assert.match(seed, /判分建议：补一句切空间就够了/)
})

test('absent fields leave no empty headings behind', () => {
  const seed = composeQuizAskSeed(written, { itemId: 'q2', correct: true }, '')
  assert.match(seed, /判分：正确/)
  assert.doesNotMatch(seed, /参考答案/)
  assert.doesNotMatch(seed, /我的作答/)
  assert.doesNotMatch(seed, /判分说漏掉的/)
  assert.doesNotMatch(seed, /undefined/)
})

test('the seed stops at the same 10k the ask endpoint truncates', () => {
  const long: QuizItem = { ...written, question: '长'.repeat(12_000) }
  const seed = composeQuizAskSeed(long, { itemId: 'q2', correct: false }, '')
  assert.equal(seed.length, 10_000 + '…（截断）'.length)
  assert.ok(seed.endsWith('…（截断）'))
})

test('the mascot never repeats its last refusal', () => {
  const first = pickNudge(null, () => 0)
  assert.ok(QUIZ_NUDGES.includes(first))
  for (const line of QUIZ_NUDGES) {
    assert.notEqual(pickNudge(line, () => 0), line)
    assert.notEqual(pickNudge(line, () => 0.999_999), line)
  }
})

test('a roll at the edge still lands inside the list', () => {
  assert.ok(QUIZ_NUDGES.includes(pickNudge(null, () => 1)))
  assert.ok(QUIZ_NUDGES.includes(pickNudge(null, () => 1.5)))
})