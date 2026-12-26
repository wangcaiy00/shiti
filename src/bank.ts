import type { QuestionFigure } from './diagramVariants'
import { normalizePromptSlot, splitResponse } from './responseSlots.mjs'
import {
  classifyQuestion,
  dedupeByQuestion,
  sortItemsBySection,
  typesetQuestion,
} from './questionLayout'
import { api } from './Account'
import { questionCanvas, imageOf } from './image'
import { id, defaultOptions, type Page, type Item, type Reading, type Exam } from './model'

export interface Entry {
  ai?: Reading
  scan?: string
  original?: string
  stats?: { errors: number; wins: number; last: number | null }
  events?: { action: string; time: number; note: string }[]
  id: string
  sourceId: string
  sourceName: string
  subject: string
  pageNo: number
  prompt: string
  width: number
  height: number
  created: number
  updated: number
  archived: number | null
}
export interface Exercise {
  prompt: string
  answer: string
  figure?: QuestionFigure
}
export const imageUrl = (row: Entry) => '/api/mistakes/' + row.id + '/image'
export const loadBank = async () => {
  const entries: Entry[] = []
  let cursor = ''
  do {
    const result = await api<{ items: Entry[]; next: string }>(
      'mistakes?cursor=' + encodeURIComponent(cursor),
    )
    entries.push(...result.items)
    cursor = result.next
  } while (cursor)
  return entries
}
export async function saveEntries(items: Item[], report: (s: string) => void) {
  const saved = new Map<string, string>()
  if (!items.length) return saved
  // A cached scan may say "saved" even after the corresponding bank entry
  // was deleted on this device or another. Only a live server record can
  // justify skipping the write.
  const existing = new Map((await loadBank()).map((row) => [row.id, row]))
  for (const [index, { exam, q }] of items.entries()) {
    const entryId = q.sourceId || q.ai?.id || q.id
    const nextPrompt = normalizePromptSlot(q.text || '')
    if (
      existing.has(entryId) &&
      q.ai?.saved &&
      nextPrompt === q.ai.prompt &&
      !q.adjusted && !q.masks.length &&
      (['x', 'y', 'w', 'h'] as const).every((k) => q[k] === q.ai!.rect[k])
    ) {
      saved.set(q.id, entryId)
      continue
    }
    report('正在收录错题 ' + (index + 1) + ' / ' + items.length)
    const page = exam.pages[q.page]
    // Apply the user's erasures before storing. Never upload the entire page
    // in place of a selection. Bound memory and stay below a D1 row limit.
    let canvas = await questionCanvas(exam.pages, q, exam.settings?.clean ?? true)
    let picture = canvas.toDataURL('image/jpeg', 0.94).split(',')[1]
    while (picture.length > 820000) {
      const temp = document.createElement('canvas')
      temp.width = Math.ceil(canvas.width * 0.8)
      temp.height = Math.ceil(canvas.height * 0.8)
      temp.getContext('2d')!.drawImage(canvas, 0, 0, temp.width, temp.height)
      canvas = temp
      picture = canvas.toDataURL('image/jpeg', 0.89).split(',')[1]
    }
    await api('mistakes/' + entryId, 'PUT', {
      sourceId: exam.id,
      scanDigest: page.scanDigest,
      editedCrop: !!q.adjusted || q.masks.length > 0,
      sourceName: exam.name,
      subject: exam.subject,
      pageNo: q.page + 1,
      prompt: nextPrompt,
      picture,
      width: canvas.width,
      height: canvas.height,
    })
    saved.set(q.id, entryId)
    canvas.width = 1
  }
  // Re-collecting a previously mastered item explicitly puts it back into
  // the active notebook. Never announce success for invisible/missing rows.
  const ids = [...new Set(saved.values())]
  const restore = ids.filter((entryId) => existing.get(entryId)?.archived != null)
  for (let i = 0; i < restore.length; i += 80) {
    await archive(restore.slice(i, i + 80), false)
  }
  const confirmed = new Set((await loadBank()).filter((row) => row.archived == null).map((row) => row.id))
  if (ids.some((entryId) => !confirmed.has(entryId))) {
    throw new Error('部分错题尚未实际入库，请重试。')
  }
  return saved
}
export const archive = (ids: string[], archived: boolean) =>
  api<{ changed: number }>('mistakes', 'PATCH', { ids, archived })

