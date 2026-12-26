import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { needsReadings, normalizePromptSlot, rebuildPaper } from '../src/responseSlots.mjs'
import { loadProof } from './proofs.mjs'
import { originals } from './sources.mjs'
import { layout, teach } from './workbook.mjs'
import { hasLegacyPaperLayout, hasLegacyFigureCrop, markLegacyFigureCrop } from '../src/figure-cache.mjs'
import { groupPages } from './grouping.mjs'
import { structured } from './vision.mjs'
import { boundaryPlans } from './structure.mjs'
import { compositeCrop, questionRect } from './crop.mjs'
import { grade, gradeBoundary, checkedVariants } from './grading.mjs'
import { variations, requireThat as check } from './deepseek.mjs'

const hash = (value) => createHash('sha256').update(value).digest('hex')
const validId = (x) => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(x)
const SCAN_VERSION = 14
const inFlight = new Map()
function manuallyCorrect(q, decisions) {
  return (
    Array.isArray(decisions) &&
    decisions
      .slice(0, 60)
      .some(
        (d) =>
          d &&
          d.sourceNumber === q.sourceNumber &&
          Number.isFinite(d.x) &&
          Number.isFinite(d.y) &&
          Math.abs(d.x - q.rect.x) < 0.08 &&
          Math.abs(d.y - q.rect.y) < 0.05,
      )
  )
}
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
export function local(db, owner, model, limit) {
  const files = originals(db, owner)
  const one = (s, ...p) => db.prepare(s).get(owner, ...p)
  const run = (s, ...p) => db.prepare(s).run(owner, ...p)
  const log = (id, action, note = '') =>
    run('INSERT INTO practice_log VALUES(?,?,?,?,?)', id, Date.now(), action, note)
  function enrich(items) {
    if (!items.length) return
    const ids = items.map((i) => i.id)
    const placeholders = ids.map(() => '?').join(',')
    const annRows = db
      .prepare('SELECT id,detail,digest FROM annotations WHERE owner=? AND id IN (' + placeholders + ')')
      .all(owner, ...ids)
    const annById = new Map(annRows.map((r) => [r.id, r]))
    const digests = [...new Set(annRows.map((r) => r.digest).filter(Boolean))]
    const origByDigest = new Map()
    if (digests.length) {
      const dPh = digests.map(() => '?').join(',')
      for (const r of db
        .prepare(
          'SELECT digest,MIN(original) AS original FROM scan_files WHERE owner=? AND digest IN (' +
            dPh +
            ') GROUP BY digest',
        )
        .all(owner, ...digests)) {
        origByDigest.set(r.digest, r.original)
      }
    }
    const eventsById = new Map()
    for (const r of db
      .prepare(
        'SELECT id,action,time,note FROM (SELECT id,action,time,note,row_number() OVER (PARTITION BY id ORDER BY time DESC,rowid DESC) AS rn FROM practice_log WHERE owner=? AND id IN (' +
          placeholders +
          ')) WHERE rn<=30 ORDER BY id,rn',
      )
      .all(owner, ...ids)) {
      let list = eventsById.get(r.id)
      if (!list) {
        list = []
        eventsById.set(r.id, list)
      }
      list.push({ action: r.action, time: r.time, note: r.note })
    }
    const statsById = new Map()
    for (const r of db
      .prepare(
        "SELECT id,count(*) FILTER (WHERE action IN ('识别错题','复核错题','再次出错','练习答错')) AS errors,count(*) FILTER (WHERE action='练习答对') AS wins,max(time) FILTER (WHERE action IN ('练习答对','练习答错','历史组卷','变式组卷')) AS last FROM practice_log WHERE owner=? AND id IN (" +
          placeholders +
          ') GROUP BY id',
      )
      .all(owner, ...ids)) {
      statsById.set(r.id, { errors: r.errors, wins: r.wins, last: r.last })
    }
    for (const item of items) {
      const row = annById.get(item.id)
      if (row) {
        const detail = JSON.parse(row.detail)
        item.ai = detail
        item.scan = row.digest
        item.original = origByDigest.get(row.digest)
        if (item.prompt !== detail.prompt) item.ai.verified = false
      }
      item.events = eventsById.get(item.id) || []
      item.stats = statsById.get(item.id) || { errors: 0, wins: 0, last: null }
    }
  }
  function practice({ ids, action, title }) {
    check(
      Array.isArray(ids) &&
        ids.length > 0 &&
        ids.length <= 20 &&
        ids.every(validId) &&
        ['历史组卷', '变式组卷', '练习答对', '练习答错'].includes(action) &&
        typeof title === 'string' &&
        title.length <= 80,
      400,
      '练习记录格式有误。',
    )
    return transaction(db, () => {
      for (const id of new Set(ids)) {
        check(one('SELECT id FROM mistakes WHERE owner=? AND id=?', id), 404, '找不到该错题。')
        log(id, action, title)
        if (action === '练习答错')
          db.prepare('UPDATE mistakes SET archived_at=NULL,updated_at=? WHERE owner=? AND id=?').run(
            Date.now(),
            owner,
            id,
          )
      }
      return { ok: true }
    })
  }
  function original(digest) {
    const row = one('SELECT image FROM scans WHERE owner=? AND digest=?', digest)
    check(row, 404, '找不到原卷。')
    return new Response(row.image, {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    })
  }
  async function proofread({ url, prompt }) {
    check(model.vision && model.apiKey, 503, '未启用视觉模型。')
    check(
      typeof prompt === 'string' &&
        prompt.length <= 5000 &&
        typeof url === 'string' &&
        /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/=]+$/.test(url),
      400,
      '题图或文字格式不正确。',
    )
    const meta = await sharp(Buffer.from(url.slice(23), 'base64'), { limitInputPixels: 2400 * 2400 })
      .metadata()
      .catch(() => null)
    check(meta?.format === 'jpeg', 400, '请检查题图。')
    return structured(
      model,
      '根据题图独立校对一道题的题干、选项和符号。排除作答与批改，不解题。勿臆造。返回 JSON {"prompt":"建议题干","note":"说明差异与不确定处"}。',
      { 待校对文字: prompt },
      (v) => {
        check(
          typeof v.prompt === 'string' &&
            v.prompt.trim() &&
            v.prompt.length <= 5000 &&
            typeof v.note === 'string' &&
            v.note.length <= 600,
          502,
          '校对内容缺失，请重试。',
        )
        return { prompt: v.prompt.trim(), note: v.note }
      },
      url,
    )
  }
  function confirm(id, digest, editedCrop = false) {
    const current = one('SELECT detail FROM annotations WHERE owner=? AND id=?', id)
    if (current) {
      if (editedCrop)
        db.prepare('UPDATE annotations SET detail=? WHERE owner=? AND id=?').run(
          JSON.stringify({ ...JSON.parse(current.detail), editedCrop: true }),
          owner,
          id,
        )
      return
    }
    if (!digest || typeof digest !== 'string') return
    const row = one('SELECT result FROM scans WHERE owner=? AND digest=?', digest)
    let q
    if (row) {
      const parsed = JSON.parse(row.result)
      q =
        parsed.items?.find((item) => item.id === id) ||
        Object.values(parsed.byMode || {})
          .flatMap((v) => v?.items || [])
          .find((item) => item.id === id)
    }
    if (!q) {
      const rows = db
        .prepare('SELECT result FROM scan_pairs WHERE owner=? AND (first=? OR second=?)')
        .all(owner, digest, digest)
      q = rows.flatMap((r) => JSON.parse(r.result).items).find((item) => item.id === id)
    }
    if (!q) return
    const detail = {
      ...q,
      editedCrop,
      basis: '人工复核收录',
      reason: q.verdict === 'wrong' ? q.reason : '人工确认错题',
      saved: true,
    }
    run(
      'INSERT OR IGNORE INTO annotations VALUES(?,?,?,?,?)',
      id,
      hash('manual:' + id),
      digest,
      JSON.stringify(detail),
    )
    log(id, '复核错题', q.basis)
  }
  function saveReadings(page, crops, { sourceId, name, pageNo, digest, mode }) {
    let added = 0
    const canonicalPrompt = (raw) => {
      const prompt = raw.normalize('NFC').replace(/\s+/g, ' ').trim()
      return /^[\d\s+−\-×*÷/=()_?]+$/.test(prompt) && !/\d\s+\d/.test(prompt)
        ? prompt
            .replace(/\s/g, '')
            .replaceAll('−', '-')
            .replace(/=(_+|\(\)|\?)?$/, '')
        : prompt
            .normalize('NFKC')
            .replace(/^\d{1,3}\s*(?:[、)）]|[.．](?!\d))\s*/, '')
            .replace(/[（(]\s*[)）]/g, '()')
            .replace(/[\s\u3000]+/g, '')
            .replace(/[。．.,，、；;：:!！?？]+$/g, '')
            .toLowerCase()
    }
    const findPrior = (q, crop) => {
      const canonical = canonicalPrompt(q.prompt)
      const fingerprint = hash(
        JSON.stringify(
          q.parts?.length
            ? [page.subject, digest, q.sourceNumber || canonical, q.pair || 'material']
            : [page.subject, q.diagram ? (crop ? hash(crop) : canonical) : canonical],
        ),
      )
      let prior = one(
        'SELECT id,digest,detail FROM annotations WHERE owner=? AND fingerprint=?',
        fingerprint,
      )
      if (!prior) {
        // Old versions could include an already-filled result in the prompt
        // or omit blank brackets on unit conversions. Match same source page & expression.
        const previous = db
          .prepare('SELECT id,digest,detail FROM annotations WHERE owner=? AND digest=?')
          .all(owner, digest)
        const text = q.originalReading?.prompt || q.prompt
        const normText = canonicalPrompt(text)
        const normCur = canonicalPrompt(q.prompt)
        prior = previous.find((row) => {
          const old = JSON.parse(row.detail)
          const oldNorm = canonicalPrompt(old.prompt || '')
          // Some v5 rows have only the child text and a page-local index.
          // Match that suffix only at the same physical location.
          const oldChild = !old.parts && oldNorm.length >= 3 && normCur.endsWith(oldNorm)
          if (
            q.parts?.length &&
            (oldChild ||
              (old.sourceNumber &&
                q.sourceNumber &&
                (old.sourceNumber === q.sourceNumber ||
                  (!old.parts && old.sourceNumber === q.sourceNumber.split('-').at(-1)))))
          ) {
            // Match only the same physical child, never a nearby old table.
            return (
              old.rect &&
              Math.abs(old.rect.y - q.rect.y) < 0.035 &&
              Math.abs(old.rect.x - q.rect.x) < 0.08 &&
              (!old.pair || old.pair === q.pair)
            )
          }
          if (old.diagram || q.diagram) return false
          if (old.prompt === text && old.sourceNumber === q.sourceNumber) return true
          const sameNo = !old.sourceNumber || !q.sourceNumber || old.sourceNumber === q.sourceNumber
          return sameNo && (oldNorm === normCur || oldNorm === normText)
        })
        if (prior) {
          db.prepare('UPDATE annotations SET fingerprint=? WHERE owner=? AND id=?').run(
            fingerprint,
            owner,
            prior.id,
          )
        }
      }
      return { prior, fingerprint }
    }
    const shouldRefreshPrompt = (existingPrompt, oldDetailPrompt, nextPrompt) => {
      const cur = (existingPrompt || '').trim()
      const old = (oldDetailPrompt || '').trim()
      const next = (nextPrompt || '').trim()
      if (!next || cur === next) return false
      if (!cur || cur === old) return true
      return normalizePromptSlot(cur) === next
    }
    for (const { q, w, h, crop } of crops) {
      q.prompt = normalizePromptSlot(q.prompt)
      const { prior, fingerprint } = findPrior(q, crop)
      const now = Date.now()
      q.saved = true
      if (prior) {
        q.id = prior.id
        if (prior.digest === digest) {
          // Re-scanning or upgrading the exact same page: refresh crop, annotation metadata,
          // and unedited prompt without duplicating error counts or overwriting manual edits.
          const oldDetail = prior.detail ? JSON.parse(prior.detail) : {}
          const row = one('SELECT prompt FROM mistakes WHERE owner=? AND id=?', q.id)
          if (oldDetail.editedCrop) {
            q.editedCrop = true
          } else if (row && shouldRefreshPrompt(row.prompt, oldDetail.prompt, q.prompt)) {
            db.prepare(
              'UPDATE mistakes SET prompt=?,picture=?,width=?,height=?,updated_at=? WHERE owner=? AND id=?',
            ).run(q.prompt, crop.toString('base64'), w, h, now, owner, q.id)
          } else {
            db.prepare(
              'UPDATE mistakes SET picture=?,width=?,height=?,updated_at=? WHERE owner=? AND id=?',
            ).run(crop.toString('base64'), w, h, now, owner, q.id)
          }
          db.prepare('UPDATE annotations SET detail=? WHERE owner=? AND id=?').run(
            JSON.stringify(q),
            owner,
            q.id,
          )
        } else {
          log(q.id, '再次出错', name + ' · 第 ' + pageNo + ' 页 · ' + q.student.slice(0, 100))
          db.prepare('UPDATE mistakes SET archived_at=NULL,updated_at=? WHERE owner=? AND id=?').run(
            now,
            owner,
            q.id,
          )
        }
      } else {
        run(
          'INSERT INTO mistakes(owner,id,source_id,source_name,subject,page_no,prompt,picture,width,height,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
          q.id,
          sourceId,
          name,
          page.subject,
          pageNo,
          q.prompt,
          crop.toString('base64'),
          w,
          h,
          now,
          now,
        )
        run('INSERT INTO annotations VALUES(?,?,?,?,?)', q.id, fingerprint, digest, JSON.stringify(q))
        log(q.id, '识别错题', name)
        added++
      }
    }
    if (mode === 'homework') {
      const now = Date.now()
      for (const q of page.items) {
        if (q.flow) continue
        q.prompt = normalizePromptSlot(q.prompt)
        const { prior } = findPrior(q, null)
        if (prior && prior.digest === digest) {
          const row = one('SELECT id,prompt FROM mistakes WHERE owner=? AND id=?', prior.id)
          if (row) {
            q.id = prior.id
            q.saved = true
            const oldDetail = prior.detail ? JSON.parse(prior.detail) : {}
            if (oldDetail.editedCrop) q.editedCrop = true
            if (q.verdict === 'wrong' && shouldRefreshPrompt(row.prompt, oldDetail.prompt, q.prompt)) {
              db.prepare('UPDATE mistakes SET prompt=?,updated_at=? WHERE owner=? AND id=?').run(
                q.prompt,
                now,
                owner,
                q.id,
              )
            }
            db.prepare('UPDATE annotations SET detail=? WHERE owner=? AND id=?').run(
              JSON.stringify(q),
              owner,
              q.id,
            )
          }
        }
      }
    }
    return added
  }
  function readingFor(row, mode) {
    if (!row) return
    const { byMode, ...current } = JSON.parse(row.result)
    const page = (current.mode || 'graded') === mode ? current : byMode?.[mode]
    if (page?.version === SCAN_VERSION) return page
  }
  function savedFlags(items) {
    for (const item of items) {
      item.saved = !!one('SELECT id FROM mistakes WHERE owner=? AND id=?', item.id)
    }
  }
  async function scan({
    url,
    sourceId,
    name,
    pageNo,
    fileId,
    refresh = false,
    mode = 'graded',
    keepRight,
  }) {
    check(model.vision && model.apiKey, 503, '未启用视觉模型。')
    check(
      validId(sourceId) &&
        typeof name === 'string' &&
        name.trim() &&
        name.length <= 45 &&
        Number.isInteger(pageNo) &&
        pageNo >= 1 &&
        pageNo <= 20 &&
        typeof refresh === 'boolean' &&
        ['graded', 'homework'].includes(mode) &&
        typeof url === 'string' &&
        /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/=]+$/.test(url),
      400,
      '图片或来源格式不正确。',
    )
    const bytes = Buffer.from(url.slice(23), 'base64'),
      digest = hash(bytes)
    const cached = () => one('SELECT result FROM scans WHERE owner=? AND digest=?', digest)
    const pickCached = (row) => readingFor(row, mode)
    function bindPage() {
      files.link(digest, fileId)
      run('INSERT OR REPLACE INTO scan_pages VALUES(?,?,?,?,?)', sourceId, pageNo, mode, digest)
    }
    function reuse(page) {
      const copy = structuredClone(page)
      savedFlags(copy.items)
      bindPage()
      return { ...copy, digest, reused: true, added: 0 }
    }
    const oldPage = !refresh ? pickCached(cached()) : null
    if (oldPage) return reuse(oldPage)
    const key = owner + digest + ':' + mode
    if (inFlight.has(key)) {
      await inFlight.get(key)
      const hitPage = pickCached(cached())
      if (hitPage) return reuse(hitPage)
    }
    limit(owner)
    async function processPage() {
      const image = sharp(bytes, { limitInputPixels: 2400 * 2400 })
      const meta = await image.metadata().catch(() => null)
      check(
        meta?.format === 'jpeg' && meta.width <= 2400 && meta.height <= 2400,
        400,
        '无法读取图片，请重新上传。',
      )
      const { width, height } = meta
      const page = await grade(model, url, { mode, pageBudgetMs: 65000 })
      page.version = SCAN_VERSION
      page.revision = randomUUID()
      page.edges = {
        previous: page.items.some((q) => q.flow === 'previous'),
        next: page.items.some((q) => q.flow === 'next') || page.materials.some((m) => m.continues),
      }
      page.mode = mode
      const gray = await image.clone().greyscale().raw().toBuffer()
      const crops = []
      for (const q of page.items) {
        const {
          left,
          top,
          width: w,
          height: h,
          blank,
        } = questionRect(q, page.items, gray, width, height)
        delete q.grounded
        delete q._tightRow
        if (blank) {
          q.verdict = 'review'
          q.basis = '未定位到清晰笔迹，请核对题框'
        }
        q.rect = { x: left / width, y: top / height, w: w / width, h: h / height }
        q.id = randomUUID()
        // In homework grading mode, wait for parent confirmation before inserting into 错题本
        // so one-click manual overrides never pollute 错题本.
        if (mode !== 'homework' && q.verdict === 'wrong' && !manuallyCorrect(q, keepRight)) {
          if (q.parts?.length) {
            const regions = [...q.parts, q].map(({ rect }) => ({ image, rect }))
            crops.push({ q, ...(await compositeCrop(regions)) })
            continue
          }
          const crop = await image
            .clone()
            .extract({ left, top, width: w, height: h })
            .jpeg({ quality: 94 })
            .toBuffer()
          crops.push({ q, w, h, crop })
        }
      }
      return transaction(db, () => {
        const hit = cached()
        const hitPage = !refresh ? pickCached(hit) : null
        if (hitPage) return reuse(hitPage)
        const added = saveReadings(page, crops, { sourceId, name, pageNo, digest, mode })
        const byMode = {}
        if (hit) {
          try {
            const prev = JSON.parse(hit.result)
            const prevMode = prev.mode || 'graded'
            if (prevMode !== mode) {
              const { byMode: _drop, ...clean } = prev
              byMode[prevMode] = clean
            }
            if (prev.byMode && typeof prev.byMode === 'object') {
              for (const [m, v] of Object.entries(prev.byMode)) {
                if (m !== mode && v?.items) byMode[m] = v
              }
            }
          } catch {}
        }
        const stored = Object.keys(byMode).length ? { ...page, byMode } : page
        run(
          'INSERT INTO scans VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(owner,digest) DO UPDATE SET result=excluded.result,created=excluded.created',
          digest,
          sourceId,
          name,
          pageNo,
          bytes,
          JSON.stringify(stored),
          Date.now(),
        )
        bindPage()
        return { ...page, digest, added }
      })
    }
    const task = processPage()
    inFlight.set(key, task)
    try {
      return await task
    } finally {
      inFlight.delete(key)
    }
  }
  async function scanPair({ sourceId, name, pageNo, first, second, mode = 'graded', keepRight }) {
    check(
      validId(sourceId) &&
        typeof name === 'string' &&
        name.trim() &&
        name.length <= 45 &&
        Number.isInteger(pageNo) &&
        pageNo >= 1 &&
        pageNo < 20 &&
        ['graded', 'homework'].includes(mode) &&
        first !== second &&
        [first, second].every((d) => typeof d === 'string' && /^[a-f0-9]{64}$/.test(d)),
      400,
      '跨页信息不完整。',
    )
    // Never trust caller-supplied questions or look for neighbours in other
    // papers. A cache hit must also have been bound to this paper and mode.
    const sources = [first, second]
    function read() {
      return sources.map((digest, i) =>
        readingFor(
          one(
            'SELECT s.result FROM scans s JOIN scan_pages p ON p.owner=s.owner AND p.digest=s.digest ' +
              'WHERE s.owner=? AND p.source=? AND p.page=? AND p.mode=? AND s.digest=?',
            sourceId,
            pageNo + i,
            mode,
            digest,
          ),
          mode,
        ),
      )
    }
    const pages = read()
    check(pages.every(Boolean), 404, '请先识别同一份试卷的相邻两页。')
    const revision = pages.map((p) => p.revision).join(':')
    const key = [owner, first, second, mode, revision].join(':')
    if (inFlight.has(key)) await inFlight.get(key)
    const hit = one(
      'SELECT result FROM scan_pairs WHERE owner=? AND first=? AND second=? AND mode=? AND revision=?',
      first,
      second,
      mode,
      revision,
    )
    if (hit) {
      const result = JSON.parse(hit.result)
      savedFlags(result.items)
      return { ...result, reused: true, added: 0 }
    }
    const plans = boundaryPlans(...pages)
    if (!plans.length) return { items: [], added: 0 }
    check(model.vision && model.apiKey, 503, '未启用视觉模型。')
    async function resolve() {
      const images = sources.map((digest) =>
        sharp(one('SELECT image FROM scans WHERE owner=? AND digest=?', digest).image),
      )
      const resolved = []
      const region = (side, part) => ({ image: images[side], rect: part.rect })
      const { main, material, continuation } = plans[0]
      const regions = material
        ? [region(0, material), ...plans.map((p) => region(1, p.main))]
        : [...(main.parts || []).map((p) => region(0, p)), region(0, main), region(1, continuation)]
      limit(owner)
      const joint = await compositeCrop(regions)
      const answers = await gradeBoundary({ ...model, deadlineAt: Date.now() + 18000, timeoutMs: Math.min(model.timeoutMs, 18000), maxStructuredAttempts: 1 }, plans, mode, joint.crop)
      for (const [i, q] of answers.entries()) {
        if (!q) continue
        const { main, side } = plans[i]
        // Never store sibling answers in a child's mistake image.
        const crop =
          plans.length > 1 && mode === 'graded' && q.verdict === 'wrong'
            ? await compositeCrop([region(0, material), region(1, main)])
            : joint
        q.id = randomUUID()
        q.pair = sources[1 - side]
        q.side = side
        q.replaces = [main.id, continuation?.id].filter(Boolean)
        resolved.push({ q, ...crop })
      }
      return transaction(db, () => {
        check(
          read()
            .map((p) => p?.revision)
            .join(':') === revision,
          409,
          '页面已变化，请重新复核。',
        )
        let added = 0
        for (const entry of resolved) {
          const { q } = entry
          const crops =
            mode === 'graded' && q.verdict === 'wrong' && !manuallyCorrect(q, keepRight?.[q.side])
              ? [entry]
              : []
          added += saveReadings({ subject: pages[q.side].subject, items: [q] }, crops, {
            sourceId,
            name,
            pageNo: pageNo + q.side,
            digest: sources[q.side],
            mode,
          })
        }
        const result = { items: resolved.map((r) => r.q) }
        run(
          'INSERT OR REPLACE INTO scan_pairs VALUES(?,?,?,?,?,?)',
          first,
          second,
          mode,
          revision,
          JSON.stringify(result),
        )
        return { ...result, added }
      })
    }
    const task = resolve()
    inFlight.set(key, task)
    try {
      return await task
    } finally {
      inFlight.delete(key)
    }
  }
  return {
    scan,
    scanPair,
    original,
    enrich,
    practice,
    files,
    proofread,
    confirm,
    blank: async (body) => {
      if (body.format === 'paper' && !body.refresh && body.source) {
        const proof = await loadProof(db, owner, body.source)
        if (proof) {
          if (!hasLegacyPaperLayout(proof)) return proof
          if (model.vision && model.apiKey && body.url) {
            await limit(owner)
            try {
              const upgraded = await layout(model, { format: 'crop', url: body.url, blocks: proof.blocks })
              return { ...proof, blocks: upgraded.blocks }
            } catch { return markLegacyFigureCrop(proof) }
          }
          return hasLegacyFigureCrop(proof) ? markLegacyFigureCrop(proof) : proof
        }
      }
      if (body.format !== 'proof') await limit(owner)
      const paper = await layout(model, body)
      if (body.format !== 'paper') return paper
      const digest = hash(Buffer.from(body.url.slice(23), 'base64'))
      const record = one('SELECT result FROM scans WHERE owner=? AND digest=?', digest)
      let items = record ? JSON.parse(record.result).items : []
      // Direct blank uploads have no grading record. Read ambiguous writing
      // separately without creating scans or adding anything to the bank.
      if (!items.length && needsReadings(paper)) {
        try {
          const read = await grade(model, body.url)
          items = read.items.map((q) => {
            const [l, t, r, b] = q.box
            return { ...q, rect: { x: l / 1000, y: t / 1000, w: (r - l) / 1000, h: (b - t) / 1000 } }
          })
        } catch {
          /* unsupported evidence stays visibly uncertain */
        }
      }
      try {
        return rebuildPaper(paper, items)
      } catch {
        check(false, 502, '未读到可排版的完整题目，请对照原卷后重试。')
      }
    },
    group: async (body) => {
      await limit(owner)
      return groupPages({...model,deadlineAt:Date.now()+16000,timeoutMs:Math.min(model.timeoutMs,10000),maxStructuredAttempts:1}, body)
    },
    lesson: (body) => teach(model, body),
    variants: (questions) => checkedVariants(model, questions, variations),
  }
}
