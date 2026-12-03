/**
 * Landing the reader on a page a link names, e.g. a practice question's `p32`.
 *
 * Only the first time: afterwards the reader's own scroll position wins, or
 * every re-render would pull the page back under the cursor. A page that is not
 * rendered (no PDF, or outside this section) leaves the start position alone.
 */
import { useEffect, useRef } from 'react'
import { jumpReady } from './pageJump.ts'

export function usePageJump(
  initialPage: number | undefined,
  loaded: boolean,
  /** Measured column width; 0 means every page is still a placeholder box. */
  width: number,
  pages: readonly number[],
  pageElements: { readonly current: Map<number, HTMLDivElement> },
): void {
  const jumped = useRef<number | null>(null)
  useEffect(() => {
    if (!loaded || !jumpReady(initialPage, width, jumped.current)) return
    if (initialPage === undefined) return
    const element = pageElements.current.get(initialPage)
    if (element === undefined) return
    jumped.current = initialPage
    const align = (): void => {
      element.scrollIntoView({ block: 'start' })
    }
    align()
    // A page box takes its final height once its own PDF ratio has been read,
    // and that moves the pages below it. A couple of re-alignments keep the
    // named page at the top instead of drifting back towards the first one.
    let left = 3
    const observer = new ResizeObserver(() => {
      if (left <= 0) return
      left -= 1
      align()
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [initialPage, loaded, width, pages, pageElements])
}