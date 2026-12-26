import { Blank } from './Blank'
import './workbook.css'
import { displayTitle } from './questionLayout'
import { scanPages } from './scan'
import { saveEntries, textPage } from './bank'
import { History, type HistoryViewState } from './History'
import { GroupModal } from './GroupModal'
import {
  computeInsertedOrder,
  mergeExams,
  remapScan,
  planUploadGrouping,
  splitExamPages,
  type GroupItem,
  type UploadedBatch,
} from './grouping'
import { Component, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Baby,
  BookOpen,
  CircleHelp,
  Files,
  HardDrive,
  LayoutGrid,
  LoaderCircle,
  Shield,
  ShieldCheck,
  Sparkles,
  Split,
  X,
} from 'lucide-react'
import {
  archiveCategory,
  defaultOptions,
  deleteExam,
  id,
  loadAll,
  normalizeSubject,
  remapQuestion,
  samples,
  saveExam,
  type ArchiveCategory,
  type Exam,
  type Item,
  type Page,
  type Question,
} from './model'
import { readSheets } from './image'
import { Home, Notebook, type ArchiveViewState } from './Home'
import { Review } from './Review'
import { Generate } from './Generate'
import { Help, Popup } from './common'
import './style.css'
import './history.css'
import './automation.css'
import {
  AdminConsole,
  api,
  AuthGate,
  isAdminSession,
  isChildSession,
  Profile,
  useAccount,
} from './Account'
import { pushPaperDelete, resetPaperSync, schedulePaperPush, syncAllPapers } from './paperSync'
import './redesign.css'
import './mobile.css'
import './compact.css'

const nav = [
  ['home', '工作台', LayoutGrid],
  ['book', '错题本', BookOpen],
  ['papers', '试卷归档', Files],
] as const

const go = (target: string, keepScroll = false) => {
  location.hash = target
  if (!keepScroll) window.scrollTo(0, 0)
}

interface MergeNotice {
  targetExamId: string
  addedIndices: number[]
  title: string
  subject: string
  reason: string
  totalPages: number
  mode: 'original' | 'blank'
}

