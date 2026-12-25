import { useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  ImageDown,
  LoaderCircle,
  Printer,
  RefreshCw,
  Settings2,
  ListOrdered,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Practice } from './Practice'
import { useAccount } from './Account'
import { loadBank } from './bank'
import { linkEntries } from './sourceLinks'
import { compose, downloadPdf } from './worksheet'
import { download as downloadBlob } from './blankImage'
import { pageZip } from './pageZip'
import type { Options, Item } from './model'
import { Crop, ImageLightbox, Steps } from './common'
import {
  buildPaperSections,
  classifyQuestion,
  printableText,
  questionNumbers,
  sectionMeta,
  sourceNumbersAvailable,
  parseQuestion,
} from './questionLayout'

export function Generate({
  items,
  exams = [],
  options,
  back,
  done,
  change,
  reorder,
  refreshStems,
  fail,
  combined,
  isChild = false,
}: {
  items: Item[]
  exams?: import('./model').Exam[]
  options: Options
  back: () => void
  done: () => void
  change: (o: Options) => void
  reorder: (i: Item[]) => void
  refreshStems?: (updates: Map<string, string>) => void
  fail: (s: string) => void
  combined: boolean
  isChild?: boolean
}) {
  const session = useAccount()
  const canRecord =
    session?.provider === 'node' && items.every((i) => i.q.sourceId || i.q.ai?.saved)
  const [scale, setScale] = useState<'width' | 'page' | 'actual'>('width')
  const [zoom, setZoom] = useState(100)
  const [collapse, collapseSettings] = useState(false)
  const [record, setRecord] = useState(false)
  const [previewImg, setPreviewImg] = useState<{
    src?: string
    crop?: { page: Item['exam']['pages'][number]; q: Item['q']; clean?: boolean }
    title: string
  }>()
  const [stalePrompts, setStalePrompts] = useState<Map<string, string>>(new Map())
  const [pages, setPages] = useState<string[]>([]),
    [loading, setLoading] = useState(true),
    [working, setWorking] = useState(false),
    [sort, setSort] = useState(false),
    [mobilePane, setMobilePane] = useState<'preview' | 'settings'>('preview')
  useEffect(() => {
    if (combined || !session || !refreshStems || items[0]?.exam.kind !== 'history') {
      setStalePrompts(new Map())
      return
    }
    const sourceIds = new Set(items.map((i) => i.q.sourceId).filter((s): s is string => !!s))
    if (!sourceIds.size) return
    let cancelled = false
    loadBank()
      .then((rows) => {
        if (cancelled) return
        const linked = linkEntries(rows, exams)
        const byId = new Map(linked.map((r) => [r.id, r.prompt]))
        const updates = new Map<string, string>()
        for (const { q } of items) {
          if (!q.sourceId) continue
          const latest = byId.get(q.sourceId)
          if (latest && latest.trim() && latest.trim() !== (q.text || '').trim()) {
            updates.set(q.sourceId, latest.trim())
          }
        }
        setStalePrompts(updates)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [combined, session?.user?.id, items, exams])
  useEffect(() => {
    let stale = false
    setLoading(true)
    const timer = setTimeout(async () => {
      try {
        const result = await compose(items, options, () => stale)
        if (!stale) setPages(result)
      } catch {
        if (!stale) {
          setPages([])
          fail('无法排版，请返回检查题目。')
        }
      } finally {
        if (!stale) setLoading(false)
      }
    }, 150)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [items, options])
  async function download() {
    setWorking(true)
    try {
      await downloadPdf(pages, options.title)
    } catch {
      fail('PDF 生成失败，请尝试通过打印另存为 PDF。')
    } finally {
      setWorking(false)
    }
  }
  async function downloadImages() {
    setWorking(true)
    try {
      const zip = pageZip()
      for (const src of pages) {
        const img = new Image()
        img.src = src
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        canvas.getContext('2d')!.drawImage(img, 0, 0)
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/png'),
        )
        await zip.add(blob)
      }
      const name = (options.title || '错题练习卷').replace(/[\\/:*?"<>|]/g, '').trim() || '错题练习卷'
      downloadBlob(zip.finish(), name + '-整套图片.zip')
    } catch {
      fail('整套图片打包失败，请重试或下载 PDF。')
    } finally {
      setWorking(false)
    }
  }
  function shift(index: number, d: number) {
    const next = [...items]
    next.splice(index + d, 0, ...next.splice(index, 1))
    reorder(next)
  }
  const disabled = loading || working || !pages.length
  const sections = buildPaperSections(items, options)
  const sectioned = sections.length > 0 && Boolean(sections[0].title)
  const displayEntries = sections.flatMap((sec) =>
    sec.items.map((e) => ({
      ...e,
      sectionTitle: sec.title,
      sectionLabel: sec.title ? `${sec.ordinal}、${sec.title} 第 ${e.label} 题` : e.label,
    })),
  )
  const labels = sectioned ? displayEntries.map((e) => e.sectionLabel) : questionNumbers(items, options)
  const practiceItems = sectioned ? displayEntries.map((e) => e.item) : items
  const canKeep = sourceNumbersAvailable(items, options)
  const hasText = items.some((item) => printableText(item, options))
  const subject = items[0]?.exam.subject
  return (
    <>
      <Steps
        step={2}
        back={back}
        title={subject && items.every((i) => i.exam.subject === subject) ? `生成${subject}练习卷` : '生成练习卷'}
      />
      <div className="mobile-pane-tabs" role="tablist" aria-label="切换组卷视图">
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'preview'}
          className={mobilePane === 'preview' ? 'active' : ''}
          onClick={() => setMobilePane('preview')}
        >
          试卷预览
          <b>{pages.length} 页</b>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'settings'}
          className={mobilePane === 'settings' ? 'active' : ''}
          onClick={() => setMobilePane('settings')}
        >
          排版与题序
        </button>
      </div>
      <div className={'workspace generate mobile-pane-' + mobilePane + (collapse?' settings-hidden':'')}>
        <div className="panel original">
          <div className="toolbar">
            <div className="segmented fit-view">
              {(['width', 'page', 'actual'] as const).map((mode, i) => (
                <button
                  key={mode}
                  onClick={() => {
                    setScale(mode)
                    setZoom(100)
                  }}
                  aria-pressed={scale === mode && zoom === 100}
                >
                  {['适应宽度', '整页', '实际大小'][i]}
                </button>
              ))}
            </div>
            <div className="tool-group gen-zoom" role="group" aria-label="缩放预览">
              <button
                type="button"
                className="icon"
                title="缩小"
                disabled={zoom <= 80}
                onClick={() => {
                  setScale('width')
                  setZoom(Math.max(80, zoom - 20))
                }}
              >
                <ZoomOut />
              </button>
              <button
                type="button"
                className="text zoom"
                title="适合宽度"
                onClick={() => {
                  setScale('width')
                  setZoom(100)
                }}
              >
                {zoom}%
              </button>
              <button
                type="button"
                className="icon"
                title="放大"
                disabled={zoom >= 220}
                onClick={() => {
                  setScale('width')
                  setZoom(Math.min(220, zoom + 20))
                }}
              >
                <ZoomIn />
              </button>
            </div>
            <button className="text collapse-settings" onClick={()=>collapseSettings(!collapse)}>{collapse?'展开设置':'收起设置'}</button>
            <span className="preview-meta">
              A4 · 共 {items.length} 题 · {pages.length} 页
            </span>
          </div>
          {stalePrompts.size > 0 && refreshStems && (
            <div className="stale-stem-bar" role="status">
              <span>错题本中有 {stalePrompts.size} 道原题文字已更新（不影响已有练习记录）</span>
              <button
                type="button"
                className="secondary small"
                onClick={() => {
                  refreshStems(stalePrompts)
                  setStalePrompts(new Map())
                }}
              >
                <RefreshCw />
                刷新最新题干
              </button>
            </div>
          )}
          <div className={'viewer preview fit-' + scale}>
            {pages.map((src, i) => (
              <div
                className="preview-sheet"
                key={i}
                style={scale === 'width' && zoom !== 100 ? { width: zoom + '%', maxWidth: 'none' } : undefined}
              >
                {pages.length > 1 && (
                  <span className="sheet-tag">
                    第 {i + 1} / {pages.length} 页
                  </span>
                )}
                <img
                  src={src}
                  alt={'练习卷第 ' + (i + 1) + ' 页'}
                  className="clickable-sheet"
                  title="点击放大查看本页"
                  onClick={() =>
                    setPreviewImg({
                      src,
                      title: `${options.title || '练习卷'} · 第 ${i + 1} / ${pages.length} 页`,
                    })
                  }
                />
              </div>
            ))}
            {loading && (
              <div className="loader">
                <LoaderCircle className="spin" />
                正在排版…
              </div>
            )}
          </div>
        </div>
        <aside className="panel sidebar">
          <div className="tabs settings-tabs">
            <button className={!sort ? 'chosen' : ''} onClick={() => setSort(false)}>
              <Settings2 />
              排版设置
            </button>
            <button className={sort ? 'chosen' : ''} onClick={() => setSort(true)}>
              <ListOrdered />
              调整题序
            </button>
          </div>
          {sort ? (
            <div className="qlist order">
              {sectioned&&<small className="order-guide">题号在各大题内从 1 开始，可在同一大题内调整顺序。</small>}
              {displayEntries.map(({item:{q,exam},sourceIndex:i,sectionLabel},pos) => {
                const kind = classifyQuestion(q, exam.subject)
                const kindTitle = sectionMeta(kind, exam.subject).title
                return (
                <div className="question" key={q.id}>
                  <div className="bar">
                    <b>
                      {sectioned?sectionLabel:'第 '+sectionLabel+' 题'}
                      {!sectioned&&kind !== 'other' && <span className="kind-badge">{kindTitle}</span>}
                    </b>
                    <button className="icon" disabled={!pos || (sectioned&&displayEntries[pos-1].kind!==kind)} title="上移" onClick={() => shift(i,displayEntries[pos-1].sourceIndex-i)}>
                      <ArrowUp />
                    </button>
                    <button
                      className="icon"
                      disabled={pos===items.length-1 || (sectioned&&displayEntries[pos+1].kind!==kind)}
                      title="下移"
                      onClick={() => shift(i, displayEntries[pos+1].sourceIndex-i)}
                    >
                      <ArrowDown />
                    </button>
                  </div>
                  {printableText(items[i], options) ? (
                    <p className="ordered-stem">{parseQuestion(q.text!).stem || '计算题'}</p>
                  ) : (
                    <button
                      type="button"
                      className="mini"
                      title="点击查看大图"
                      onClick={() =>
                        setPreviewImg({
                          crop: { page: exam.pages[q.page], q, clean: options.clean },
                          title: sectioned ? sectionLabel : '第 ' + sectionLabel + ' 题',
                        })
                      }
                    >
                      <Crop q={q} page={exam.pages[q.page]} clean={options.clean} />
                    </button>
                  )}
                </div>
                )
              })}
            </div>
          ) : (
            <div className="settings">
              <label className="field">
                试卷标题
                <input
                  value={options.title}
                  placeholder="错题练习卷"
                  maxLength={40}
                  onChange={(e) => change({ ...options, title: e.target.value })}
                />
              </label>
              {hasText && (
                <div className="field">
                  题号
                  <div className="space numbering">
                    <button
                      type="button"
                      className={!canKeep || !options.keepNumbers ? 'chosen' : ''}
                      aria-pressed={!canKeep || !options.keepNumbers}
                      onClick={() => change({ ...options, keepNumbers: false })}
                    >
                      {sectioned?'大题内从 1 编号':'从 1 连排'}
                    </button>
                    <button
                      type="button"
                      className={canKeep && options.keepNumbers ? 'chosen' : ''}
                      aria-pressed={!!(canKeep && options.keepNumbers)}
                      disabled={!canKeep}
                      onClick={() => change({ ...options, keepNumbers: true })}
                    >
                      保留原题号
                    </button>
                  </div>
                  {!canKeep && <small>按题型分组时，各大题内独立编号，答案页与题序一致。</small>}
                </div>
              )}
              <div className="field">
                答题留白
                <div className="space">
                  {[10, 110, 215].map((s, i) => (
                    <button
                      key={s}
                      className={s === options.space ? 'chosen' : ''}
                      onClick={() => change({ ...options, space: s })}
                    >
                      {['紧凑', '标准', '宽松'][i]}
                    </button>
                  ))}
                </div>
              </div>
              {hasText && (
                <label className="bar option">
                  按题型分大题并加要求
                  <input
                    role="switch"
                    type="checkbox"
                    checked={options.sections !== false}
                    onChange={(e) => change({ ...options, sections: e.target.checked })}
                  />
                </label>
              )}
              {(['clean', 'fields', 'lines'] as const).map((k, i) => (
                <label key={k} className="bar option">
                  {['去除红笔批注', '显示姓名、班级和日期', '添加答题横线'][i]}
                  <input
                    role="switch"
                    type="checkbox"
                    checked={options[k]}
                    onChange={() => change({ ...options, [k]: !options[k] })}
                  />
                </label>
              ))}
              {items.some(({ q }) => q.ai && !q.ai.diagram && q.text && !q.masks.length && !q.textOnly) && (
                <label className="bar option">
                  重排文字题，隐藏原作答
                  <input
                    role="switch"
                    type="checkbox"
                    checked={options.typeset !== false}
                    onChange={(e) => change({ ...options, typeset: e.target.checked })}
                  />
                </label>
              )}
              {items.some((i) => i.q.answer) && (
                <label className="bar option">
                  另附参考答案页
                  <input
                    role="switch"
                    type="checkbox"
                    checked={!!options.answers}
                    onChange={(e) => change({ ...options, answers: e.target.checked })}
                  />
                </label>
              )}
              {canRecord && (
                <button className="secondary record-session" onClick={() => setRecord(true)}>
                  记录练习结果
                </button>
              )}
              <p className="info">
                {combined
                  ? '跨卷练习仅用于本次导出，请在退出前下载。'
                  : `这套试卷（共 ${pages.length} 页）已归档到「试卷归档 → 错题组卷」。`}
                {items.some((item) => !printableText(item, options))
                  ? '原图题保留印刷内容，请核对图内题号和批注。'
                  : '选择题的选项会按长度自动分列。'}
              </p>
            </div>
          )}
          <div className="cta">
            <div className="actions">
              <button className="secondary" disabled={disabled} onClick={() => window.print()}>
                <Printer />
                打印
              </button>
              {pages.length > 1 && (
                <button
                  className="secondary"
                  title="把整套多页图片打包成一个 ZIP 下载"
                  disabled={disabled}
                  onClick={downloadImages}
                >
                  <ImageDown />
                  图片包
                </button>
              )}
              <button className="primary" onClick={download} disabled={disabled}>
                {working ? <LoaderCircle className="spin" /> : <Download />}下载 PDF
              </button>
            </div>
            <button className="text" onClick={done}>
              <Check />
              完成并返回工作台
            </button>
          </div>
        </aside>
      </div>
      {previewImg && (
        <ImageLightbox
          src={previewImg.src}
          crop={previewImg.crop}
          title={previewImg.title}
          close={() => setPreviewImg(undefined)}
        />
      )}
      {record && (
        <Practice
          items={practiceItems}
          labels={labels}
          isChild={isChild}
          close={() => setRecord(false)}
        />
      )}
      <div id="print">
        {pages.map((src, i) => (
          <img key={i} src={src} />
        ))}
      </div>
    </>
  )
}
