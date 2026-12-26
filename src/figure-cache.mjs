// The version belongs to the crop, not the source photo or the transcribed text.
// Exact source hashes alone cannot establish that old photo crops are up to date.
import { hasLegacyTable, isLegacyTable } from './table-style.mjs'
export const FIGURE_CROP_VERSION = 2
export const isLegacyFigureCrop = (b) =>
  b?.type === 'figure' && Array.isArray(b.sourceBox) && b.cropVersion !== FIGURE_CROP_VERSION
export const hasLegacyFigureCrop = (paper) => (paper?.blocks || []).some(isLegacyFigureCrop)
export const hasLegacyPaperLayout = paper => hasLegacyFigureCrop(paper) || hasLegacyTable(paper)
export const markLegacyFigureCrop = (paper) => ({
  ...paper,
  blocks: paper.blocks.map((b) => ((isLegacyFigureCrop(b) || isLegacyTable(b)) ? { ...b, uncertain: true } : b)),
})
export function preferredCachedPaper(papers) {
  const candidates = papers.filter((p) => p?.blocks?.length)
  return candidates.find((p) => !hasLegacyPaperLayout(p)) || candidates[0]
}
