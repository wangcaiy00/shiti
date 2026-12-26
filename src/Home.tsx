import { useAccount } from './Account'
import { preloadPaperImages, typesetPage } from './paperLayout'
import {pageAspect} from './blankImage'
import { useState, useEffect, type DragEvent } from 'react'
import {
  BookOpen,
  ClipboardCheck,
  FileScan,
  Check,
  ChevronRight,
  CloudUpload,
  Ellipsis,
  FileText,
  FolderOpen,
  Layers,
  Merge,
  PenLine,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  ScanLine,
  PenTool,
  RotateCcw,
  Download,
} from 'lucide-react'
import {
  archiveCategory,
  count,
  dateOf,
  normalizeSubject,
  samples,
  subjects,
  type ArchiveCategory,
  type Exam,
  type Item,
} from './model'
import { Crop, ImageLightbox, more } from './common'

type Card = {
  id: string
  name: string
  subject: string
  total: number
  pagesCount: number
  category: ArchiveCategory
  doc?: Exam
  sample?: boolean
}

export interface ArchiveViewState {
  category: ArchiveCategory
  examples: boolean
  subject: string
  search: string
  scrollY: number
}

interface Props {
  exams: Exam[]
  isChild?: boolean
  upload: () => void
  homework?: () => void
  handwriting?: () => void
  blank: (e?: Exam) => void
  open: (id: string, preview?: boolean) => void
  files: (files: File[]) => void
  library: (cat?: ArchiveCategory) => void
  notebook: () => void
  remove: (e: Exam) => void
  rename: (e: Exam) => void
  merge?: (ids: string[]) => void
  all: boolean
  initialCategory?: ArchiveCategory
  savedArchive?: ArchiveViewState
  onArchiveChange?: (state: ArchiveViewState) => void
}

function cardState(c: Card, isChild = false) {
  if (c.sample || !c.doc) return { status: '示例', tone: 'sample', action: '打开示例' }
  if (c.category === 'blank') {
    const done = c.doc.pages.filter((p) => p.reprint?.schema === 1).length
    return {
      status: done === c.pagesCount ? '空白卷' : `还原中 ${done}/${c.pagesCount}`,
      tone: 'blank',
      action: '打开空白卷',
    }
  }
  if (c.category === 'generated') {
    return {
      status: c.doc.kind === 'variant' ? '变式卷' : '错题卷',
      tone: 'ready',
      action: '查看练习卷',
    }
  }
  if (isChild) {
    if (c.doc.gradingMode === 'homework' || c.doc.scan?.mode === 'homework') {
      const wrong = c.doc.questions.filter((q) => q.ai?.verdict === 'wrong').length
      const right = c.doc.questions.filter((q) => q.ai?.verdict === 'right').length
      return {
        status: right + wrong > 0 ? `作业 · 对${right}错${wrong}` : '检查作业',
        tone: wrong > 0 ? 'todo' : 'ready',
        action: '查看批改',
      }
    }
    return {
      status: c.total ? `${c.total} 道错题` : '已批改',
      tone: 'ready',
      action: '查看原卷',
    }
  }
  const pending=c.doc.questions.filter(q=>q.ai?.verdict==='review').length
  const saved=c.doc.questions.filter(q=>q.ai?.saved||q.sourceId).length
  if(Object.keys(c.doc.scan?.failures||{}).length)return {status:'有未完成页',tone:'todo',action:'重试识别'}
  if(pending)return {status:(saved?saved+' 题已入库 · ':'')+pending+' 题待复核',tone:'todo',action:'继续核对'}
  if(saved)return {status:saved+' 题已入库',tone:'ready',action:'核对错题'}
  if(c.doc.scan && c.doc.questions.length && c.doc.questions.every(q=>q.ai?.verdict==='right'))return {status:'已核对 · 全对',tone:'ready',action:'查看结果'}
  if (c.doc.savedToBook) return { status: '已入库', tone: 'ready', action: '核对错题' }
  if (c.doc.settings && c.total) return { status: '已整理', tone: 'ready', action: '核对错题' }
  return { status: '待核对', tone: 'todo', action: c.sample ? '继续核对示例' : '核对错题' }
}