export function textPage(prompt: string, figure?: QuestionFigure): Page {
  const c = typesetQuestion(prompt, 1420, undefined, undefined, figure)
  if (c.height > 2400) throw new Error('题干过长，请缩短题目或减少空行。')
  return { url: c.toDataURL('image/jpeg', 0.96), width: c.width, height: c.height }
}
export async function practice(
  rows: Entry[],
  variants?: Exercise[],
  customTitle?: string,
): Promise<Exam> {
  if (!rows.length) throw new Error('请先选择至少一道错题。')
  const subject = rows[0].subject
  if (!rows.every((r) => r.subject === subject)) {
    throw new Error('不同学科的错题不能混在同一张试卷中，请按学科分别组卷。')
  }
  // Deduplicate identical questions & arrange in standard exam section order (填空→判断→选择→计算→解决).
  rows = rows.map((r) => {
    const split =
      r.ai && !r.ai.diagram && !/判断|对错/.test(r.ai.topic) && splitResponse(r.prompt, r.ai.student)
    const prompt = normalizePromptSlot(split ? split.prompt : r.prompt)
    return prompt !== r.prompt ? { ...r, prompt } : r
  })
  let finalRows = rows
  let finalVariants = variants
  if (!variants) {
    const deduped = dedupeByQuestion(
      rows,
      (r) => r.subject,
      (r) => r.prompt,
    )
    finalRows = sortItemsBySection(deduped, (r) =>
      classifyQuestion(
        { text: r.prompt, answer: r.ai?.verified ? r.ai.solution : undefined, ai: r.ai },
        r.subject,
      ),
    )
  } else {
    const pairs = rows.map((row, idx) => ({ row, variant: variants[idx] }))
    const sorted = sortItemsBySection(pairs, (p) =>
      classifyQuestion({ text: p.variant.prompt, answer: p.variant.answer, figure: p.variant.figure }, p.row.subject),
    )
    finalRows = sorted.map((p) => p.row)
    finalVariants = sorted.map((p) => p.variant)
  }
  const pages: Page[] = []
  for (const [i, r] of finalRows.entries()) {
    if (finalVariants) pages.push(textPage(finalVariants[i].prompt, finalVariants[i].figure))
    else if (r.ai && !r.ai.diagram && r.prompt) pages.push(textPage(r.prompt))
    else {
      const img = await imageOf(imageUrl(r))
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      c.getContext('2d')!.drawImage(img, 0, 0)
      pages.push({ url: c.toDataURL('image/jpeg', 0.96), width: c.width, height: c.height })
    }
  }
  const adjustedTitle = customTitle
    ? customTitle.replace(/·\s*\d+\s*题$/, '· ' + finalRows.length + ' 题')
    : ''
  const name =
    (
      adjustedTitle.trim() ||
      subject + (finalVariants ? '变式小卷' : '错题练习卷') + ' · ' + finalRows.length + ' 题'
    ).slice(0, 45)
  if (finalRows.some((r) => r.stats))
    await api('practice', 'POST', {
      ids: finalRows.map((r) => r.id),
      title: name,
      action: finalVariants ? '变式组卷' : '历史组卷',
    })
  const now = Date.now()
  return {
    id: id(),
    kind: finalVariants ? 'variant' : 'history',
    subject,
    created: now,
    updated: now,
    name,
    pages,
    settings: { ...defaultOptions(name, subject), title: name.slice(0, 40), clean: false, sections: true },
    questions: finalRows.map((r, i) => ({
      id: id(),
      sourceId: r.id,
      textOnly: !!(finalVariants || (r.ai && !r.ai.diagram && r.prompt)),
      sourceNumber: finalVariants ? undefined : r.ai?.sourceNumber,
      ai: finalVariants ? undefined : r.ai,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      page: i,
      selected: true,
      masks: [],
      text: finalVariants?.[i].prompt || r.prompt,
      figure: finalVariants?.[i].figure,
      answer: finalVariants
        ? finalVariants[i].answer
        : r.ai?.verified
          ? r.ai.solution + '  ' + r.ai.detail
          : undefined,
    })),
  }
}
