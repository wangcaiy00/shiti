import { originalNumber } from './questionLayout'
import { Lesson } from './Lesson'
import { Transcribe } from './transcribe'
import { api, Tutor, useAccount } from './Account'
import { normalizePromptSlot } from './responseSlots.mjs'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookPlus,
  Check,
  ClipboardCheck,
  FileScan,
  CirclePlay,
  ChevronLeft,
  ChevronRight,
  Eraser,
  FileMinus2,
  FilePlus2,
  FileText,
  Info,
  Maximize2,
  RotateCw,
  ScanLine,
  Sparkles,
  Split,
  SquareDashedMousePointer,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Crop, ImageLightbox, Popup, Steps, Subject, pos, rectStyle, rectangle } from './common'
import {
  clamp,
  count,
  id,
  locationOn,
  questionPages,
  remapQuestion,
  type Exam,
  type Page,
  type Question,
  type Rect,
} from './model'
import { rotate } from './image'
import { reorderExamPages } from './grouping'

function Erase({
  pages,
  q: original,
  close,
  save,
}: {
  pages: Page[]
  q: Question
  close: () => void
  save: (q: Question) => void
}) {
  const [edited, setEdited] = useState(original)
  const [partIndex, setPartIndex] = useState(-1)
  const part = edited.parts?.[partIndex]
  const q = part ? { ...edited, ...part.rect, page: part.page, masks: part.masks || [] } : edited
  const page = pages[q.page]
  const masks = q.masks
  function setMasks(value: Rect[]) {
    setEdited(
      part
        ? {
            ...edited,
            adjusted: true,
            parts: edited.parts?.map((p) => (p === part ? { ...p, masks: value } : p)),
          }
        : { ...edited, adjusted: true, masks: value },
    )
  }
  const [draft, setDraft] = useState<Rect>(),
    [zoom, setZoom] = useState(100)
  const start = useRef<{ x: number; y: number } | null>(null)
  function point(e: PointerEvent) {
    const { x, y } = pos(e, e.currentTarget.getBoundingClientRect())
    return { x: q.x + x * q.w, y: q.y + y * q.h }
  }
  return (
    <Popup title="擦除作答痕迹" wide close={close}>
      <div className="bar erase-head-bar">
        <p>在题目上拖出矩形，遮住答案或笔迹。红色批注默认在组卷时自动去除。</p>
        <div className="tool-group erase-zoom" role="group" aria-label="题图缩放">
          <button
            type="button"
            className="icon"
            title="缩小题图"
            disabled={zoom <= 100}
            onClick={() => setZoom(Math.max(100, zoom - 50))}
          >
            <ZoomOut />
          </button>
          <button type="button" className="text zoom" title="适合宽度" onClick={() => setZoom(100)}>
            {zoom === 100 ? '适宽' : zoom + '%'}
          </button>
          <button
            type="button"
            className="icon"
            title="放大题图"
            disabled={zoom >= 300}
            onClick={() => setZoom(Math.min(300, zoom + 50))}
          >
            <ZoomIn />
          </button>
        </div>
      </div>
      {!!edited.parts?.length && (
        <div className="tool-group" aria-label="选择擦除区域">
          <button
            className={partIndex === -1 ? 'primary' : 'secondary'}
            onClick={() => setPartIndex(-1)}
          >
            本题 · 第 {edited.page + 1} 页
          </button>
          {edited.parts.map((p, i) => (
            <button
              key={i}
              className={partIndex === i ? 'primary' : 'secondary'}
              onClick={() => setPartIndex(i)}
            >
              {p.role === 'material' ? '共用材料' : '续题'} · 第 {p.page + 1} 页
            </button>
          ))}
        </div>
      )}
      <div className="eraser-wrap">
        <div
          className="eraser"
          style={{ width: zoom + '%' }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            start.current = point(e)
          }}
          onPointerMove={(e) => {
            if (start.current) setDraft(rectangle(start.current, point(e)))
          }}
          onPointerUp={(e) => {
            if (!start.current) return
            const r = rectangle(start.current, point(e))
            if (r.w * page.width > 1 && r.h * page.height > 1) setMasks([...masks, r])
            setDraft(undefined)
            start.current = null
          }}
          onPointerCancel={() => {
            start.current = null
            setDraft(undefined)
          }}
        >
          <Crop pages={[page]} q={{ ...q, page: 0, parts: undefined, masks }} clean />
          {draft && (
            <div
              className="draft"
              style={rectStyle({
                x: (draft.x - q.x) / q.w,
                y: (draft.y - q.y) / q.h,
                w: draft.w / q.w,
                h: draft.h / q.h,
              })}
            />
          )}
        </div>
      </div>
      <div className="bar modal-footer">
        <button className="text" disabled={!masks.length} onClick={() => setMasks(masks.slice(0, -1))}>
          <Undo2 />
          撤销
        </button>
        <button className="text" disabled={!masks.length} onClick={() => setMasks([])}>
          全部还原
        </button>
        <button className="secondary" onClick={close}>
          取消
        </button>
        <button className="primary" onClick={() => save(edited)}>
          完成
        </button>
      </div>
    </Popup>
  )
}

interface Drag {
  pointerId: number
  mode: string
  start: { x: number; y: number }
  box: DOMRect
  initial?: Question
}
const phoneView = () => window.matchMedia('(max-width: 740px)').matches

