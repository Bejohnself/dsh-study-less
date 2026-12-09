/**
 * 阅读书签：每节一个，落在材料目录里。
 *
 * 位置存成页内比例，页面缩放、进出全屏后仍落回同一处；阅读面不写进度。
 */
import type {LibraryPaths} from './paths.ts'
import {readJson, updateJson} from './store.ts'
import type {BookmarkRecord} from './types.ts'

interface BookmarkFile {
  version: 1
  units: Record<string, BookmarkRecord>
}

function emptyFile(): BookmarkFile {
  return {version: 1, units: {}}
}

/** 0..1 的页内比例；不是有限数字就给 null。 */
function fraction(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null
}

/**
 * 校验浏览器送来的书签。
 *
 * 页码必须落在这一节里，色条的上下边不能倒过来；不合法返回 null，由调用方报错。
 */
export function normalizeBookmark(
  input: unknown,
  range: {pageStart: number; pageEnd: number},
): BookmarkRecord | null {
  if (typeof input !== 'object' || input === null) return null
  const value = input as Record<string, unknown>
  const page = value.page
  if (typeof page !== 'number' || !Number.isInteger(page) || page < range.pageStart || page > range.pageEnd) return null
  const top = fraction(value.top)
  const bottom = fraction(value.bottom)
  const left = fraction(value.left)
  if (top === null || bottom === null || left === null || bottom <= top) return null
  return {
    page,
    top,
    bottom,
    left,
    text: typeof value.text === 'string' ? value.text.replace(/\s+/gu, ' ').trim().slice(0, 80) : '',
  }
}

/** The unit's bookmark, or null. */
export async function readBookmark(
  paths: LibraryPaths,
  materialId: string,
  unitId: string,
): Promise<BookmarkRecord | null> {
  const file = await readJson<BookmarkFile>(paths.bookmarksFile(materialId), emptyFile())
  return file.units?.[unitId] ?? null
}

/** Set or clear the unit's bookmark; a newer one always replaces the old. */
export async function writeBookmark(
  paths: LibraryPaths,
  materialId: string,
  unitId: string,
  bookmark: BookmarkRecord | null,
): Promise<BookmarkRecord | null> {
  let saved: BookmarkRecord | null = null
  await updateJson<BookmarkFile>(paths.bookmarksFile(materialId), emptyFile(), current => {
    const units = {...(current.units ?? {})}
    if (bookmark === null) delete units[unitId]
    else {
      units[unitId] = bookmark
      saved = bookmark
    }
    return {...current, version: 1, units}
  })
  return saved
}