import { imageOf } from './image'
import { api } from './Account'
import { id, normalizeSubject, type Exam, type Question, type Reading } from './model'

interface Result {
  digest: string
  subject: string
  mode?: 'graded' | 'homework'
  items: Reading[]
  added: number
  reused?: boolean
}
export async function pageJpeg(url:string){
  if(!/^\/samples\/[a-z0-9_-]+\.jpg$/i.test(url)) return url
  const img=await imageOf(url)
  const c=document.createElement('canvas')
  const scale=Math.min(1,2400/Math.max(img.naturalWidth,img.naturalHeight))
  c.width=Math.round(img.naturalWidth*scale);c.height=Math.round(img.naturalHeight*scale)
  c.getContext('2d')!.drawImage(img,0,0,c.width,c.height)
  return c.toDataURL('image/jpeg',.95)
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
  for (const page of pages) scan.failures[page] = '识别未完成'
  commit(next)
  const start = Date.now()
  let completed = 0
  const active = new Set<number>()
  const progress = () => {
    const cur = [...active].sort((a, b) => a - b).map((p) => p + 1).join('、')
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
  const timer = setInterval(progress, 1000)
  let cursor = 0
  async function worker() {
    while (cursor < pages.length) {
      const page = pages[cursor++]
      active.add(page)
      progress()
      try {
        const result = await api<Result>('ai/scan', 'POST', {
          url: await pageJpeg(exam.pages[page].url),
          fileId: exam.pages[page].fileId,
          sourceId: exam.id,
          name: (exam.name.trim() || '未命名试卷').slice(0,45),
          pageNo: page + 1,
          mode: scanMode,
          ...(refresh ? { refresh: true } : {}),
        })
        if(!Array.isArray(result.items)||!result.items.length)throw Error('本页没有可用的批改结果。')
        const questions: Question[] = result.items.map((ai) => ({
          ...ai.rect,
          id: id(),
          sourceId: ai.saved ? ai.id : undefined,
          ai,
          page,
          selected:
            scanMode === 'homework'
              ? ai.verdict === 'wrong'
              : ai.verdict === 'wrong' && !!ai.saved,
          masks: [],
          text: ai.prompt,
          answer:
            ai.verified || ai.solution
              ? [ai.solution, ai.detail].filter(Boolean).join('  ')
              : undefined,
        }))
        scan.added += result.added
        if (result.reused) scan.reused++
        delete scan.failures[page]
        const detectedSubject = normalizeSubject(result.subject, next.subject)
        next = {
          ...next,
          pages: next.pages.map((p, i) => (i === page ? { ...p, scanDigest: result.digest,scanMode } : p)),
          subject: page === 0 ? detectedSubject : next.subject,
          questions: [...next.questions.filter((q) => q.page !== page || q.manual), ...questions].sort(
            (a, b) => a.page - b.page || a.y - b.y || a.x - b.x,
          ),
        }
      } catch (e) {
        // Preserve earlier readings and manual boxes. Guesses made during
        // import must not become selected mistakes after an unsuccessful scan.
        next={...next,questions:next.questions.map(q=>q.page===page&&!q.ai&&!q.manual?{...q,selected:false}:q)}
        scan.failures[page] =
          e instanceof TypeError
            ? '连接中断，请检查本地服务。'
            : e instanceof Error
              ? e.message
              : '请检查连接'
      } finally {
        active.delete(page)
        completed++
        progress()
        commit({ ...next, scan: { ...scan, failures: { ...scan.failures } } })
      }
    }
  }
  try {
    const count = Math.min(2, pages.length)
    await Promise.all(Array.from({ length: count }, () => worker()))
  } finally {
    clearInterval(timer)
  }
}