function Dropzone({ open, upload, files }: Pick<Props, 'open' | 'upload' | 'files'>) {
  const vision = useAccount()?.ai?.vision
  const [drag, setDrag] = useState(false)
  function drop(e: DragEvent) {
    e.preventDefault()
    setDrag(false)
    files([...e.dataTransfer.files])
  }
  return (
    <div className="upload-wrap">
      <div
        className={'dropzone' + (drag ? ' dragging' : '')}
        onClick={upload}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false)
        }}
        onDrop={drop}
      >
        <img src="/plane.svg" alt="" className="plane" draggable="false" />
        <img src="/books.svg" alt="" className="books" draggable="false" />
        <img src="/folder.svg" alt="" className="folder" draggable="false" />
        <h2>
          {drag
            ? '松开即可上传试卷'
            : vision
              ? '拍照或上传试卷 / PDF（支持多页连传）'
              : '拍照或选择批改过的试卷图片 / PDF'}
        </h2>
        <p>
          {vision
            ? '视觉模型自动识别语数外三科、智能合并同套续页、排好页序并收录错题'
            : '自动识别红叉 · 一次可传多页组成一套试卷'}{' '}
          · JPG、PNG、PDF ≤ 20 MB
        </p>
        <div className="actions">
          <button
            className="primary upload-main"
            onClick={(e) => {
              e.stopPropagation()
              upload()
            }}
          >
            <CloudUpload />
            上传试卷
          </button>
        </div>
        <ol className="flow" aria-label="整理流程">
          <li>
            <b>1</b>上传原卷（多页连传）
          </li>
          <li>
            <b>2</b>核对并存入错题本
          </li>
          <li>
            <b>3</b>错题本按学科挑题组卷
          </li>
        </ol>
        <button
          className="text demo-link"
          onClick={(e) => {
            e.stopPropagation()
            open('math')
          }}
        >
          没有试卷？
          <b>体验示例</b>
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  )
}

function Shortcuts({
  homework,
  blank,
  handwriting,
  notebook,
}: Pick<Props, 'homework' | 'blank' | 'handwriting' | 'notebook'>) {
  const tasks = [
    ...(homework
      ? [
          {
            key: 'homework',
            icon: ClipboardCheck,
            title: '批改作业',
            desc: '未批改作业 AI 逐题判错出解析',
            run: homework,
          },
        ]
      : []),
    {
      key: 'book',
      icon: Sparkles,
      title: '错题本组卷',
      desc: '按学科与知识点挑题出练习卷',
      run: notebook,
    },
    {
      key: 'blank',
      icon: FileScan,
      title: '还原空白卷',
      desc: '清除作答笔迹，导出干净空白卷',
      run: () => blank(),
    },
    ...(handwriting
      ? [
          {
            key: 'hand',
            icon: PenTool,
            title: '手写错题',
            desc: '拍单道手写题，识别并收录错题',
            run: handwriting,
          },
        ]
      : []),
  ]
  return (
    <section className="shortcuts" aria-label="常用功能">
      <h2>常用功能</h2>
      {tasks.map(({ key, icon: Icon, title, desc, run }) => (
        <button key={key} className={'task-card task-' + key} title={desc} onClick={run}>
          <span className="task-icon">
            <Icon />
          </span>
          <span className="task-copy">
            <b>{title}</b>
            <small>{desc}</small>
          </span>
          <ChevronRight className="task-go" />
        </button>
      ))}
    </section>
  )
}

const ARCHIVE_TABS: Array<[ArchiveCategory, string]> = [
  ['original', '原始试卷'],
  ['generated', '错题组卷'],
  ['blank', '空白试卷'],
]
const CHILD_ARCHIVE_TABS: Array<[ArchiveCategory, string]> = [
  ['original', '原始试卷'],
  ['generated', '错题组卷'],
]

function cardSubject(raw: string) {
  const s = (raw || '').trim()
  if (!s) return '其他'
  if (s.includes('数') || /math/i.test(s)) return '数学'
  if (s.includes('英') || /english/i.test(s)) return '英语'
  if (s.includes('语') || /chinese/i.test(s)) return '语文'
  return s
}

