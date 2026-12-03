/**
 * The one outbound request this plugin makes on its own behalf: which version is
 * published on npm.
 *
 * The release notes ride along in that same manifest (`dshStudy.changelog`, kept
 * by npm as a custom field and written by `scripts/sync-changelog.mjs`). A
 * bundled copy alone cannot explain versions newer than the installed build,
 * and a second host to fetch them from would be one more thing to be down.
 *
 * Silent by design — a version hint that turns into an error dialog is worse than
 * no hint, and a local build ahead of npm is normal during development, not a
 * problem to report. Missing notes are not an error either: the panel falls back
 * to the copy bundled with this build.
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
  /** Release notes as published with that version; null when npm gave none. */
  notes: string | null
}

/** Test seams: the network and the clock. */
export interface UpdateDeps {
  fetch?: typeof fetch
  now?: () => number
}

interface Published {
  version: string | null
  notes: string | null
}

/** The published version and notes, or nulls for anything unusable. Never throws. */
async function readPublished(fetchImpl: typeof fetch): Promise<Published> {
  try {
    const response = await fetchImpl(REGISTRY, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) return { version: null, notes: null }
    const payload = (await response.json()) as {
      version?: unknown
      stub?: unknown
      dshStudy?: { changelog?: unknown }
    }
    // npm's staged publishing leaves a placeholder behind; it is not a release.
    if (payload.stub === true) return { version: null, notes: null }
    const version =
      typeof payload.version === 'string' && /^\d+(\.\d+)*$/.test(payload.version) ? payload.version : null
    const notes =
      typeof payload.dshStudy?.changelog === 'string' && payload.dshStudy.changelog.includes('## ')
        ? payload.dshStudy.changelog
        : null
    // A manifest without a version is a failed check; its notes would be about
    // a build nobody can install.
    return version === null ? { version: null, notes: null } : { version, notes }
  } catch {
    return { version: null, notes: null }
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
    const published = await readPublished(fetchImpl)
    cached = { latest: published.version, checkedAt: new Date(now()).toISOString(), notes: published.notes }
    cachedAt = now()
    ttl = published.version === null ? MISS_MS : HIT_MS
    return cached
  }
}