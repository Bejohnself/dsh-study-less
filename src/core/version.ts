/**
 * Single source of the plugin version.
 *
 * `scripts/build.mjs` injects `__STUDY_VERSION__` from package.json for the Host
 * bundle, so the manifest, the health endpoint and any diagnostics cannot drift
 * apart. Direct source imports (tests, ad-hoc scripts) fall back to "dev".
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
  const mine = numericParts(installed)
  const theirs = numericParts(latest)
  if (mine === null || theirs === null) return false
  const width = Math.max(mine.length, theirs.length)
  for (let at = 0; at < width; at += 1) {
    const left = mine[at] ?? 0
    const right = theirs[at] ?? 0
    if (right !== left) return right > left
  }
  return false
}
