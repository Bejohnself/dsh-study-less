/**
 * Where the corner sprite may sit, and when letting go docks it to an edge.
 *
 * Pure on purpose: the reader and the practice screen both park a 58px anchor
 * in the same corner, so the rule is asserted once instead of lived twice.
 */
export const SPRITE_SIZE = 58

/** A drop closer than this to an edge becomes a dock. Same as the reader's. */
export const DOCK_SLOP = 40

const MARGIN = 8

export type DockEdge = 'left' | 'right'

export interface Spot {
  x: number
  y: number
}

/** Keep the whole sprite on screen; the top keeps a margin for the corner. */
export function clampSpot(x: number, y: number, viewportWidth: number, viewportHeight: number): Spot {
  return {
    x: Math.max(0, Math.min(viewportWidth - SPRITE_SIZE, x)),
    y: Math.max(MARGIN, Math.min(viewportHeight - SPRITE_SIZE - MARGIN, y)),
  }
}

/** Which edge a drop lands on, if any. */
export function edgeOf(x: number, viewportWidth: number): DockEdge | null {
  if (x <= DOCK_SLOP) return 'left'
  if (x + SPRITE_SIZE >= viewportWidth - DOCK_SLOP) return 'right'
  return null
}

/** A docked sprite keeps its height but must stay fully on screen. */
export function dockTop(y: number, viewportHeight: number): number {
  return Math.max(MARGIN, Math.min(viewportHeight - SPRITE_SIZE - MARGIN, y))
}