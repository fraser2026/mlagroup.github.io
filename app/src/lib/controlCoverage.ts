/** One segment per assignment for small portfolios; continuous for larger ones. */
export function coverageBarSegments(complete: number, total: number): number[] {
  const count = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0
  const done = Number.isFinite(complete) ? Math.min(count, Math.max(0, Math.floor(complete))) : 0
  if (count === 0) return [0]
  if (count > 32) return [(done / count) * 100]
  return Array.from({ length: count }, (_, index) => index < done ? 100 : 0)
}
