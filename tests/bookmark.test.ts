import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalizeBookmark, readBookmark, writeBookmark } from '../src/core/bookmarks.ts'
import { LibraryPaths } from '../src/core/paths.ts'

const root = await mkdtemp(join(tmpdir(), 'study-bookmark-'))
const paths = new LibraryPaths(root)
after(async () => {
  await rm(root, { recursive: true, force: true })
})

/** 合法书签保留页内位置；越界比例夹回 0..1，空白压成一行。 */
test('a valid bookmark keeps its position and clamps the margins', () => {
  assert.deepEqual(
    normalizeBookmark(
      { page: 4, top: -0.2, bottom: 0.6, left: 0.12, text: '  一句 话\n' },
      { pageStart: 3, pageEnd: 5 },
    ),
    { page: 4, top: 0, bottom: 0.6, left: 0.12, text: '一句 话' },
  )
})

/** 页码必须在节内，色条不能倒过来；非法输入一律拒绝。 */
test('a bookmark outside the unit or with an inverted span is refused', () => {
  assert.equal(normalizeBookmark({ page: 2, top: 0.1, bottom: 0.2, left: 0.1 }, { pageStart: 3, pageEnd: 5 }), null)
  assert.equal(normalizeBookmark({ page: 4.5, top: 0.1, bottom: 0.2, left: 0.1 }, { pageStart: 3, pageEnd: 5 }), null)
  assert.equal(normalizeBookmark({ page: 4, top: 0.5, bottom: 0.4, left: 0.1 }, { pageStart: 3, pageEnd: 5 }), null)
  assert.equal(normalizeBookmark(null, { pageStart: 3, pageEnd: 5 }), null)
})

/** 每节一个书签；后放的顶掉旧的，传 null 就是删掉。 */
test('one bookmark per unit: a newer one replaces it and null clears it', async () => {
  await writeBookmark(paths, 'm1', 'u1', { page: 3, top: 0.1, bottom: 0.2, left: 0.1, text: '甲' })
  assert.equal((await readBookmark(paths, 'm1', 'u1'))?.page, 3)

  await writeBookmark(paths, 'm1', 'u1', { page: 5, top: 0.3, bottom: 0.5, left: 0.2, text: '乙' })
  assert.deepEqual(await readBookmark(paths, 'm1', 'u1'), { page: 5, top: 0.3, bottom: 0.5, left: 0.2, text: '乙' })
  assert.equal(await readBookmark(paths, 'm1', 'u2'), null)

  await writeBookmark(paths, 'm1', 'u1', null)
  assert.equal(await readBookmark(paths, 'm1', 'u1'), null)
})