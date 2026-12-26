import { imageOf } from './image'
import { api } from './Account'
import {
  id,
  normalizeSubject,
  questionPages,
  type Exam,
  type Page,
  type Question,
  type Reading,
} from './model'

interface Result {
  digest: string
  subject: string
  mode?: 'graded' | 'homework'
  edges?: Page['scanEdges']
  materials?: unknown[]
  items: Reading[]
  added: number
  reused?: boolean
}
function samePaper(a: Page, b: Page) {
  const x = a.meta,
    y = b.meta
  if (a.fileId && a.fileId === b.fileId && a.pdfPage && b.pdfPage && b.pdfPage !== a.pdfPage + 1)
    return false
  if (!x || !y) return true
  if (x.subject && y.subject && x.subject !== y.subject) return false
  if (x.pageNo && y.pageNo && y.pageNo !== x.pageNo + 1) return false
  if (x.pageTotal && y.pageTotal && x.pageTotal !== y.pageTotal) return false
  if (y.hasHeader && y.pageNo === 1) return false
  const title = (v: string) => v.replace(/\s/g, '')
  return !x.paperTitle || !y.paperTitle || title(x.paperTitle) === title(y.paperTitle)
}

function toQuestion(ai: Reading, page: number, homework: boolean, prior?: Question): Question {
  const parts = ai.parts?.map(({ delta, ...part }) => ({ ...part, page: page + delta }))
  const next: Question = {
    ...ai.rect,
    id: prior?.id || id(),
    sourceId: ai.saved ? ai.id : undefined,
    ai,
    page,
    parts,
    selected: ai.verdict === 'wrong' && (homework || !!ai.saved),
    masks: [],
    text: ai.prompt,
    answer: ai.verified || ai.solution ? [ai.solution, ai.detail].filter(Boolean).join('  ') : undefined,
  }
  if (!prior?.ai) return next
  const old = prior.ai
  if (prior.text !== undefined && prior.text !== old.prompt) {
    next.text = prior.text
    next.answer = prior.answer
  }
  if (next.text === prior.text) next.analysis = prior.analysis
  if (old.basis?.startsWith('人工改判')) {
    next.ai = { ...ai, verdict: old.verdict, basis: old.basis, saved: old.saved }
    next.selected = prior.selected
    next.sourceId = prior.sourceId
  }
  if (
    prior.adjusted ||
    prior.masks.length ||
    (['x', 'y', 'w', 'h'] as const).some((k) => old.rect && old.rect[k] !== prior[k])
  ) {
    const { x, y, w, h, masks } = prior
    Object.assign(next, { x, y, w, h, polygon: prior.polygon, masks, adjusted: true })
    next.parts = parts?.map((p) => prior.parts?.find((r) => r.page === p.page && r.role === p.role) || p)
  }
  return next
}

function previousReading(exam: Exam, page: number, ai: Reading, used: Set<string>) {
  return exam.questions.find(
    (q) =>
      !q.manual &&
      q.page === page &&
      q.ai &&
      !used.has(q.id) &&
      (q.ai.id === ai.id ||
        ai.replaces?.includes(q.ai.id) ||
        (q.ai.rect &&
          ((ai.sourceNumber && q.ai.sourceNumber === ai.sourceNumber) ||
            q.ai.prompt === ai.prompt ||
            (!!ai.parts && !!q.ai.prompt && ai.prompt.endsWith('\n' + q.ai.prompt))) &&
          Math.abs(q.ai.rect.y - ai.rect.y) < 0.08 &&
          Math.abs(q.ai.rect.x - ai.rect.x) < 0.15)),
  )
}

