/**
 * The one outbound request this plugin makes on its own behalf: which version is
 * published on npm.
 *
 * Silent by design — a version hint that turns into an error dialog is worse than
 * no hint, and a local build ahead of npm is normal during development, not a
 * problem to report.
 */
const REGISTRY = 'https://registry.npmjs.org/dsh-study-less/latest'
/** How long a good answer stands, and how long a miss is remembered. */
const HIT_MS = 24 * 60 * 60 * 1000
const MISS_MS = 60 * 60 * 1000
const TIMEOUT_MS = 5_000

/** What the panel needs to decide whether to say anything. */
export interface UpdateStatus {
  latest: string | null
  checkedAt: string
}

/** Test seams: the registry call and the clock. */
export interface UpdateDeps {
  fetch?: typeof fetch
  now?: () => number
}

/** The published version, or null for anything unusable. Never throws. */
async function readLatest(fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const response = await fetchImpl(REGISTRY, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) return null
    const payload = (await response.json()) as { version?: unknown; stub?: unknown }
    // npm's staged publishing leaves a placeholder behind; it is not a release.
    if (payload.stub === true) return null
    return typeof payload.version === 'string' && /^\d+(\.\d+)*$/.test(payload.version) ? payload.version : null
  } catch {
    return null
  }
}

/**
 * One checker, one cache: the panel may be opened many times a day, npm should
 * see at most one request per day. A miss is cached for an hour so an offline
 * stretch does not retry on every open.
 */
export function makeUpdateCheck(deps: UpdateDeps = {}): (options?: { force?: boolean }) => Promise<UpdateStatus> {
  const fetchImpl = deps.fetch ?? globalThis.fetch
  const now = deps.now ?? Date.now
  let cached: UpdateStatus | null = null
  let cachedAt = 0
  let ttl = MISS_MS
  return async options => {
    // A manual "check now" ignores the cache: the reader asked, so npm is asked.
    if (options?.force !== true && cached !== null && now() - cachedAt < ttl) return cached
    const latest = await readLatest(fetchImpl)
    cached = { latest, checkedAt: new Date(now()).toISOString() }
    cachedAt = now()
    ttl = latest === null ? MISS_MS : HIT_MS
    return cached
  }
}