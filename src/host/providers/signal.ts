/**
 * The deadline shared by the text engines: a caller's signal or a timeout,
 * whichever fires first. Both engines must honour it, or a stalled call can
 * wait forever on the default one.
 */

/** Combine a caller signal with a timeout. */
export function withTimeout(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(Math.max(1_000, timeoutMs))
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout])
}