function App() {
  const session = useAccount()
  const isChild = isChildSession(session)
  const isAdmin = isAdminSession(session)
  const [exams, setExams] = useState<Exam[]>([]),
    [route, setRoute] = useState(location.hash.slice(1))
  const [popup, setPopup] = useState(''),
    [target, setTarget] = useState<Exam>(),
    [name, setName] = useState('')
  const [busy, setBusy] = useState(''),
    [error, fail] = useState(''),
    [notice, setNotice] = useState(''),
    [storage, setStorage] = useState(true)
  const [combined, setCombined] = useState<Item[]>([]),
    [opt, setOpt] = useState(defaultOptions('数学错题卷', '数学'))
  const [archiveCat, setArchiveCat] = useState<ArchiveCategory>('original')
  const [bookNav, setBookNav] = useState<{ subject: string; seq: number } | undefined>(undefined)
  const [pendingBatch, setPendingBatch] = useState<UploadedBatch | undefined>(undefined)
  const [mergeNotice, setMergeNotice] = useState<MergeNotice | undefined>(undefined)
  const [fileInputKey, setFileInputKey] = useState(0)
  const [openPage, setOpenPage] = useState<{
    id: string
    page: number
    questionId?: string
    seq: number
  }>()
  const historyState = useRef<HistoryViewState | undefined>(undefined)
  const archiveState = useRef<ArchiveViewState | undefined>(undefined)

  const input = useRef<HTMLInputElement>(null),
    append = useRef(false),
    handwriting = useRef(false),
    blankUpload = useRef(false),
    homeworkUpload = useRef(false),
    autoRead = useRef(''),
    origin = useRef('home'),
    examsRef = useRef<Exam[]>([])
  examsRef.current = exams

  const [view, key] = route.split('/')
  const active = exams.find((e) => e.id === key)
  const items = useMemo(
    () =>
      active ? active.questions.filter((q) => q.selected).map((q) => ({ exam: active, q })) : combined,
    [active, combined],
  )
  const generateOptions = useMemo(
    () =>
      active?.settings
        ? {
            ...active.settings,
            title: displayTitle(active.name, active.subject, active.settings.title),
          }
        : opt,
    [active?.settings, active?.name, active?.subject, opt],
  )
  const originTab = origin.current.startsWith('review/')
    ? 'papers'
    : origin.current === 'papers' || origin.current === 'book' || origin.current === 'home'
      ? origin.current
      : 'home'
  const tab = active
    ? originTab
    : view === 'combine'
      ? 'book'
      : view === 'papers' || view === 'book'
        ? view
        : 'home'
  const close = () => setPopup('')

  useEffect(() => {
    let activeEffect = true
    const runCloudSync = (force = false) => {
      if (!session?.user?.id || !activeEffect) return
      void syncAllPapers(
        {
          getLocal: () => examsRef.current,
          upsertLocal: (doc) => {
            examsRef.current = [doc, ...examsRef.current.filter((x) => x.id !== doc.id)].sort(
              (a, b) => (b.updated || 0) - (a.updated || 0),
            )
            setExams(examsRef.current)
            saveExam(doc).catch(() => setStorage(false))
          },
          removeLocal: (paperId) => {
            examsRef.current = examsRef.current.filter((x) => x.id !== paperId)
            setExams(examsRef.current)
            deleteExam(paperId).catch(() => setStorage(false))
          },
          isChild,
        },
        force,
      )
    }
    historyState.current = undefined
    archiveState.current = undefined
    setPendingBatch(undefined)
    setMergeNotice(undefined)
    loadAll()
      .then((loaded) => {
        if (!activeEffect) return
        examsRef.current = loaded
        setExams(loaded)
        runCloudSync(true)
      })
      .catch(() => setStorage(false))
    function navigate() {
      const nextRoute = location.hash.slice(1)
      setRoute(nextRoute)
      const [nextView] = nextRoute.split('/')
      if (nextView !== 'book' && nextView !== 'papers') window.scrollTo(0, 0)
      close()
      fail('')
    }
    function onVisible() {
      if (document.visibilityState === 'visible') runCloudSync(false)
    }
    window.addEventListener('hashchange', navigate)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      activeEffect = false
      resetPaperSync()
      window.removeEventListener('hashchange', navigate)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [session?.user?.id, session?.user?.accountId, isChild])

  useEffect(() => {
    if (!error) return
    const timer = setTimeout(() => fail(''), 6000)
    return () => clearTimeout(timer)
  }, [error])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (
        !isChild &&
        !busy &&
        !popup &&
        !pendingBatch &&
        !active &&
        view !== 'combine' &&
        e.clipboardData?.files.length
      )
        importFiles([...e.clipboardData.files])
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  })

  function update(exam: Exam) {
    if (
      isChild &&
      exam.kind !== 'history' &&
      exam.kind !== 'variant' &&
      exam.gradingMode !== 'homework'
    )
      return
    const e = { ...exam, created: exam.created || exam.updated || Date.now(), updated: Date.now() }
    examsRef.current = [e, ...examsRef.current.filter((x) => x.id !== e.id)]
    setExams((list) => [e, ...list.filter((x) => x.id !== e.id)])
    saveExam(e).catch(() => setStorage(false))
    if (session?.user?.id) schedulePaperPush(e, false, isChild)
  }

  function upload(add = false, hand = false, blank = false, homework = false) {
    if (isChild && !homework) return
    homeworkUpload.current = homework
    blankUpload.current = blank
    handwriting.current = hand
    append.current = add
    if (input.current) input.current.value = ''
    input.current?.click()
  }

  async function applyGroupPlan(batch: UploadedBatch, groups: GroupItem[]) {
    setBusy('正在整理归档…')
    fail('')
    try {
      const touched: Array<{ exam: Exam; scanIndices: number[]; mode: 'original' | 'blank' }> = []
      let latestAutoMerge: MergeNotice | undefined

      for (const g of groups) {
        const pickedPages: Page[] = g.pageIndices.map((idx) => ({
          ...batch.pages[idx],
          meta: batch.plan.pageMetas[idx] || batch.pages[idx].meta,
          addedAt: Date.now(),
        }))
        const pickedQuestions = (pageOffsetMap: Map<number, number>): Question[] =>
          batch.questions
            .filter((q) => pageOffsetMap.has(q.page))
            .map((q) => ({ ...q, page: pageOffsetMap.get(q.page)! }))

        const existingTarget =
          g.action === 'append'
            ? examsRef.current.find(
                (e) => e.id === g.targetExamId && (!isChild || e.gradingMode === 'homework'),
              )
            : undefined

        if (existingTarget && existingTarget.pages.length + pickedPages.length <= 20) {
          const order = computeInsertedOrder(existingTarget.pages, pickedPages, g.insertAt)
          const existingMap = new Map<number, number>()
          const addedSourceMap = new Map<number, number>()
          const addedNewIndices: number[] = []
          const finalPages: Page[] = []

          order.forEach((entry, finalIdx) => {
            if (entry.kind === 'existing') {
              existingMap.set(entry.index, finalIdx)
              finalPages.push(existingTarget.pages[entry.index])
            } else {
              const sourceIdx = g.pageIndices[entry.index]
              addedSourceMap.set(sourceIdx, finalIdx)
              addedNewIndices.push(finalIdx)
              finalPages.push(pickedPages[entry.index])
            }
          })

          const remappedOldQs = existingTarget.questions.map(q => remapQuestion(q, existingMap))
          const addedQs = pickedQuestions(addedSourceMap)
          const merged: Exam = {
            ...existingTarget,
            pages: finalPages,
            scan:remapScan(existingTarget,existingMap),
            questions: [...remappedOldQs, ...addedQs].sort(
              (a, b) => a.page - b.page || a.y - b.y || a.x - b.x,
            ),
            updated: Date.now(),
          }
          update(merged)
          touched.push({ exam: merged, scanIndices: addedNewIndices, mode: batch.mode })
          latestAutoMerge = {
            targetExamId: merged.id,
            addedIndices: addedNewIndices,
            title: merged.name,
            subject: merged.subject,
            reason: g.reason,
            totalPages: merged.pages.length,
            mode: batch.mode,
          }
        } else {
          const pageMap = new Map<number, number>()
          g.pageIndices.forEach((srcIdx, newIdx) => pageMap.set(srcIdx, newIdx))
          const now = Date.now()
          const createdExam: Exam = {
            id: id(),
            name: g.title.trim().slice(0, 45) || `${g.subject}试卷`,
            subject: normalizeSubject(g.subject),
            kind: batch.mode === 'blank' ? 'blank' : batch.handwriting ? 'handwriting' : undefined,
            gradingMode: batch.homework ? 'homework' : undefined,
            created: now,
            updated: now,
            pages: pickedPages,
            questions: batch.mode === 'blank' ? [] : pickedQuestions(pageMap),
          }
          update(createdExam)
          touched.push({
            exam: createdExam,
            scanIndices: pickedPages.map((_, i) => i),
            mode: batch.mode,
          })
        }
      }

      if (session?.ai?.vision && batch.mode === 'original') {
        for (const item of touched) {
          if (item.scanIndices.length) {
            const latest = examsRef.current.find((e) => e.id === item.exam.id) || item.exam
            await scanPages(
              latest,
              item.scanIndices,
              update,
              setBusy,
              false,
              batch.homework ? 'homework' : undefined,
            )
          }
        }
      }

      if (latestAutoMerge && groups.length === 1) setMergeNotice(latestAutoMerge)
      else setMergeNotice(undefined)

      if (touched.length === 1) {
        const only = touched[0]
        const targetPage = only.scanIndices[0] ?? 0
        setOpenPage((prev) => ({ id: only.exam.id, page: targetPage, seq: (prev?.seq || 0) + 1 }))
        origin.current = tab
        go((only.mode === 'blank' ? 'blank/' : 'review/') + only.exam.id)
      } else if (touched.length > 1) {
        const totalPages = groups.reduce((s, g) => s + g.pageIndices.length, 0)
        setArchiveCat(batch.mode)
        setNotice(`已自动整理为 ${touched.length} 套试卷（共 ${totalPages} 页）`)
        go('papers')
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : '归档失败，请重试。')
    } finally {
      setBusy('')
    }
  }

  async function importFiles(
    files: File[],
    sampleId?: string,
    add = false,
    hand = false,
    blank = false,
    homework = false,
  ) {
    if (busy || (isChild && !homework)) return
    const base = add ? active : undefined
    if (!base) origin.current = tab
    const isBlank = blank || base?.kind === 'blank'
    setBusy('正在读取试卷…')
    fail('')
    try {
      const { pages, questions, text, fileIndex } = await readSheets(
        files,
        sampleId,
        base?.pages.length || 0,
        setBusy,
        isBlank,
      )
      const vision =
        session?.ai?.vision && !sampleId && !['variant', 'history'].includes(base?.kind || '')
      if (vision || (isBlank && session?.provider === 'node')) {
        for (const [i, file] of files.entries()) {
          setBusy('正在本机保留原文件 ' + (i + 1) + ' / ' + files.length)
          const { digest } = await api<{ digest: string }>('originals', 'POST', file)
          pages.forEach((page, j) => {
            if (fileIndex[j] === i) {
              page.fileId = digest
              page.fileName = file.name
                .replace(/\.[^.]*$/, '')
                .trim()
                .slice(0, 45)
            }
          })
        }
      }

      if (!vision && !isBlank && (hand || base?.kind === 'handwriting')) {
        const offset = base?.pages.length || 0
        for (let i = offset; i < offset + pages.length; i++)
          if (!questions.some((q) => q.page === i)) {
            questions.push({
              id: id(),
              page: i,
              x: 0,
              y: 0,
              w: 1,
              h: 1,
              masks: [],
              selected: true,
              manual: true,
            })
          }
        questions.sort((a, b) => a.page - b.page || a.y - b.y)
      }

      // Explicit manual append into an already-open exam (Original or Blank).
      if (base) {
        if (base.kind === 'blank') {
          const startIdx = base.pages.length
          update({
            ...base,
            pages: [...base.pages, ...pages],
          })
          setOpenPage((prev) => ({ id: base.id, page: startIdx, seq: (prev?.seq || 0) + 1 }))
          setNotice(`已向《${base.name}》追加 ${pages.length} 页`)
          return
        }
        if (vision) {
          await scanPages(
            { ...base, pages: [...base.pages, ...pages], questions: [...base.questions, ...questions] },
            pages.map((_, i) => i + base.pages.length),
            update,
            setBusy,
            false,
            homework || base.gradingMode === 'homework' ? 'homework' : undefined,
          )
          return
        }
        update({
          ...base,
          pages: [...base.pages, ...pages],
          questions: [...base.questions, ...questions],
        })
        return
      }

      const sample = samples.find((s) => s.id === sampleId)
      const rawTitle =
        sample?.name ||
        files[0].name
          .replace(/\.[^.]*$/, '')
          .trim()
          .slice(0, 45) ||
        '未命名试卷'
      const fallbackSubject =
        sample?.subject || normalizeSubject(rawTitle + ' ' + text, '数学')

      // Vision-assisted auto-grouping for multi-image & continuous uploads!
      if (vision && !sampleId && !hand) {
        const fileNames = pages.map((p, j) => {
          const fi = fileIndex[j]
          return p.fileName || (files[fi]?.name || '').replace(/\.[^.]*$/, '').trim().slice(0, 45)
        })
        const pdfGroups = pages.map((p, j) =>
          p.pdfPage ? 'pdf-' + fileIndex[j] : '',
        )
        try {
          const plan = await planUploadGrouping(
            pages,
            fileNames,
            pdfGroups,
            fallbackSubject,
            isChild ? examsRef.current.filter((x) => x.gradingMode === 'homework') : examsRef.current,
            isBlank ? 'blank' : 'original',
            setBusy,
          )
          const batch: UploadedBatch = {
            mode: isBlank ? 'blank' : 'original',
            handwriting: false,
            homework,
            pages,
            questions,
            fileNames,
            pdfGroups,
            plan,
          }
          if (plan.autoApply) {
            await applyGroupPlan(batch, plan.groups)
          } else {
            setPendingBatch(batch)
          }
          return
        } catch {
          // Graceful fallback if grouping endpoint fails: continue normal single-set creation.
        }
      }

      const now = Date.now()
      const e: Exam = {
        id: sampleId || id(),
        name: rawTitle,
        subject: fallbackSubject,
        pages,
        questions,
        created: now,
        updated: now,
        sample: !!sample,
      }
      if (isBlank) {
        update({ ...e, kind: 'blank', questions: [] })
        go('blank/' + e.id)
        return
      }
      if (vision) {
        await scanPages(
          {
            ...e,
            kind: hand ? 'handwriting' : undefined,
            gradingMode: homework ? 'homework' : undefined,
          },
          pages.map((_, i) => i),
          update,
          setBusy,
          false,
          homework ? 'homework' : undefined,
        )
        go('review/' + e.id)
        return
      }
      if (homework && !vision) {
        fail('未配置视觉模型，无法使用 AI 批改作业。请在 server/config.local.json 中启用视觉模型。')
      }
      if (hand) autoRead.current = e.id
      update({ ...e, kind: hand ? 'handwriting' : undefined })
      go('review/' + e.id)
    } catch (e) {
      fail(e instanceof Error ? e.message : '文件读取失败，请重试。')
    } finally {
      setBusy('')
    }
  }

  function open(targetId: string, preview = false) {
    if (!exams.some((e) => e.id === targetId)) return importFiles([], targetId)
    origin.current = view === 'papers' ? 'papers' : view === 'book' ? 'book' : 'home'
    const found = exams.find((e) => e.id === targetId)
    if (!found) return
    const cat = archiveCategory(found)
    if (cat === 'blank') go('blank/' + targetId)
    else if (cat === 'generated' || preview) go('generate/' + targetId)
    else go('review/' + targetId)
  }

  function openBlankFromOriginal(source: Exam, fromRoute?: string) {
    if (isChild) return
    if (source.sample) {
      fail('示例试卷仅供体验批改与错题组卷，请上传真实试卷照片还原空白卷。')
      return
    }
    const existing = exams.find(
      (e) => e.kind === 'blank' && e.sourceExamId === source.id && e.pages.length === source.pages.length && e.pages.every((p,i)=>p.url===source.pages[i].url),
    )
    origin.current = fromRoute || (view === 'papers' ? 'papers' : 'home')
    if (existing) {
      go('blank/' + existing.id)
      return
    }
    const now = Date.now()
    const copy: Exam = {
      id: id(),
      name: (source.name.endsWith('空白卷') ? source.name : source.name + '（空白卷）').slice(0, 45),
      subject: source.subject,
      kind: 'blank',
      sourceExamId: source.id,
      created: now,
      updated: now,
      pages: source.pages.map((p) => ({ ...p, reprint: undefined, blank: undefined })),
      questions: [],
    }
    update(copy)
    go('blank/' + copy.id)
  }

  function handleMergePapers(ids: string[]) {
    if (isChild) return
    try {
      const selected = ids.map((k) => exams.find((e) => e.id === k)).filter((e): e is Exam => !!e)
      const merged = mergeExams(selected)
      const absorbed = selected.filter((e) => e.id !== merged.id)
      examsRef.current = [
        merged,
        ...examsRef.current.filter((e) => e.id !== merged.id && !absorbed.some((a) => a.id === e.id)),
      ]
      setExams(examsRef.current)
      saveExam(merged).catch(() => setStorage(false))
      if (session?.user?.id) schedulePaperPush(merged, true)
      for (const a of absorbed) {
        deleteExam(a.id).catch(() => setStorage(false))
        if (session?.user?.id) pushPaperDelete(a.id)
      }
      setNotice(`已合并为一套试卷《${merged.name}》（共 ${merged.pages.length} 页）`)
    } catch (e) {
      fail(e instanceof Error ? e.message : '合并失败，请重试。')
    }
  }

  function handleSplitPage(exam: Exam, pageIndex: number) {
    if (isChild) return
    const res = splitExamPages(exam, [pageIndex])
    if (!res) return
    update(res.remaining)
    update(res.extracted)
    setMergeNotice(undefined)
    setNotice(`已拆出第 ${pageIndex + 1} 页为独立试卷《${res.extracted.name}》`)
    go((res.extracted.kind === 'blank' ? 'blank/' : 'review/') + res.extracted.id)
  }

  function undoAutoMerge() {
    if (!mergeNotice) return
    const targetExam = exams.find((e) => e.id === mergeNotice.targetExamId)
    if (!targetExam) {
      setMergeNotice(undefined)
      return
    }
    const res = splitExamPages(targetExam, mergeNotice.addedIndices)
    if (!res) {
      setMergeNotice(undefined)
      return
    }
    update(res.remaining)
    update(res.extracted)
    setMergeNotice(undefined)
    setNotice(`已拆出为独立试卷《${res.extracted.name}》`)
    go((res.extracted.kind === 'blank' ? 'blank/' : 'review/') + res.extracted.id)
  }

  const files = (f: File[]) => importFiles(f)
  function remove(e: Exam) {
    if (isChild) return
    examsRef.current = examsRef.current.filter((x) => x.id !== e.id)
    setExams((list) => list.filter((x) => x.id !== e.id))
    deleteExam(e.id).catch(() => setStorage(false))
    if (session?.user?.id) pushPaperDelete(e.id, isChild)
    setCombined([])
    close()
  }

  return (
    <>
      <header>
        <div className="header-inner">
          <a href="#home" className="brand">
            <img src="/logo.svg" alt="" />
            拾题
          </a>
          <nav>
            {nav.map(([k, label, Icon]) => (
              <a key={k} className={tab === k ? 'active' : ''} href={'#' + k}>
                <Icon />
                {label}
              </a>
            ))}
          </nav>
          <div className="right">
            {isChild && (
              <button
                type="button"
                className="header-role-pill is-child"
                onClick={() => setPopup('profile')}
                title={
                  session?.user?.viewMode === 'child'
                    ? '当前处于孩子学习模式，点击输入家长密码退出'
                    : '当前为孩子学习账号'
                }
              >
                <Baby size={14} />
                <span>孩子模式</span>
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                className="header-role-pill is-admin"
                onClick={() => setPopup('admin')}
                title="管理所有家庭账户与成员"
              >
                <Shield size={14} />
                <span>账户管理</span>
              </button>
            )}
            <button className="text help" onClick={() => setPopup('help')} aria-label="使用帮助">
              <CircleHelp />
              <span>使用帮助</span>
            </button>
            <i />
            <button
              className="avatar"
              onClick={() => setPopup('profile')}
              aria-label={session ? '我的账号' : '本地工作区'}
            >
              <img src="/avatar.svg" alt="" />
            </button>
          </div>
        </div>
      </header>
      <input
        key={fileInputKey}
        ref={input}
        type="file"
        tabIndex={-1}
        aria-hidden="true"
        style={{
          position: 'fixed',
          top: -100,
          left: -100,
          width: 1,
          height: 1,
          opacity: 0,
          pointerEvents: 'none',
        }}
        accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
        multiple
        onChange={async (e) => {
          const raw = Array.from(e.target.files || [])
          const params = [
            append.current,
            handwriting.current,
            blankUpload.current,
            homeworkUpload.current,
          ] as const
          if (!raw.length) {
            e.target.value = ''
            return
          }
          // Snapshot bytes before clearing/remounting so mobile WebViews (WeChat/Android/iOS)
          // cannot reuse a stale temp camera file or drop the File handle.
          let picked: File[] = raw
          try {
            picked = await Promise.all(
              raw.map(async (file) =>
                file.size > 0 && file.size <= 20 * 1024 * 1024
                  ? new File([await file.arrayBuffer()], file.name, {
                      type: file.type,
                      lastModified: file.lastModified || Date.now(),
                    })
                  : file,
              ),
            )
          } catch {
            picked = raw
          }
          e.target.value = ''
          setFileInputKey((k) => k + 1)
          importFiles(picked, undefined, ...params)
        }}
      />
      <main
        className={
          (view === 'review' && active) || view === 'generate' || view === 'combine' ? 'wide' : ''
        }
      >
        {!storage && (
          <div className="warning">
            浏览器存储不可用或空间不足，当前更改可能无法保存。请在关闭页面前下载试卷。
          </div>
        )}
        {mergeNotice && (
          <div className="auto-merge-bar" role="status">
            <Sparkles />
            <span>
              已自动并入《<b>{mergeNotice.title}</b>》（共 {mergeNotice.totalPages} 页）·{' '}
              {mergeNotice.reason}
            </span>
            <button className="secondary small" onClick={undoAutoMerge}>
              <Split />
              拆为新试卷
            </button>
            <button className="icon" aria-label="关闭提示" onClick={() => setMergeNotice(undefined)}>
              <X />
            </button>
          </div>
        )}
        {view === 'blank' && active ? (
          isChild ? (
            <section className="panel empty">
              <h2>空白卷编辑仅家长可用</h2>
              <p>当前处于孩子学习模式，无法还原或编辑空白卷。请返回学习主页继续复习错题。</p>
              <button className="primary" onClick={() => go('home')}>
                返回学习主页
              </button>
            </section>
          ) : (
            <Blank
              exams={exams}
              key={active.id}
              exam={active}
              initialPage={openPage?.id === active.id ? openPage.page : 0}
              initialPageSeq={openPage?.id === active.id ? openPage.seq : 0}
              update={update}
              append={() => upload(true, false, true)}
              splitPage={(i) => handleSplitPage(active, i)}
              back={() =>
                go(origin.current || 'home', origin.current === 'papers' || origin.current === 'book')
              }
            />
          )
        ) : view === 'review' && active ? (
          <Review
            key={active.id}
            exam={active}
            isChild={isChild}
            initialPage={openPage?.id === active.id ? openPage.page : 0}
            initialQuestionId={openPage?.id === active.id ? openPage.questionId : undefined}
            initialPageSeq={openPage?.id === active.id ? openPage.seq : 0}
            blank={() => openBlankFromOriginal(active, 'review/' + active.id)}
            splitPage={isChild ? undefined : (i) => handleSplitPage(active, i)}
            retry={async (
              next = active,
              pages = Object.keys(next.scan?.failures || {}).map(Number),
              refresh = false,
              mode,
            ) => {
              if (busy) return
              try {
                await scanPages(next, pages, update, setBusy, refresh, mode)
              } finally {
                setBusy('')
              }
            }}
            back={() => go(origin.current || 'home', origin.current === 'book' || origin.current === 'papers')}
            update={update}
            fail={fail}
            append={() => upload(true, false, false, isChild || active.gradingMode === 'homework')}
            autoRead={autoRead.current === active.id}
            generate={async (record, only) => {
              autoRead.current = ''
              const picked = active.questions.filter((q) => q.selected)
              let nextActive = active
              let savedCount = 0
              if (record) {
                try {
                  setBusy('正在收录错题…')
                  const saved = await saveEntries(
                    picked.map((q) => ({ exam: active, q })),
                    setBusy,
                  )
                  savedCount = new Set(saved.values()).size
                  if (!savedCount) throw new Error('没有已成功收录的错题。')
                  nextActive = {
                    ...active,
                    savedToBook: true,
                    questions: active.questions.map((q) => {
                      const savedId = saved.get(q.id)
                      if (!savedId) return q
                      return {
                        ...q,
                        sourceId: savedId,
                        ai: q.ai ? { ...q.ai, saved: true } : q.ai,
                      }
                    }),
                  }
                  update(nextActive)
                } catch (e) {
                  fail(
                    e instanceof Error
                      ? '收录失败，请重试。' + e.message
                      : '收录失败，请重试。',
                  )
                  return
                } finally {
                  setBusy('')
                }
              }
              if (only) {
                const sub = normalizeSubject(active.subject)
                historyState.current = {
                  subject: sub,
                  archived: false,
                  period: 'all',
                  fromDate: '',
                  toDate: '',
                  topic: '',
                  sourceFilter: '',
                  search: '',
                  pickLimit: historyState.current?.pickLimit ?? 10,
                  chosen: [],
                  scrollY: 0,
                  filtersOpen: false,
                }
                setBookNav((prev) => ({
                  subject: sub,
                  seq: (prev?.seq || 0) + 1,
                }))
                setNotice(`已存入 ${savedCount} 道${active.subject}错题到错题本`)
                go('book')
                return
              }
              if (!nextActive.settings)
                update({
                  ...nextActive,
                  savedToBook: record || nextActive.savedToBook,
                  settings: defaultOptions(nextActive.name, nextActive.subject),
                })
              origin.current = 'review/' + active.id
              go('generate/' + active.id)
            }}
          />
        ) : (view === 'generate' && active?.settings && items.length) ||
          (view === 'combine' && combined.length) ? (
          <Generate
            items={items}
            exams={exams}
            options={generateOptions}
            combined={!active}
            isChild={isChild}
            done={() => {
              if (active?.settings && archiveCategory(active) === 'generated') {
                const name = active.settings.title.trim() || active.name
                const saved = {
                  ...active,
                  name,
                  settings: { ...active.settings, title: name },
                  updated: Date.now(),
                }
                update(saved)
                if (session?.user?.id) schedulePaperPush(saved, true, isChild)
              }
              setCombined([])
              go('home')
            }}
            fail={fail}
            back={() => {
              if (active?.settings && archiveCategory(active) === 'generated' && session?.user?.id) {
                schedulePaperPush(active, true, isChild)
              }
              const dest =
                active && archiveCategory(active) === 'original'
                  ? 'review/' + active.id
                  : origin.current || 'book'
              go(dest, dest === 'book' || dest === 'papers')
            }}
            refreshStems={
              !isChild && active && active.kind === 'history'
                ? (updates) => {
                    const nextPages = [...active.pages]
                    const nextQuestions = active.questions.map((q) => {
                      const nextPrompt = q.sourceId ? updates.get(q.sourceId) : undefined
                      if (!nextPrompt) return q
                      if (q.textOnly && nextPages[q.page]) {
                        try {
                          nextPages[q.page] = textPage(nextPrompt)
                        } catch {}
                      }
                      return { ...q, text: nextPrompt }
                    })
                    update({ ...active, pages: nextPages, questions: nextQuestions })
                    setNotice(`已刷新 ${updates.size} 道题的最新题干`)
                  }
                : undefined
            }
            change={(options) => {
              if (active) update({ ...active,
                 name:archiveCategory(active)==='generated' ? options.title.trim()||active.name : active.name, settings: options })
              else setOpt(options)
            }}
            reorder={(next) => {
              if (active)
                update({
                  ...active,
                  questions: [
                    ...next.map((item) => item.q),
                    ...active.questions.filter((q) => !q.selected),
                  ],
                })
              else setCombined(next)
            }}
          />
        ) : view === 'book' && session ? (
          <History
            exams={exams}
            isChild={isChild}
            initialSubject={bookNav?.subject}
            initialSubjectSeq={bookNav?.seq || 0}
            savedState={historyState.current}
            onStateChange={(state) => {
              historyState.current = state
            }}
            open={(targetId, page, questionId) => {
              if (page !== undefined || questionId) {
                setOpenPage((prev) => ({
                  id: targetId,
                  page: page ?? 0,
                  questionId,
                  seq: (prev?.seq || 0) + 1,
                }))
              }
              open(targetId, false)
            }}
            upload={() => upload()}
            fail={fail}
            build={(exam) => {
              update(exam)
              origin.current = 'book'
              go('generate/' + exam.id)
            }}
          />
        ) : view === 'book' ? (
          <Notebook
            exams={exams}
            open={(targetId) => open(targetId, false)}
            upload={() => upload()}
            initial={combined.filter((i) =>
              exams.some((e) => e.questions.some((q) => q.id === i.q.id && q.selected)),
            )}
            combine={(list) => {
              const sub = list[0]?.exam.subject || '数学'
              setCombined(list)
              setOpt(defaultOptions(sub + '错题练习卷', sub))
              go('combine')
            }}
          />
        ) : (
          <Home
            key={view + (isChild ? '-child' : '')}
            all={view === 'papers'}
            isChild={isChild}
            initialCategory={isChild && archiveCat === 'blank' ? 'original' : archiveCat}
            savedArchive={view === 'papers' ? archiveState.current : undefined}
            onArchiveChange={
              view === 'papers'
                ? (state) => {
                    archiveState.current = state
                  }
                : undefined
            }
            blank={(e?: Exam) => {
              if (e) openBlankFromOriginal(e, view === 'papers' ? 'papers' : 'home')
              else upload(false, false, true)
            }}
            homework={session?.ai?.vision ? () => upload(false, false, false, true) : undefined}
            handwriting={session ? () => upload(false, true) : undefined}
            {...{ exams, open, files }}
            upload={() => upload()}
            library={(cat) => {
              if (cat) {
                setArchiveCat(cat)
                if (archiveState.current) archiveState.current = { ...archiveState.current, category: cat, examples: false }
              }
              go('papers')
            }}
            notebook={() => go('book')}
            merge={handleMergePapers}
            remove={(e) => {
              setTarget(e)
              setPopup('remove')
            }}
            rename={(e) => {
              setTarget(e)
              setName(e.name)
              setPopup('rename')
            }}
          />
        )}
      </main>
      {pendingBatch && (
        <GroupModal
          batch={pendingBatch}
          exams={isChild ? exams.filter((x) => x.gradingMode === 'homework') : exams}
          close={() => setPendingBatch(undefined)}
          confirm={(groups) => {
            const batch = pendingBatch
            setPendingBatch(undefined)
            applyGroupPlan(batch, groups)
          }}
        />
      )}
      {popup === 'help' && <Help close={close} />}
      {popup === 'profile' && session && (
        <Profile
          exams={exams}
          active={active}
          close={close}
          openAdmin={isAdmin ? () => setPopup('admin') : undefined}
          restore={(paper) => {
            update(paper)
            close()
            const cat = archiveCategory(paper)
            go((cat === 'blank' ? 'blank/' : cat === 'generated' ? 'generate/' : 'review/') + paper.id)
          }}
        />
      )}
      {popup === 'admin' && isAdmin && <AdminConsole close={close} />}
      {popup === 'profile' && !session && (
        <Popup title="本地工作区" close={close}>
          <div className="profile">
            <img src="/avatar.svg" alt="" />
            <div>
              <h3>本地用户</h3>
              <p>
                <HardDrive />
                共保存 {exams.length} 份试卷
              </p>
            </div>
          </div>
          <p>
            试卷在当前设备的浏览器中识别和存储，不会上传到服务器。切换设备或清除浏览器数据后，记录将不可用。
          </p>
          <div className="actions end">
            <button
              className="primary"
              onClick={() => {
                close()
                go('papers')
              }}
            >
              管理试卷归档
            </button>
          </div>
        </Popup>
      )}
      {popup === 'remove' && target && (
        <Popup title={target.sample ? '重置示例' : '删除试卷'} close={close}>
          <p>
            确定{target.sample ? '重置' : '删除'}《{target.name}
            》吗？
            {session
              ? '已入库错题将保留，本机原卷的修改无法恢复。'
              : '本地保存的修改和对应错题会一起移除，无法恢复。'}
          </p>
          <div className="actions end">
            <button onClick={close}>取消</button>
            <button className="primary red" onClick={() => remove(target)}>
              确认{target.sample ? '重置' : '删除'}
            </button>
          </div>
        </Popup>
      )}
      {popup === 'rename' && target && (
        <Popup title="重命名试卷" close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (name.trim()) {
                update({ ...target, name: name.trim(),settings:target.settings&&archiveCategory(target)==='generated'?{...target.settings,title:name.trim()}:target.settings })
                close()
              }
            }}
          >
            <input
              aria-label="新名称"
              autoFocus
              value={name}
              maxLength={45}
              onChange={(e) => setName(e.target.value)}
            />
            <div className="actions end">
              <button type="button" onClick={close}>
                取消
              </button>
              <button className="primary" disabled={!name.trim()}>
                保存
              </button>
            </div>
          </form>
        </Popup>
      )}
      {busy && (
        <dialog
          ref={(el) => {
            if (el && !el.open) el.showModal()
          }}
          onCancel={(e) => e.preventDefault()}
        >
          <div className="progress">
            <LoaderCircle className="spin" />
            <h3>{busy}</h3>
            <p>
              <ShieldCheck />
              {busy.includes('AI 批改')
                ? '视觉模型正在逐题审题、核对算式与图示并批改对错'
                : busy.includes('核验')
                  ? '视觉模型分析整页，核验后自动保存错题'
                  : busy.includes('分套') || busy.includes('学科与页序')
                    ? '视觉模型正在识别卷头、学科与页码并自动分套'
                    : busy.includes('收录')
                      ? '仅保存所选题图和文字'
                      : '在本地处理，请稍候'}
            </p>
          </div>
        </dialog>
      )}
      {error && (
        <div role="alert" className="toast">
          {error}
          <button className="icon" aria-label="关闭" onClick={() => fail('')}>
            <X />
          </button>
        </div>
      )}
      {!error && notice && (
        <div role="status" className="toast is-ok">
          {notice}
          <button className="icon" aria-label="关闭" onClick={() => setNotice('')}>
            <X />
          </button>
        </div>
      )}
    </>
  )
}
class WorkspaceBoundary extends Component<{children:ReactNode},{failed:boolean}>{
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  componentDidCatch(error:Error){console.error('拾题页面渲染中断',error.name,error.stack?.split('\n').slice(1,5).join('\n'))}
  render(){return this.state.failed?<main><section className="panel empty" role="alert"><h2>页面显示中断</h2><p>可重新打开当前页面，或返回工作台检查已保存的试卷。</p>
    <button className="primary" onClick={()=>location.reload()}>重新打开</button>
    <button className="secondary" onClick={()=>{location.hash='home';this.setState({failed:false})}}>返回工作台</button>
  </section></main>:this.props.children}
}
createRoot(document.getElementById('root')!).render(
  <AuthGate>
    <WorkspaceBoundary><App /></WorkspaceBoundary>
  </AuthGate>,
)