function Board({
  exam,
  page,
  focus,
  select,
  analyze,
  onSwipe,
  change,
  manual,
  setManual,
  zoom,
  readOnly = false,
}: {
  exam: Exam
  page: number
  focus: string
  select: (s: string) => void
  analyze: (s: string) => void
  onSwipe?: (page: number) => void
  change: (q: Question) => void
  manual: boolean
  setManual: (s: boolean) => void
  zoom: number
  readOnly?: boolean
}) {
  const [draft, setDraft] = useState<Question>()
  const drag = useRef<Drag | null>(null)
  const source = exam.pages[page]
  const tap = useRef<{ pointer: number; id: string; x: number; y: number; time: number } | null>(null)
  const swipe = useRef<typeof tap.current>(null)
  const last = useRef<{ id: string; time: number } | null>(null)
  const pendingAnalysis = useRef('')
  function cancel() {
    pendingAnalysis.current = ''
    drag.current = tap.current = swipe.current = last.current = null
    setDraft(undefined)
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    pendingAnalysis.current = ''
    swipe.current = null
    if (!e.isPrimary || e.button !== 0) return cancel()
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]')
    const mode = !readOnly && manual ? 'draw' : target?.dataset.mode
    const q = exam.questions.find((q) => q.id === target?.dataset.id)
    const body = !mode || mode === 'move' || mode === 'pick'
    if (body) {
      tap.current = {
        pointer: e.pointerId,
        id: q?.id || '',
        x: e.clientX,
        y: e.clientY,
        time: e.timeStamp,
      }
      // Only the paper and question bodies can start a page turn. The handles
      // and manual drawing mode keep their own pointer capture.
      if (onSwipe && e.pointerType === 'touch' && phoneView() && (window.visualViewport?.scale ?? 1) <= 1)
        swipe.current = tap.current
      // Let native scrolling and pinch zoom cancel a tap. Don't select on down.
      if (mode !== 'move' || readOnly || e.pointerType === 'touch') return
    } else {
      tap.current = last.current = null
    }
    if (!mode || readOnly) return
    const box = e.currentTarget.getBoundingClientRect()
    e.currentTarget.setPointerCapture(e.pointerId)
    const initial = q && { ...q, ...locationOn(q, page) }
    drag.current = { pointerId: e.pointerId, mode, box, start: pos(e, box), initial }
    if (manual)
      setDraft({ x: 0, y: 0, w: 0, h: 0, page, selected: true, masks: [], manual: true, id: id() })
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const t = tap.current
    if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) > (e.pointerType === 'mouse' ? 3 : 9))
      tap.current = last.current = null
    if (!drag.current || drag.current.pointerId !== e.pointerId || tap.current) return
    const { mode, start, box, initial: q } = drag.current
    const pt = pos(e, box),
      dx = pt.x - start.x,
      dy = pt.y - start.y
    if (mode === 'draw') {
      setDraft((d) => d && { ...d, ...rectangle(start, pt) })
    } else if (q) {
      function changedRect(rect: Rect) {
        const polygon=q!.polygon?.map(([x,y])=>[
          rect.x+(x-q!.x)*rect.w/q!.w,rect.y+(y-q!.y)*rect.h/q!.h
        ] as [number,number])
        return {...q!,...rect,polygon}
      }
      if (mode === 'move')
        setDraft(changedRect({ x: clamp(q.x + dx, 0, 1 - q.w), y: clamp(q.y + dy, 0, 1 - q.h), w:q.w,h:q.h }))
      else {
        const minW = Math.min(q.w, 18 / box.width),
          minH = Math.min(q.h, 14 / box.height)
        const x = mode.includes('w') ? clamp(q.x + dx, 0, q.x + q.w - minW) : q.x
        const y = mode.includes('n') ? clamp(q.y + dy, 0, q.y + q.h - minH) : q.y
        const r = mode.includes('e') ? clamp(q.x + q.w + dx, q.x + minW, 1) : q.x + q.w
        const b = mode.includes('s') ? clamp(q.y + q.h + dy, q.y + minH, 1) : q.y + q.h
        setDraft(changedRect({ x, y, w: r - x, h: b - y }))
      }
    }
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    const start = swipe.current
    swipe.current = null
    if (onSwipe && start?.pointer === e.pointerId && e.timeStamp - start.time < 700) {
      const dx = e.clientX - start.x
      const dy = e.clientY - start.y
      if (Math.abs(dx) >= 50 && Math.abs(dx) > 1.6 * Math.abs(dy)) {
        cancel()
        const target = page + (dx < 0 ? 1 : -1)
        if (target >= 0 && target < exam.pages.length) onSwipe(target)
        return
      }
    }
    const t = tap.current
    tap.current = null
    if (
      t &&
      t.pointer === e.pointerId &&
      e.timeStamp - t.time < 450 &&
      Math.hypot(e.clientX - t.x, e.clientY - t.y) <= 9
    ) {
      select(t.id)
      if (t.id && last.current?.id === t.id && e.timeStamp - last.current.time <= 350) {
        last.current = null
        // Wait for the native click before swapping panes. Otherwise the same
        // tap may activate a thumbnail or even a verdict button underneath.
        if (phoneView()) pendingAnalysis.current = t.id
      } else last.current = t.id ? { id: t.id, time: e.timeStamp } : null
    } else last.current = null
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    if (draft && draft.w * d.box.width >= 8 && draft.h * d.box.height >= 6) {
      if (draft.page === page) change({ ...draft, adjusted: true })
      else {
        const q = exam.questions.find((q) => q.id === draft.id)!
        const { x, y, w, h, polygon } = draft
        change({
          ...q,
          adjusted: true,
          parts: q.parts?.map((p) =>
            p.page === page && p.role === 'continuation' ? { ...p, rect: { x, y, w, h, polygon } } : p,
          ),
        })
      }
      select(draft.id)
      setManual(false)
    }
    setDraft(undefined)
    drag.current = null
  }
  return (
    <div
      className={'board' + (manual ? ' manual' : '') + (onSwipe ? ' swipeable' : '')}
      style={{ width: zoom + '%', aspectRatio: source.width + '/' + source.height }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={end}
      onClick={() => {
        if (pendingAnalysis.current) analyze(pendingAnalysis.current)
        pendingAnalysis.current = ''
      }}
      onPointerCancel={cancel}
      onContextMenu={cancel}
    >
      <img src={source.url} alt={'原卷第 ' + (page + 1) + ' 页'} draggable={false} />
      {(() => {
        const pageQs = exam.questions.filter((q) => locationOn(q, page))
        const nums = pageQs.map((q) => originalNumber(q))
        const uniqueNums = nums.every(Boolean) && new Set(nums).size === nums.length
        return exam.questions.map((q, i) => {
          const rect = locationOn(q, page)
          const active = q.id === focus
          const material = active && q.parts?.find((p) => p.role === 'material' && p.page === page)
          const highlight = material && (
            <div key={q.id + '-material'} className="shared-material" style={rectStyle(material.rect)}>
              <span>共用材料</span>
            </div>
          )
          if (!rect) return highlight
          const verdict =
            q.ai && questionPages(q).some((n) => exam.scan?.failures[n]) ? 'review' : q.ai?.verdict
          const orig = originalNumber(q)
          const numText = uniqueNums || orig?.includes('-') ? orig || i + 1 : i + 1
          const stamp =
            verdict === 'right' ? '✓' : verdict === 'wrong' ? '✗' : verdict === 'review' ? '?' : ''
          const boxRect = draft?.id === q.id ? draft : rect
          const polygon=boxRect.polygon?.length===4?boxRect.polygon:undefined
          const points=polygon?.map(([x,y])=>[((x-boxRect.x)/boxRect.w)*100,((y-boxRect.y)/boxRect.h)*100])
          const handlePoints: Record<string,number[]> = points ? {
            nw:points[0],ne:points[1],se:points[2],sw:points[3],
            n:[(points[0][0]+points[1][0])/2,(points[0][1]+points[1][1])/2],
            e:[(points[1][0]+points[2][0])/2,(points[1][1]+points[2][1])/2],
            s:[(points[2][0]+points[3][0])/2,(points[2][1]+points[3][1])/2],
            w:[(points[3][0]+points[0][0])/2,(points[3][1]+points[0][1])/2],
          } : {}
          return [
            highlight,
            <div
              key={q.id}
              style={rectStyle(boxRect)}
              data-mode={!readOnly && active ? 'move' : 'pick'}
              data-id={q.id}
              className={
                'qbox' + (polygon ? ' perspective-box' : '') +
                (active ? ' focused' : '') +
                (boxRect.y < 0.045 ? ' near-top' : '') +
                (verdict ? ' verdict-' + verdict : q.selected ? '' : ' ignored')
              }
            >
              {points && <svg className="perspective-outline" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <polygon points={points.map(p=>p.join(',')).join(' ')} vectorEffect="non-scaling-stroke" />
              </svg>}
              <b style={points?{left:points[0][0]+'%',top:points[0][1]+'%'}:undefined} data-mode="pick" data-id={q.id} title="点击选中题目，再点查看分析">
                {numText}
                {stamp && <em className="qstamp">{stamp}</em>}
              </b>
              {!readOnly &&
                active &&
                ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'].map((d) => (
                  <span
                    key={d}
                    className={d.length === 1 ? 'edge edge-' + d : d}
                    data-id={q.id}
                    data-mode={d}
                    style={handlePoints[d]?{left:handlePoints[d][0]+'%',top:handlePoints[d][1]+'%',right:'auto',bottom:'auto',transform:'translate(-50%,-50%)'}:undefined}
                  />
                ))}
            </div>,
          ]
        })
      })()}
      {manual && draft && <div className="draft" style={rectStyle(draft)} />}
    </div>
  )
}

