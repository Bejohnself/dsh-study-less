/**
 * The DSH-backed text engine.
 *
 * This is the default: the Host already owns provider routes and credentials, so
 * inline generation needs no second API key. The panel still lets a user point
 * text at a custom OpenAI-compatible endpoint when they want another model.
 */
import { ProviderError, type TextProvider, type TextRequest, type TextResult } from './types.ts'
import { withTimeout } from './signal.ts'

/** The model selection the Host uses by default. */
export interface DshModelSelection {
  provider: string
  model: string
  reasoningEffort?: string
}

/** The slice of `ctx.llm` used here. */
export interface DshLlmFace {
  stream(options: Record<string, unknown>): AsyncIterable<unknown>
}

/** The slice of `agentDefaultModel` used here. */
export interface DshDefaultModelFace {
  currentSelection(): DshModelSelection
}

interface StreamChunk {
  type?: string
  text?: string
  reason?: { kind?: string; failure?: { message?: string } }
  usage?: { inputTokens?: number; cacheReadTokens?: number; outputTokens?: number; cost?: number; currency?: string }
}

/** The Host-model text engine. */
export class DshTextProvider implements TextProvider {
  readonly name = 'dsh'
  private readonly llm: DshLlmFace
  private readonly selection: () => DshModelSelection | undefined
  private readonly maxTokens?: number
  private readonly temperature: number
  private readonly timeoutMs: number

  constructor(options: {
    llm: DshLlmFace
    selection: () => DshModelSelection | undefined
    maxTokens?: number
    temperature?: number
    timeoutMs?: number
  }) {
    this.llm = options.llm
    this.selection = options.selection
    this.maxTokens = options.maxTokens
    this.temperature = options.temperature ?? 0.3
    // A dead connection is the only thing this guards; a slow thinking model is
    // not a failure, so the deadline is generous instead of tight.
    this.timeoutMs = options.timeoutMs ?? 300_000
  }

  async complete(request: TextRequest): Promise<TextResult> {
    const selection = this.selection()
    if (selection === undefined || selection.provider.length === 0 || selection.model.length === 0) {
      throw new ProviderError('no-model', 'DSH 还没有默认模型；请在设置里选择模型，或改用自定义文本 API')
    }
    const signal = withTimeout(request.signal, this.timeoutMs)
    // Unset means the model's own limit decides. When the user sets one it is a
    // floor, not a cap: thinking shares this budget, so under-passing it is what
    // makes an answer come back empty.
    const budget = this.maxTokens === undefined ? request.maxTokens : Math.max(request.maxTokens ?? 0, this.maxTokens)
    const options: Record<string, unknown> = {
      provider: selection.provider,
      model: selection.model,
      messages: [{ role: 'user', content: [{ type: 'text', text: request.user }] }],
      ...(request.system === undefined || request.system.trim().length === 0 ? {} : { system: request.system }),
      ...(budget === undefined ? {} : { maxTokens: budget }),
      temperature: request.temperature ?? this.temperature,
      signal,
      // The effort is the model selection's alone: naming a level a model does
      // not declare is a hard request error, so generation never overrides it.
      ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
    }

    let text = ''
    let reasoning = ''
    let truncated = false
    let usage: TextResult['usage']
    try {
      for await (const raw of this.llm.stream(options)) {
        const chunk = raw as StreamChunk
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
          text += chunk.text
          request.onText?.(chunk.text)
          request.onProgress?.(text.length)
        } else if (chunk.type === 'reasoning-delta' && typeof chunk.text === 'string') {
          reasoning += chunk.text
        } else if (chunk.type === 'usage' && chunk.usage !== undefined) {
          usage = {
            ...(chunk.usage.inputTokens === undefined ? {} : { inputTokens: chunk.usage.inputTokens }),
            ...(chunk.usage.cacheReadTokens === undefined ? {} : { cacheReadTokens: chunk.usage.cacheReadTokens }),
            ...(chunk.usage.outputTokens === undefined ? {} : { outputTokens: chunk.usage.outputTokens }),
            ...(chunk.usage.cost === undefined ? {} : { cost: chunk.usage.cost }),
            ...(chunk.usage.currency === undefined ? {} : { currency: chunk.usage.currency }),
          }
        } else if (chunk.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
          throw new ProviderError(
            chunk.reason.kind === 'aborted' ? 'aborted' : 'llm',
            chunk.reason.failure?.message ?? 'DSH 模型调用失败',
          )
        } else if (chunk.type === 'finish' && chunk.reason?.kind === 'max-tokens') {
          // A reasoning model spends the same output budget on its thinking: a
          // small maxTokens can be used up before the first answer token.
          if (text.trim().length === 0) {
            throw new ProviderError(
              'max-tokens',
              '模型把输出预算用在了思考过程上，没有返回正文；请在设置里把输出预算下限调大，或把推理强度调低一档',
            )
          }
          // Partial answer: keep it, but tell the caller it stopped at the cap.
          truncated = true
        }
      }
    } catch (error) {
      if (error instanceof ProviderError) throw error
      if (request.signal?.aborted === true) throw new ProviderError('aborted', '已取消这次生成')
      // The stream stops because our deadline aborted it, not because the model
      // failed: saying "timeout" is the difference between waiting and retrying.
      if (signal.aborted) {
        throw new ProviderError(
          'timeout',
          `模型 ${String(Math.round(this.timeoutMs / 1_000))} 秒没有给出结果；可在设置里调大超时`,
        )
      }
      throw new ProviderError('llm', `DSH 模型调用失败：${(error as Error).message}`)
    }
    if (text.trim().length === 0) {
      throw new ProviderError(
        'empty',
        reasoning.trim().length === 0
          ? 'DSH 模型返回了空内容'
          : '模型只返回了思考过程，没有给出正文；请在设置里把输出预算下限调大，或把推理强度调低一档',
      )
    }
    return {
      text,
      model: selection.model,
      ...(truncated ? { truncated: true } : {}),
      ...(usage === undefined ? {} : { usage }),
    }
  }
}
