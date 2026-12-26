import { api } from './Account'
import { imageOf } from './image'
import {
  archiveCategory,
  id,
  normalizeSubject,
  remapQuestion,
  type Exam,
  type Page,
  type PageMeta,
  type Question,
} from './model'

export interface GroupItem {
  action: 'append' | 'create'
  targetExamId: string
  title: string
  subject: string
  pageIndices: number[]
  insertAt: 'start' | 'end' | 'sorted'
  confidence: number
  reason: string
}

export interface GroupPlan {
  autoApply: boolean
  groups: GroupItem[]
  pageMetas: PageMeta[]
}

export interface UploadedBatch {
  mode: 'original' | 'blank'
  handwriting: boolean
  homework?: boolean
  pages: Page[]
  questions: Question[]
  fileNames: string[]
  pdfGroups: string[]
  plan: GroupPlan
}

async function thumbUrl(url: string): Promise<string> {
  const img = await imageOf(url)
  const scale = Math.min(1, 960 / Math.max(img.naturalWidth, img.naturalHeight))
  if (scale >= 1 && url.startsWith('data:image/jpeg;base64,')) return url
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.8)
}

export function recentCandidates(exams: Exam[], mode: 'original' | 'blank') {
  const now = Date.now()
  return exams
    .map((e) => {
      const lastAddedAt = Math.max(
        e.created || 0,
        ...e.pages.map((p) => p.addedAt || 0),
      )
      return { exam: e, lastAddedAt: lastAddedAt || e.updated || 0 }
    })
    .filter(
      ({ exam: e, lastAddedAt }) =>
        !e.sample &&
        archiveCategory(e) === mode &&
        e.pages.length < 20 &&
        now - lastAddedAt <= 15 * 60 * 1000,
    )
    .sort((a, b) => b.lastAddedAt - a.lastAddedAt)
    .slice(0, 4)
    .map(({ exam: e, lastAddedAt }) => ({
      id: e.id,
      name: e.name,
      subject: normalizeSubject(e.subject),
      updatedAgoMin: Math.max(0, Math.round((now - lastAddedAt) / 60000)),
      pageCount: e.pages.length,
      pagesMeta: e.pages.map((p) => p.meta || null),
      fileNames: e.pages.map((p) => p.fileName || ''),
    }))
}

export async function planUploadGrouping(
  pages: Page[],
  fileNames: string[],
  pdfGroups: string[],
  fallbackSubject: string,
  exams: Exam[],
  mode: 'original' | 'blank',
  report: (s: string) => void,
): Promise<GroupPlan> {
  report(`正在用视觉模型分析 ${pages.length} 张图片的学科与页序…`)
  const thumbs = await Promise.all(pages.map((p) => thumbUrl(p.url)))
  const candidates = recentCandidates(exams, mode)
  return api<GroupPlan>('ai/group', 'POST', {
    mode,
    pages: pages.map((p, i) => ({
      url: thumbs[i],
      fileName: fileNames[i] || p.fileName || '',
      pdfGroup: pdfGroups[i] || '',
      fallbackSubject,
    })),
    candidates,
  }, AbortSignal.timeout(20000))
}

export function reorderExamPages(exam: Exam, from: number, to: number): Exam {
  if (from === to || from < 0 || to < 0 || from >= exam.pages.length || to >= exam.pages.length)
    return exam
  const order = exam.pages.map((_, i) => i)
  const [moved] = order.splice(from, 1)
  order.splice(to, 0, moved)
  const newIndex = new Map<number, number>()
  order.forEach((oldIdx, idx) => newIndex.set(oldIdx, idx))
  const pages = order.map((oldIdx) => exam.pages[oldIdx])
  const questions = exam.questions
    .map((q) => remapQuestion(q, newIndex))
    .sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x)
  const failures: Record<number, string> = {}
  if (exam.scan?.failures) {
    for (const [k, v] of Object.entries(exam.scan.failures)) {
      const mapped = newIndex.get(Number(k))
      if (mapped !== undefined) failures[mapped] = v
    }
  }
  return {
    ...exam,
    pages,
    questions,
    scan: exam.scan ? { ...exam.scan, failures } : undefined,
  }
}

