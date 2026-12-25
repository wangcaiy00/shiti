import type { Entry } from './bank'
import { dedupeByQuestion } from './questionLayout'

// Prioritise recurring errors and less recent practice, deduplicate repeated prompts,
// and alternate topics so a single long assignment cannot fill the whole review sheet.
export function recommend(rows: Entry[], limit: number) {
  const score = (r: Entry) => Math.max(1, r.stats?.errors || 0) * 2 - (r.stats?.wins || 0)
  const order = (a: Entry, b: Entry) =>
    score(b) - score(a) || (a.stats?.last || 0) - (b.stats?.last || 0) || b.created - a.created

  const active = rows.filter((r) => !r.archived).sort(order)
  // Deduplicate identical questions (ignoring whitespace, brackets & serial prefix),
  // keeping the highest-priority copy first.
  const unique = dedupeByQuestion(
    active,
    (r) => r.subject,
    (r) => r.prompt,
  )

  const groups = new Map<string, Entry[]>()
  for (const row of unique) {
    const key = row.subject + '|' + (row.ai?.topic || row.sourceName)
    const group = groups.get(key) || []
    group.push(row)
    groups.set(key, group)
  }
  const queues = [...groups.values()].map((group) => group.sort(order))
  const selected: Entry[] = []
  while (selected.length < limit && queues.some((q) => q.length)) {
    for (const group of queues.filter((q) => q.length).sort((a, b) => order(a[0], b[0]))) {
      selected.push(group.shift()!)
      if (selected.length === limit) break
    }
  }
  return selected
}
