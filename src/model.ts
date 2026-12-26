import { suggestedTitle } from './questionLayout'
import { createStore, get, set, del, keys } from 'idb-keyval'

export interface PageMeta {
  subject: string
  paperTitle: string
  headerFooter: string
  pageNo: number | null
  pageTotal: number | null
  sectionStart: string
  sectionEnd: string
  firstQNum: number | null
  lastQNum: number | null
  hasHeader: boolean
  layoutStyle: string
  confidence: number
}
export interface Page {
  blank?: import('./blankImage').BlankPlan
  reprint?: import('./paperTypes').Paper
  meta?: PageMeta
  addedAt?: number
  pdfSize?: [number, number]
  pdfPage?: number
  turns?: number
  fileName?: string
  fileId?: string
  scanDigest?: string
  scanSource?: string
  scanPage?: number
  scanEdges?: { previous: boolean; next: boolean }
  scanMode?: 'homework' | 'graded'
  url: string
  width: number
  height: number
}
export interface Rect {
  polygon?: [number, number][]
  x: number
  y: number
  w: number
  h: number
}
export interface QuestionPart {
  page: number
  role: 'material' | 'continuation'
  kind?: 'table' | 'figure' | 'text'
  rect: Rect
  masks?: Rect[]
}
export interface Reading {
  parentNumber?: string
  answerRect?: Rect
  stemRect?: Rect
  parts?: (Omit<QuestionPart, 'page'> & { delta: number })[]
  flow?: 'previous' | 'next'
  replaces?: string[]
  side?: number
  sourceNumber?: string
  id: string
  prompt: string
  student: string
  mark: 'tick' | 'cross' | 'none' | 'unclear'
  verdict: 'wrong' | 'right' | 'review'
  confidence: number
  topic: string
  reason: string
  basis: string
  verified: boolean
  solution?: string
  detail?: string
  diagram: boolean
  saved?: boolean
  initialDecision?: { verdict: string; basis: string; mark: string; student: string }
  currencyEvidence?: {certain:boolean; amount?:string|null; reason?:string; denominations:string[]}[]
  quantityEvidence?: {name:string; count:number|null; method?:string}[]
  inkEvidence?: { studentStatus?: 'written'|'corrected'|'blank'|'unclear'; discarded?: string[]; evidence?: string; teacherMark?: 'tick'|'cross'|'none'|'unclear'; teacherCorrection?: string }
  originalReading?: { student: string; answer: string; mark: string; confidence: number; reason: string }
  rect: Rect
}
export interface Question extends Rect {
  figure?: import('./diagramVariants').QuestionFigure
  parts?: QuestionPart[]
  adjusted?: boolean
  sourceNumber?: string
  textOnly?: boolean
  ai?: Reading
  id: string
  page: number
  selected: boolean
  masks: Rect[]
  manual?: boolean
  text?: string
  analysis?: string
  answer?: string
  sourceId?: string
}
export function locationOn(q: Question, page: number) {
  return q.page === page ? q : q.parts?.find((p) => p.page === page && p.role === 'continuation')?.rect
}

export function questionPages(q: Question) {
  return [...new Set([q.page, ...(q.parts || []).map((p) => p.page)])].sort((a, b) => a - b)
}

export function remapQuestion(q: Question, map: Map<number, number>): Question {
  const page = map.get(q.page) ?? q.page
  if (!q.parts?.length) return { ...q, page }
  const parts = q.parts.filter((p) => map.has(p.page)).map((p) => ({ ...p, page: map.get(p.page)! }))
  if (parts.length === q.parts.length) return { ...q, page, parts }
  // A split/deletion must never point the surviving box at a different sheet.
  const ai = q.ai && {
    ...q.ai,
    verdict: 'review' as const,
    verified: false,
    basis: '跨页内容已拆出，请复核',
  }
  return { ...q, page, parts, ai, selected: false }
}
export interface Options {
  title: string
  space: number
  clean: boolean
  fields: boolean
  lines: boolean
  answers?: boolean
  typeset?: boolean
  keepNumbers?: boolean
  sections?: boolean
}
export type ArchiveCategory = 'original' | 'generated' | 'blank'
export interface Exam {
  id: string
  name: string
  subject: string
  created?: number
  updated: number
  sourceExamId?: string
  savedToBook?: boolean
  gradingMode?: 'homework'
  scan?: {
    added: number
    reused: number
    mode?: 'graded' | 'homework'
    failures: Record<number, string>
  }
  sample?: boolean
  kind?: 'variant' | 'history' | 'handwriting' | 'blank'
  pages: Page[]
  questions: Question[]
  settings?: Options
}
export interface Item {
  exam: Exam
  q: Question
}