export async function pageJpeg(url: string) {
  if (!/^\/samples\/[a-z0-9_-]+\.jpg$/i.test(url)) return url
  const img = await imageOf(url)
  const c = document.createElement('canvas')
  const scale = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight))
  c.width = Math.round(img.naturalWidth * scale)
  c.height = Math.round(img.naturalHeight * scale)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.95)
}
export async function scanPages(
  exam: Exam,
  pages: number[],
  commit: (e: Exam) => void,
  report: (s: string) => void,
  refresh = false,
  mode?: 'graded' | 'homework',
) {
  const scanMode: 'graded' | 'homework' =
    mode || exam.scan?.mode || (exam.gradingMode === 'homework' ? 'homework' : 'graded')
  const scan = {
    added: exam.scan?.added || 0,
    reused: refresh ? 0 : exam.scan?.reused || 0,
    mode: scanMode,
    failures: { ...exam.scan?.failures },
  }
  let next: Exam = {
    ...exam,
    gradingMode: scanMode === 'homework' ? 'homework' : exam.gradingMode,
    scan,
  }
  const results = new Map<number, Result>()
  const name = (exam.name.trim() || '未命名试卷').slice(0, 45)
  for (const page of pages) scan.failures[page] = '识别未完成'
  commit(next)
  const start = Date.now()
  let completed = 0
  const active = new Set<number>()
  const progress = () => {
    const cur = [...active]
      .sort((a, b) => a - b)
      .map((p) => p + 1)
      .join('、')
    report(
      (scanMode === 'homework' ? '正在 AI 批改第 ' : '正在识别与核验第 ') +
        (cur || pages[0] + 1) +
        ' 页 · ' +
        completed +
        ' / ' +
        pages.length +
        ' · ' +
        Math.floor((Date.now() - start) / 1000) +
        ' 秒',
    )
  }
  const keepRight = (page: number) =>
    exam.questions
      .filter((q) => q.page === page && q.ai?.basis === '人工改判正确')
      .map((q) => ({
        x: q.ai!.rect?.x ?? q.x,
        y: q.ai!.rect?.y ?? q.y,
        sourceNumber: q.ai!.sourceNumber,
      }))
  async function readPage(page: number, force = false) {
    const p = exam.pages[page]
    const result = await api<Result>('ai/scan', 'POST', {
      url: await pageJpeg(p.url),
      fileId: p.fileId,
      sourceId: exam.id,
      name,
      pageNo: page + 1,
      mode: scanMode,
      keepRight: keepRight(page),
      ...(force ? { refresh: true } : {}),
    }, AbortSignal.timeout(80000))
    if (!Array.isArray(result.items) || (!result.items.length && !result.materials?.length))
      throw Error('本页没有可用的批改结果。')
    results.set(page, result)
    scan.added += result.added
    if (result.reused) scan.reused++
    delete scan.failures[page]
    const scanned = {
      ...p,
      scanSource: exam.id,
      scanPage: page,
      scanDigest: result.digest,
      scanEdges: result.edges,
      scanMode,
    }
    next = {
      ...next,
      pages: next.pages.map((old, i) => (i === page ? scanned : old)),
      subject: page === 0 ? normalizeSubject(result.subject, next.subject) : next.subject,
    }
    return result
  }
  const timer = setInterval(progress, 1000)
  let cursor = 0
  async function worker() {
    while (cursor < pages.length) {
      const page = pages[cursor++]
      active.add(page)
      progress()
      try {
        await readPage(page, refresh)
      } catch (e) {
        // Preserve earlier readings and manual boxes. Guesses made during
        // import must not become selected mistakes after an unsuccessful scan.
        next = {
          ...next,
          questions: next.questions.map((q) =>
            q.page === page && !q.ai && !q.manual ? { ...q, selected: false } : q,
          ),
        }
        scan.failures[page] =
          e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')
            ? '本页识别等待超时，请单页重试。'
            : e instanceof TypeError
            ? '连接中断，请检查本地服务。'
            : e instanceof Error
              ? e.message
              : '请检查连接'
      } finally {
        active.delete(page)
        completed++
        progress()
        // Keep completed pages usable if a later request is interrupted.
        const used = new Set<string>()
        const interim = [...results].flatMap(([n, result]) =>
          result.items.map((ai) => {
            const prior = previousReading(exam, n, ai, used)
            if (prior) used.add(prior.id)
            return toQuestion(ai, n, scanMode === 'homework', prior)
          }),
        )
        commit({
          ...next,
          questions: [...next.questions.filter((q) => q.manual || !results.has(q.page)), ...interim],
          scan: { ...scan, failures: { ...scan.failures } },
        })
      }
    }
  }
  try {
    const count = Math.min(2, pages.length)
    await Promise.all(Array.from({ length: count }, () => worker()))
    clearInterval(timer)
    const rows = [...results].flatMap(([page, result]) => result.items.map((ai) => ({ page, ai })))
    const replaced = new Set<string>()
    for (let i = 0; i + 1 < next.pages.length; i++) {
      const a = next.pages[i],
        b = next.pages[i + 1]
      if (!results.has(i) && !results.has(i + 1)) continue
      if (!a.scanEdges?.next && !b.scanEdges?.previous) continue
      if (!samePaper(a, b) || scan.failures[i] || scan.failures[i + 1]) continue
      try {
        report('正在复核第 ' + (i + 1) + '、' + (i + 2) + ' 页的续题')
        // Only request a missing neighbour if there is an actual edge hint.
        // Normally both pages are already scanned (including on append).
        for (const n of [i, i + 1]) {
          const p = next.pages[n]
          if (
            p.scanDigest &&
            p.scanMode === scanMode &&
            p.scanEdges &&
            p.scanPage === n &&
            p.scanSource === exam.id
          )
            continue
          const result = await readPage(n)
          rows.push(...result.items.map((ai) => ({ page: n, ai })))
        }
        const pair = await api<Pick<Result, 'items' | 'added'>>('ai/scan-pair', 'POST', {
          sourceId: exam.id,
          name,
          pageNo: i + 1,
          mode: scanMode,
          first: next.pages[i].scanDigest,
          second: next.pages[i + 1].scanDigest,
          keepRight: [keepRight(i), keepRight(i + 1)],
        }, AbortSignal.timeout(24000))
        for (const ai of pair.items) {
          for (const key of ai.replaces || []) replaced.add(key)
          rows.push({ page: i + (ai.side || 0), ai })
        }
        scan.added += pair.added
      } catch {
        // A joint check must never discard successful independent readings.
        continue
      }
    }
    const used = new Set<string>()
    const fresh = rows
      .filter(({ ai }) => !replaced.has(ai.id))
      .map(({ page, ai }) => {
        const prior = previousReading(exam, page, ai, used)
        if (prior) used.add(prior.id)
        return toQuestion(ai, page, scanMode === 'homework', prior)
      })
    const retained = next.questions
      .filter(
        (q) => q.manual || (!used.has(q.id) && !results.has(q.page) && !replaced.has(q.ai?.id || '')),
      )
      .map((q) => {
        if (!q.ai?.replaces || !questionPages(q).some((p) => results.has(p))) return q
        return {
          ...q,
          parts: q.parts?.filter((p) => !results.has(p.page)),
          selected: false,
          ai: { ...q.ai, verdict: 'review' as const, basis: '续页已变更，请重新核对' },
        }
      })
    next = {
      ...next,
      questions: [...retained, ...fresh].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x),
    }
    commit(next)
  } finally {
    clearInterval(timer)
  }
}
