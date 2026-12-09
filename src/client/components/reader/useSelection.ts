/**
 * 划词：记下选中的文字、它在屏幕上的位置与页内锚点。
 *
 * 选区是临时的：滚动、点开别处、按 Esc 都会收起；「放书签」和「问一问」都从这里取。
 */
import {useEffect, useState} from 'react'

/** 选区在页内的位置，0..1；页内比例缩放、全屏后仍对得上。 */
export interface SelectionAnchor {
  page: number
  top: number
  bottom: number
  left: number
}

export interface SelectionState {
  text: string
  x: number
  y: number
  below: boolean
  page: number | null
  /** 选区落在页内的位置，放书签时照着存。 */
  anchor: SelectionAnchor | null
}

export function useSelection(columnRef: {readonly current: HTMLDivElement | null}): {
  selection: SelectionState | null
  setSelection: (next: SelectionState | null) => void
} {
  const [selection, setSelection] = useState<SelectionState | null>(null)

  // Selecting text is the way in now: drag over the page, then ask about exactly
  // that passage. The button is transient — scrolling or clicking away drops it.
  useEffect(() => {
    const onMouseUp = (event: MouseEvent): void => {
      if (event.button !== 0) return
      const target = event.target as HTMLElement | null
      if (target !== null && target.closest('.study-select-bar') !== null) return
      const column = columnRef.current
      const active = window.getSelection()
      if (column === null || active === null || active.isCollapsed || active.rangeCount === 0) {
        setSelection(null)
        return
      }
      const range = active.getRangeAt(0)
      const node = range.commonAncestorContainer
      const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
      if (element === null || !column.contains(element)) {
        setSelection(null)
        return
      }
      const text = active
        .toString()
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
      if (text.length === 0) {
        setSelection(null)
        return
      }
      const rects = range.getClientRects()
      const rect = rects[rects.length - 1] ?? range.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) {
        setSelection(null)
        return
      }
      const startNode = range.startContainer
      const startElement =
        startNode.nodeType === Node.ELEMENT_NODE ? (startNode as Element) : startNode.parentElement
      const pageElement = startElement?.closest('[data-page]')
      const fromPage = pageElement instanceof HTMLElement ? Number(pageElement.dataset.page) : Number.NaN
      const pageBox = pageElement instanceof HTMLElement ? pageElement.getBoundingClientRect() : null
      const parts = rects.length > 0 ? [...rects] : [rect]
      let anchor: SelectionAnchor | null = null
      if (pageBox !== null && Number.isFinite(fromPage) && pageBox.height > 0 && pageBox.width > 0) {
        const clamp = (value: number): number => Math.min(1, Math.max(0, value))
        // 选区可能跨页：只取压在首页里的那几行，色条不会画到页外。
        const inPage = parts.filter(part => part.top < pageBox.bottom && part.bottom > pageBox.top)
        const lines = inPage.length > 0 ? inPage : parts
        const top = Math.min(0.996, (Math.min(...lines.map(line => line.top)) - pageBox.top) / pageBox.height)
        const bottom = Math.max(
          top + 0.004,
          (Math.max(...lines.map(line => line.bottom)) - pageBox.top) / pageBox.height,
        )
        anchor = {
          page: fromPage,
          top: clamp(top),
          bottom: clamp(bottom),
          left: clamp((Math.min(...lines.map(line => line.left)) - pageBox.left) / pageBox.width),
        }
      }
      const x = Math.min(window.innerWidth - 56, Math.max(56, rect.left + rect.width / 2))
      const below = rect.top < 56
      setSelection({
        text,
        x,
        y: below ? rect.bottom + 10 : rect.top - 10,
        below,
        page: Number.isFinite(fromPage) ? fromPage : null,
        anchor,
      })
    }
    const onScroll = (): void => setSelection(null)
    const onMouseDown = (event: MouseEvent): void => {
      const target = event.target as HTMLElement | null
      if (target !== null && target.closest('.study-select-bar') !== null) return
      setSelection(null)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c')) {
        setSelection(null)
      }
    }
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [columnRef])

  return {selection, setSelection}
}