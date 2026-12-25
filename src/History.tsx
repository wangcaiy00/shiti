import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Calendar,
  Check,
  FileText,
  Filter,
  LoaderCircle,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { api, useAccount } from './Account'
import { ImageLightbox, Popup, more } from './common'
import { archive, imageUrl, loadBank, practice, saveEntries, textPage, type Entry, type Exercise } from './bank'
import {expressionSlot} from './responseSlots.mjs'
import {linkEntries} from './sourceLinks'
import { dateOf, subjects, type Exam } from './model'
import { Lesson } from './Lesson'
import { Transcribe } from './transcribe'
import { recommend } from './revisit'
import { variation } from './variants'
import { diagramVariation, createFigureVariant, figureCatalog, type FigureKind } from './diagramVariants'
import { questionKey } from './questionLayout'

export interface HistoryViewState {
  subject: string
  archived: boolean
  period: Period
  fromDate: string
  toDate: string
  topic: string
  sourceFilter: string
  search: string
  pickLimit: number
  chosen: string[]
  scrollY: number
  filtersOpen: boolean
}

type Period = 'all' | '7d' | '30d' | 'term' | 'custom'
const PERIODS: Array<[Period, string]> = [
  ['all', '全部时间'],
  ['7d', '近 7 天'],
  ['30d', '近 30 天'],
  ['term', '本学期'],
  ['custom', '自定义'],
]

const EXPLICIT_VISUAL_RE =
  /看图|如图|下图|点子图|方格纸|左图|右图|钟面|统计图|展开图|数轴|计数器|量角器|刻度尺|里程表|沿线|画一个|画一画|阴影|涂色/

function visualRow(row: Entry) {
  return !!row.ai?.diagram || EXPLICIT_VISUAL_RE.test(row.prompt)
}
function localDiagram(row: Entry): Exercise | null {
  return diagramVariation(row.prompt, row.ai?.topic, row.subject, visualRow(row))
}
function requiresVisualComponent(row: Entry) {
  return Boolean(localDiagram(row)) || EXPLICIT_VISUAL_RE.test(row.prompt)
}
function generateLocal(row: Entry): Exercise {
  const visual = localDiagram(row)
  if (visual) return visual
  if (requiresVisualComponent(row)) throw new Error('暂无法安全重建这道图题，请手动编写完整的变式题。')
  return variation(row.prompt)
}
function tryLocal(row: Entry): Exercise {
  try {
    return generateLocal(row)
  } catch {
    return { prompt: '', answer: '' }
  }
}