export function Home({
  homework,
  blank,
  handwriting,
  exams,
  isChild = false,
  open,
  all,
  upload,
  files,
  library,
  notebook,
  rename,
  remove,
  merge,
  initialCategory = 'original',
  savedArchive,
  onArchiveChange,
}: Props) {
  const session = useAccount()
  const [menu, setMenu] = useState('')
  const [examples, showExamples] = useState(() => (!isChild && all && savedArchive ? savedArchive.examples : false))
  const [category, setCategory] = useState<ArchiveCategory>(() => {
    const picked = all && savedArchive ? savedArchive.category : initialCategory
    return isChild && picked === 'blank' ? 'original' : picked
  })
  const [subject, setSubject] = useState(() => (all && savedArchive ? savedArchive.subject : '全部')),
    [search, setSearch] = useState(() => (all && savedArchive ? savedArchive.search : ''))
  const [merging, setMerging] = useState(false)
  const [mergeIds, setMergeIds] = useState<string[]>([])

  useEffect(() => {
    if (!all) return
    if (savedArchive?.scrollY) {
      requestAnimationFrame(() => window.scrollTo(0, savedArchive.scrollY))
    }
  }, [all])

  useEffect(() => {
    if (!all || !onArchiveChange) return
    const sync = () =>
      onArchiveChange({
        category,
        examples,
        subject,
        search,
        scrollY: window.scrollY,
      })
    sync()
    window.addEventListener('scroll', sync, { passive: true })
    return () => window.removeEventListener('scroll', sync)
  }, [all, category, examples, subject, search, onArchiveChange])

  useEffect(() => {
    if (!all) {
      setCategory(initialCategory)
      setMerging(false)
      setMergeIds([])
    }
  }, [all, initialCategory])

  useEffect(() => {
    function close() {
      setMenu('')
    }
    document.addEventListener('click', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('click', close)
      document.removeEventListener('keydown', close)
    }
  }, [])

  const cards: Card[] = [
    ...exams.map((doc) => ({
      id: doc.id,
      subject: doc.subject,
      name: archiveCategory(doc)==='generated' ? doc.settings?.title.trim()||doc.name : doc.name,
      total: count(doc),
      pagesCount: doc.pages.length,
      category: archiveCategory(doc),
      doc,
      sample: doc.sample,
    })),
    ...samples
      .filter((s) => !exams.some((e) => e.id === s.id))
      .map((s) => ({
        ...s,
        pagesCount: 1,
        category: 'original' as ArchiveCategory,
        sample: true,
      })),
  ]

  const personal = cards.filter((c) => !c.sample && (!isChild || c.category !== 'blank'))
  const childGenerated = personal.filter((c) => c.category === 'generated')
  const catCounts: Record<ArchiveCategory, number> = {
    original: personal.filter((c) => c.category === 'original').length,
    generated: childGenerated.length,
    blank: cards.filter((c) => !c.sample && c.category === 'blank').length,
  }

  const tabCards = all
    ? cards.filter(
        (c) =>
          Boolean(c.sample) === examples &&
          c.category === category &&
          (!isChild || c.category !== 'blank'),
      )
    : []
  const extraSubjects = [
    ...new Set(
      tabCards
        .map((c) => cardSubject(c.subject))
        .filter((s) => s && !subjects.includes(s)),
    ),
  ]
  const filterSubjects = ['全部', ...subjects, ...extraSubjects]

  const shown = all
    ? tabCards.filter(
        (c) =>
          (subject === '全部' || cardSubject(c.subject) === subject) &&
          c.name.toLowerCase().includes(search.toLowerCase().trim()),
      )
    : isChild
      ? personal.slice(0, 4)
      : (personal.length ? personal : cards).slice(0, 4)

  const mergeableInTab =
    !isChild &&
    all &&
    !!merge &&
    (category === 'original' || category === 'blank') &&
    shown.filter((c) => c.doc && !c.sample).length >= 2

  const selectedMergeDocs = mergeIds
    .map((id) => exams.find((e) => e.id === id))
    .filter((e): e is Exam => !!e)
  const mergeSubject = selectedMergeDocs[0] ? normalizeSubject(selectedMergeDocs[0].subject) : ''
  const mergeTotalPages = selectedMergeDocs.reduce((s, e) => s + e.pages.length, 0)

  function toggleMergePick(doc: Exam) {
    if (mergeIds.includes(doc.id)) {
      setMergeIds(mergeIds.filter((x) => x !== doc.id))
      return
    }
    const sub = normalizeSubject(doc.subject)
    if (mergeSubject && sub !== mergeSubject) return
    if (mergeTotalPages + doc.pages.length > 20) return
    setMergeIds([...mergeIds, doc.id])
  }

  function handleCardClick(c: Card) {
    if (merging && c.doc && !c.sample) {
      toggleMergePick(c.doc)
      return
    }
    if (c.category === 'generated') open(c.id, true)
    else open(c.id, false)
  }

  return (
    <>
      {all ? (
        <>
          <div className="compact-top">
            <div className="compact-left">
              <h1>试卷归档</h1>
              <div className="seg-tabs" role="tablist" aria-label="归档类型">
                {(isChild ? CHILD_ARCHIVE_TABS : ARCHIVE_TABS).map(([cat, label]) => (
                  <button
                    key={cat}
                    role="tab"
                    aria-selected={!examples && category === cat}
                    className={'seg-tab' + (!examples && category === cat ? ' active' : '')}
                    onClick={() => {
                      showExamples(false)
                      setCategory(cat)
                      setMerging(false)
                      setMergeIds([])
                    }}
                  >
                    <Layers />
                    <span>{label}</span>
                    <b>{catCounts[cat]}</b>
                  </button>
                ))}
                {!isChild && (
                  <button
                    role="tab"
                    aria-selected={examples}
                    className={'seg-tab' + (examples ? ' active' : '')}
                    onClick={() => {
                      showExamples(true)
                      setCategory('original')
                      setMerging(false)
                      setMergeIds([])
                    }}
                  >
                    示例
                  </button>
                )}
              </div>
            </div>
            <div className="compact-actions">
              {mergeableInTab && (
                <button
                  className={merging ? 'soft-btn small chosen-btn' : 'soft-btn small'}
                  onClick={() => {
                    setMerging(!merging)
                    setMergeIds([])
                  }}
                >
                  <Merge />
                  {merging ? '退出合并' : '合并为一套'}
                </button>
              )}
              {!isChild ? (
                <button
                  className="primary small"
                  onClick={
                    category === 'blank' ? () => blank() : category === 'generated' ? notebook : upload
                  }
                >
                  {category === 'generated' ? <Sparkles /> : <Upload />}
                  {category === 'blank'
                    ? '上传空白卷'
                    : category === 'generated'
                      ? '去错题本组卷'
                      : '上传试卷'}
                </button>
              ) : category === 'generated' ? (
                <button className="primary small" onClick={notebook}>
                  <Sparkles />
                  去错题本组卷
                </button>
              ) : homework ? (
                <button className="primary small" onClick={homework}>
                  <ClipboardCheck />
                  AI 检查作业
                </button>
              ) : null}
            </div>
          </div>

          <div className="compact-filter-bar">
            <div className="subject-pills" role="group" aria-label="按学科筛选">
              {filterSubjects.map((s) => (
                <button
                  key={s}
                  className={subject === s ? 'chosen' : ''}
                  onClick={() => setSubject(s)}
                >
                  {s}
                </button>
              ))}
            </div>
            <label className="search compact-search">
              <Search size={15} />
              <input
                value={search}
                type="search"
                placeholder="搜索试卷名称"
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          </div>

          {merging && (
            <div className="panel merge-banner" role="status">
              <span>
                {selectedMergeDocs.length === 0
                  ? '点击下方 2 份及以上同学科试卷，合并为同一套多页试卷（最多 20 页）。'
                  : `已选 ${selectedMergeDocs.length} 份【${mergeSubject}】试卷，合并后共 ${mergeTotalPages} 页`}
              </span>
              <div className="actions">
                <button
                  className="text"
                  onClick={() => {
                    setMerging(false)
                    setMergeIds([])
                  }}
                >
                  取消
                </button>
                <button
                  className="primary small"
                  disabled={selectedMergeDocs.length < 2}
                  onClick={() => {
                    if (merge && selectedMergeDocs.length >= 2) {
                      merge(mergeIds)
                      setMerging(false)
                      setMergeIds([])
                    }
                  }}
                >
                  <Merge />
                  合并为一套（{mergeTotalPages} 页）
                </button>
              </div>
            </div>
          )}
        </>
      ) : isChild ? (
        <>
          <section className="child-home-hero">
            <div className="child-hero-copy">
              <h1>你好，{session?.user?.displayName || session?.user?.username || '同学'}</h1>
              <p>
                {session?.user?.accountName ? `${session.user.accountName} · ` : ''}
                自己检查作业、看错题解析、练变式小卷，每攻克一道题就进步一点。
              </p>
            </div>
            <div className="child-hero-actions">
              {homework && (
                <button className="primary" onClick={homework}>
                  <ClipboardCheck size={17} />
                  AI 检查作业
                </button>
              )}
              <button className={homework ? 'secondary' : 'primary'} onClick={notebook}>
                <BookOpen size={17} />
                进入错题本复习
              </button>
            </div>
          </section>
          <section className="child-home-grid" aria-label="学习入口">
            {homework && (
              <button className="child-action-card is-purple" onClick={homework}>
                <span className="child-action-icon">
                  <ClipboardCheck size={21} />
                </span>
                <span className="child-action-copy">
                  <b>AI 检查作业</b>
                  <small>拍照上传未批改作业，AI 逐题判错并出解析</small>
                </span>
                <ChevronRight className="child-action-go" size={18} />
              </button>
            )}
            <button className="child-action-card" onClick={notebook}>
              <span className="child-action-icon">
                <BookOpen size={21} />
              </span>
              <span className="child-action-copy">
                <b>错题本与分步讲解</b>
                <small>按学科查看错题与讲解，挑题生成练习卷</small>
              </span>
              <ChevronRight className="child-action-go" size={18} />
            </button>
            <button className="child-action-card is-green" onClick={() => library('generated')}>
              <span className="child-action-icon">
                <Sparkles size={21} />
              </span>
              <span className="child-action-copy">
                <b>我的练习卷（{catCounts.generated}）</b>
                <small>查看打印错题卷与变式卷，打卡记录对错</small>
              </span>
              <ChevronRight className="child-action-go" size={18} />
            </button>
            <button className="child-action-card is-amber" onClick={() => library('original')}>
              <span className="child-action-icon">
                <FileText size={21} />
              </span>
              <span className="child-action-copy">
                <b>原始试卷（{catCounts.original}）</b>
                <small>查看全部原始试卷原图、批改标记与解析</small>
              </span>
              <ChevronRight className="child-action-go" size={18} />
            </button>
          </section>
          <div className="bar recent">
            <h2>最近试卷与练习</h2>
            <button className="text" onClick={() => library('original')}>
              查看全部 {more}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="page-head home-head">
            <div>
              <h1>
                整理试卷与错题
                <svg
                  className="rays"
                  width="25"
                  height="26"
                  viewBox="0 0 25 26"
                  fill="none"
                  stroke="#397aff"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                >
                  <path d="M4 10 6 3m5 11 9-8m-6 15 7-1" />
                </svg>
              </h1>
              <p className="lead">
                上传批改后的小学语数外试卷自动收录错题，多张照片智能合为一套；复习时到错题本按学科挑题组卷。
              </p>
            </div>
          </div>
          <div className="home-grid">
            <Dropzone {...{ open, upload, files }} />
            <Shortcuts {...{ homework, blank, handwriting, notebook }} />
          </div>
          <div className="bar recent">
            <h2>{personal.length?'最近归档':'示例试卷'}</h2>
            <button className="text" onClick={() => library()}>
              查看全部 {more}
            </button>
          </div>
        </>
      )}

      <div className={'cards ' + (all ? 'archive-cards' : 'recent-cards')}>
        {shown.map((c) => {
          const state = cardState(c, isChild)
          const canBlankQuick = !isChild && !!c.doc && !c.sample && c.category === 'original'
          const pickedForMerge = !!(merging && c.doc && mergeIds.includes(c.doc.id))
          const mergeDisabled =
            merging &&
            (!c.doc ||
              !!c.sample ||
              (!!mergeSubject && normalizeSubject(c.doc.subject) !== mergeSubject) ||
              (!pickedForMerge && mergeTotalPages + c.pagesCount > 20))
          return (
            <article
              className={
                'exam-card' +
                (menu === c.id ? ' menu-open' : '') +
                (pickedForMerge ? ' merge-picked' : '') +
                (mergeDisabled ? ' merge-disabled' : '')
              }
              key={c.id}
            >
              <button
                className="open-card"
                disabled={mergeDisabled}
                title={merging ? '点击勾选参与合并' : state.action}
                onClick={() => handleCardClick(c)}
              >
                <div className={'cover c-' + c.subject}>
                  <div className="page-picture">
                    {c.category==='blank'&&c.doc?.pages[0]?.reprint?.blocks.length ? <canvas className="paper-thumb" aria-label="空白卷预览" ref={canvas=>{const page=c.doc?.pages[0];if(canvas && page?.reprint){preloadPaperImages(page.reprint).then(()=>typesetPage(canvas,page.reprint!,pageAspect(page),480))}}}/> : <img
                      src={c.doc?.pages[0]?.url ?? '/samples/' + c.id + '.jpg'}
                      className={c.sample ? 'sample-img' : ''}
                      alt=""
                    />}
                  </div>
                  <span className="subject-tag">{c.subject}</span>
                  <span className={'card-badge is-' + state.tone}>{state.status}</span>
                  {c.category !== 'generated' && c.pagesCount > 1 && (
                    <span className="page-count-tag">共 {c.pagesCount} 页</span>
                  )}
                </div>
                <div className="card-desc">
                  <h3 title={c.name}>{c.name}</h3>
                  <div className="meta">
                    <span>
                      {c.category === 'blank'
                        ? `共 ${c.pagesCount} 页`
                        : c.category === 'generated'
                          ? `${c.total} 道题`
                          : `共 ${c.pagesCount} 页 · ${c.doc?.scan&&Object.keys(c.doc.scan.failures).length?'核对未完成':c.total+' 错题'}`}
                    </span>
                    <i />
                    <span>{c.sample ? '示例' : dateOf(c.doc!.updated)}</span>
                  </div>
                </div>
              </button>

              {merging ? (
                <div className="card-foot">
                  <span className="merge-pick-label">
                    {pickedForMerge
                      ? '已选中参与合并'
                      : mergeDisabled
                        ? c.sample
                          ? '示例卷不可合并'
                          : '学科不同或超过 20 页'
                        : '点击选中合并'}
                  </span>
                  <span className={'toggle ' + (pickedForMerge ? 'on' : '')}>
                    <Check />
                  </span>
                </div>
              ) : (
                <div className="card-foot">
                  <button className="card-primary" onClick={() => handleCardClick(c)}>
                    {state.action}
                    <ChevronRight size={15} />
                  </button>
                  {canBlankQuick && (
                    <button
                      className="card-quick"
                      title="由这套原卷生成整套空白卷"
                      onClick={() => blank(c.doc)}
                    >
                      还原空白卷
                    </button>
                  )}
                  {!isChild && (
                    <button
                      className="icon card-menu"
                      aria-label={c.name + '的更多操作'}
                      onClick={(e) => {
                        e.stopPropagation()
                        setMenu(menu === c.id ? '' : c.id)
                      }}
                    >
                      <Ellipsis />
                    </button>
                  )}
                </div>
              )}

              {!isChild && menu === c.id && (
                <div className="menu">
                  {c.category === 'original' && (
                    <button onClick={() => open(c.id, false)}>
                      <ScanLine />
                      核对错题
                    </button>
                  )}
                  {c.category === 'generated' && (
                    <button onClick={() => open(c.id, true)}>
                      <FileText />
                      查看练习卷
                    </button>
                  )}
                  {c.doc && !c.sample && c.category === 'original' && (
                    <button onClick={() => blank(c.doc)}>
                      <FileScan />
                      还原空白卷
                    </button>
                  )}
                  {c.doc && (
                    <button onClick={() => rename(c.doc!)}>
                      <PenLine />
                      重命名
                    </button>
                  )}
                  {c.sample && (
                    <a href={'/samples/' + c.id + '.jpg'} download={c.name + '.jpg'}>
                      <Download />
                      下载原卷
                    </a>
                  )}
                  {c.doc && (
                    <button className="danger" onClick={() => remove(c.doc!)}>
                      {c.sample ? <RotateCcw /> : <Trash2 />}
                      {c.sample ? '重置示例' : '删除试卷'}
                    </button>
                  )}
                </div>
              )}
            </article>
          )
        })}
      </div>

      {!shown.length && (
        <div className="panel empty">
          <FolderOpen />
          <h3>
            {category === 'generated'
              ? '还没有生成的错题练习卷'
              : category === 'blank'
                ? '还没有还原的空白试卷'
                : '没有符合条件的原始试卷'}
          </h3>
          <p>
            {category === 'generated'
              ? '去「错题本」按学科、时间段和知识点挑一批错题即可生成练习卷。'
              : category === 'blank'
                ? '上传已作答的多页照片，或从已有原始试卷点「转空白卷」即可生成。'
                : '点击上传试卷或放宽学科与关键词筛选。'}
          </p>
          <div className="actions">
            {search || subject !== '全部' ? (
              <button
                className="secondary"
                onClick={() => {
                  setSearch('')
                  setSubject('全部')
                }}
              >
                重置筛选
              </button>
            ) : category === 'generated' ? (
              <button className="primary" onClick={notebook}>
                <Sparkles />
                去错题本组卷
              </button>
            ) : isChild ? (
              <button className="primary" onClick={notebook}>
                <BookOpen />
                去错题本复习
              </button>
            ) : category === 'blank' ? (
              <button className="primary" onClick={() => blank()}>
                <FileScan />
                上传还原空白卷
              </button>
            ) : (
              <button className="primary" onClick={upload}>
                <Upload />
                上传试卷
              </button>
            )}
          </div>
        </div>
      )}

      {!all && (
        <div className="privacy">
          <ShieldCheck />
          {session?.ai?.vision
            ? '试卷在浏览器保存并尝试同步到当前账号服务 · 错题本按账号保存 · 识别会提交给已配置的模型'
            : session
              ? '试卷在浏览器保存并尝试同步到当前账号服务 · 错题本按账号保存'
              : '试卷仅在本地处理，保护你的隐私'}
        </div>
      )}
    </>
  )
}

