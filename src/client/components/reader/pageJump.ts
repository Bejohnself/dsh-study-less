/**
 * The guard for landing the reader on a page a link names, e.g. a practice
 * question's `p32`. DOM-free so it can be asserted without a browser.
 */
export function jumpReady(target: number | undefined, width: number, jumped: number | null): boolean {
  // No link, nothing to do; already landed, don't fight the reader's scrolling.
  if (target === undefined) return false
  if (jumped === target) return false
  // Until the column is measured every page box is a 120px placeholder, so a
  // scroll now lands on an offset that no longer exists a frame later.
  return width > 0
}