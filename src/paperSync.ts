import { api } from './Account'
import type { Exam } from './model'

interface CloudMeta {
  id: string
  name: string
  subject: string
  time: number
  updated?: number
}

interface CloudDeleted {
  id: string
  time: number
}

interface PapersResponse {
  papers: CloudMeta[]
  deleted?: CloudDeleted[]
}

const pushTimers = new Map<string, ReturnType<typeof setTimeout>>()
const pendingDeletes = new Set<string>()
let inflightSync: Promise<void> | null = null
let lastSyncAt = 0

function paperPath(id: string) {
  return 'papers/' + encodeURIComponent(id)
}

function prepareForCloud(exam: Exam): Exam | null {
  if (!exam?.id || !exam.pages?.length || exam.pages.length > 80) return null
  const name = (exam.name || '未命名试卷').trim().slice(0, 80) || '未命名试卷'
  const subject = (exam.subject || '数学').trim().slice(0, 20) || '数学'
  const updated = Number.isSafeInteger(exam.updated) ? exam.updated : Date.now()
  const settings = exam.settings
    ? {
        ...exam.settings,
        title: (exam.settings.title || name).slice(0, 80),
      }
    : undefined
  return { ...exam, name, subject, updated, ...(settings ? { settings } : {}) }
}

async function putPaper(exam: Exam) {
  const payload = prepareForCloud(exam)
  if (!payload || pendingDeletes.has(payload.id)) return
  try {
    await api(paperPath(payload.id), 'PUT', payload)
  } catch {
    // Keep local IndexedDB copy intact; next sync cycle will retry automatically.
  }
}

export function resetPaperSync() {
  for (const t of pushTimers.values()) clearTimeout(t)
  pushTimers.clear()
  pendingDeletes.clear()
  lastSyncAt = 0
}

function canChildWrite(exam: Exam) {
  return exam.kind === 'history' || exam.kind === 'variant' || exam.gradingMode === 'homework'
}

export function schedulePaperPush(exam: Exam, immediate = false, isChild = false) {
  if (isChild && !canChildWrite(exam)) return
  pendingDeletes.delete(exam.id)
  const prev = pushTimers.get(exam.id)
  if (prev) clearTimeout(prev)
  if (immediate) {
    pushTimers.delete(exam.id)
    void putPaper(exam)
    return
  }
  pushTimers.set(
    exam.id,
    setTimeout(() => {
      pushTimers.delete(exam.id)
      void putPaper(exam)
    }, 650),
  )
}

export function pushPaperDelete(id: string, isChild = false) {
  if (isChild) return
  const prev = pushTimers.get(id)
  if (prev) {
    clearTimeout(prev)
    pushTimers.delete(id)
  }
  pendingDeletes.add(id)
  void api(paperPath(id), 'DELETE')
    .catch(() => {})
    .finally(() => {
      pendingDeletes.delete(id)
    })
}

async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>) {
  let idx = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (idx < items.length) {
        const current = items[idx++]
        await worker(current)
      }
    }),
  )
}

export async function syncAllPapers(
  opts: {
    getLocal: () => Exam[]
    upsertLocal: (exam: Exam) => void
    removeLocal: (id: string) => void
    isChild?: boolean
  },
  force = false,
) {
  if (!force && Date.now() - lastSyncAt < 12000) return
  if (inflightSync) return inflightSync

  inflightSync = (async () => {
    try {
      const { papers = [], deleted = [] } = await api<PapersResponse>('papers')
      const cloudMap = new Map<string, CloudMeta>()
      for (const m of papers) cloudMap.set(m.id, m)
      const deletedMap = new Map<string, number>()
      for (const d of deleted) deletedMap.set(d.id, d.time)

      const localList = opts.getLocal()
      const localMap = new Map<string, Exam>()
      for (const e of localList) localMap.set(e.id, e)

      // 1. Apply cloud deletions (tombstones) that are newer than local copy
      const removedIds = new Set<string>()
      for (const local of localList) {
        if (cloudMap.has(local.id) || pushTimers.has(local.id)) continue
        const delTime = deletedMap.get(local.id)
        if (delTime && delTime >= (local.updated || 0)) {
          removedIds.add(local.id)
          opts.removeLocal(local.id)
        }
      }

      // 2. Pull papers from cloud that are missing locally or newer than local
      const toPull = papers.filter((meta) => {
        if (pendingDeletes.has(meta.id)) return false
        const local = localMap.get(meta.id)
        const cloudUpdated = meta.updated || meta.time || 0
        return !local || cloudUpdated > (local.updated || 0)
      })

      await runPool(toPull, 3, async (meta) => {
        try {
          const doc = await api<Exam>(paperPath(meta.id))
          if (pendingDeletes.has(doc.id)) return
          // Re-check latest local timestamp to avoid overwriting a mid-flight edit
          const latest = opts.getLocal().find((x) => x.id === doc.id)
          if (latest && (latest.updated || 0) >= (doc.updated || 0)) return
          opts.upsertLocal(doc)
        } catch {
          // Skip individual failures cleanly; will retry next sync.
        }
      })

      // 3. Push local papers that are not yet on cloud or strictly newer than cloud
      const toPush = opts.getLocal().filter((local) => {
        if (removedIds.has(local.id) || pendingDeletes.has(local.id)) return false
        if (!local.pages?.length) return false
        if (opts.isChild && !canChildWrite(local)) return false
        const cloud = cloudMap.get(local.id)
        if (!cloud) {
          const delTime = deletedMap.get(local.id)
          if (delTime && delTime >= (local.updated || 0)) return false
          return true
        }
        const cloudUpdated = cloud.updated || cloud.time || 0
        return (local.updated || 0) > cloudUpdated
      })

      await runPool(toPush, 2, async (local) => {
        await putPaper(local)
      })

      lastSyncAt = Date.now()
    } catch {
      // Offline or transient network issue; keep local IndexedDB working normally.
    } finally {
      inflightSync = null
    }
  })()

  return inflightSync
}
