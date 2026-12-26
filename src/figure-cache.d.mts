import type { Block, Paper } from './paperTypes'
export const FIGURE_CROP_VERSION: number
export function isLegacyFigureCrop(block: Block | undefined): boolean
export function hasLegacyPaperLayout(paper: Paper | undefined): boolean
export function hasLegacyFigureCrop(paper: Paper | undefined): boolean
export function markLegacyFigureCrop(paper: Paper): Paper
export function preferredCachedPaper(papers: (Paper | undefined)[]): Paper | undefined
