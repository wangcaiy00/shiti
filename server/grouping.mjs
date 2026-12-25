import sharp from 'sharp'
import { structured } from './vision.mjs'
import { requireThat as check } from './deepseek.mjs'

export const PRIMARY_SUBJECTS = ['数学', '语文', '英语']

export function normalizeSubject(raw, fallback = '数学') {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (s.includes('数') || /math/i.test(s)) return '数学'
  if (s.includes('英') || /english/i.test(s)) return '英语'
  if (s.includes('语') || /chinese/i.test(s)) return '语文'
  return PRIMARY_SUBJECTS.includes(fallback) ? fallback : '数学'
}

const genericName = /^(?:IMG|DSC|PXL|Screenshot|mmexport|wx_camera|微信图片|图片|未命名|scan|photo|image)/i

export function cleanTitle(raw, fallback = '') {
  const s = (typeof raw === 'string' ? raw : '')
    .replace(/\s+/g, ' ')
    .replace(/[\\/:*?"<>|]/g, '')
    .trim()
    .slice(0, 45)
  if (!s || genericName.test(s)) return fallback
  return s
}

const intOrNull = (v) =>
  Number.isInteger(v) && v > 0 && v <= 200
    ? v
    : typeof v === 'string' && /^[1-9]\d{0,2}$/.test(v.trim())
      ? Number(v.trim())
      : null

const str = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

export function readPageMeta(raw, fallbackSubject = '数学') {
  check(raw && typeof raw === 'object', 502, '页面识别结果格式有误。')
  const confidence = Number.isFinite(raw.confidence)
    ? Math.max(0, Math.min(1, Number(raw.confidence)))
    : 0.7
  return {
    subject: normalizeSubject(raw.subject, fallbackSubject),
    paperTitle: cleanTitle(raw.paperTitle),
    headerFooter: str(raw.headerFooter, 80),
    pageNo: intOrNull(raw.pageNo),
    pageTotal: intOrNull(raw.pageTotal),
    sectionStart: str(raw.sectionStart, 40),
    sectionEnd: str(raw.sectionEnd, 40),
    firstQNum: intOrNull(raw.firstQNum),
    lastQNum: intOrNull(raw.lastQNum),
    hasHeader: Boolean(raw.hasHeader),
    layoutStyle: str(raw.layoutStyle, 40),
    confidence,
  }
}

const inspectPrompt = `你正在帮小学生整理连续拍照或批量上传的试卷图片。请快速观察这一页图片，只提取版面和归档元信息（不需要逐题解题），严格返回 JSON，不要 Markdown：
{
  "subject": "数学|语文|英语",
  "paperTitle": "印刷在卷头的大标题，如 三年级数学上册第三单元测试卷；若本页只是续页没有主标题则填空字符串",
  "headerFooter": "页眉或页脚文字，如 第2页 共4页、语文期末测试卷；没有则填空字符串",
  "pageNo": 印刷页码整数或null,
  "pageTotal": 印刷总页数整数或null,
  "sectionStart": "本页最前面的大题标题或编号，如 一、填空题 或 三、计算；无则空字符串",
  "sectionEnd": "本页最后面的大题标题或编号；无则空字符串",
  "firstQNum": 本页第一个小题阿拉伯数字编号或null,
  "lastQNum": 本页最后一个小题阿拉伯数字编号或null,
  "hasHeader": true或false（页面顶部是否有主卷头、考试标题或姓名/班级栏，通常是整套卷的第1页）,
  "layoutStyle": "简短版式特征，如 双栏打印卷、单栏A4卷、练习册拍照、口算卡",
  "confidence": 0到1的小数
}
注意：subject 只能是 "数学"、"语文"、"英语" 之一。不要把学生手写涂鸦当成卷头标题。`

const groupPrompt = `你正在把新上传的试卷图片归档成“一套一套的完整试卷”。
输入包含：
- uploaded：本次新上传的页面列表（每项有 index、fileName、pdfGroup、meta）
- candidates：最近几小时内已存在的同类型试卷（每项有 id、name、subject、updatedAgoMin、pageCount、pagesMeta）
- mode："original"（原始试卷）或 "blank"（空白试卷）

判断原则：
1. 严禁把不同学科（数学/语文/英语）的页面合并到同一套试卷，也不能把某学科页面并入另一学科的候选试卷！
2. 来自同一个 pdfGroup（同一 PDF 文件）的页面默认属于同一套，保持原顺序。
3. 判断多张新图是否属于同一套试卷：看学科是否一致、paperTitle/headerFooter 是否匹配、pageNo 是否递增、前页 lastQNum/sectionEnd 与后页 firstQNum/sectionStart 是否衔接、layoutStyle 是否一致；若出现新的 hasHeader=true 且明显是另一套卷标题或题号重新从 1 开始，则应拆成独立的一套！
4. 判断新图是否应并入某份最近候选试卷（action="append"）：
   - 必须学科完全相同，且仅适用于刚刚连续分批拍照的真正续页（例如几分钟前刚传了第1页，现在补传第2页）；
   - **严禁重复并入**：若新图识别到的印刷页码 pageNo 在候选试卷的 pagesMeta 中已经存在（例如候选卷已有第 153、154 页，新上传的仍是第 153、154 页），或新图本身已是一套完整的新上传，说明用户是在重新上传，**必须 action="create" 新建独立一套**，绝不可 append！
   - 若新图明显是一套新卷的第1页（hasHeader=true 且 pageNo=1 或不同标题），应 action="create" 新建一套！
5. 同一套内的 pageIndices 按正确阅读页序排列（首页/hasHeader=true 在前，pageNo 从小到大，或题号衔接顺序）。
6. 标题（title）优先采用该套首页识别到的 paperTitle；没有则用「学科 + 试卷/练习卷」。

只返回 JSON：
{
  "groups": [
    {
      "action": "append" 或 "create",
      "targetExamId": "当 action 为 append 时填候选试卷 id，否则空字符串",
      "title": "试卷名称（不超过40字）",
      "subject": "数学|语文|英语",
      "pageIndices": [0, 1],
      "insertAt": "end" 或 "start" 或 "sorted",
      "confidence": 0.9,
      "reason": "不超过28字的一句话合并或分套理由"
    }
  ]
}
必须保证 uploaded 中每一个 index（0 到 N-1）在所有 groups 的 pageIndices 中恰好出现一次，不能遗漏也不能重复。`

export function sortPageIndices(indices, metas) {
  return [...indices].sort((a, b) => {
    const ma = metas[a],
      mb = metas[b]
    if (!ma || !mb) return a - b
    if (ma.pageNo != null && mb.pageNo != null && ma.pageNo !== mb.pageNo)
      return ma.pageNo - mb.pageNo
    if (ma.hasHeader !== mb.hasHeader) return ma.hasHeader ? -1 : 1
    if (ma.firstQNum != null && mb.firstQNum != null && ma.firstQNum !== mb.firstQNum)
      return ma.firstQNum - mb.firstQNum
    return a - b
  })
}

export function sortExistingAndAdded(existingMetas, addedMetas, insertAt = 'end') {
  const tagged = [
    ...existingMetas.map((meta, i) => ({ kind: 'existing', i, meta })),
    ...addedMetas.map((meta, i) => ({ kind: 'added', i, meta })),
  ]
  if (insertAt === 'start') {
    return [
      ...addedMetas.map((_, i) => ({ kind: 'added', i })),
      ...existingMetas.map((_, i) => ({ kind: 'existing', i })),
    ]
  }
  if (insertAt === 'sorted') {
    const allHavePageNo = tagged.every((t) => t.meta?.pageNo != null)
    const allDistinct =
      allHavePageNo && new Set(tagged.map((t) => t.meta.pageNo)).size === tagged.length
    if (allDistinct) {
      return [...tagged]
        .sort((a, b) => a.meta.pageNo - b.meta.pageNo)
        .map(({ kind, i }) => ({ kind, i }))
    }
  }
  return [
    ...existingMetas.map((_, i) => ({ kind: 'existing', i })),
    ...addedMetas.map((_, i) => ({ kind: 'added', i })),
  ]
}

function defaultTitle(subject, indices, metas, pages) {
  for (const idx of indices) {
    const t = cleanTitle(metas[idx]?.paperTitle)
    if (t) return t
  }
  for (const idx of indices) {
    const t = cleanTitle(pages[idx]?.fileName)
    if (t) return t
  }
  return subject + '试卷'
}

/**
 * Validate and enforce hard domain invariants on any grouping plan:
 * - No cross-subject merges (ever)
 * - Every uploaded index 0..N-1 appears exactly once
 * - Smart autoApply decision (auto-apply only when single, clear, high-confidence)
 */
export function validatePlan(rawPlan, pages, metas, candidates = []) {
  const n = pages.length
  const candidateMap = new Map(candidates.map((c) => [c.id, c]))
  const seen = new Set()
  const groups = []

  const rawGroups = Array.isArray(rawPlan?.groups) ? rawPlan.groups : []
  for (const g of rawGroups) {
    if (!g || !Array.isArray(g.pageIndices)) continue
    const validIndices = []
    for (const rawIdx of g.pageIndices) {
      const idx = Number(rawIdx)
      if (Number.isInteger(idx) && idx >= 0 && idx < n && !seen.has(idx)) {
        seen.add(idx)
        validIndices.push(idx)
      }
    }
    if (!validIndices.length) continue

    // Hard guardrail: split any group that mixes different subjects.
    const bySubject = new Map()
    for (const idx of validIndices) {
      const sub = normalizeSubject(metas[idx]?.subject, normalizeSubject(g.subject))
      if (!bySubject.has(sub)) bySubject.set(sub, [])
      bySubject.get(sub).push(idx)
    }

    for (const [subject, subIndices] of bySubject.entries()) {
      const target =
        g.action === 'append' && typeof g.targetExamId === 'string'
          ? candidateMap.get(g.targetExamId)
          : undefined
      // Hard guardrails:
      // 1) Never append to a candidate of a different subject.
      // 2) Never append when uploaded pages repeat an existing pageNo or fileName already in target
      //    (re-uploading the same pages must create a fresh exam, never pile duplicates onto an old one!).
      // 3) Never append into a stale exam (> 15 minutes since its last page was added).
      const existingPageNos = new Set(
        (target?.pagesMeta || []).map((m) => m?.pageNo).filter((n) => Number.isInteger(n)),
      )
      const existingFileNames = new Set(
        (target?.fileNames || []).map((f) => String(f || '').trim().toLowerCase()).filter(Boolean),
      )
      const dupPageNo = subIndices.some((i) => {
        const pn = metas[i]?.pageNo
        return Number.isInteger(pn) && existingPageNos.has(pn)
      })
      const dupFileName = subIndices.some((i) => {
        const fn = String(pages[i]?.fileName || '').trim().toLowerCase()
        if (!fn || !existingFileNames.has(fn)) return false
        const pn = metas[i]?.pageNo
        return !(Number.isInteger(pn) && existingPageNos.size > 0 && !existingPageNos.has(pn))
      })
      const staleTarget = Boolean(target && target.updatedAgoMin > 15)
      const canAppend =
        !!target &&
        !staleTarget &&
        !dupPageNo &&
        !dupFileName &&
        normalizeSubject(target.subject, '') === subject &&
        target.pageCount + subIndices.length <= 20

      const allSamePdf =
        subIndices.every((i) => pages[i]?.pdfGroup) &&
        new Set(subIndices.map((i) => pages[i].pdfGroup)).size === 1
      const ordered = allSamePdf ? subIndices : sortPageIndices(subIndices, metas)
      const confidence = Number.isFinite(g.confidence)
        ? Math.max(0, Math.min(1, Number(g.confidence)))
        : 0.75

      groups.push({
        action: canAppend ? 'append' : 'create',
        targetExamId: canAppend ? target.id : '',
        title: canAppend
          ? target.name
          : cleanTitle(g.title) || defaultTitle(subject, ordered, metas, pages),
        subject,
        pageIndices: ordered,
        insertAt: ['start', 'end', 'sorted'].includes(g.insertAt) ? g.insertAt : 'end',
        confidence: bySubject.size > 1 ? Math.min(confidence, 0.72) : confidence,
        reason:
          bySubject.size > 1
            ? `已按学科自动拆分为${subject}卷`
            : str(g.reason, 60) || (canAppend ? `与《${target.name}》同学科且页面接续` : '识别为独立试卷'),
      })
    }
  }

  // Catch any pages the LLM accidentally omitted.
  const missing = []
  for (let i = 0; i < n; i++) if (!seen.has(i)) missing.push(i)
  if (missing.length) {
    const bySub = new Map()
    for (const i of missing) {
      const sub = normalizeSubject(metas[i]?.subject)
      if (!bySub.has(sub)) bySub.set(sub, [])
      bySub.get(sub).push(i)
    }
    for (const [subject, idxs] of bySub.entries()) {
      const ordered = sortPageIndices(idxs, metas)
      groups.push({
        action: 'create',
        targetExamId: '',
        title: defaultTitle(subject, ordered, metas, pages),
        subject,
        pageIndices: ordered,
        insertAt: 'end',
        confidence: 0.6,
        reason: '未归组页面，已按学科单独建档',
      })
    }
  }

  // Decide whether to apply silently (with undo) or open visual confirmation modal.
  let autoApply = false
  if (groups.length === 1) {
    const only = groups[0]
    const allFromOnePdf =
      pages.every((p) => p.pdfGroup) && new Set(pages.map((p) => p.pdfGroup)).size === 1
    if (allFromOnePdf && only.action === 'create') {
      autoApply = true
    } else if (only.action === 'create' && candidates.length === 0) {
      autoApply = only.confidence >= 0.75 || pages.length === 1
    } else if (only.action === 'append') {
      // Never silently append if the uploaded page explicitly looks like page 1 with a full header,
      // or if target already has multiple pages and the user uploaded a multi-page batch.
      const target = candidateMap.get(only.targetExamId)
      const looksLikeNewCover = only.pageIndices.some(
        (i) => metas[i]?.hasHeader && metas[i]?.pageNo === 1,
      )
      const bothMultiPage = Boolean(target && target.pageCount >= 2 && only.pageIndices.length >= 2)
      autoApply = !looksLikeNewCover && !bothMultiPage && only.confidence >= 0.85
    } else {
      // Single create while candidates exist: auto-apply if high confidence.
      autoApply = only.confidence >= 0.82
    }
  }

  return { autoApply, groups, pageMetas: metas }
}

/**
 * Deterministic fallback when LLM grouping call fails or is unavailable.
 */
export function heuristicPlan(pages, metas, candidates = []) {
  const groups = []
  const byBucket = new Map()

  for (let i = 0; i < pages.length; i++) {
    const meta = metas[i]
    const subject = normalizeSubject(meta?.subject)
    const pdfKey = pages[i]?.pdfGroup ? 'pdf:' + pages[i].pdfGroup : 'sub:' + subject
    if (!byBucket.has(pdfKey)) byBucket.set(pdfKey, [])
    byBucket.get(pdfKey).push(i)
  }

  for (const [bucket, idxs] of byBucket.entries()) {
    const subject = normalizeSubject(metas[idxs[0]]?.subject)
    const isPdf = bucket.startsWith('pdf:')
    const ordered = isPdf ? idxs : sortPageIndices(idxs, metas)
    const firstMeta = metas[ordered[0]]

    // Check if there's a very recent same-subject candidate that clearly continues.
    const match =
      !isPdf &&
      candidates.find((c) => {
        if (normalizeSubject(c.subject, '') !== subject) return false
        if (c.pageCount + ordered.length > 20) return false
        if (c.updatedAgoMin > 15) return false
        if (firstMeta?.hasHeader && firstMeta?.pageNo === 1) return false
        const existingPageNos = new Set(
          (c.pagesMeta || []).map((m) => m?.pageNo).filter((n) => Number.isInteger(n)),
        )
        if (ordered.some((i) => Number.isInteger(metas[i]?.pageNo) && existingPageNos.has(metas[i].pageNo)))
          return false
        if (firstMeta?.pageNo && firstMeta.pageNo > c.pageCount) return true
        if (firstMeta && !firstMeta.hasHeader && c.updatedAgoMin <= 10) return true
        return false
      })

    if (match) {
      groups.push({
        action: 'append',
        targetExamId: match.id,
        title: match.name,
        subject,
        pageIndices: ordered,
        insertAt: 'sorted',
        confidence: firstMeta?.pageNo ? 0.86 : 0.72,
        reason: firstMeta?.pageNo
          ? `同学科${subject}，页码接续《${match.name}》`
          : `同学科${subject}且无新卷头，疑似《${match.name}》续页`,
      })
    } else {
      groups.push({
        action: 'create',
        targetExamId: '',
        title: defaultTitle(subject, ordered, metas, pages),
        subject,
        pageIndices: ordered,
        insertAt: 'end',
        confidence: isPdf ? 0.96 : 0.8,
        reason: isPdf ? '同一 PDF 文件按原页序归档' : `识别为${subject}独立试卷`,
      })
    }
  }

  return validatePlan({ groups }, pages, metas, candidates)
}

async function normalizeThumb(url) {
  check(
    typeof url === 'string' && /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/=]+$/.test(url),
    400,
    '图片格式不正确。',
  )
  const buf = Buffer.from(url.slice(23), 'base64')
  const img = sharp(buf, { limitInputPixels: 2400 * 2400 })
  const meta = await img.metadata().catch(() => null)
  check(meta?.format === 'jpeg' && meta.width <= 2400 && meta.height <= 2400, 400, '无法读取图片。')
  if (Math.max(meta.width, meta.height) <= 960) return url
  const resized = await img
    .resize({ width: 960, height: 960, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer()
  return 'data:image/jpeg;base64,' + resized.toString('base64')
}

async function mapLimited(items, limit, fn) {
  const out = new Array(items.length)
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

export async function groupPages(model, body) {
  check(model.vision && model.apiKey, 503, '未启用视觉模型。')
  check(
    Array.isArray(body?.pages) && body.pages.length >= 1 && body.pages.length <= 20,
    400,
    '待分套页面数量无效（1–20 页）。',
  )
  const mode = body.mode === 'blank' ? 'blank' : 'original'
  const pages = body.pages.map((p, i) => ({
    index: i,
    url: p?.url,
    fileName: str(p?.fileName, 60),
    pdfGroup: str(p?.pdfGroup, 40),
    fallbackSubject: normalizeSubject(p?.fallbackSubject),
  }))
  const candidates = Array.isArray(body.candidates)
    ? body.candidates
        .slice(0, 8)
        .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
        .map((c) => ({
          id: str(c.id, 80),
          name: str(c.name, 45),
          subject: normalizeSubject(c.subject),
          updatedAgoMin: Number.isFinite(c.updatedAgoMin) ? Math.max(0, Math.round(c.updatedAgoMin)) : 999,
          pageCount: Number.isInteger(c.pageCount) ? Math.max(1, c.pageCount) : 1,
          pagesMeta: Array.isArray(c.pagesMeta) ? c.pagesMeta.slice(0, 20) : [],
          fileNames: Array.isArray(c.fileNames) ? c.fileNames.slice(0, 20).map((f) => str(f, 60)) : [],
        }))
    : []

  const onePdf =
    pages.length > 1 &&
    pages.every((p) => p.pdfGroup) &&
    new Set(pages.map((p) => p.pdfGroup)).size === 1

  const fallbackMeta = (p) =>
    readPageMeta(
      { subject: p.fallbackSubject, paperTitle: cleanTitle(p.fileName), confidence: 0.5 },
      p.fallbackSubject,
    )
  const inspectOne = async (p) => {
    try {
      const thumb = await normalizeThumb(p.url)
      return await structured(
        model,
        inspectPrompt,
        { 文件名参考: p.fileName || '未命名', 顺序号: p.index + 1 },
        (raw) => readPageMeta(raw, p.fallbackSubject),
        thumb,
      )
    } catch {
      return fallbackMeta(p)
    }
  }

  // Fast path: all pages from one single PDF & no candidates -> only inspect page 1 for title & subject.
  if (onePdf && candidates.length === 0) {
    const firstMeta = await inspectOne(pages[0])
    const metas = pages.map((p, i) =>
      i === 0 ? firstMeta : { ...fallbackMeta(p), subject: firstMeta.subject, pageNo: i + 1 },
    )
    const subject = firstMeta.subject
    return validatePlan(
      {
        groups: [
          {
            action: 'create',
            targetExamId: '',
            title: defaultTitle(
              subject,
              pages.map((_, i) => i),
              metas,
              pages,
            ),
            subject,
            pageIndices: pages.map((_, i) => i),
            insertAt: 'end',
            confidence: 0.96,
            reason: '同一 PDF 文件自动按原页序成套归档',
          },
        ],
      },
      pages,
      metas,
      candidates,
    )
  }

  // Stage 1: Inspect each uploaded page in parallel (max 3 concurrent) with compact 960px thumbs.
  const metas = await mapLimited(pages, 3, inspectOne)

  // Fast path: 1 page & no recent candidates -> no second LLM call needed!
  if (pages.length === 1 && candidates.length === 0) {
    return validatePlan(
      {
        groups: [
          {
            action: 'create',
            targetExamId: '',
            title: cleanTitle(metas[0].paperTitle) || defaultTitle(metas[0].subject, [0], metas, pages),
            subject: metas[0].subject,
            pageIndices: [0],
            insertAt: 'end',
            confidence: Math.max(0.85, metas[0].confidence),
            reason: metas[0].paperTitle ? `识别到卷头《${metas[0].paperTitle}》` : `识别为${metas[0].subject}试卷`,
          },
        ],
      },
      pages,
      metas,
      candidates,
    )
  }

  // Stage 2: Pure-text LLM grouping & ordering over structured metadata (fast & cheap).
  try {
    const rawPlan = await structured(
      model,
      groupPrompt,
      {
        mode,
        uploaded: pages.map((p, i) => ({
          index: i,
          fileName: p.fileName,
          pdfGroup: p.pdfGroup || null,
          meta: metas[i],
        })),
        candidates,
      },
      (data) => {
        check(data && Array.isArray(data.groups) && data.groups.length > 0, 502, '分组结果为空。')
        return data
      },
    )
    return validatePlan(rawPlan, pages, metas, candidates)
  } catch {
    return heuristicPlan(pages, metas, candidates)
  }
}
