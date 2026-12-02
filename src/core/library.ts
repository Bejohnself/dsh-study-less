/**
 * Material manifests: reading, writing and enumerating the library.
 */
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { assertSegment } from './ids.ts'
import type { LibraryPaths } from './paths.ts'
import { readJson, writeJsonAtomic } from './store.ts'
import type { MaterialManifest, MaterialType, SelectionContext, StructureNode, UnitMeta } from './types.ts'
import type { PageSlice } from './views.ts'

/** Read one material manifest. */
export async function readManifest(paths: LibraryPaths, materialId: string): Promise<MaterialManifest> {
  const manifest = await readJson<MaterialManifest | null>(paths.manifestFile(materialId), null)
  if (manifest === null) throw new Error(`unknown material: ${materialId}`)
  return manifest
}

/** Whether a material exists in the library. */
export async function hasMaterial(paths: LibraryPaths, materialId: string): Promise<boolean> {
  return (await readJson<MaterialManifest | null>(paths.manifestFile(materialId), null)) !== null
}

/** Write one material manifest. */
export async function writeManifest(paths: LibraryPaths, manifest: MaterialManifest): Promise<void> {
  assertSegment(manifest.id, 'material id')
  manifest.updatedAt = new Date().toISOString()
  await writeJsonAtomic(paths.manifestFile(manifest.id), manifest)
}

/** List every material in the library, newest import first. */
export async function listManifests(paths: LibraryPaths): Promise<MaterialManifest[]> {
  let entries: string[]
  try {
    entries = await readdir(paths.materialsDir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const manifests: MaterialManifest[] = []
  for (const entry of entries) {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(entry)) continue
    const manifest = await readJson<MaterialManifest | null>(join(paths.materialsDir, entry, 'manifest.json'), null)
    if (manifest !== null) manifests.push(manifest)
  }
  manifests.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  return manifests
}

/** Find the structure node of one unit. */
export function structureNodeOf(manifest: MaterialManifest, unitId: string): StructureNode {
  const node = manifest.structure.find(candidate => candidate.uid === unitId)
  if (node === undefined) throw new Error(`unknown unit ${unitId} in ${manifest.id}`)
  return node
}

/** Find the pipeline metadata of one unit. */
export function unitMetaOf(manifest: MaterialManifest, unitId: string): UnitMeta | undefined {
  return manifest.units.find(candidate => candidate.uid === unitId)
}

/**
 * Whether a unit sits at the deepest level of its branch.
 *
 * Only leaf units are read and cut into a route: a parent is an index row, its
 * page range covers the subtree so the reader can label it, and clicking it
 * opens the first leaf under it. Structure is in reading order, so a parent is
 * followed by a deeper node.
 */
export function isLeafUnit(structure: readonly StructureNode[], unitId: string): boolean {
  const index = structure.findIndex(node => node.uid === unitId)
  if (index < 0) return false
  const node = structure[index]!
  const after = structure[index + 1]
  return after === undefined || (after.level ?? 2) <= (node.level ?? 2)
}

/**
 * Heading titles from the top of the book down to this unit.
 *
 * Structure is in reading order and levels strictly increase into a branch, so
 * walking backwards and taking the first node shallower than the current level
 * rebuilds the parent chain without storing one.
 */
export function ancestorTitles(manifest: MaterialManifest, unitId: string): string[] {
  const index = manifest.structure.findIndex(node => node.uid === unitId)
  if (index < 0) return []
  const own = manifest.structure[index]!
  const trail = [own.title]
  let level = own.level ?? 2
  for (let at = index - 1; at >= 0 && level > 1; at -= 1) {
    const node = manifest.structure[at]!
    if ((node.level ?? 2) < level) {
      level = node.level ?? 2
      trail.unshift(node.title)
    }
  }
  return trail
}

/**
 * The pages a question is actually about.
 *
 * A section can be thirty pages and no prompt holds it; its head is also the
 * wrong end once the reader has paged forward. Start at the page being read and
 * grow forwards first — the passage's explanation usually follows it — then
 * backwards, and stop when the character budget is spent.
 */
export function windowPages(
  pages: readonly PageSlice[],
  around: number,
  maxChars: number,
): { pages: PageSlice[]; cut: boolean } {
  const total = pages.reduce((sum, page) => sum + page.text.length, 0)
  if (total <= maxChars) return { pages: [...pages], cut: false }
  let center = 0
  for (let at = 1; at < pages.length; at += 1) {
    if (Math.abs(pages[at]!.page - around) < Math.abs(pages[center]!.page - around)) center = at
  }
  const picked: PageSlice[] = []
  let used = 0
  for (let step = 0; step < pages.length; step += 1) {
    const offset = step === 0 ? 0 : (step % 2 === 1 ? (step + 1) / 2 : -(step / 2))
    const page = pages[center + offset]
    if (page === undefined) continue
    if (used + page.text.length > maxChars) break
    picked.push(page)
    used += page.text.length
  }
  picked.sort((a, b) => a.page - b.page)
  // One page can be bigger than the whole budget; an empty excerpt would answer
  // from the selection alone, so keep the centre page and let the caller clip it.
  if (picked.length === 0) picked.push(pages[center]!)
  return { pages: picked, cut: picked.length < pages.length }
}

/**
 * The pages that travel with a selected passage.
 *
 * Four user choices, one function: the whole section up to the budget, a window
 * that grows from the selection, one page either side, or nothing at all. The
 * selection itself always rides along separately, so 'none' is not "no context".
 */
export function contextPages(
  pages: readonly PageSlice[],
  mode: SelectionContext,
  around: number | undefined,
  maxChars: number,
): { pages: PageSlice[]; cut: boolean } {
  if (pages.length === 0) return { pages: [], cut: false }
  if (mode === 'none') return { pages: [], cut: true }
  const centre = around ?? pages[0]!.page
  if (mode === 'section') {
    const head: PageSlice[] = []
    let used = 0
    for (const page of pages) {
      if (used + page.text.length > maxChars) break
      head.push(page)
      used += page.text.length
    }
    if (head.length === 0) head.push(pages[0]!)
    return { pages: head, cut: head.length < pages.length }
  }
  if (mode === 'pages') {
    const kept = pages.filter(page => Math.abs(page.page - centre) <= 1)
    const picked = kept.length > 0 ? kept : [nearestPage(pages, centre)]
    return { pages: [...picked], cut: picked.length < pages.length }
  }
  return windowPages(pages, centre, maxChars)
}

/** The page closest to the one asked about; pages can be missing after a re-import. */
function nearestPage(pages: readonly PageSlice[], around: number): PageSlice {
  return pages.reduce((best, page) =>
    Math.abs(page.page - around) < Math.abs(best.page - around) ? page : best,
  )
}

/** The human label of a material. */
export function materialLabel(manifest: MaterialManifest): string {
  return manifest.subtitle === undefined ? manifest.title : `${manifest.title}（${manifest.subtitle}）`
}

/** Character shown for each material type. */
export const MATERIAL_TYPE_LABEL: Record<MaterialType, string> = {
  book: '书',
  paper: '论文',
  article: '文章',
}