export function Notebook({
  exams,
  open,
  upload,
  combine,
  initial,
}: {
  exams: Exam[]
  open: (s: string) => void
  upload: () => void
  combine: (items: Item[]) => void
  initial: Item[]
}) {
  const [subject, setSubject] = useState(
    initial[0]?.exam.subject && subjects.includes(initial[0].exam.subject)
      ? initial[0].exam.subject
      : subjects[0],
  )
  const [search, setSearch] = useState(''),
    [chosen, setChosen] = useState(initial.map((i) => i.q.id))
  const [previewItem, setPreviewItem] = useState<Item>()
  const items = exams
    .filter((e) => archiveCategory(e) === 'original' && (e.settings || e.savedToBook))
    .flatMap((exam) => exam.questions.filter((q) => q.selected).map((q) => ({ exam, q })))
  const list = items.filter(
    ({ exam }) =>
      normalizeSubject(exam.subject, exam.subject) === subject &&
      exam.name.toLowerCase().includes(search.trim().toLowerCase()),
  )
  const all = list.length > 0 && list.every(({ q }) => chosen.includes(q.id))
  return (
    <>
      <div className="compact-top">
        <div className="compact-left">
          <h1>错题本</h1>
          <div className="seg-tabs" role="tablist" aria-label="按学科切换错题本">
            {subjects.map((s) => {
              const cnt = items.filter(({ exam }) => normalizeSubject(exam.subject, exam.subject) === s).length
              return (
                <button
                  key={s}
                  role="tab"
                  aria-selected={subject === s}
                  className={'seg-tab c-' + s + (subject === s ? ' active' : '')}
                  onClick={() => {
                    setSubject(s)
                    setChosen([])
                  }}
                >
                  {s}
                  <b>{cnt}</b>
                </button>
              )
            })}
          </div>
        </div>
        <div className="compact-actions">
          <button className="primary small" onClick={upload}>
            <Plus />
            上传试卷
          </button>
        </div>
      </div>
      {items.length ? (
        <>
          <div className="bar search-bar">
            <div className="selection">
              <label>
                <input
                  type="checkbox"
                  checked={all}
                  onChange={() =>
                    setChosen(
                      all
                        ? chosen.filter((k) => !list.some((i) => i.q.id === k))
                        : [...new Set([...chosen, ...list.map((i) => i.q.id)])],
                    )
                  }
                />{' '}
                全选当前 {list.length} 道{subject}题
              </label>
            </div>
            <label className="search">
              <Search size={18} />
              <input
                value={search}
                type="search"
                placeholder="搜索来源试卷"
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          </div>
          <div className="notebook">
            {list.map(({ q, exam }) => {
              const selected = chosen.includes(q.id)
              return (
                <article key={q.id} className={'note panel' + (selected ? ' selected' : '')}>
                  <div className="bar note-head">
                    <span className={'mini-subject c-' + exam.subject}>{exam.subject}</span>
                    <span className="note-source" title={exam.name + ' · 第 ' + (q.page + 1) + ' 页'}>
                      {exam.name} · 第 {q.page + 1} 页
                    </span>
                    <button className="text open-source" onClick={() => open(exam.id)}>
                      <FileText />
                      看原卷
                    </button>
                    <button
                      className={'toggle ' + (selected ? 'on' : '')}
                      aria-label="选择题目"
                      aria-pressed={selected}
                      title={selected ? '取消选择' : '选择题目用于组卷'}
                      onClick={() =>
                        setChosen(selected ? chosen.filter((k) => k !== q.id) : [...chosen, q.id])
                      }
                    >
                      <Check />
                    </button>
                  </div>
                  <button
                    type="button"
                    className="note-crop"
                    title="点击查看大图"
                    aria-label="点击查看原题大图"
                    onClick={() => setPreviewItem({ exam, q })}
                  >
                    <Crop pages={exam.pages} q={q} clean />
                  </button>
                </article>
              )
            })}
          </div>
          {!list.length && <div className="panel empty">暂无{subject}错题</div>}
          {chosen.length > 0 && (
            <div className="bar panel basket">
              <span>
                已选 <b>{chosen.length}</b> 道{subject}错题
              </span>
              <button className="text" onClick={() => setChosen([])}>
                清空选择
              </button>
              <button
                className="primary"
                onClick={() => combine(chosen.map((k) => items.find((i) => i.q.id === k)!).filter(Boolean))}
              >
                生成{subject}试卷 {more}
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="panel empty">
          <BookOpen />
          <h2>还没有收录错题</h2>
          <p>上传试卷并核对错题后，题目会自动收录到这里，方便按学科挑题组卷。</p>
          <button className="secondary" onClick={() => open('math')}>
            <ScanLine />
            体验示例
          </button>
        </div>
      )}
      {previewItem && (
        <ImageLightbox
          crop={{ pages: previewItem.exam.pages, q: previewItem.q, clean: true }}
          title={`${previewItem.exam.name} · 第 ${previewItem.q.page + 1} 页`}
          action={{
            label: '看原卷',
            onClick: () => {
              const id = previewItem.exam.id
              setPreviewItem(undefined)
              open(id)
            },
          }}
          close={() => setPreviewItem(undefined)}
        />
      )}
    </>
  )
}
