import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  Minus,
  Plus,
  Split,
  Trash2,
  Undo2,
  Redo2,
  FileDown,
  ImageDown,
  LoaderCircle,
  CirclePlay,
  RefreshCw,
  Focus,
  BookOpenText,
  PencilLine,
} from 'lucide-react'
import { api, useAccount } from './Account'
import { rectangle, rectStyle, pos } from './common'
import { wholeBook, downloadPng, lessonImage, pageAspect, download } from './blankImage'
import { type Exam, type Page, type Rect } from './model'
import {rebuildPaper} from './responseSlots.mjs'
import { hasLegacyPaperLayout, markLegacyFigureCrop, preferredCachedPaper } from './figure-cache.mjs'
import { reorderExamPages } from './grouping'
import { Lesson } from './Lesson'
import { PaperEditor } from './PaperEditor'
import { type Paper, type Block, blockNames, drawingNames } from './paperTypes'
import { preloadPaperImages, type TaskBox, typesetPage } from './paperLayout'

type Props = {
  exam: Exam
  exams: Exam[]
  update: (e: Exam) => void
  back: () => void
  append?: () => void
  splitPage?: (index: number) => void
  initialPage?: number
  initialPageSeq?: number
}
function describe(b: Block) {
  return (
    b.text ||
    b.rows?.map((r) => r.join('  ')).join('  ') ||
    (b.imageUrl ? '原卷高清插图' : '') ||
    b.items?.map((i) => drawingNames[i.icon]).join('、') ||
    ''
  )
}
function sourceKey(p: Page) {
  return p.fileId && [p.fileId, p.pdfPage || 1, p.turns || 0].join('-')
}
function extract(page: Page, signal?: AbortSignal, refresh = false) {
  return api<Paper>(
    'ai/blank',
    'POST',
    { url: page.url, format: 'paper', source: sourceKey(page), refresh },
    signal,
  ).then((data) => {
    if (data.schema !== 1 || !data.blocks?.length) throw Error('没有读到完整的印刷内容，请重试。')
    return data
  })
}
function correction(plan: Paper, idx: number, b: Block): Paper {
  return {
    ...plan,
    original: plan.original || plan.blocks,
    blocks: plan.blocks.map((item, i) => (i === idx ? b : item)),
  }
}
export function Blank({
  exam,
  exams,
  update,
  back,
  append,
  splitPage,
  initialPage = 0,
  initialPageSeq = 0,
}: Props) {
  const vision = !!useAccount()?.ai?.vision
  const [requestedIndex, setIndex] = useState(() =>
      Math.max(0, Math.min(exam.pages.length - 1, initialPage)),
    ),
    [zoom, setZoom] = useState(100),
    [fitPage, setFitPage] = useState(false)
  useEffect(() => {
    if (!initialPageSeq) return
    setIndex(Math.max(0, Math.min(current.current.pages.length - 1, initialPage)))
  }, [initialPageSeq])
  const [view, setView] = useState<'clean' | 'original'>('clean')
  const [tab, setTab] = useState<'layout' | 'teach'>('layout')
  const [mobilePane, setMobilePane] = useState<'preview' | 'tools'>('preview')
  const [busy, setBusy] = useState(''),
    [err, fail] = useState('')
  const [lesson, setLesson] = useState<{ prompt: string; image: string }>()
  const [edit, setEdit] = useState<{ i: number; block: Block }>()
  const [selecting, select] = useState(false)
  const [draft, draftBox] = useState<Rect>()
  const [history, setHistory] = useState<Paper[]>([]),
    [future, setFuture] = useState<Paper[]>([])
  const [layout, setLayout] = useState<ReturnType<typeof typesetPage>>()
  const current = useRef(exam)
  current.current = exam
  const index=Math.max(0, Math.min(requestedIndex,exam.pages.length-1))
  useEffect(()=>{if(index!==requestedIndex)go(index)},[index,requestedIndex])
  const page = exam.pages[index],
    plan = page.reprint
  const pending = exam.pages.findIndex((p) => p.reprint?.schema !== 1)
  useEffect(()=>{
    // Upgrade untouched, previously cached pages using the original's
    // account-local readings. Never overwrite a user's reviewed copy.
    if(pending>=0)return
    const pages=current.current.pages
    const next=pages.map(p=>{
      const cached=p.reprint
      if(!cached?.blocks.length||cached.rebuilt||cached.reviewed||cached.original)return p
      const source=exams.find(e=>e.id===exam.sourceExamId)
      const n=source?.pages.findIndex(s=>s.url===p.url)??-1
      const evidence=source?.questions.filter(q=>q.page===n&&q.ai).map(q=>q.ai!)||[]
      try{return {...p,reprint:rebuildPaper(cached,evidence)}}
      catch{return {...p,reprint:{...cached,blocks:[],original:cached.blocks,error:'原排版没有完整题目，请重新读题。'}}}
    })
    if(next.some((p,i)=>p!==pages[i]))update({...current.current,pages:next})
  },[pending,exam.id])
  const canvas = useRef<HTMLCanvasElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const importFile = useRef<HTMLInputElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number; left: number; top: number } | undefined>(undefined)
  const ready = !!plan?.blocks.length && !busy && !edit
  const bookReady = ready && exam.pages.every((p) => p.reprint?.blocks.length)
  const aspect = pageAspect(page)
  const display = useMemo(
    () => (edit && plan ? correction(plan, edit.i, edit.block) : plan),
    [edit, plan],
  )
  function save(i: number, reprint: Paper) {
    const e = current.current
    const next = { ...e, pages: e.pages.map((p, j) => (j === i ? { ...p, reprint } : p)) }
    current.current = next
    update(next)
  }
  function change(next: Paper) {
    if (plan?.blocks.length) setHistory((old) => [...old.slice(-24), plan])
    setFuture([])
    save(index, next)
    setEdit(undefined)
    setView('clean')
    fail('')
  }
  function go(i: number) {
    setIndex(i)
    setHistory([])
    setFuture([])
    setEdit(undefined)
    select(false)
    draftBox(undefined)
    setZoom(100)
    setFitPage(false)
    fail('')
    scroller.current?.scrollTo(0, 0)
  }
  function saveByUrl(url: string, reprint: Paper) {
    const e = current.current
    const target = e.pages.findIndex((p) => p.url === url && !p.reprint)
    if (target < 0) return
    save(target, reprint)
  }
  useEffect(() => {
    if (pending < 0) return
    const controller = new AbortController()
    const p = current.current.pages[pending]
    const targetUrl = p.url
    const key = sourceKey(p)
    // Restrict reuse to this account's local library, exact file, page and rotation.
    const saved = key && preferredCachedPaper(exams.flatMap((e) => e.pages)
      .filter((other) => sourceKey(other) === key && other.reprint?.blocks.length)
      .map((other) => other.reprint)) as Paper | undefined
    async function read() {
      try {
        if (saved) {
          if (!hasLegacyPaperLayout(saved)) {
            saveByUrl(targetUrl, saved)
            return
          }
          // The same uploaded photo may refer to a previous crop algorithm. Keep
          // the handwritten-free text and manual corrections, but re-crop the
          // photo figures before saving the new blank-paper copy.
          if (vision && !exam.sample) {
            try {
              const data = await api<Paper>('ai/blank', 'POST', { url: p.url, format: 'crop', blocks: saved.blocks }, controller.signal)
              if (!controller.signal.aborted) saveByUrl(targetUrl, { ...saved, blocks: data.blocks })
            } catch {
              if (!controller.signal.aborted) saveByUrl(targetUrl, markLegacyFigureCrop(saved))
            }
          } else if (!controller.signal.aborted) saveByUrl(targetUrl, markLegacyFigureCrop(saved))
          return
        }
        if (!vision || exam.sample) throw Error('按原版式重建需要配置视觉模型。可导入本页的校对稿。')
        const data = await extract(p, controller.signal)
        if (!controller.signal.aborted) saveByUrl(targetUrl, data)
      } catch (e) {
        if (!controller.signal.aborted)
          saveByUrl(targetUrl, {
            schema: 1,
            blocks: [],
            error: e instanceof TypeError ? '本地服务连接中断。' : (e as Error).message,
          })
      }
    }
    read()
    return () => controller.abort()
  }, [pending, vision, exam.pages[pending]?.url])
  const previewEditing = !!edit
  useLayoutEffect(() => {
    if (!preview.current || !display?.blocks.length) {
      setLayout(undefined)
      return
    }
    const visible = preview.current
    let resize: ResizeObserver | undefined
    let cancelled = false
    const renderPreview = async () => {
      await preloadPaperImages(display)
      if (cancelled) return
      // Downsample once at the actual display density so thin strokes and
      // table rules survive mobile previews. Exports render at full 4096px.
      const master = (canvas.current ??= document.createElement('canvas'))
      setLayout(typesetPage(master, display, aspect, previewEditing ? 1600 : 2400))
      const paint = () => {
        const w = Math.max(1, Math.round(visible.clientWidth * window.devicePixelRatio))
        visible.width = Math.min(master.width, w)
        visible.height = Math.round((master.height * visible.width) / master.width)
        const ctx = visible.getContext('2d', { alpha: false })!
        ctx.imageSmoothingEnabled = true
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(master, 0, 0, visible.width, visible.height)
      }
      paint()
      resize?.disconnect()
      resize = new ResizeObserver(paint)
      resize.observe(visible)
    }
    if (previewEditing) {
      const timer = setTimeout(renderPreview, 140)
      return () => {
        cancelled = true
        clearTimeout(timer)
        resize?.disconnect()
      }
    }
    renderPreview()
    return () => {
      cancelled = true
      resize?.disconnect()
    }
  }, [display, aspect, previewEditing])
  function focusBlock(i: number) {
    setView('clean')
    select(false)
    if (!plan) return
    setEdit({ i, block: plan.blocks[i] })
    const area = scroller.current,
      box = layout?.boxes[i]
    if (area && box && preview.current) area.scrollTop = box.y * preview.current.clientHeight - 36
  }
  async function retry(diagram = false) {
    if (busy || pending >= 0 || edit) return
    setBusy(diagram ? '正在复核插图…' : '正在重新读题和排版…')
    try {
      if (diagram && plan) {
        const figures = plan.blocks.filter((b) => b.type === 'figure')
        if (figures.some((b) => b.sourceBox)) {
          const data = await api<Paper>('ai/blank', 'POST', { url: page.url, format: 'crop', blocks: plan.blocks })
          change({ ...plan, original: plan.original || plan.blocks, blocks: data.blocks })
          if (data.blocks.some((b) => b.type === 'figure' && b.uncertain))
            fail('部分插图边界无法确认，请对照原卷核对后再导出。')
        } else {
          const data = await api<Paper>('ai/blank', 'POST', { url: page.url, format: 'diagram', figures })
          let n = 0
          const blocks = plan.blocks.map((b) => (b.type === 'figure' ? data.blocks[n++] : b))
          change({ ...plan, original: plan.original || plan.blocks, blocks })
          if (JSON.stringify(figures) === JSON.stringify(data.blocks))
            fail('复核结果未变，请对照原卷确认视角和位置。')
        }
      } else {
        const data = await extract(page, undefined, true)
        change({
          ...data,
          original: plan?.original || (plan?.blocks.length && plan.blocks) || data.blocks,
        })
      }
    } catch (e) {
      fail((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  async function retryTables() {
    if (busy || pending >= 0 || edit || !plan) return
    setBusy('正在复核表格版式…')
    try {
      const result = await api<Paper>('ai/blank', 'POST', { url: page.url, format: 'table', blocks: plan.blocks })
      if (result.blocks.some(b => (b.type === 'table' || b.table?.length) && !b.tableStyle)) fail('部分表格版式无法确认，请对照原卷核对。')
      change({ ...plan, original: plan.original || plan.blocks, blocks: result.blocks })
    } catch(e) { fail((e as Error).message) }
    finally { setBusy('') }
  }
  function solve(q: TaskBox) {
    if (canvas.current && ready) setLesson({ prompt: q.prompt, image: lessonImage(canvas.current, q) })
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    const area = scroller.current
    if (e.button !== 0 || !e.isPrimary || !area) return
    // Let mobile/tablet browsers handle native touch scrolling when not drawing a box.
    if (!selecting && e.pointerType === 'touch') return
    e.currentTarget.setPointerCapture(e.pointerId)
    const a = selecting
      ? pos(e, e.currentTarget.getBoundingClientRect())
      : { x: e.clientX, y: e.clientY }
    start.current = { ...a, left: area.scrollLeft, top: area.scrollTop }
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const s = start.current
    if (!s || !e.isPrimary || !scroller.current || !e.currentTarget.hasPointerCapture(e.pointerId))
      return
    if (selecting) draftBox(rectangle(s, pos(e, e.currentTarget.getBoundingClientRect())))
    else scroller.current.scrollTo(s.left + s.x - e.clientX, s.top + s.y - e.clientY)
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary) return
    const s = start.current
    start.current = undefined
    draftBox(undefined)
    if (!s || !selecting) return
    const box = rectangle(s, pos(e, e.currentTarget.getBoundingClientRect()))
    if (box.w > 0.012 && box.h > 0.009) solve({ ...box, prompt: '' })
  }
  async function importProof(f: File) {
    if (f.size > 400000) {
      fail('校对稿过大。')
      return
    }
    setBusy('正在校验版式…')
    try {
      const obj = JSON.parse(await f.text())
      if (!sourceKey(page) || obj.source !== sourceKey(page)) throw Error()
      const data = await api<Paper>('ai/blank', 'POST', { format: 'proof', blocks: obj.blocks })
      change({
        ...data,
        reviewed: true,
        original: plan?.original || (plan?.blocks.length && plan.blocks) || data.blocks,
      })
    } catch {
      fail('校对稿格式不完整或与本页原件不一致。')
    } finally {
      setBusy('')
    }
  }
  async function exportFile(format: 'pdf' | 'png' | 'zip') {
    if (!ready || !canvas.current || !plan) return
    if (
      (format === 'png' ? [page] : exam.pages).some((p) => p.reprint?.blocks.some((b) => b.uncertain)) &&
      !confirm('有内容待核对，仍要导出吗？')
    )
      return
    fail('')
    setBusy('准备高清文件…')
    try {
      if (format === 'png') {
        await preloadPaperImages(plan)
        const hi = document.createElement('canvas')
        typesetPage(hi, plan, aspect, 4096)
        await downloadPng(hi, exam.name, index)
        hi.width = 1
      } else await wholeBook(exam.pages, exam.name, setBusy, format)
    } catch {
      fail('导出失败，请检查页面或逐页下载。')
    } finally {
      setBusy('')
    }
  }
  const figure = plan?.blocks.findIndex((b) => b.type === 'figure' && !b.imageUrl && b.items?.length) ?? -1
  const original = view === 'original' || !display?.blocks.length
  const failed = exam.pages.findIndex((p) => p.reprint?.error)
  function handleBack() {
    if (edit && !confirm('当前有未保存的校对修改，确定放弃并返回吗？')) return
    back()
  }
  return (
    <div className="blank-work">
      <div className="page-head blank-heading">
        <h1>
          <button className="icon back" title="返回" onClick={handleBack}>
            <ArrowLeft />
          </button>
          还原空白卷
        </h1>
        <div className="blank-export">
          <button
            className="secondary"
            aria-label="本页 PNG"
            title="导出本页 PNG"
            disabled={!ready}
            onClick={() => exportFile('png')}
          >
            <ImageDown />
            <span className="label-full">本页 PNG</span>
            <span className="label-short">PNG</span>
          </button>
          {exam.pages.length > 1 && (
            <button
              className="secondary"
              aria-label="整卷图片 ZIP"
              title="导出整卷图片 ZIP"
              disabled={!bookReady}
              onClick={() => exportFile('zip')}
            >
              <ImageDown />
              <span className="label-full">整卷图片 ZIP</span>
              <span className="label-short">图片包</span>
            </button>
          )}
          <button
            className="primary"
            aria-label="整卷 PDF"
            title="导出整卷 PDF"
            disabled={!bookReady}
            onClick={() => exportFile('pdf')}
          >
            <FileDown />
            <span className="label-full">整卷 PDF</span>
            <span className="label-short">PDF</span>
          </button>
        </div>
      </div>
      {(busy || pending >= 0) && (
        <div className="blank-progress" role="status">
          <LoaderCircle className="spin" />
          {busy ||
            '读取印刷内容，重建题号、表格和插图 · 第 ' +
              (pending + 1) +
              ' / ' +
              exam.pages.length +
              ' 页'}
        </div>
      )}
      {err && (
        <p role="alert" className="warning">
          {err} <button onClick={() => fail('')}>关闭</button>
        </p>
      )}
      {failed >= 0 && failed !== index && (
        <p className="warning">
          第 {failed + 1} 页尚未排版，整卷导出暂不可用。
          <button onClick={() => go(failed)} disabled={!!busy || !!edit}>
            查看该页
          </button>
        </p>
      )}
      <div className="mobile-pane-tabs" role="tablist" aria-label="切换空白卷视图">
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'preview'}
          className={mobilePane === 'preview' ? 'active' : ''}
          onClick={() => setMobilePane('preview')}
        >
          空白卷预览
          <b>
            {index + 1}/{exam.pages.length}
          </b>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'tools'}
          className={mobilePane === 'tools' ? 'active' : ''}
          onClick={() => setMobilePane('tools')}
        >
          校对与工具
        </button>
      </div>
      <div className={'blank-grid mobile-pane-' + mobilePane}>
        <section className="panel blank-paper">
          <div className="blank-top">
            <div className="segmented">
              <button
                aria-pressed={!original}
                disabled={!plan?.blocks.length}
                onClick={() => setView('clean')}
              >
                空白卷
              </button>
              <button
                aria-pressed={original}
                onClick={() => {
                  setView('original')
                  select(false)
                }}
              >
                原卷
              </button>
            </div>
            <div className="blank-zoom">
              {append && exam.pages.length < 20 && (
                <button
                  className="tool"
                  title="向本套空白卷追加更多页面"
                  disabled={!!busy || !!edit}
                  onClick={append}
                >
                  <FilePlus2 />
                  <span>加页</span>
                </button>
              )}
              <button
                type="button"
                className={'tool blank-fit-btn' + (fitPage ? ' active' : '')}
                aria-pressed={fitPage}
                title="适应整页查看"
                onClick={() => {
                  const next = !fitPage
                  setFitPage(next)
                  if (next) setZoom(100)
                }}
              >
                整页
              </button>
              <button
                title="缩小"
                className="icon"
                onClick={() => {
                  setFitPage(false)
                  setZoom(Math.max(50, zoom - 25))
                }}
                disabled={zoom <= 50}
              >
                <Minus />
              </button>
              <button
                onClick={() => {
                  setFitPage(false)
                  setZoom(100)
                }}
                title="适合宽度"
              >
                {zoom}%
              </button>
              <button
                title="放大"
                className="icon"
                onClick={() => {
                  setFitPage(false)
                  setZoom(Math.min(350, zoom + 25))
                }}
                disabled={zoom >= 350}
              >
                <Plus />
              </button>
            </div>
          </div>
          {exam.pages.length > 1 && (
            <div className="page-strip" aria-label="本套空白卷页码">
              <div className="page-strip-list">
                {exam.pages.map((p, i) => (
                  <button
                    key={i}
                    className={'page-chip' + (i === index ? ' active' : '')}
                    disabled={!!busy || !!edit}
                    onClick={() => go(i)}
                  >
                    <img src={p.url} alt="" />
                    <span>第 {i + 1} 页</span>
                    {Boolean(p.reprint?.blocks?.length) && (
                      <b className="ok">
                        <Check size={11} />
                      </b>
                    )}
                  </button>
                ))}
              </div>
              <div className="page-strip-ops">
                <button
                  className="icon"
                  title="将本页前移"
                  disabled={index === 0 || !!busy || !!edit || pending >= 0}
                  onClick={() => {
                    update(reorderExamPages(exam, index, index - 1))
                    go(index - 1)
                  }}
                >
                  <ArrowLeft />
                  <span className="mobile-op-label">前移</span>
                </button>
                <button
                  className="icon"
                  title="将本页后移"
                  disabled={index === exam.pages.length - 1 || !!busy || !!edit || pending >= 0}
                  onClick={() => {
                    update(reorderExamPages(exam, index, index + 1))
                    go(index + 1)
                  }}
                >
                  <ArrowRight />
                  <span className="mobile-op-label">后移</span>
                </button>
                {splitPage && (
                  <button
                    className="tool"
                    title="把本页拆出成一套独立空白卷"
                    disabled={!!busy || !!edit || pending >= 0}
                    onClick={() => {go(Math.min(index,exam.pages.length-2));splitPage(index)}}
                  >
                    <Split />
                    <span>拆出</span>
                  </button>
                )}
                <button
                  className="icon danger-sep"
                  title="从本套移除此页"
                  disabled={!!busy || !!edit || pending >= 0}
                  onClick={() => {
                    if (!confirm('确认从本套空白卷移除第 ' + (index + 1) + ' 页吗？')) return
                    const nextPages = exam.pages.filter((_, i) => i !== index)
                    update({ ...exam, pages: nextPages })
                    go(Math.min(index, nextPages.length - 1))
                  }}
                >
                  <Trash2 />
                  <span className="mobile-op-label">删页</span>
                </button>
              </div>
            </div>
          )}
          {edit && plan && mobilePane === 'preview' && (
            <div className="mobile-draft-bar" role="status">
              <span>正在校对第 {edit.i + 1} 项</span>
              <div className="actions">
                <button type="button" className="secondary small" onClick={() => setMobilePane('tools')}>
                  继续编辑
                </button>
                <button
                  type="button"
                  className="primary small"
                  onClick={() => change(correction(plan, edit.i, { ...edit.block, uncertain: false }))}
                >
                  保存草稿
                </button>
              </div>
            </div>
          )}
          {selecting && (
            <div className="blank-select-bar" role="status">
              <span>正在框题讲解 · 在空白卷上拖动框出整道题</span>
              <button type="button" className="secondary small" onClick={() => select(false)}>
                结束框选
              </button>
            </div>
          )}
          <div className={'blank-scroll' + (fitPage ? ' fit-page' : '')} ref={scroller}>
            <div
              className={'blank-sheet ' + (selecting ? 'draw-sheet' : 'drag-sheet')}
              style={
                {
                  width: fitPage ? undefined : zoom + '%',
                  aspectRatio: 1 / aspect,
                  '--sheet-ratio': String(1 / aspect),
                } as CSSProperties
              }
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={() => {
                start.current = undefined
                draftBox(undefined)
              }}
            >
              <canvas ref={preview} style={{ visibility: original ? 'hidden' : 'visible' }} />
              {original && <img src={page.url} draggable={false} alt="原试卷" />}
              {draft && <div className="select-zone" style={rectStyle(draft)} />}
              {edit && !original && layout?.boxes[edit.i] && (
                <div className="proof-focus" style={rectStyle(layout.boxes[edit.i])} />
              )}
            </div>
          </div>
          <div className="blank-foot">
            <div className="page-flip">
              <button title="上一页" disabled={!index || !!busy || !!edit} onClick={() => go(index - 1)}>
                <ChevronLeft />
              </button>
              <span>
                第 {index + 1} / {exam.pages.length} 页
              </span>
              <button
                title="下一页"
                disabled={index === exam.pages.length - 1 || !!busy || !!edit}
                onClick={() => go(index + 1)}
              >
                <ChevronRight />
              </button>
            </div>
            <span>
              {original
                ? '原卷对照 · 不用于导出'
                : (edit ? '校对预览 · ' : '重新排版 · ') +
                  canvas.current?.width +
                  ' × ' +
                  canvas.current?.height +
                  ' px'}
            </span>
          </div>
        </section>
        <aside className="panel blank-controls">
          <div className="blank-title" title={exam.name}>
            {exam.name}
          </div>
          <div className="segmented blank-tabs">
            <button
              aria-pressed={tab === 'layout'}
              onClick={() => {
                setTab('layout')
                select(false)
              }}
            >
              <BookOpenText />
              原卷排版
            </button>
            <button
              disabled={!ready}
              aria-pressed={tab === 'teach'}
              onClick={() => {
                setTab('teach')
                setView('clean')
              }}
            >
              <CirclePlay />
              习题讲解
            </button>
          </div>
          {tab === 'teach' ? (
            <>
              <p>选题播放分步讲解，或在新卷上框出整道题。</p>
              <button
                className="secondary lesson-crop"
                aria-pressed={selecting}
                onClick={() => {
                  const next = !selecting
                  select(next)
                  setView('clean')
                  if (next) setMobilePane('preview')
                }}
              >
                <Focus />
                {selecting ? '结束框选' : '框题讲解'}
              </button>
              <div className="task-list">
                {layout?.tasks.map((q, i) => (
                  <button disabled={!ready} key={i} onClick={() => solve(q)}>
                    <CirclePlay />
                    <span>{q.prompt || '查看题图'}</span>
                  </button>
                ))}
              </div>
              <p className="blank-help">
                简单算式在本机演示，其他题目会将选中区域和题干发送给已配置的视觉模型。
              </p>
            </>
          ) : edit ? (
            <PaperEditor
              value={edit.block}
              change={(block) => setEdit({ ...edit, block })}
              cancel={() => setEdit(undefined)}
              apply={() => change(correction(plan!, edit.i, { ...edit.block, uncertain: false }))}
            />
          ) : (
            <>
              <div className="ink-summary">
                <b>
                  {!plan
                    ? '正在读题…'
                    : plan.error
                      ? '未能完成排版'
                      : plan.reviewed
                        ? '已载入本机校对稿'
                        : plan.blocks.some(b=>b.uncertain)?'有内容待核对':'已生成新卷'}
                </b>
                {vision && !exam.sample && (
                  <button className="text" disabled={!!busy || pending >= 0} onClick={() => retry()}>
                    <RefreshCw />
                    {plan?.error ? '重试' : '重新读题'}
                  </button>
                )}
              </div>
              {plan?.error && (
                <p className="scan-error">{plan.error} 这里显示的是原卷，未导出任何照片。</p>
              )}
              {layout?.small && <p className="scan-error">内容密集，字号较小，请放大核对。</p>}
              {figure >= 0 && (
                <div className="check-picture">
                  <b>请核对重绘的插图</b>
                  <p>查看图形、视角和位置是否与原卷一致。</p>
                  <button className="text" disabled={!ready} onClick={() => focusBlock(figure)}>
                    校对插图
                  </button>
                  {vision && (
                    <button
                      className="text"
                      disabled={!ready || pending >= 0}
                      onClick={() => retry(true)}
                    >
                      {plan?.blocks.some((b) => b.type === 'figure' && b.sourceBox) ? '重新裁切插图' : '模型复核'}
                    </button>
                  )}
                </div>
              )}
              {!!plan?.blocks.length && (
                <>
                  <div className="blank-edit">
                    <b>逐项校对</b>
                    {vision && plan?.blocks.some(b => b.type === 'table' || b.table?.length) && (
                      <button className="text" disabled={!ready || pending >= 0 || Boolean(busy)} onClick={retryTables}>复核表格版式</button>
                    )}
                    <button
                      title="撤销"
                      disabled={!ready || !history.length}
                      onClick={() => {
                        setHistory(history.slice(0, -1))
                        setFuture([...future, plan])
                        save(index, history.at(-1)!)
                      }}
                    >
                      <Undo2 />
                    </button>
                    <button
                      title="重做"
                      disabled={!ready || !future.length}
                      onClick={() => {
                        setHistory([...history, plan])
                        setFuture(future.slice(0, -1))
                        save(index, future.at(-1)!)
                      }}
                    >
                      <Redo2 />
                    </button>
                  </div>
                  <div className="proof-list">
                    {plan.blocks.map((b, i) => (
                      <button key={i} disabled={!ready} onClick={() => focusBlock(i)}>
                        <small className={b.uncertain ? 'proof-check' : ''}>
                          {b.uncertain ? '待核对' : blockNames[b.type]}
                        </small>
                        <span>{describe(b)}</span>
                        <PencilLine />
                      </button>
                    ))}
                  </div>
                  {!!plan.original?.length && (
                    <button
                      className="text"
                      disabled={!ready}
                      onClick={() => change({ schema: 1, blocks: plan.original! })}
                    >
                      恢复首次读题结果
                    </button>
                  )}
                </>
              )}
              {sourceKey(page) && plan && (
                <div className="proof-files">
                  <input
                    type="file"
                    ref={importFile}
                    accept=".json"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (f) importProof(f)
                    }}
                  />
                  <button
                    className="text"
                    disabled={!!busy || pending >= 0}
                    onClick={() => importFile.current?.click()}
                  >
                    导入校对稿
                  </button>
                  <button
                    className="text"
                    disabled={!ready}
                    onClick={() =>
                      download(
                        new Blob([JSON.stringify({ source: sourceKey(page), blocks: plan.blocks })], {
                          type: 'application/json',
                        }),
                        exam.name + '-第' + (index + 1) + '页校对稿.json',
                      )
                    }
                  >
                    保存校对稿
                  </button>
                </div>
              )}
            </>
          )}
        </aside>
      </div>
      {lesson && <Lesson {...lesson} close={() => setLesson(undefined)} />}
    </div>
  )
}