export const subjects = ['数学', '语文', '英语']
export function normalizeSubject(raw?: string, fallback = '数学'): string {
  const s = (raw || '').trim()
  if (s.includes('数') || /math/i.test(s)) return '数学'
  if (s.includes('英') || /english/i.test(s)) return '英语'
  if (s.includes('语') || /chinese/i.test(s)) return '语文'
  return subjects.includes(fallback) ? fallback : '数学'
}
export function archiveCategory(e: Exam): ArchiveCategory {
  if (e.kind === 'blank') return 'blank'
  if (e.kind === 'history' || e.kind === 'variant') return 'generated'
  return 'original'
}
export const count = (e: Exam) => e.questions.filter((q) => q.selected).length
export const id = () => crypto.randomUUID?.() || crypto.getRandomValues(new Uint32Array(4)).join('-')
export const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(x, min))
export const defaultOptions = (name: string, subject = ''): Options => ({
  title: suggestedTitle(name, subject),
  space: 110,
  clean: true,
  fields: true,
  lines: false,
})
export const samples = [
  { id: 'math', name: '数学期中测试卷（示例）', subject: '数学', total: 4 },
  { id: 'chinese', name: '语文基础知识测试卷（示例）', subject: '语文', total: 4 },
  { id: 'english', name: '英语 Unit 3 单元测试（示例）', subject: '英语', total: 3 },
]
export const samplePage = (id: string): Page => ({
  url: '/samples/' + id + '.jpg',
  width: 1560,
  height: 2200,
})
export function dateOf(time: number) {
  const d = new Date(time),
    pad = (s: number) => ('0' + s).slice(-2)
  return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate())
}
export function dateTimeOf(time: number) {
  const d = new Date(time),
    pad = (s: number) => ('0' + s).slice(-2)
  return (
    d.getFullYear() +
    '.' +
    pad(d.getMonth() + 1) +
    '.' +
    pad(d.getDate()) +
    ' ' +
    pad(d.getHours()) +
    ':' +
    pad(d.getMinutes())
  )
}

let db: ReturnType<typeof createStore> | undefined
let databaseName = 'shiti-v1'
export function setStoreUser(id: string) {
  databaseName = 'shiti-v2-' + id
  db = undefined
}
const store = () => (db ||= createStore(databaseName, 'papers'))
// The original private Site stored exams locally without an account ID.
// Bind that legacy browser store to the first signed-in Site owner only.
export async function migrateLocalSite(id: string) {
  const marker = 'shiti-v1-owner'
  const owner = localStorage.getItem(marker)
  if (owner) return
  const legacy = createStore('shiti-v1', 'papers')
  for (const key of await keys<string>(legacy)) {
    const exam = await get<Exam>(key, legacy)
    if (exam && !(await get(key, store()))) await saveExam(exam)
  }
  localStorage.setItem(marker, id)
}
export async function loadAll(): Promise<Exam[]> {
  const saved = await keys<string>(store())
  return (await Promise.all(saved.map((k) => get<Exam>(k, store()))))
    .filter((e): e is Exam => !!e)
    .sort((a, b) => b.updated - a.updated)
}
export const saveExam = (e: Exam) => set(e.id, e, store())
export const deleteExam = (key: string) => del(key, store())
