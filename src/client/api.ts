/**
 * Browser API helpers.
 *
 * Every call goes through `/study-api`, unwraps `{ ok, value }` and turns the
 * Host's stable error code into an `ApiError`. Job polling is centralized so the
 * reader, plan wizard and settings all show the same lifecycle.
 */
import type { JobView } from '../core/views.ts'

/** API failure with the server's machine code. */
export class ApiError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

/** Call one study API endpoint and unwrap `{ ok, value }`. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/study-api${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      // The Host requires this on every action; see routes.ts.
      'x-study-request': '1',
      ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...init?.headers,
    },
  })
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new ApiError('bad-response', `接口返回了非 JSON（HTTP ${response.status}）`)
  }
  const value = payload as { ok?: boolean; value?: unknown; error?: { code?: string; message?: string } }
  if (response.ok && value.ok === true) return value.value as T
  throw new ApiError(value.error?.code ?? 'error', value.error?.message ?? `请求失败（HTTP ${response.status}）`)
}

/** POST one JSON body and unwrap the envelope. */
export function post<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: 'POST', body: JSON.stringify(body) })
}

/** One server-sent-event frame, as `beginStream` writes it. */
export interface StreamFrame {
  event: string
  data: string
}

/**
 * Split complete frames off a growing buffer, returning what is still partial.
 *
 * Kept pure so the framing is testable without a browser: the reader appends
 * chunks, and a chunk boundary can fall anywhere inside a frame.
 */
export function takeFrames(buffer: string): { frames: StreamFrame[]; rest: string } {
  const frames: StreamFrame[] = []
  let rest = buffer
  for (;;) {
    const cut = rest.indexOf('\n\n')
    if (cut < 0) break
    const block = rest.slice(0, cut)
    rest = rest.slice(cut + 2)
    let event = 'message'
    const data: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).trim())
    }
    if (data.length > 0) frames.push({ event, data: data.join('\n') })
  }
  return { frames, rest }
}

/**
 * POST one JSON body and hand each server-sent frame to the caller as it lands.
 *
 * Used where waiting is the answer's main cost (划词答疑): the text appears
 * while it is written instead of after the whole answer exists.
 */
export async function streamPost(
  path: string,
  body: unknown,
  onFrame: (frame: { event: string; data: unknown }) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(`/study-api${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'x-study-request': '1' },
    ...(signal === undefined ? {} : { signal }),
  })
  if (!response.ok) throw new ApiError('bad-response', `接口返回了 HTTP ${response.status}`)
  if (response.body === null) throw new ApiError('bad-response', '接口没有返回内容')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const { frames, rest } = takeFrames(buffer)
    buffer = rest
    for (const frame of frames) {
      let data: unknown
      try {
        data = JSON.parse(frame.data)
      } catch {
        continue
      }
      onFrame({ event: frame.event, data })
    }
  }
}

/** Human error text. */
export function errorText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

/** Sleep that rejects promptly on abort. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new DOMException('aborted', 'AbortError'))
      return
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      window.clearTimeout(timer)
      reject(new DOMException('aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** Poll one job until it reaches a terminal state. */
export async function waitForJob(
  jobId: string,
  onUpdate?: (job: JobView) => void,
  signal?: AbortSignal,
): Promise<JobView> {
  for (;;) {
    const job = await api<JobView>(`/jobs/${encodeURIComponent(jobId)}`)
    onUpdate?.(job)
    if (job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') return job
    await sleep(900, signal)
  }
}