function Mini({ rows, close, build }: { rows: Entry[]; close: () => void; build: (e: Exam) => void }) {
  const session = useAccount()
  const ai = session?.ai?.configured
  const automatic = !!session?.ai?.vision
  const [draft, setDraft] = useState(() => rows.map(tryLocal))
  const [pickedKind, setPickedKind] = useState<Record<number, FigureKind>>({})
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [mode, setMode] = useState(draft.some(item=>item.figure) ? '题图组件变式 · 数据与答案同步生成' : '本地变式')
  const figures = useMemo(
    () =>
      draft.map((item) => {
        if (!item.figure) return ''
        try {
          return textPage(item.prompt, item.figure).url
        } catch {
          return ''
        }
      }),
    [draft],
  )
  const [previewImg, setPreviewImg] = useState<{ src: string; title: string }>()
  useEffect(() => {
    if (automatic) generate()
  }, [])
  function replace(i: number, next: Exercise) {
    setMode('已调整 · 请重新核对答案')
    setDraft((prev) => prev.map((old, k) => (k === i ? next : old)))
  }
  async function generate() {
    if (!rows.every((r) => r.prompt.trim())) {
      setError('有题目缺少文字，请先校对原题。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const next = rows.map((r, i) => (requiresVisualComponent(r) ? tryLocal(r) : draft[i]))
      const textual = rows.map((r, i) => ({ r, i })).filter(({ r }) => !requiresVisualComponent(r))
      if (textual.length) {
        const result = await api<{ items: Exercise[] }>('ai/variations', 'POST', {
          questions: textual.map(({r:{subject,prompt}}) => ({subject,prompt})),
        })
        result.items.forEach((item,k)=>{ const slot=expressionSlot(item.prompt); next[textual[k].i]=slot?.conversion&&!slot.value?{...item,prompt:slot.empty}:item })
      }
      setDraft(next)
      setMode(next.some(x=>x.figure) ? '题图组件变式 · 数据与答案同步生成' : automatic ? '模型变式 · 已二次核验答案' : 'DeepSeek 变式')
      if(next.some(x=>!x.prompt))setError('部分图题尚无匹配的组件，未生成缺少图形的题目。请手工补充完整的题干。')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Popup title={rows[0]?.subject + '变式小卷 · ' + rows.length + ' 题'} close={close} wide>
      <div className="mini-editor">
        <p className="info">
          {busy ? '正在生成变式并核验答案…' : mode + '。请核对题干和答案，可直接修改。'}
          {automatic
            ? '仅发送题干和学科至已配置的模型。'
            : ai
              ? '点击 DeepSeek 改编会发送已选题目的文字与学科。'
              : '未配置 DeepSeek，使用本地规则及绘图组件生成变式。'}
          参考答案默认不打印。
        </p>
        {busy && (
          <div className="checking" role="status">
            <LoaderCircle className="spin" />
            正在出题，请稍候
          </div>
        )}
        {rows.map((r, i) => (
          <section key={r.id}>
            <div className="bar">
              <b>
                {i + 1}. {r.subject} · {r.sourceName}
              </b>
              <button
                className="soft-btn small refresh-variant"
                disabled={busy}
                onClick={() => {
                  try {
                    const chosen = pickedKind[i]
                    const next = chosen
                      ? r.subject === '英语'
                        ? diagramVariation('Look at the picture. 看图写单词。', '', '英语', true) ||
                          generateLocal(r)
                        : createFigureVariant(chosen, r.prompt + ' ' + (r.ai?.topic || ''))
                      : generateLocal(r)
                    replace(i, next)
                    setError('')
                  } catch (e) {
                    setError((e as Error).message)
                  }
                }}
              >
                <RefreshCw />
                换一道
              </button>
            </div>
            {visualRow(r) && <label style={{display:'flex',alignItems:'center',gap:8,margin:'8px 0'}}>
              <span>绘图题型</span>
              <select aria-label={'绘图题型 '+(i+1)} value={pickedKind[i] || ''} disabled={busy} onChange={(e)=>{
                const k=e.target.value as FigureKind | ''
                setPickedKind((prev) => {
                  const nextMap = { ...prev }
                  if (k) nextMap[i] = k
                  else delete nextMap[i]
                  return nextMap
                })
                if(k) {
                  const next = r.subject==='英语' ? diagramVariation('Look at the picture. 看图写单词。', '', '英语', true) : createFigureVariant(k,r.prompt+' '+(r.ai?.topic||''))
                  if(next){replace(i,next);setError('')}
                }
              }}>
                <option value="">自动匹配（可更换）</option>
                {Object.entries(figureCatalog).filter(([k])=>r.subject==='数学'?!['writing','picture','icons'].includes(k):r.subject==='英语'?k==='icons':['icons','writing','picture'].includes(k)).map(([k,v])=><option key={k} value={k}>{v}</option>)}
              </select>
            </label>}
            <details>
              <summary>对照原题</summary>
              <button
                type="button"
                className="img-zoom-btn"
                title="点击放大查看原题图片"
                onClick={() => setPreviewImg({ src: imageUrl(r), title: `${r.subject} · ${r.sourceName}` })}
              >
                <img src={imageUrl(r)} alt="原题" />
              </button>
              <p>{r.prompt}</p>
            </details>
            <textarea
              aria-label={'变式题 ' + (i + 1)}
              value={draft[i].prompt}
              maxLength={700}
              disabled={busy}
              placeholder="本地规则未能改编此题。请先校对题目或在这里手动编写变式。"
              onChange={(e) => replace(i, { ...draft[i], prompt: e.target.value })}
            />
            {figures[i] && <img src={figures[i]} alt="新生成的题干与题图" style={{width:'100%',height:'auto',background:'#fff',border:'1px solid #ddd',borderRadius:8}} />}
            <textarea
              className="variant-answer"
              rows={2}
              aria-label={'参考答案 ' + (i + 1)}
              value={draft[i].answer}
              maxLength={300}
              disabled={busy}
              placeholder="参考答案（可选，未知答案请核对后补充）"
              onChange={(e) => replace(i, { ...draft[i], answer: e.target.value })}
            />
          </section>
        ))}
        {error && (
          <p role="alert" className="auth-error">
            {error}
          </p>
        )}
        <div className="actions end">
          {ai && (
            <button className="secondary" disabled={busy} onClick={generate}>
              {busy ? <LoaderCircle className="spin" /> : <Sparkles />}
              {automatic ? (error ? '重试生成' : '重新生成') : 'DeepSeek 改编'}
            </button>
          )}
          <button
            className="primary"
            disabled={busy || draft.some((x) => !x.prompt.trim())}
            onClick={async () => {
              try {
                build(await practice(rows, draft))
              } catch (e) {
                setError((e as Error).message)
              }
            }}
          >
            保存并排版
          </button>
        </div>
      </div>
      {previewImg && (
        <ImageLightbox
          src={previewImg.src}
          title={previewImg.title}
          close={() => setPreviewImg(undefined)}
        />
      )}
    </Popup>
  )
}

function inPeriod(ts: number, period: Period, fromDate: string, toDate: string) {
  if (period === 'all') return true
  const now = Date.now()
  if (period === '7d') return now - ts <= 7 * 86400_000
  if (period === '30d') return now - ts <= 30 * 86400_000
  if (period === 'term') return now - ts <= 130 * 86400_000
  const from = fromDate ? new Date(fromDate + 'T00:00:00').getTime() : 0
  const to = toDate ? new Date(toDate + 'T23:59:59').getTime() : Infinity
  return ts >= from && ts <= to
}

export function History({
  exams,
  isChild = false,
  initialSubject,
  initialSubjectSeq = 0,
  savedState,
  onStateChange,
  open,
  upload,
  fail,
  build,
}: {
  exams: Exam[]
  isChild?: boolean
  initialSubject?: string
  initialSubjectSeq?: number
  savedState?: HistoryViewState
  onStateChange?: (state: HistoryViewState) => void
  open: (s: string, page?: number, questionId?: string) => void
  upload: () => void
  fail: (s: string) => void
  build: (e: Exam) => void
}) {
  const session = useAccount()
  const [rawRows, setRows] = useState<Entry[]>([]),
    [chosen, setChosen] = useState<string[]>(() => savedState?.chosen || [])
  const rows = useMemo(() => linkEntries(rawRows, exams), [rawRows, exams])
  const positions = useRef(new Map<string, number>())
  const restoredScroll = useRef(false)
  const appliedNavSeq = useRef(initialSubjectSeq)
  const [subject, setSubject] = useState(() =>
    savedState?.subject
      ? savedState.subject
      : initialSubject && subjects.includes(initialSubject)
        ? initialSubject
        : subjects[0],
  )
  const autoPicked = useRef(Boolean(savedState || initialSubject))
  const [archived, setArchived] = useState(() => savedState?.archived ?? false)
  const [period, setPeriod] = useState<Period>(() => savedState?.period ?? 'all')
  const [fromDate, setFromDate] = useState(() => savedState?.fromDate ?? ''),
    [toDate, setToDate] = useState(() => savedState?.toDate ?? '')
  const [topic, setTopic] = useState(() => savedState?.topic ?? ''),
    [sourceFilter, setSourceFilter] = useState(() => savedState?.sourceFilter ?? ''),
    [search, setSearch] = useState(() => savedState?.search ?? '')
  const [pickLimit, setPickLimit] = useState(() => savedState?.pickLimit ?? 10)
  const [filtersOpen, setFiltersOpen] = useState(() => savedState?.filtersOpen ?? false)
  const [busy, report] = useState('正在打开错题本…'),
    [error, setError] = useState('')
  const [editing, edit] = useState<Entry>(),
    [quiz, setQuiz] = useState<Entry[]>()
  const [lesson, teach] = useState<Entry>()
  const [deleting, remove] = useState<Entry>()
  const [openPics, setOpenPics] = useState<Record<string, boolean>>({})
  const [openEvidence, setOpenEvidence] = useState<Record<string, boolean>>({})
  const [previewEntry, setPreviewEntry] = useState<{
    entry: (typeof rows)[number]
    hasSource: boolean
  }>()

  useEffect(() => {
    if (!initialSubjectSeq || initialSubjectSeq === appliedNavSeq.current) return
    appliedNavSeq.current = initialSubjectSeq
    if (initialSubject && subjects.includes(initialSubject)) {
      setSubject(initialSubject)
      setArchived(false)
      setTopic('')
      setSourceFilter('')
      setSearch('')
      setChosen([])
      restoredScroll.current = true
      window.scrollTo(0, 0)
    }
  }, [initialSubject, initialSubjectSeq])

  function emitState(scrollY = window.scrollY) {
    onStateChange?.({
      subject,
      archived,
      period,
      fromDate,
      toDate,
      topic,
      sourceFilter,
      search,
      pickLimit,
      chosen,
      scrollY,
      filtersOpen,
    })
  }

  useEffect(() => {
    if (!onStateChange) return
    const save = () => emitState(window.scrollY)
    save()
    window.addEventListener('scroll', save, { passive: true })
    return () => window.removeEventListener('scroll', save)
  }, [subject, archived, period, fromDate, toDate, topic, sourceFilter, search, pickLimit, chosen, filtersOpen])

  useEffect(() => {
    if (busy || restoredScroll.current) return
    restoredScroll.current = true
    const y = savedState?.scrollY || 0
    if (y > 0) requestAnimationFrame(() => window.scrollTo(0, y))
  }, [busy, rawRows.length])

  async function reload() {
    const loaded = await loadBank()
    setRows(loaded)
    if (!autoPicked.current && loaded.length) {
      autoPicked.current = true
      const hasCurrent = loaded.some((r) => !r.archived && r.subject === subject)
      if (!hasCurrent) {
        const firstNonEmpty = subjects.find((s) => loaded.some((r) => !r.archived && r.subject === s))
        if (firstNonEmpty) setSubject(firstNonEmpty)
        else {
          const anyLegacy = loaded.find((r) => !r.archived) || loaded[0]
          if (anyLegacy) setSubject(subjects.includes(anyLegacy.subject) ? anyLegacy.subject : '其他')
        }
      }
    }
  }
  async function run(action: () => Promise<void>, status = '正在保存…') {
    report(status)
    setError('')
    try {
      await action()
    } catch (e) {
      setError((e as Error).message || '连接失败，请刷新重试。')
    } finally {
      report('')
    }
  }
  useEffect(() => {
    run(reload, '正在打开错题本…')
  }, [])

  const hasLegacySubject = useMemo(
    () => rows.some((r) => !subjects.includes(r.subject)),
    [rows],
  )
  const subjectTabs = hasLegacySubject ? [...subjects, '其他'] : subjects
  const matchesSubject = (r: Entry, s: string) =>
    s === '其他' ? !subjects.includes(r.subject) : r.subject === s

  const ids = new Set(rows.map((r) => r.id))
  const legacy = exams
    .filter((e) => e.settings && !e.kind && !e.scan)
    .flatMap((exam) =>
      exam.questions.filter((q) => q.selected && !ids.has(q.id)).map((q) => ({ exam, q })),
    )

  const subjectRows = rows.filter((r) => matchesSubject(r, subject))
  const statusRows = subjectRows.filter((r) => !!r.archived === archived)
  const periodRows = statusRows.filter((r) => inPeriod(r.created, period, fromDate, toDate))

  const topics = useMemo(() => {
    const counts = new Map<string, number>()
    for (const r of subjectRows) {
      if (r.ai?.topic) counts.set(r.ai.topic, (counts.get(r.ai.topic) || 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
  }, [subjectRows])

  const sources = useMemo(() => {
    const names=new Map<string,string>()
    for(const r of subjectRows) names.set(r.sourceId,r.sourceName)
    return [...names]
  },[subjectRows])

  const list = periodRows.filter(
    (r) =>
      (!topic || r.ai?.topic === topic) &&
      (!sourceFilter || r.sourceId === sourceFilter) &&
      [r.sourceName, r.prompt, r.ai?.topic, r.ai?.reason]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  )

  const plan = recommend(list, pickLimit)
  const selection = chosen.map((k) => list.find((r) => r.id === k)).filter((r): r is Entry => !!r)

  function switchSubject(next: string) {
    setSubject(next)
    setChosen([])
    setTopic('')
    setSourceFilter('')
  }
  function toggle(row: Entry) {
    setChosen((prev) => (prev.includes(row.id) ? prev.filter((x) => x !== row.id) : [...prev, row.id]))
  }
  function mark(ids: string[]) {
    if (ids.length > 80) return fail('每次最多归档或恢复 80 道题。')
    run(async () => {
      await archive(ids, !archived)
      setChosen([])
      await reload()
    })
  }
  function composeTitle(items: Entry[]) {
    const parts = [subject]
    if (topic) parts.push(topic)
    else if (period === '7d') parts.push('近7天')
    else if (period === '30d') parts.push('近30天')
    else if (period === 'term') parts.push('本学期')
    return parts.join('·') + '错题卷 · ' + items.length + ' 题'
  }
  function variations() {
    if (selection.length > 5) return fail('变式小卷一次最多 5 道题，请减少选择。')
    const input = selection.length
      ? selection
      : recommend(
          list.filter((r) => r.prompt),
          3,
        )
    if (!input.length) {
      if (isChild) return fail('当前错题还没有识别文字，请由家长校对后再生成变式小卷。')
      fail('请先用「识别文字」补充题干。')
      if (list[0]) edit(list[0])
      return
    }
    if (input.some((r) => !r.prompt.trim())) {
      if (isChild) return fail('所选题目中有未识别文字的图片题，请由家长校对后再生成变式小卷。')
      fail('请先为所选的图片题识别文字。')
      edit(input.find((r) => !r.prompt.trim()))
      return
    }
    setQuiz(input)
  }

  const pendingInSubject = subjectRows.filter((r) => !r.archived).length
  const archivedInSubject = subjectRows.filter((r) => !!r.archived).length

  const activeFilterCount = (period !== 'all' ? 1 : 0) + (topic ? 1 : 0) + (sourceFilter ? 1 : 0)
  const activeSourceName = sources.find(([id]) => id === sourceFilter)?.[1]

  return (
    <div className="history">
      <div className="compact-top">
        <div className="compact-left">
          <h1>错题本</h1>
          <div className="seg-tabs" role="tablist" aria-label="按学科切换错题本">
            {subjectTabs.map((s) => {
              const pendingCnt = rows.filter((r) => !r.archived && matchesSubject(r, s)).length
              return (
                <button
                  key={s}
                  role="tab"
                  aria-selected={subject === s}
                  className={'seg-tab c-' + s + (subject === s ? ' active' : '')}
                  onClick={() => switchSubject(s)}
                >
                  <span>{s}</span>
                  <b>{pendingCnt}</b>
                </button>
              )
            })}
          </div>
        </div>
        <div className="compact-actions">
          {!isChild && (
            <button
              className={!archived && list.length ? 'text upload-ghost' : 'primary small'}
              onClick={upload}
            >
              <Plus />
              上传试卷
            </button>
          )}
          {!busy && !archived && !!list.length && (
            <>
              <button className="soft-btn small" onClick={variations}>
                <Shuffle />
                {selection.length ? '变式小卷' : '快速变式小卷'}
              </button>
              <div className="split-cta">
                <select
                  aria-label="自动挑题数量"
                  title="自动组卷挑题上限"
                  value={pickLimit}
                  onChange={(e) => setPickLimit(Number(e.target.value))}
                >
                  {[5, 10, 15, 20].map((n) => (
                    <option key={n} value={n}>
                      {n} 题
                    </option>
                  ))}
                </select>
                <button
                  className="primary small"
                  disabled={!plan.length}
                  onClick={() =>
                    run(
                      async () => build(await practice(plan, undefined, composeTitle(plan))),
                      '正在生成' + subject + '练习卷…',
                    )
                  }
                >
                  <Sparkles />
                  自动组卷 · {plan.length} 题
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="compact-filter-bar">
        <div className="compact-filter-left">
          {list.length > 0 && (
            <div className="selection">
              <label>
                <input
                  type="checkbox"
                  checked={selection.length === list.length}
                  onChange={(e) => setChosen(e.target.checked ? list.map((r) => r.id) : [])}
                />
                全选
              </label>
            </div>
          )}
          <div className="tabs compact-status">
            {[
              ['待复习', pendingInSubject],
              ['已掌握', archivedInSubject],
            ].map(([label, cnt], i) => (
              <button
                key={String(label)}
                className={archived === !!i ? 'chosen' : ''}
                onClick={() => {
                  setChosen([])
                  const key=JSON.stringify([subject,period,fromDate,toDate,topic,sourceFilter,search])
                  positions.current.set(key+archived,window.scrollY)
                  setArchived(!!i)
                  requestAnimationFrame(()=>window.scrollTo(0,positions.current.get(key+!!i)||0))
                }}
              >
                {label} {cnt}
              </button>
            ))}
          </div>
          <span className="filtered-count" role="status">筛出 {list.length} / 共 {statusRows.length} 题</span>
          {selection.length > 0 && <span className="picked-hint">已选 {selection.length} 题</span>}
          <button
            type="button"
            className={'mobile-filter-toggle' + (filtersOpen || activeFilterCount ? ' active' : '')}
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((v) => !v)}
          >
            <Filter size={14} />
            筛选{activeFilterCount ? ` (${activeFilterCount})` : ''}
          </button>
        </div>

        <div className={'compact-filter-right' + (filtersOpen ? ' is-open' : '')}>
          <label className="compact-inline-select" title="按时间筛选">
            <Calendar className="period-icon" />
            <select
              aria-label="时间范围"
              value={period}
              onChange={(e) => {
                setPeriod(e.target.value as Period)
                setChosen([])
              }}
            >
              {PERIODS.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {(topics.length > 0 || topic) && (
            <select
              className="compact-select"
              aria-label="知识点"
              value={topic}
              onChange={(e) => {
                setTopic(e.target.value)
                setChosen([])
              }}
            >
              <option value="">全部知识点</option>
              {topics.map(([t, c]) => (
                <option key={t} value={t}>
                  {t}（{c}）
                </option>
              ))}
            </select>
          )}
          {sources.length > 0 && (
            <select
              className="compact-select source-select"
              aria-label="来源试卷"
              value={sourceFilter}
              onChange={(e) => {
                setSourceFilter(e.target.value)
                setChosen([])
              }}
            >
              <option value="">全部来源</option>
              {sources.map(([id,s]) => (
                <option key={id} value={id}>
                  {s}
                </option>
              ))}
            </select>
          )}
          <label className="search compact-search">
            <Search size={15} />
            <input
              value={search}
              type="search"
              placeholder={`搜${subject}题干或来源`}
              onChange={(e) => {
                setChosen([])
                setSearch(e.target.value)
              }}
            />
          </label>
          {(period !== 'all' || topic || sourceFilter || search) && (
            <button
              className="text reset-btn"
              onClick={() => {
                setPeriod('all')
                setFromDate('')
                setToDate('')
                setTopic('')
                setSourceFilter('')
                setSearch('')
                setChosen([])
              }}
            >
              重置
            </button>
          )}
        </div>
      </div>

      {!filtersOpen && (activeFilterCount > 0 || search) && (
        <div className="active-filter-chips">
          {period !== 'all' && (
            <button
              type="button"
              className="filter-chip"
              onClick={() => {
                setPeriod('all')
                setFromDate('')
                setToDate('')
                setChosen([])
              }}
            >
              {PERIODS.find(([k]) => k === period)?.[1]}
              <X size={12} />
            </button>
          )}
          {topic && (
            <button
              type="button"
              className="filter-chip"
              onClick={() => {
                setTopic('')
                setChosen([])
              }}
            >
              知识点：{topic}
              <X size={12} />
            </button>
          )}
          {sourceFilter && (
            <button
              type="button"
              className="filter-chip"
              onClick={() => {
                setSourceFilter('')
                setChosen([])
              }}
            >
              来源：{activeSourceName || sourceFilter}
              <X size={12} />
            </button>
          )}
          {search && (
            <button
              type="button"
              className="filter-chip"
              onClick={() => {
                setSearch('')
                setChosen([])
              }}
            >
              搜：{search}
              <X size={12} />
            </button>
          )}
        </div>
      )}

      {period === 'custom' && (
        <div className="custom-dates">
          <label>
            开始
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value)
                setChosen([])
              }}
            />
          </label>
          <span>至</span>
          <label>
            结束
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value)
                setChosen([])
              }}
            />
          </label>
        </div>
      )}

      {!isChild && !busy && !error && legacy.length > 0 && (
        <div className="bar panel legacy">
          <span>本机还有 {legacy.length} 道历史题可收录。仅上传题图与文字。</span>
          <button
            className="text"
            onClick={() =>
              run(async () => {
                await saveEntries(legacy, report)
                await reload()
              })
            }
          >
            导入历史错题
          </button>
        </div>
      )}

      {error && (
        <p className="warning" role="alert">
          {error} <button onClick={() => run(reload)}>重新加载</button>
        </p>
      )}

      {busy ? (
        <div className="panel empty">
          <LoaderCircle className="spin" />
          {busy}
        </div>
      ) : list.length ? (
        <>
          <div className="notebook">
            {(() => {
              const seenKeys = new Set<string>()
              return list.map((r) => {
                const key = questionKey(r.prompt)
                const isDup = Boolean(key && seenKeys.has(key))
                if (key) seenKeys.add(key)
                const checked = chosen.includes(r.id),
                  source = exams.find((e) => e.id === r.sourceId)
                const defaultPicOpen = !r.prompt || !!r.ai?.diagram
                const picOpen = openPics[r.id] ?? defaultPicOpen
                const togglePic = () =>
                  setOpenPics((prev) => ({ ...prev, [r.id]: !(prev[r.id] ?? defaultPicOpen) }))
                const evOpen = Boolean(openEvidence[r.id])
                const toggleEv = () =>
                  setOpenEvidence((prev) => ({ ...prev, [r.id]: !prev[r.id] }))
                return (
                <article className={'note panel' + (checked ? ' selected' : '')} key={r.id}>
                  <div className="bar note-head">
                    <span className={'mini-subject c-' + r.subject}>{r.subject}</span>
                    {isDup && (
                      <span className="dup-badge" title="与前面已收录的题目重复，组卷时会自动去重">
                        重复题
                      </span>
                    )}
                    <span className="note-source" title={r.sourceName + ' · 第 ' + r.pageNo + ' 页'}>
                      {r.ai?.parts?.length && r.ai.sourceNumber ? r.ai.sourceNumber + ' · ' : ''}
                      {r.sourceName} · 第 {r.pageNo} 页
                    </span>
                    {source && (
                      <button
                        className="text open-source"
                        onClick={() => {
                          emitState(window.scrollY)
                          open(r.sourceId, r.pageNo - 1, r.linkedQuestionId || r.id)
                        }}
                        title="打开本机原卷"
                      >
                        <FileText />
                        看原卷
                      </button>
                    )}
                    <button
                      className={'toggle ' + (checked ? 'on' : '')}
                      aria-label="选择题目"
                      aria-pressed={checked}
                      title={checked ? '取消选择' : '选择题目用于组卷或批量操作'}
                      onClick={() => toggle(r)}
                    >
                      <Check />
                    </button>
                  </div>
                  {r.prompt && (
                    <p
                      className={'note-prompt' + (picOpen ? ' is-open' : '')}
                      title={picOpen ? '点击收起原题图片' : '点击展开原题图片'}
                      onClick={() => {
                        if (window.getSelection()?.toString()) return
                        togglePic()
                      }}
                    >
                      {r.prompt}
                    </p>
                  )}
                  <details className="source-picture" open={picOpen}>
                    <summary
                      onClick={(e) => {
                        e.preventDefault()
                        togglePic()
                      }}
                    >
                      原题图片
                    </summary>
                    <button
                      type="button"
                      className="note-crop"
                      title="点击查看大图"
                      aria-label="点击查看原题大图"
                      onClick={() => setPreviewEntry({ entry: r, hasSource: !!source })}
                    >
                      <img loading="lazy" alt="已收录的原题" src={imageUrl(r)} />
                    </button>
                  </details>
                  {(r.ai || !!r.events?.length) && (
                    <div
                      className={'evidence is-clickable' + (evOpen ? ' is-open' : '')}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a, button')) return
                        if (window.getSelection()?.toString()) return
                        toggleEv()
                      }}
                    >
                      {r.ai && (
                        <div className="evidence-brief">
                          <b>{r.ai.topic}</b> · {r.ai.basis}
                          {(r.ai.student || (r.ai.verified && r.ai.solution)) && (
                            <span className="evidence-answers">
                              {r.ai.student ? ` · 错答 ${r.ai.student}` : ''}
                              {r.ai.verified && r.ai.solution ? ` · 正答 ${r.ai.solution}` : ''}
                            </span>
                          )}
                        </div>
                      )}
                      <details open={evOpen}>
                        <summary
                          onClick={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            toggleEv()
                          }}
                        >
                          解析与记录 · 错 {r.stats?.errors || 0} 次 · 练对 {r.stats?.wins || 0} 次
                        </summary>
                        {r.ai && (
                          <>
                            <div>错因分析　{r.ai.reason}</div>
                            <div>首次识别　{r.ai.prompt}</div>
                            <div>当时作答　{r.ai.student || '未读出'}</div>
                            <div>
                              {r.ai.verified
                                ? '参考答案　' + r.ai.solution + '　' + r.ai.detail
                                : '当前题干暂无已核验答案'}
                            </div>
                            <a href={'/api/scans/' + r.scan} target="_blank" rel="noreferrer">
                              查看原卷图像
                            </a>
                            {r.original && (
                              <>
                                　
                                <a href={'/api/originals/' + r.original} download>
                                  下载原文件
                                </a>
                              </>
                            )}
                          </>
                        )}
                        <hr />
                        {r.events?.map((ev, i) => (
                          <div key={i}>
                            <time>{new Date(ev.time).toLocaleString('zh-CN', { hour12: false })}</time>　
                            {ev.action} {ev.note}
                          </div>
                        ))}
                      </details>
                    </div>
                  )}
                  <div className="bar entry-actions">
                    <span className="entry-date">{dateOf(r.archived || r.created)}</span>
                    {session?.provider === 'node' && (
                      <button
                        className="pill"
                        title="复杂题会使用已配置的视觉模型"
                        onClick={() => teach(r)}
                      >
                        <Sparkles />
                        分步讲解
                      </button>
                    )}
                    {!isChild && (
                      <>
                        <button className="pill" onClick={() => edit(r)}>
                          <PenLine />
                          {r.prompt ? '校对' : '识别文字'}
                        </button>
                        <button className="pill" onClick={() => mark([r.id])}>
                          {archived ? <ArchiveRestore /> : <Archive />}
                          {archived ? '恢复复习' : '掌握归档'}
                        </button>
                        <button
                          className="icon"
                          aria-label="删除错题"
                          title="删除错题"
                          onClick={() => remove(r)}
                        >
                          <Trash2 />
                        </button>
                      </>
                    )}
                  </div>
                </article>
                )
              })
            })()}
          </div>

          {selection.length > 0 && (
            <div className="bar panel basket">
              <span>
                已选 <b>{selection.length}</b> 道{subject}错题
              </span>
              <button className="text" onClick={() => setChosen([])}>
                清空选择
              </button>
              {!isChild && (
                <button className="text" onClick={() => mark(chosen)}>
                  {archived ? '批量恢复' : '批量归档'}
                </button>
              )}
              {!archived && (
                <button className="secondary" onClick={variations}>
                  <Shuffle />
                  变式小卷
                </button>
              )}
              <button
                className="primary"
                onClick={() =>
                  run(async () => {
                    if (selection.length > 20) throw new Error('每份练习卷最多 20 道错题。')
                    build(await practice(selection, undefined, composeTitle(selection)))
                  }, '正在生成' + subject + '练习卷…')
                }
              >
                生成{subject}试卷 {more}
              </button>
            </div>
          )}
        </>
      ) : (
        !error && (
          <div className="panel empty">
            <BookOpen />
            <h2>
              {archived
                ? `暂无已掌握的${subject}错题`
                : search || topic || sourceFilter || period !== 'all'
                  ? '没有符合当前筛选条件的错题'
                  : `暂无待复习的${subject}错题`}
            </h2>
            <p>
              {archived
                ? '掌握归档后的题目可以在此恢复继续练习。'
                : search || topic || sourceFilter || period !== 'all'
                  ? '可放宽时间段或清空关键词筛选。'
                  : session?.ai?.vision
                    ? `上传${subject}试卷后，判错题目会自动收录到这里，方便按阶段和知识点组卷。`
                    : `上传${subject}试卷并在核对错题页点击「存入错题本」即可收录到这里。`}
            </p>
            {!archived && !isChild && (
              <div className="actions">
                <button className="primary" onClick={upload}>
                  <Plus />
                  上传试卷
                </button>
                <button
                  className="secondary"
                  onClick={() => open(subject === '英语' ? 'english' : subject === '语文' ? 'chinese' : 'math')}
                >
                  体验示例
                </button>
              </div>
            )}
          </div>
        )
      )}
      {previewEntry && (
        <ImageLightbox
          src={imageUrl(previewEntry.entry)}
          title={`${previewEntry.entry.sourceName} · 第 ${previewEntry.entry.pageNo} 页`}
          action={
            previewEntry.hasSource
              ? {
                  label: '看原卷',
                  onClick: () => {
                    const target = previewEntry.entry
                    setPreviewEntry(undefined)
                    emitState(window.scrollY)
                    open(target.sourceId, target.pageNo - 1, target.linkedQuestionId || target.id)
                  },
                }
              : undefined
          }
          close={() => setPreviewEntry(undefined)}
        />
      )}
      {lesson && (
        <Lesson prompt={lesson.prompt} entryUrl={imageUrl(lesson)} close={() => teach(undefined)} />
      )}
      {editing && (
        <Transcribe
          entry={editing}
          close={() => edit(undefined)}
          save={async (prompt) => {
            await api('mistakes/' + editing.id, 'PATCH', { prompt })
            await reload()
          }}
        />
      )}
      {quiz && <Mini rows={quiz} close={() => setQuiz(undefined)} build={build} />}
      {deleting && (
        <Popup title="删除错题" close={() => remove(undefined)}>
          <p>确定从账号错题本永久删除这道题吗？本机原卷和已生成的试卷会保留。已学会的题可以选择归档。</p>
          <div className="actions end">
            <button onClick={() => remove(undefined)}>取消</button>
            <button
              className="primary red"
              onClick={() => {
                remove(undefined)
                run(async () => {
                  await api('mistakes/' + deleting.id, 'DELETE')
                  setChosen([])
                  await reload()
                })
              }}
            >
              确认删除
            </button>
          </div>
        </Popup>
      )}
    </div>
  )
}