interface Props {
  exam: Exam
  isChild?: boolean
  blank: () => void
  back: () => void
  update: (e: Exam) => void
  generate: (record: boolean, only: boolean) => void
  retry: (
    exam?: Exam,
    pages?: number[],
    refresh?: boolean,
    mode?: 'graded' | 'homework',
  ) => Promise<void>
  splitPage?: (pageIndex: number) => void
  autoRead: boolean
  append: () => void
  fail: (m: string) => void
  initialPage?: number
  initialQuestionId?: string
  initialPageSeq?: number
}
export function Review({
  exam,
  isChild = false,
  blank,
  back,
  update,
  generate,
  append,
  fail,
  autoRead,
  retry,
  splitPage,
  initialPage = 0,
  initialQuestionId,
  initialPageSeq = 0,
}: Props) {
  const { questions: qs, pages } = exam
  const session = useAccount()
  const [reading, setReading] = useState<Question | undefined>(autoRead ? qs[0] : undefined)
  const firstRead = useRef(autoRead)
  const [lesson, teach] = useState<Question>()
  const [analysis, setAnalysis] = useState<Question>()
  const [previewQ, setPreviewQ] = useState<{ q: Question; label: string }>()
  const [previewPage, setPreviewPage] = useState(false)
  const pickInitialFocus = (list: Question[], p: number) => {
    const onPage = list.filter((q) => locationOn(q, p))
    if (list.some((q) => q.ai)) {
      // On AI-graded sheets, avoid auto-selecting green (correct) boxes — only
      // highlight an error/review item if one exists, otherwise keep the sheet clean.
      return onPage.find((q) => q.ai?.verdict !== 'right')?.id || ''
    }
    return onPage[0]?.id || ''
  }
  const resolveTarget = (list: Question[], p: number, targetQ?: string) => {
    const maxPage = Math.max(0, pages.length - 1)
    if (targetQ) {
      const exact = list.find((q) => q.id === targetQ || q.sourceId === targetQ || q.ai?.id === targetQ)
      if (exact)
        return {
          page: clamp(locationOn(exact, p) ? p : exact.page, 0, maxPage),
          focus: exact.id,
          matched: exact,
        }
    }
    const targetPage = clamp(p, 0, maxPage)
    return { page: targetPage, focus: pickInitialFocus(list, targetPage), matched: undefined }
  }
  const initialTarget = resolveTarget(qs, initialPage, initialQuestionId)
  const [focus, setFocus] = useState(initialTarget.focus),
    [requestedPage, setPage] = useState(initialTarget.page),
    [zoom, setZoom] = useState(100)
  // The archive update precedes hash navigation. Clamp in this render, not in an effect.
  const page = clamp(requestedPage, 0, Math.max(0, pages.length - 1))
  useEffect(() => {
    if (page !== requestedPage) go(page)
    if (focus && !qs.some((q) => q.id === focus && questionPages(q).includes(page)))
      setFocus(pickInitialFocus(qs, page))
  }, [page, requestedPage, qs])
  const scrollToQuestion = (question: Question, at = question.page) => {
    const q = locationOn(question, at) || question.parts?.find((p) => p.page === at)?.rect || question
    requestAnimationFrame(() => {
      const el = view.current
      if (!el) return
      const board = el.querySelector('.board')
      if (!board) return
      if (phoneView()) {
        const top = board.getBoundingClientRect().top + window.scrollY
        window.scrollTo({
          top: top + (q.y + q.h / 2) * board.clientHeight - window.innerHeight * 0.48,
          behavior: 'instant',
        })
      }
      el.scrollTo({
        top: Math.max(0, (q.y + q.h / 2) * board.clientHeight - el.clientHeight * 0.45),
        left: Math.max(0, (q.x + q.w / 2) * board.clientWidth - el.clientWidth / 2),
        behavior: 'smooth',
      })
    })
  }
  useEffect(() => {
    if (!initialQuestionId) return
    const target = resolveTarget(qs, initialPage, initialQuestionId)
    if (target.matched) scrollToQuestion(target.matched, target.page)
  }, [])
  useEffect(() => {
    if (!initialPageSeq) return
    const target = resolveTarget(qs, initialPage, initialQuestionId)
    setPage(target.page)
    setFocus(target.focus)
    if (target.matched) scrollToQuestion(target.matched, target.page)
  }, [initialPageSeq, initialQuestionId])
  const [manual, setManual] = useState(false),
    [editing, setEditing] = useState<Question>()
  const [turn, setTurn] = useState(false),
    [pending, setPending] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [undo, setUndo] = useState<{ q: Question; index: number }>()
  const [verdictFilter, setVerdictFilter] = useState<'all' | 'wrong' | 'review' | 'right'>('all')
  const [mobilePane, setMobilePane] = useState<'list' | 'paper'>('paper')
  const view = useRef<HTMLDivElement>(null),
    prevPages = useRef(pages.length)
  const activeChip = useRef<HTMLButtonElement>(null)
  const canSwipe = pages.length > 1 && !manual && zoom <= 100
  useLayoutEffect(() => {
    const chip = activeChip.current
    const strip = chip?.parentElement
    if (!chip || !strip || !phoneView() || mobilePane !== 'paper') return
    const bounds = strip.getBoundingClientRect()
    const item = chip.getBoundingClientRect()
    if (item.left < bounds.left) strip.scrollLeft += item.left - bounds.left
    else if (item.right > bounds.right) strip.scrollLeft += item.right - bounds.right
  }, [page, mobilePane, canSwipe])
  const paperPosition = useRef<
    { page: number; focus: string; y: number; top: number; left: number } | undefined
  >(undefined)
  function openAnalysis(target: string) {
    if (mobilePane === 'list') return
    const el = view.current
    if (el)
      paperPosition.current = {
        page,
        focus: target,
        y: window.scrollY,
        top: el.scrollTop,
        left: el.scrollLeft,
      }
    if (target && !shownQs.some((q) => q.id === target)) setVerdictFilter('all')
    setFocus(target)
    setMobilePane('list')
  }
  useLayoutEffect(() => {
    if (!phoneView()) return
    const saved = paperPosition.current
    if (!saved) return
    if (mobilePane === 'list') {
      const card = document.getElementById(saved.focus)
      if (card) card.scrollIntoView({ block: 'start', behavior: 'instant' })
      else window.scrollTo(0, 0)
    } else {
      paperPosition.current = undefined
      if (saved.page === page && saved.focus === focus) {
        view.current?.scrollTo(saved.left, saved.top)
        window.scrollTo({ top: saved.y, behavior: 'instant' })
      } else {
        const target = qs.find((q) => q.id === focus)
        if (target) scrollToQuestion(target, page)
      }
    }
  }, [mobilePane])
  const isHomework = exam.gradingMode === 'homework' || exam.scan?.mode === 'homework'
  const isChildHomework = isChild && isHomework
  const total = count(exam)
  const failed = Object.entries(exam.scan?.failures || {})
  const scanned = (p: number) =>
    !exam.scan?.failures[p] && (!isHomework || !pages[p]?.scanMode || pages[p].scanMode === 'homework')
  const assessed = qs.filter((q) => q.ai && questionPages(q).every(scanned))
  const covered = new Set(assessed.flatMap(questionPages))
  const completed = pages.filter((p, i) => scanned(i) && (covered.has(i) || p.scanDigest)).length
  const complete = completed === pages.length && !failed.length
  const hasAI = assessed.length > 0
  const wrongCount = assessed.filter((q) => q.ai?.verdict === 'wrong').length
  const rightCount = assessed.filter((q) => q.ai?.verdict === 'right').length
  const pendingCount = assessed.filter((q) => q.ai?.verdict === 'review').length
  const judgedCount = rightCount + wrongCount
  const accuracy = judgedCount > 0 ? Math.round((rightCount / judgedCount) * 100) : null
  const shownQs = verdictFilter === 'all' ? qs : assessed.filter((q) => q.ai?.verdict === verdictFilter)
  useEffect(() => {
    if (!undo) return
    const timer = setTimeout(() => setUndo(undefined), 7000)
    return () => clearTimeout(timer)
  }, [undo])
  // Keyboard review: ↑/↓ move between questions, space toggles the current one.
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
      const t = e.target as HTMLElement
      if (
        document.querySelector('dialog[open]') ||
        t.closest('input, textarea, select, [contenteditable=true]')
      )
        return
      const i = qs.findIndex((q) => q.id === focus)
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!qs.length) return
        e.preventDefault()
        const n = i < 0 ? 0 : clamp(i + (e.key === 'ArrowDown' ? 1 : -1), 0, qs.length - 1)
        reveal(qs[n])
      } else if (!isChild && e.key === ' ' && i >= 0 && !t.closest('button, a, summary')) {
        e.preventDefault()
        change({ ...qs[i], selected: !qs[i].selected })
      } else if (e.key === 'Escape' && manual) setManual(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useEffect(() => {
    if (phoneView()) return
    // Keep the matching card visible without moving the page during a touch drag.
    const card = document.getElementById(focus)
    const list = card?.parentElement
    if (!card || !list) return
    const bounds = list.getBoundingClientRect(),
      item = card.getBoundingClientRect()
    if (item.top < bounds.top || item.height > bounds.height) list.scrollTop += item.top - bounds.top
    else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom
  }, [focus, verdictFilter])
  function go(n: number) {
    setPage(n)
    setFocus(
      qs.some((q) => q.id === focus && questionPages(q).includes(n)) ? focus : pickInitialFocus(qs, n),
    )
    setManual(false)
    view.current?.scrollTo(0, 0)
  }
  useEffect(() => {
    if (pages.length > prevPages.current) go(prevPages.current)
    if (pages.length !== prevPages.current) {
      setUndo(undefined)
      setEditing(undefined)
      setVerdictFilter('all')
    }
    prevPages.current = pages.length
  }, [pages.length])
  function reveal(q: Question, openPaper = false, at = locationOn(q, page) ? page : q.page) {
    setPage(at)
    setFocus(q.id)
    setManual(false)
    if (phoneView()) {
      if (!openPaper) return
      paperPosition.current = undefined
      setMobilePane('paper')
    }
    scrollToQuestion(q, at)
  }
  function change(q: Question) {
    const questions = qs.some((x) => x.id === q.id)
      ? qs.map((x) => (x.id === q.id ? q : x))
      : [...qs, q].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x)
    update({ ...exam, questions })
  }
  function setVerdict(q: Question, next: 'right' | 'wrong') {
    const mistakeId = q.sourceId || (q.ai?.saved ? q.ai.id : '')
    if (next === 'right' && session && mistakeId) {
      void api('mistakes/' + mistakeId, 'DELETE').catch(() => {})
    }
    change({
      ...q,
      selected: next === 'wrong',
      sourceId: next === 'right' ? undefined : q.sourceId,
      ai: q.ai
        ? {
            ...q.ai,
            initialDecision: q.ai.initialDecision || {
              verdict: q.ai.verdict,
              basis: q.ai.basis,
              student: q.ai.student,
              mark: q.ai.mark,
            },
            verdict: next,
            saved: next === 'right' ? false : q.ai.saved,
            basis: next === 'right' ? '人工改判正确' : '人工改判错题',
          }
        : undefined,
    })
  }
  function removeQuestion(q: Question) {
    const index = qs.findIndex((x) => x.id === q.id)
    const rest = qs.filter((x) => x.id !== q.id)
    update({ ...exam, questions: rest })
    setUndo({ q, index })
    if (q.id === focus) {
      const next = [rest[index], rest[index - 1]].find((x) => x?.page === q.page)
      setFocus(next?.id || '')
    }
  }
  function restoreQuestion() {
    if (!undo) return
    const questions = [...qs]
    questions.splice(Math.min(undo.index, questions.length), 0, undo.q)
    update({ ...exam, questions })
    setPage(undo.q.page)
    setFocus(undo.q.id)
    setUndo(undefined)
  }
  function removePage() {
    const indices = new Map(pages.map((_, i) => [i, i > page ? i - 1 : i]))
    indices.delete(page)
    const questions = qs.filter((q) => q.page !== page).map((q) => remapQuestion(q, indices))
    const next = Math.min(page, pages.length - 2)
    const scan = exam.scan
      ? {
          ...exam.scan,
          failures: Object.fromEntries(
            Object.entries(exam.scan.failures)
              .filter(([key]) => Number(key) !== page)
              .map(([key, value]) => [Number(key) > page ? Number(key) - 1 : Number(key), value]),
          ),
        }
      : undefined
    update({ ...exam, scan, questions, pages: pages.filter((_, i) => i !== page) })
    setPage(next)
    setFocus(questions.find((q) => q.page === next)?.id || '')
    setManual(false)
    view.current?.scrollTo(0, 0)
    setRemoving(false)
  }
  async function turnPage(rescan: boolean) {
    setPending(true)
    try {
      const result = await rotate(pages[page], page, !rescan)
      // A clockwise quarter turn maps (x, y) to (1 - y, x) in page coordinates.
      const turn = (r: Rect): Rect => ({ x: 1 - r.y - r.h, y: r.x, w: r.h, h: r.w })
      const kept = qs
        .filter((q) => q.page === page)
        .map((q) => ({ ...q, ...turn(q), adjusted: true, masks: q.masks.map(turn) }))
        .sort((a, b) => a.y - b.y || a.x - b.x)
      const pageQuestions = rescan ? result.questions : kept
      const questions = [...qs.filter((q) => q.page !== page), ...pageQuestions]
        .map((q) =>
          q.parts?.some((p) => p.page === page)
            ? {
                ...q,
                adjusted: true,
                parts: q.parts.map((p) =>
                  p.page === page ? { ...p, rect: turn(p.rect), masks: p.masks?.map(turn) } : p,
                ),
              }
            : q,
        )
        .sort((a, b) => a.page - b.page)
      const next = { ...exam, pages: pages.map((p, i) => (i === page ? result.page : p)), questions }
      if (rescan && session?.ai?.vision && exam.scan)
        await retry(next, [page], true, isHomework ? 'homework' : 'graded')
      else update(next)
      setFocus(pageQuestions[0]?.id || '')
      view.current?.scrollTo(0, 0)
    } catch {
      fail('旋转失败，请重新打开试卷。')
    } finally {
      setPending(false)
      setTurn(false)
    }
  }
  return (
    <>
      <div className="review-head">
        <Steps
          step={1}
          back={back}
          hideSteps={isChild}
          title={
            isChildHomework
              ? 'AI 检查作业'
              : isChild
                ? '查看原卷（只读）'
                : isHomework
                  ? 'AI 批改作业'
                  : '核对错题'
          }
        />
        {(!isChild || (isChildHomework && session?.ai?.vision)) && (
          <div className="review-head-actions">
            {session?.ai?.vision && !isHomework && (
              <button
                className="secondary small homework-btn"
                aria-label="AI 批改本页"
                title="按未批改作业模式，让视觉模型逐题核对算式、图示与答案并标出红绿批改"
                onClick={() => retry(exam, [page], true, 'homework')}
              >
                <ClipboardCheck />
                <span className="label-full">AI 批改本页</span>
                <span className="label-short">AI批改</span>
              </button>
            )}
            {!isChild && !exam.sample && (
              <button
                className="secondary small"
                aria-label="还原空白卷"
                title="还原空白卷"
                onClick={blank}
              >
                <FileScan />
                <span className="label-full">还原空白卷</span>
                <span className="label-short">空白卷</span>
              </button>
            )}
          </div>
        )}
      </div>
      <div className="mobile-pane-tabs" role="tablist" aria-label="切换视图">
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'list'}
          className={mobilePane === 'list' ? 'active' : ''}
          onClick={() => openAnalysis(focus)}
          aria-label={isHomework ? '分析 · 批改结果' : '分析 · 错题列表'}
        >
          分析
          <b>{qs.length}</b>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'paper'}
          className={mobilePane === 'paper' ? 'active' : ''}
          onClick={() => setMobilePane('paper')}
        >
          查看原卷
          <b>
            {page + 1}/{pages.length}
          </b>
        </button>
      </div>
      <div className={'workspace review mobile-pane-' + mobilePane}>
        <div className="panel original">
          <div className="toolbar review-toolbar">
            <div className="tool-group pager-group" role="group" aria-label="翻页">
              <button title="上一页" className="icon" disabled={page < 1} onClick={() => go(page - 1)}>
                <ChevronLeft />
              </button>
              <span className="page-no">
                {page + 1} / {pages.length}
              </span>
              <button
                title="下一页"
                className="icon"
                disabled={page + 1 >= pages.length}
                onClick={() => go(page + 1)}
              >
                <ChevronRight />
              </button>
            </div>
            {(!isChild || isChildHomework) && (
              <div className="tool-group" role="group" aria-label="页面">
                <button
                  className="tool"
                  title="追加试卷页"
                  disabled={pages.length >= 20}
                  onClick={append}
                >
                  <FilePlus2 />
                  <span>加页</span>
                </button>
                <button className="tool" title="旋转本页" onClick={() => setTurn(true)}>
                  <RotateCw />
                  <span>旋转</span>
                </button>
                {!isChild && pages.length > 1 && (
                  <button
                    className="tool danger-hover danger-sep"
                    title="移除本页"
                    onClick={() => setRemoving(true)}
                  >
                    <FileMinus2 />
                    <span>删页</span>
                  </button>
                )}
              </div>
            )}
            <div className="tool-group zoom-group" role="group" aria-label="缩放">
              <button
                className="icon"
                title="缩小"
                disabled={zoom <= 50}
                onClick={() => setZoom(zoom - 25)}
              >
                <ZoomOut />
              </button>
              <button className="text zoom" title="还原缩放" onClick={() => setZoom(100)}>
                {zoom}%
              </button>
              <button
                className="icon"
                title="放大"
                disabled={zoom >= 250}
                onClick={() => setZoom(zoom + 25)}
              >
                <ZoomIn />
              </button>
            </div>
            {!isChild ? (
              <button
                className={'small frame-toggle ' + (manual ? 'primary' : 'secondary')}
                title={manual ? '退出框选（Esc）' : '在原卷上拖出矩形，补充漏掉的错题'}
                onClick={() => setManual(!manual)}
              >
                {manual ? <X /> : <SquareDashedMousePointer />}
                {manual ? '取消框选' : '手动框选'}
              </button>
            ) : (
              <button
                type="button"
                className="secondary small frame-toggle"
                title="全屏放大查看当前原卷"
                onClick={() => setPreviewPage(true)}
              >
                <Maximize2 />
                全屏原图
              </button>
            )}
          </div>
          {pages.length > 1 && (
            <div className="page-strip" aria-label="整套页码">
              <div className="page-strip-list">
                {pages.map((p, i) => {
                  const n = qs.filter((q) => q.page === i && q.selected).length
                  return (
                    <button
                      key={i}
                      className={'page-chip' + (i === page ? ' active' : '')}
                      ref={i === page ? activeChip : undefined}
                      aria-current={i === page ? 'page' : undefined}
                      onClick={() => go(i)}
                    >
                      <img src={p.url} alt="" />
                      <span>第 {i + 1} 页</span>
                      {n > 0 && <b>{n}</b>}
                    </button>
                  )
                })}
              </div>
              {canSwipe && <span className="swipe-hint">左右滑动翻页</span>}
              {!isChild && (
                <div className="page-strip-ops">
                  <button
                    className="icon"
                    title="将本页前移"
                    disabled={page === 0}
                    onClick={() => {
                      setUndo(undefined)
                      update(reorderExamPages(exam, page, page - 1))
                      setPage(page - 1)
                    }}
                  >
                    <ArrowLeft />
                    <span className="mobile-op-label">前移</span>
                  </button>
                  <button
                    className="icon"
                    title="将本页后移"
                    disabled={page === pages.length - 1}
                    onClick={() => {
                      setUndo(undefined)
                      update(reorderExamPages(exam, page, page + 1))
                      setPage(page + 1)
                    }}
                  >
                    <ArrowRight />
                    <span className="mobile-op-label">后移</span>
                  </button>
                  {splitPage && (
                    <button
                      className="tool"
                      title="把本页拆出成一套独立试卷"
                      onClick={() => {
                        setUndo(undefined)
                        go(Math.min(page, pages.length - 2))
                        splitPage(page)
                      }}
                    >
                      <Split />
                      <span>拆出</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="viewer" ref={view}>
            <Board
              key={page}
              {...{ exam, page, focus, change, manual, setManual, zoom }}
              readOnly={isChild}
              select={(target) => {
                if (target && !shownQs.some((q) => q.id === target)) setVerdictFilter('all')
                setFocus(target)
              }}
              analyze={openAnalysis}
              onSwipe={canSwipe ? (n) => {
                go(n)
                window.scrollTo({ top: 0, behavior: 'instant' })
              } : undefined}
            />
          </div>
          {focus && qs.some((q) => q.id === focus && questionPages(q).includes(page)) && (
            <button type="button" className="mobile-jump-card" onClick={() => openAnalysis(focus)}>
              已选第{' '}
              {originalNumber(qs.find((q) => q.id === focus)!) ||
                qs.findIndex((q) => q.id === focus) + 1}{' '}
              题 · 点击查看分析
              <ArrowRight size={15} />
            </button>
          )}
          <div className={'hint' + (!isChild && manual ? ' is-manual' : '')}>
            <Info />
            <span>
              {isChild
                ? '孩子学习模式（只读）：点击题号或题图可放大查看原题、AI 解析与分步讲解。'
                : manual
                  ? '在原卷上拖出矩形，框住一道完整题目。按 Esc 退出。'
                  : qs.some((q) => locationOn(q, page))
                    ? '点击题目或标记显示选框，拖动四边或四角即可放大缩小范围，点击空白处收起。'
                    : '本页没有找到错题，点击「手动框选」添加。'}
            </span>
            {pages[page].fileId && (
              <a download href={'/api/originals/' + pages[page].fileId}>
                下载原文件
              </a>
            )}
            {!isChild && qs.length > 1 && (
              <span className="kbd-tip">
                <kbd>↑</kbd>
                <kbd>↓</kbd> 切换题目 <kbd>空格</kbd> 勾选
              </span>
            )}
          </div>
        </div>
        <aside className="panel sidebar">
          <div className="details">
            {isChild ? (
              <>
                <b
                  style={{
                    flex: 1,
                    fontSize: 15,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {exam.name}
                </b>
                <span className={'mini-subject c-' + exam.subject}>{exam.subject}</span>
              </>
            ) : (
              <>
                <input
                  aria-label="试卷名称"
                  placeholder="试卷名称"
                  value={exam.name}
                  maxLength={45}
                  onChange={(e) => update({ ...exam, name: e.target.value })}
                  onBlur={() => {
                    if (!exam.name.trim()) update({ ...exam, name: '未命名试卷' })
                  }}
                />
                <Subject value={exam.subject} onChange={(subject) => update({ ...exam, subject })} />
              </>
            )}
          </div>
          {exam.scan && (
            <div className={'scan-state' + (isHomework ? ' is-homework' : '')} role="status">
              <div className="bar">
                <b>
                  {!hasAI
                    ? isHomework
                      ? 'AI 批改未完成'
                      : '识别未完成'
                    : isHomework
                      ? (complete
                          ? 'AI 批改完成'
                          : 'AI 已批改 ' + completed + '/' + pages.length + ' 页') +
                        ` · 对 ${rightCount} · 错 ${wrongCount}` +
                        (pendingCount ? ` · 待确认 ${pendingCount}` : '') +
                        (complete && !pendingCount && accuracy !== null ? `（正确率 ${accuracy}%）` : '')
                      : `${complete ? '整页识别' : '已识别 ' + completed + '/' + pages.length + ' 页'} · 已入库 ${assessed.filter((q) => q.ai?.saved).length} 题 · 待复核 ${pendingCount} 题`}
                </b>
                {(!isChild || isChildHomework) && session?.ai?.vision && (
                  <button
                    className="text"
                    onClick={() => retry(exam, [page], true, isHomework ? 'homework' : 'graded')}
                  >
                    {isHomework ? '重批本页' : '重新识别本页'}
                  </button>
                )}
              </div>
              {hasAI && qs.length > 0 && (
                <>
                  <div className="grade-meter" aria-hidden="true">
                    {rightCount > 0 && <i className="m-right" style={{ flex: rightCount }} />}
                    {wrongCount > 0 && <i className="m-wrong" style={{ flex: wrongCount }} />}
                    {pendingCount > 0 && <i className="m-review" style={{ flex: pendingCount }} />}
                  </div>
                  <div className="verdict-filters">
                    {(
                      [
                        ['all', '全部', qs.length],
                        ['wrong', '错题', wrongCount],
                        ['review', '待确认', pendingCount],
                        ['right', '正确', rightCount],
                      ] as const
                    ).map(([k, label, cnt]) => (
                      <button
                        key={k}
                        className={verdictFilter === k ? 'chosen' : ''}
                        onClick={() => setVerdictFilter(k)}
                      >
                        {label} {cnt}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {!isHomework && pendingCount > 0 && (
                <div>未批改带图题可点上方「AI 批改本页」自动判对错，或手动勾选错题入库。</div>
              )}
              {exam.scan.reused > 0 && <div>已复用 {exam.scan.reused} 页，保留历史记录</div>}
              {(!isChild || isChildHomework) && failed.length > 0 && (
                <div className="scan-error">
                  {failed.map(([k, msg]) => (
                    <div key={k}>
                      第 {+k + 1} 页未完成。{msg}{' '}
                      <button
                        className="text"
                        onClick={() => retry(exam, [+k], true, isHomework ? 'homework' : 'graded')}
                      >
                        {failed.length === 1 ? '重试失败页' : '重试第 ' + (+k + 1) + ' 页'}
                      </button>
                    </div>
                  ))}
                  {failed.length > 1 && (
                    <button className="text" onClick={() => retry()}>
                      重试失败页
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="bar list-heading">
            <h3>
              {exam.scan ? (!hasAI ? '原有选框' : '识别结果') : '错题列表'} <span>{qs.length}</span>
            </h3>
            {!isChild && qs.length > 0 && (
              <label className="select-all">
                <input
                  type="checkbox"
                  checked={total === qs.length}
                  ref={(el) => {
                    if (el) el.indeterminate = total > 0 && total < qs.length
                  }}
                  onChange={() =>
                    update({
                      ...exam,
                      questions: qs.map((q) => ({ ...q, selected: total !== qs.length })),
                    })
                  }
                />
                {total === qs.length ? '取消全选' : '全部选中'}
              </label>
            )}
          </div>
          <div className="qlist">
            {(() => {
              const pageUnique = new Map<number, boolean>()
              for (let p = 0; p < pages.length; p++) {
                const nums = qs.filter((x) => x.page === p).map((x) => originalNumber(x))
                pageUnique.set(p, nums.every(Boolean) && new Set(nums).size === nums.length)
              }
              return shownQs.map((q) => {
                const i = qs.findIndex((x) => x.id === q.id)
                const orig = originalNumber(q)
                const label =
                  pageUnique.get(q.page) || orig?.includes('-')
                    ? orig || String(i + 1)
                    : orig
                      ? i + 1 + '（原' + orig + '）'
                      : String(i + 1)
                const current = q.id === focus
                const failedPage = questionPages(q).some((n) => exam.scan?.failures[n])
                const verdict = failedPage ? 'review' : q.ai?.verdict || (exam.scan ? 'review' : 'wrong')
                return (
                  <article
                    key={q.id}
                    id={q.id}
                    className={
                      'question' + (current ? ' current' : '') + (q.selected ? '' : ' unpicked')
                    }
                    onClick={(e) => {
                      if (!(e.target as HTMLElement).closest('button, a, label, input, details'))
                        reveal(q)
                    }}
                  >
                    <div className="bar q-head">
                      {isChild ? (
                        <span className="q-no">第 {label} 题</span>
                      ) : (
                        <label title={q.selected ? '取消勾选：不存入错题本' : '勾选：存入错题本'}>
                          <input
                            type="checkbox"
                            checked={q.selected}
                            onChange={() => change({ ...q, selected: !q.selected })}
                          />
                          <span className="q-no">{label}</span>
                        </label>
                      )}
                      <span className={'chip is-' + verdict}>
                        {verdict === 'review' ? '待确认' : verdict === 'right' ? '正确' : '错题'}
                      </span>
                      {pages.length > 1 &&
                        (questionPages(q).length > 1 ? (
                          <span className="question-pages">
                            {questionPages(q).map((n) => (
                              <button
                                key={n}
                                type="button"
                                title={'定位到原卷第 ' + (n + 1) + ' 页'}
                                onClick={() => reveal(q, true, n)}
                              >
                                第 {n + 1} 页
                              </button>
                            ))}
                          </span>
                        ) : (
                          <span className="q-page">第 {q.page + 1} 页</span>
                        ))}
                      {!isChild && q.ai && (
                        <div className="judge-switches">
                          {verdict !== 'right' && (
                            <button
                              className="judge-btn ok"
                              title="改为判对（不收录错题）"
                              onClick={() => setVerdict(q, 'right')}
                            >
                              <Check />
                              改判对
                            </button>
                          )}
                          {verdict !== 'wrong' && (
                            <button
                              className="judge-btn err"
                              title="改为判错（勾选存入错题本）"
                              onClick={() => setVerdict(q, 'wrong')}
                            >
                              <X />
                              改判错
                            </button>
                          )}
                        </div>
                      )}
                      {!isChild && (
                        <>
                          <button
                            className="text q-erase"
                            title="遮住手写答案或笔迹"
                            onClick={() => {
                              setUndo(undefined)
                              setEditing(q)
                            }}
                          >
                            <Eraser />
                            擦除
                          </button>
                          <button className="icon" title="移除选框" onClick={() => removeQuestion(q)}>
                            <Trash2 />
                          </button>
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      className="mini"
                      title="点击查看大图"
                      aria-label={'查看第 ' + label + ' 题大图'}
                      onClick={(e) => {
                        e.stopPropagation()
                        setPreviewQ({ q, label })
                      }}
                    >
                      <Crop pages={pages} q={q} />
                    </button>
                    {current && q.text && <p className="review-stem">{q.text}</p>}
                    {failedPage ? (
                      <div className="reading">本页未完成，原记录不计入统计</div>
                    ) : (
                      q.ai && (
                        <div className={'reading is-' + q.ai.verdict}>
                          <strong>{q.ai.basis}</strong> · 置信 {Math.round(q.ai.confidence * 100)}%
                          {q.ai.saved ? ' · 已入库' : ''}
                          {current && (
                            <>
                              <div className="reading-row">
                                <span>{q.ai.topic}</span> · 孩子作答：<b>{q.ai.student || '未作答'}</b>
                              </div>
                              {q.ai.currencyEvidence?.length ? (
                                <div className="reading-row">币面核验：
                                  {q.ai.currencyEvidence.map((g, i) => <div key={i}>{q.ai?.currencyEvidence?.length === 2 ? (i === 0 ? '左图：' : '右图：') : ''}{g.denominations.join('、') || '未定位'}{g.certain ? '，合计 ' + g.amount + ' 元' : '（' + (g.reason || '面额待核对') + '）'}</div>)}
                                </div>
                              ) : null}
                              {q.ai.quantityEvidence?.length ? (
                                <div className="reading-row">图中数量：<b>{q.ai.quantityEvidence.map(g => g.name + ' ' + (g.count ?? '待核验')).join('；')}</b></div>
                              ) : null}
                              {q.ai.inkEvidence?.discarded?.length ? (
                                <div className="reading-row">黑笔划去：<span>{q.ai.inkEvidence.discarded.join('；')}</span>（不计作答）</div>
                              ) : null}
                              {q.ai.inkEvidence?.teacherCorrection && (
                                <div className="reading-row">红笔补写：<b>{q.ai.inkEvidence.teacherCorrection}</b>（与学生作答分开）</div>
                              )}
                              {q.ai.originalReading &&
                                q.ai.initialDecision &&
                                (q.ai.initialDecision.verdict !== q.ai.verdict ||
                                  q.ai.originalReading.mark !== q.ai.mark) && (
                                  <details>
                                    <summary>原判与复核依据</summary>初读标记{' '}
                                    {{ tick: '勾', cross: '叉', none: '无', unclear: '不清' }[
                                      q.ai.originalReading.mark
                                    ] || '不清'}
                                    ，作答 {q.ai.originalReading.student || '未读出'}，原判{' '}
                                    {q.ai.initialDecision.basis}。{q.ai.reason}
                                  </details>
                                )}
                              {q.ai.reason && q.ai.verdict !== 'right' && (
                                <div className="reading-reason">错因：{q.ai.reason}</div>
                              )}
                              {q.answer ? (
                                <details open={current}>
                                  <summary>参考答案与解析</summary>
                                  <div className="reading-answer">{q.answer}</div>
                                </details>
                              ) : (
                                current && <div>答案未核验</div>
                              )}
                            </>
                          )}
                        </div>
                      )
                    )}
                    {session && !current && (
                      <div className="q-preview-meta">
                        {q.analysis && <span className="mini-tag">已有解析</span>}
                        {q.text && <p className="q-text">{q.text}</p>}
                      </div>
                    )}
                    {session && current && (
                      <div className="q-actions">
                        <div className="q-pills">
                          <button
                            className="pill"
                            onClick={() => {
                              setUndo(undefined)
                              setAnalysis(q)
                            }}
                          >
                            <Sparkles />
                            {q.analysis ? '查看解析' : 'AI 解析'}
                          </button>
                          <button
                            className="pill"
                            onClick={() => {
                              setUndo(undefined)
                              teach(q)
                            }}
                          >
                            <CirclePlay />
                            分步讲解
                          </button>
                          {!isChild && (
                            <button
                              className="pill"
                              onClick={() => {
                                setUndo(undefined)
                                setReading(q)
                              }}
                            >
                              <ScanLine />
                              {q.text ? '校对文字' : '手写识别'}
                            </button>
                          )}
                        </div>
                        {!isChild && !q.text && (
                          <p className="q-text">还没有题目文字，可用「手写识别」补充。</p>
                        )}
                      </div>
                    )}
                  </article>
                )
              })
            })()}
            {!shownQs.length && qs.length > 0 && (
              <div className="empty">
                <Check />
                <h3>当前筛选下没有题目</h3>
                <button className="text" onClick={() => setVerdictFilter('all')}>
                  查看全部 {qs.length} 题
                </button>
              </div>
            )}
            {!qs.length && (
              <div className="empty">
                <ScanLine />
                <h3>暂无错题选框</h3>
                {!isChild && (
                  <>
                    <p>
                      {exam.scan ? '可重试识别或手工补充。' : '自动识别仅支持红色「×」。'}
                      <br />
                      可在原卷上手动框选错题。
                    </p>
                    <button className="secondary small" onClick={() => setManual(true)}>
                      <SquareDashedMousePointer />
                      开始框选
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          {!isChild && undo && (
            <div className="undo-bar" role="status">
              <span>已移除 1 个选框</span>
              <button className="text" onClick={restoreQuestion}>
                <Undo2 />
                撤销移除
              </button>
            </div>
          )}
          <div className="cta">
            {isChild ? (
              <>
                <div className="cta-summary">
                  <span>
                    {isChildHomework
                      ? `AI 检查结果 · 对 ${rightCount} · 错 ${wrongCount}（已同步给家长）`
                      : `共 ${qs.length} 题 · ${exam.subject} · 只读查看`}
                  </span>
                </div>
                <div className="actions">
                  <button className="primary" onClick={back}>
                    返回
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="cta-summary">
                  <span>
                    已选 <b>{total}</b> / {qs.length} 题 · {exam.subject}
                  </span>
                  {!total && qs.length > 0 && !(isHomework && wrongCount === 0 && pendingCount === 0) ? (
                    <small>请至少勾选一道错题</small>
                  ) : exam.savedToBook ? (
                    <small className="saved-hint">已收录到错题本</small>
                  ) : null}
                </div>
                {session ? (
                  isHomework &&
                  complete &&
                  rightCount > 0 &&
                  total === 0 &&
                  wrongCount === 0 &&
                  pendingCount === 0 ? (
                    <div className="all-correct-cta">
                      <div className="all-correct-msg">
                        <Check />
                        本次作业全对（共 {rightCount} 题），无需收录错题！
                      </div>
                      <button className="primary" onClick={back}>
                        完成并返回
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="actions">
                        <button
                          className="primary"
                          disabled={!total || !exam.name.trim()}
                          onClick={() => generate(true, true)}
                        >
                          <BookPlus />
                          {isHomework && total
                            ? `将 ${total} 道错题存入错题本`
                            : `存入错题本（${total}）`}
                        </button>
                      </div>
                      <div className="cta-sub">
                        <span>组卷请到「错题本」按学科、时间段和知识点自由挑题</span>
                        <button
                          className="text single-redo"
                          title="仅用本套试卷的错题临时出一张练习卷"
                          disabled={!total || !exam.name.trim()}
                          onClick={() => generate(true, false)}
                        >
                          <FileText />
                          单卷重做
                        </button>
                      </div>
                    </>
                  )
                ) : (
                  <div className="actions">
                    <button
                      className="primary"
                      disabled={!total || !exam.name.trim()}
                      onClick={() => generate(false, false)}
                    >
                      <Check />
                      生成练习卷（{total}）
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      </div>
      {previewPage && (
        <ImageLightbox
          src={pages[page].url}
          title={`${exam.name} · 第 ${page + 1} / ${pages.length} 页`}
          close={() => setPreviewPage(false)}
        />
      )}
      {previewQ && (
        <ImageLightbox
          crop={{ pages, q: previewQ.q }}
          title={`第 ${previewQ.label} 题 · 第 ${questionPages(previewQ.q)
            .map((p) => p + 1)
            .join('、')} 页`}
          action={{
            label: '定位到原卷',
            onClick: () => {
              const target = previewQ.q
              setPreviewQ(undefined)
              reveal(target, true)
            },
          }}
          close={() => setPreviewQ(undefined)}
        />
      )}
      {lesson && (
        <Lesson prompt={lesson.text || ''} pages={pages} rect={lesson} close={() => teach(undefined)} />
      )}
      {reading && (
        <Transcribe
          auto={firstRead.current}
          item={{ q: reading, exam }}
          close={() => {
            firstRead.current = false
            setReading(undefined)
          }}
          save={async (rawText) => {
            const text = normalizePromptSlot(rawText)
            const mistakeId = reading.sourceId || (reading.ai?.saved ? reading.ai.id : '')
            if (session && mistakeId && text.trim() && text.trim() !== (reading.text || '').trim()) {
              await api('mistakes/' + mistakeId, 'PATCH', { prompt: text.trim() }).catch(() => {})
            }
            change({
              ...reading,
              text,
              answer: text === reading.text ? reading.answer : undefined,
              analysis: text === reading.text ? reading.analysis : undefined,
            })
          }}
        />
      )}
      {analysis && (
        <Tutor
          exam={exam}
          q={analysis}
          readOnly={isChild}
          close={() => setAnalysis(undefined)}
          save={change}
        />
      )}
      {editing && (
        <Erase
          q={editing}
          pages={pages}
          close={() => setEditing(undefined)}
          save={(edited) => {
            change(edited)
            setEditing(undefined)
          }}
        />
      )}
      {removing && (
        <Popup title="移除本页" close={() => setRemoving(false)}>
          <p>确认移除第 {page + 1} 页及本页的所有错题吗？此操作无法撤销。</p>
          <div className="actions end">
            <button onClick={() => setRemoving(false)}>取消</button>
            <button className="primary red" onClick={removePage}>
              确认移除
            </button>
          </div>
        </Popup>
      )}
      {turn && (
        <Popup
          title={'旋转第 ' + (page + 1) + ' 页'}
          close={() => {
            if (!pending) setTurn(false)
          }}
        >
          <p>
            顺时针旋转
            90°。「仅旋转」会保留本页现有的选框和擦除记录；「旋转并重新识别」会按新方向重新找错题，替换本页已有选框。
          </p>
          <div className="actions end">
            <button disabled={pending} onClick={() => setTurn(false)}>
              取消
            </button>
            <button disabled={pending} className="secondary" onClick={() => turnPage(true)}>
              旋转并重新识别
            </button>
            <button disabled={pending} className="primary" onClick={() => turnPage(false)}>
              仅旋转
            </button>
          </div>
        </Popup>
      )}
    </>
  )
}
