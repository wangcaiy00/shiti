import type { Block, Paper, TableStyle } from './paperTypes'
export const TABLE_STYLE_VERSION: number
export function hasTable(b: Block | undefined): boolean
export function isLegacyTable(b: Block | undefined): boolean
export function hasLegacyTable(p: Paper | undefined): boolean
export function validatedTableStyle(value: unknown, rows: string[][]): TableStyle | undefined