export function remapScan(exam:Exam, map:Map<number,number>){
  if(!exam.scan)return
  const failures:Record<number,string>={}
  for(const [i,error] of Object.entries(exam.scan.failures)){
    const at=map.get(Number(i))
    if(at!==undefined)failures[at]=error
  }
  return {...exam.scan,failures,added:exam.questions.filter(q=>map.has(q.page)&&q.ai?.saved).length,
    reused:Math.min(map.size,exam.scan.reused)}
}
export function splitExamPages(
  exam: Exam,
  pageIndices: number[],
  newTitle?: string,
): { remaining: Exam; extracted: Exam } | null {
  const pick = new Set(pageIndices.filter((i) => i >= 0 && i < exam.pages.length))
  if (!pick.size || pick.size >= exam.pages.length) return null
  const remMap = new Map<number, number>()
  const extMap = new Map<number, number>()
  const remPages: Page[] = []
  const extPages: Page[] = []
  exam.pages.forEach((p, i) => {
    if (pick.has(i)) {
      extMap.set(i, extPages.length)
      extPages.push(p)
    } else {
      remMap.set(i, remPages.length)
      remPages.push(p)
    }
  })
  const remQuestions = exam.questions
    .filter((q) => remMap.has(q.page))
    .map((q) => remapQuestion(q, remMap))
  const extQuestions = exam.questions
    .filter((q) => extMap.has(q.page))
    .map((q) => remapQuestion(q, extMap))
  const now = Date.now()
  const sortedIndices = [...pick].sort((a, b) => a - b)
  const pageTag =
    sortedIndices.length === 1
      ? `（第${sortedIndices[0] + 1}页·拆出）`
      : `（第${sortedIndices[0] + 1}-${sortedIndices.at(-1)! + 1}页·拆出）`
  const metaTitle = extPages.find((p) => p.meta?.paperTitle)?.meta?.paperTitle?.trim()
  const baseName = exam.name.replace(/（第\d+(?:-\d+)?页·拆出）$|（拆出）$/, '').trim() || exam.name
  const title =
    newTitle?.trim() ||
    (metaTitle && metaTitle !== exam.name
      ? metaTitle.slice(0, 45)
      : (baseName.slice(0, Math.max(8, 45 - pageTag.length)) + pageTag).slice(0, 45))
  const remaining: Exam = {
    ...exam,
    pages: remPages,
    scan:remapScan(exam,remMap),
    questions: remQuestions,
    updated: now,
  }
  const extracted: Exam = {
    id: id(),
    name: title.slice(0, 45),
    subject: exam.subject,
    kind: exam.kind,
    created: now,
    updated: now,
    pages: extPages,
    gradingMode:exam.gradingMode,
    scan:remapScan(exam,extMap),
    questions: extQuestions,
  }
  return { remaining, extracted }
}

export function mergeExams(list: Exam[]): Exam {
  if (list.length < 2) throw new Error('请至少选择两份同类型、同学科的试卷进行合并。')
  const category = archiveCategory(list[0])
  const subject = normalizeSubject(list[0].subject)
  if (!list.every((e) => archiveCategory(e) === category))
    throw new Error('只能合并同一归档类型（都是原始试卷，或都是空白试卷）的试卷。')
  if (!list.every((e) => normalizeSubject(e.subject) === subject))
    throw new Error('不同学科的试卷不能合并到同一套中。')
  const totalPages = list.reduce((sum, e) => sum + e.pages.length, 0)
  if (totalPages > 20) throw new Error(`合并后共 ${totalPages} 页，超过单套 20 页上限。`)
  // Order chronologically (oldest created/updated first) so page 1 stays before page 2.
  const ordered = [...list].sort((a, b) => (a.created || a.updated) - (b.created || b.updated))
  const pages: Page[] = []
  const questions: Question[] = []
  let offset = 0
  const failures:Record<number,string>={}
  for (const e of ordered) {
    for(const [page,msg] of Object.entries(e.scan?.failures||{}))failures[offset+Number(page)]=msg
    pages.push(...e.pages)
    const shifted = new Map(e.pages.map((_, i) => [i, i + offset]))
    for (const q of e.questions) questions.push(remapQuestion(q, shifted))
    offset += e.pages.length
  }
  const base = ordered[0]
  // Prefer an explicit archive title or printed heading over a camera filename.
  const title=ordered.find(e=>e.name.trim()&&!e.pages.some(p=>p.fileName===e.name))?.name
    ||pages.find(p=>p.meta?.paperTitle)?.meta?.paperTitle
    ||subject+'合并试卷'
  const now = Date.now()
  return {
    ...base,
    name:title.slice(0,45),
    pages,
    questions,
    updated: now,
    scan: ordered.some((e) => e.scan)
      ? {
          added: ordered.reduce((s, e) => s + (e.scan?.added || 0), 0),
          reused: ordered.reduce((s, e) => s + (e.scan?.reused || 0), 0),
          failures,mode:base.scan?.mode,
        }
      : undefined,
  }
}

export function computeInsertedOrder(
  existing: Page[],
  added: Page[],
  insertAt: 'start' | 'end' | 'sorted',
): Array<{ kind: 'existing' | 'added'; index: number }> {
  if (insertAt === 'start') {
    return [
      ...added.map((_, index) => ({ kind: 'added' as const, index })),
      ...existing.map((_, index) => ({ kind: 'existing' as const, index })),
    ]
  }
  if (insertAt === 'sorted') {
    const tagged = [
      ...existing.map((p, index) => ({ kind: 'existing' as const, index, pageNo: p.meta?.pageNo ?? null })),
      ...added.map((p, index) => ({ kind: 'added' as const, index, pageNo: p.meta?.pageNo ?? null })),
    ]
    const allHave = tagged.every((t) => t.pageNo != null)
    const distinct = allHave && new Set(tagged.map((t) => t.pageNo)).size === tagged.length
    if (distinct) {
      return [...tagged]
        .sort((a, b) => a.pageNo! - b.pageNo!)
        .map(({ kind, index }) => ({ kind, index }))
    }
  }
  return [
    ...existing.map((_, index) => ({ kind: 'existing' as const, index })),
    ...added.map((_, index) => ({ kind: 'added' as const, index })),
  ]
}
