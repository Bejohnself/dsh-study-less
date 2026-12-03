/**
 * Single source of the plugin version, plus the release notes that go with it.
 *
 * `scripts/build.mjs` injects `__STUDY_VERSION__` from package.json for the Host
 * bundle, so the manifest, the health endpoint and any diagnostics cannot drift
 * apart. Direct source imports (tests, ad-hoc scripts) fall back to "dev".
 *
 * The changelog is inlined at build time from the repo's `CHANGELOG.md`, so the
 * panel and the release it describes always ship together.
 */
declare const __STUDY_VERSION__: string

/** Version reported by the Host and the health endpoint. */
export const PLUGIN_VERSION =
  typeof __STUDY_VERSION__ === 'string' && __STUDY_VERSION__.length > 0 ? __STUDY_VERSION__ : 'dev'

/** The numeric core of a version, or null when it is not one ("dev"). */
function numericParts(version: string): number[] | null {
  const core = version.trim().replace(/^v/i, '').split('-')[0] ?? ''
  if (!/^\d+(\.\d+)*$/.test(core)) return null
  return core.split('.').map(Number)
}

/**
 * Whether `latest` is a version worth pointing the reader at.
 *
 * Deliberately one-way: a local build ahead of npm (unpublished changes) is not
 * an error and produces no hint, and a pre-release never nags — the published
 * stable line is the only thing worth mentioning.
 */
export function isNewer(installed: string, latest: string): boolean {
  if (latest.includes('-')) return false
  return compareVersions(latest, installed) === 1
}

/** Numeric order of two versions (-1 / 0 / 1), or null when either is not one. */
export function compareVersions(left: string, right: string): number | null {
  const mine = numericParts(left)
  const theirs = numericParts(right)
  if (mine === null || theirs === null) return null
  const width = Math.max(mine.length, theirs.length)
  for (let at = 0; at < width; at += 1) {
    const a = mine[at] ?? 0
    const b = theirs[at] ?? 0
    if (a !== b) return a < b ? -1 : 1
  }
  return 0
}

/** One `## 版本 · 日期` section of CHANGELOG.md. */
export interface ChangelogEntry {
  version: string
  date: string
  body: string
}

const HEADING = /^## +(.+)$/u
const SHOWN = 3

/**
 * The release notes a reader should see: every entry at or after the installed
 * version, newest first (the file is ordered that way), at most `limit`.
 *
 * `upTo` is the newest published version: notes for work not on npm yet are
 * dropped, so a repo ahead of its release cannot announce unreleased versions.
 * A `dev` build has no version to compare against, so it gets the head of the
 * file. `dropped` tells the dialog whether to offer the rest of the history.
 */
export function changelogSince(
  markdown: string,
  installed: string,
  options: { limit?: number; upTo?: string | null } = {},
): { entries: ChangelogEntry[]; dropped: number } {
  const limit = options.limit ?? SHOWN
  const all: ChangelogEntry[] = []
  let open: ChangelogEntry | null = null
  const flush = (): void => {
    if (open !== null) all.push({ ...open, body: open.body.trim() })
  }
  for (const line of markdown.split('\n')) {
    const heading = HEADING.exec(line)
    if (heading === null) {
      if (open !== null) open.body += `${line}\n`
      continue
    }
    flush()
    const [version = '', date = ''] = (heading[1] ?? '').split('·').map(part => part.trim())
    open = { version: version.replace(/^v/u, ''), date, body: '' }
  }
  flush()
  const kept = all.filter(entry => {
    const since = compareVersions(entry.version, installed)
    if (numericParts(installed) !== null && (since === null || since < 0)) return false
    if (options.upTo === undefined || options.upTo === null) return true
    const reach = compareVersions(entry.version, options.upTo)
    return reach !== null && reach <= 0
  })
  return { entries: kept.slice(0, limit), dropped: Math.max(0, kept.length - limit) }
}
