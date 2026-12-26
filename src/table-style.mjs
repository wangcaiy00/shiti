export const TABLE_STYLE_VERSION = 1
export const hasTable = b => Boolean(b?.table?.length || (b?.type === 'table' && b.rows?.length))
export const isLegacyTable = b => hasTable(b) && b.tableStyle?.version !== TABLE_STYLE_VERSION
export const hasLegacyTable = paper => (paper?.blocks || []).some(isLegacyTable)

// Geometry is relative to the typeset text column, not to the photographed page.
export function validatedTableStyle(value, rows) {
  if (!value || !rows?.length) return undefined
  const n = rows.length, m = Math.max(...rows.map(r => r.length))
  const weights = (a, count) => Array.isArray(a) && a.length === count && a.every(v => Number.isFinite(v) && v > 0 && v <= 10000)
    ? a.map(v => v / a.reduce((s,x) => s+x, 0)) : undefined
  const columns = weights(value.columns, m), heights = weights(value.heights, n)
  const { width, left, aspect } = value
  if (!columns || !heights || ![width,left,aspect].every(Number.isFinite) || width < .18 || width > 1 || left < 0 || left + width > 1.015 || aspect < .035 || aspect > 4) return undefined
  const occupied = new Set(), merges = []
  for (const span of Array.isArray(value.merges) ? value.merges : []) {
    if (!Array.isArray(span) || span.length !== 4 || !span.every(Number.isInteger)) continue
    const [r,c,rs,cs] = span
    if (r<0 || c<0 || rs<1 || cs<1 || rs*cs<2 || r+rs>n || c+cs>m) continue
    const cells = []
    let valid = true
    for(let i=r;i<r+rs;i++) for(let j=c;j<c+cs;j++) {
      const key=i*m+j
      if (occupied.has(key) || ((i!==r || j!==c) && (rows[i][j] || '').trim())) valid=false
      cells.push(key)
    }
    if (valid) { cells.forEach(k=>occupied.add(k)); merges.push(span.slice()) }
  }
  return { version:TABLE_STYLE_VERSION, width, left: Math.min(left,1-width), aspect, columns, heights, merges }
}
