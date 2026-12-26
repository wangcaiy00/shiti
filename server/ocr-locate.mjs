import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import sharp from 'sharp'

const dir = dirname(fileURLToPath(import.meta.url))
const root = resolve(dir, '..')

function findOcrAssets() {
  const ortPath = resolve(root, 'node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs')
  if (!existsSync(ortPath)) return null
  for (const sub of ['dist/ocr', 'public/ocr']) {
    const base = resolve(root, sub)
    const paths = {
      ortPath,
      wasmPath: resolve(base, 'ocr.wasm'),
      detPath: resolve(base, 'det.ort'),
      recPath: resolve(base, 'rec.onnx'),
      dictPath: resolve(base, 'dict.txt'),
    }
    if (Object.values(paths).every((p) => existsSync(p))) return paths
  }
  return null
}

let worker = null
let nextId = 1
const pending = new Map()
let idleTimer = null

function scheduleIdle() {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    if (!pending.size && worker) {
      worker.terminate().catch(() => {})
      worker = null
    }
  }, 120000)
  idleTimer.unref()
}

function getWorker() {
  if (worker) return worker
  const assets = findOcrAssets()
  if (!assets) return null
  const w = new Worker(new URL('./ocr-worker.mjs', import.meta.url), { workerData: assets })
  w.on('message', (msg) => {
    const job = pending.get(msg.id)
    if (!job) return
    pending.delete(msg.id)
    if (!pending.size) {
      w.unref()
      scheduleIdle()
    }
    if (msg.ok) job.resolve(msg.result)
    else job.reject(new Error(msg.error || 'OCR worker failed'))
  })
  const failAll = (err) => {
    for (const job of pending.values()) job.reject(err)
    pending.clear()
    if (worker === w) worker = null
  }
  w.on('error', failAll)
  w.on('exit', (code) => {
    if (pending.size) failAll(new Error('OCR worker exited ' + code))
    if (worker === w) worker = null
  })
  // Must be called AFTER attaching listeners, because adding a 'message' listener calls ref().
  w.unref()
  worker = w
  return w
}

let workerQueue = Promise.resolve()
const WORKER_JOB_TIMEOUT_MS = 45000

function callWorker(payload, deadlineAt) {
  const run = () => {
    if(Number.isFinite(deadlineAt)&&Date.now()>=deadlineAt)return Promise.resolve(null)
    const w = getWorker()
    if (!w) return Promise.resolve(null)
    if (idleTimer) clearTimeout(idleTimer)
    w.ref()
    const id = nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!pending.delete(id)) return
        if (worker === w) worker = null
        w.terminate().catch(() => {})
        reject(new Error('OCR worker timeout'))
      }, Math.max(1,Math.min(WORKER_JOB_TIMEOUT_MS,Number.isFinite(deadlineAt)?deadlineAt-Date.now():WORKER_JOB_TIMEOUT_MS)))
      timer.unref()
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer)
          resolve(v)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      // Send a copy so caller's buffer remains readable on main thread
      const copy = new Uint8Array(payload.rgb).buffer
      w.postMessage({ ...payload, id, rgb: copy }, [copy])
    })
  }
  const job = workerQueue.then(run, run)
  workerQueue = job.then(
    () => {},
    () => {},
  )
  return job
}

export function isRedPixel(r, g, b) {
  return r > 70 && r - g > Math.max(18, r * 0.12) && r - b > Math.max(14, r * 0.09)
}

export function analyzeRedComponents(rgb, W, H) {
  const scale = Math.min(1, 900 / Math.max(W, H))
  const w = Math.max(1, Math.round(W * scale)),
    h = Math.max(1, Math.round(H * scale))
  const red = new Uint8Array(w * h)
  // Max-pool red pixels into downsampled grid so 1-2px thin pen strokes survive.
  for (let sy = 0; sy < H; sy++) {
    const dy = Math.min(h - 1, Math.floor((sy * h) / H))
    const rowOff = sy * W,
      dstOff = dy * w
    for (let sx = 0; sx < W; sx++) {
      const i = (rowOff + sx) * 3
      if (isRedPixel(rgb[i], rgb[i + 1], rgb[i + 2])) {
        red[dstOff + Math.min(w - 1, Math.floor((sx * w) / W))] = 1
      }
    }
  }
  const seen = new Uint8Array(w * h),
    queue = new Int32Array(w * h)
  const comps = []
  for (let i = 0; i < w * h; i++) {
    if (!red[i] || seen[i]) continue
    let l = w,
      r = 0,
      t = h,
      b = 0,
      n = 1
    seen[i] = 1
    queue[0] = i
    for (let k = 0; k < n; k++) {
      const p = queue[k],
        x = p % w,
        y = Math.floor(p / w)
      if (x < l) l = x
      if (x > r) r = x
      if (y < t) t = y
      if (y > b) b = y
      for (let dy = -3; dy <= 3; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= h) continue
        for (let dx = -3; dx <= 3; dx++) {
          const nx = x + dx
          if (nx < 0 || nx >= w) continue
          const j = ny * w + nx
          if (red[j] && !seen[j]) {
            seen[j] = 1
            queue[n++] = j
          }
        }
      }
    }
    if (n < 12) continue
    const nl = (l * 1000) / w,
      nt = (t * 1000) / h,
      nr = ((r + 1) * 1000) / w,
      nb = ((b + 1) * 1000) / h
    const nw = nr - nl,
      nh = nb - nt
    // Ignore photo table/edge background bands touching the very bottom or far corners.
    if (nt > 940 && nw > 180) continue
    const giant = nw > 240 || nh > 125
    comps.push({ l: nl, t: nt, r: nr, b: nb, w: nw, h: nh, pixels: n, giant })
  }
  return comps
}

export function inspectBoxRedInk(box, redComps) {
  const [l, t, r, b] = box
  const local = redComps.filter((c) => {
    if (c.giant) return false
    const cy = (c.t + c.b) / 2
    // Require centroid inside the question band AND origin not way above (avoids score-table tails like "95").
    if (cy < t - 4 || cy > b + 4) return false
    if (c.t < t - 18) return false
    const overlapY = Math.max(0, Math.min(b + 6, c.b) - Math.max(t - 6, c.t))
    if (overlapY < Math.max(4, c.h * 0.5)) return false
    return c.r >= l - 55 && c.l <= r + 55
  })
  const giant = redComps.filter((c) => c.giant && c.b >= t && c.t <= b)
  return {
    hasLocalRedMark: local.length > 0,
    localRedCount: local.length,
    coveredBySectionStroke: giant.length > 0,
  }
}

async function addRuler(sharpImg, W, H) {
  const lines = []
  // Vertical (Y: 0-1000) ticks & faint horizontal guide lines
  for (let y = 50; y <= 950; y += 50) {
    const py = Math.round((y * H) / 1000)
    const major = y % 100 === 0
    lines.push(
      `<line x1="0" y1="${py}" x2="${major ? 56 : 28}" y2="${py}" stroke="#0284c7" stroke-width="${major ? 3 : 2}" opacity="0.85"/>`,
      `<line x1="${W - (major ? 56 : 28)}" y1="${py}" x2="${W}" y2="${py}" stroke="#0284c7" stroke-width="${major ? 3 : 2}" opacity="0.85"/>`,
      `<line x1="56" y1="${py}" x2="${W - 56}" y2="${py}" stroke="#0284c7" stroke-width="1" stroke-dasharray="10,16" opacity="0.2"/>`,
    )
    if (major) {
      lines.push(
        `<rect x="2" y="${py - 18}" width="54" height="24" fill="rgba(255,255,255,0.85)"/>`,
        `<text x="5" y="${py + 1}" fill="#0369a1" font-size="22" font-weight="bold">${y}</text>`,
        `<rect x="${W - 56}" y="${py - 18}" width="54" height="24" fill="rgba(255,255,255,0.85)"/>`,
        `<text x="${W - 52}" y="${py + 1}" fill="#0369a1" font-size="22" font-weight="bold">${y}</text>`,
      )
    }
  }
  // Horizontal (X: 0-1000) ticks & faint vertical guide lines for multi-column worksheets
  for (let x = 100; x <= 900; x += 100) {
    const px = Math.round((x * W) / 1000)
    lines.push(
      `<line x1="${px}" y1="0" x2="${px}" y2="32" stroke="#0284c7" stroke-width="2.5" opacity="0.8"/>`,
      `<line x1="${px}" y1="${H - 32}" x2="${px}" y2="${H}" stroke="#0284c7" stroke-width="2.5" opacity="0.8"/>`,
      `<line x1="${px}" y1="32" x2="${px}" y2="${H - 32}" stroke="#0284c7" stroke-width="1" stroke-dasharray="10,16" opacity="0.16"/>`,
      `<rect x="${px - 24}" y="2" width="48" height="22" fill="rgba(255,255,255,0.85)"/>`,
      `<text x="${px - 20}" y="19" fill="#0369a1" font-size="19" font-weight="bold">${x}</text>`,
      `<rect x="${px - 24}" y="${H - 24}" width="48" height="22" fill="rgba(255,255,255,0.85)"/>`,
      `<text x="${px - 20}" y="${H - 6}" fill="#0369a1" font-size="19" font-weight="bold">${x}</text>`,
    )
  }
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${lines.join('')}</svg>`)
  const buf = await sharpImg.clone().composite([{ input: svg }]).jpeg({ quality: 92 }).toBuffer()
  return 'data:image/jpeg;base64,' + buf.toString('base64')
}

export function unrotateBox(box, W, H, angleDeg) {
  if (!angleDeg) return box
  const rad = (-angleDeg * Math.PI) / 180
  const cos = Math.cos(rad),
    sin = Math.sin(rad)
  const cx = W / 2,
    cy = H / 2
  const [l, t, r, b] = box
  const corners = [
    [(l * W) / 1000, (t * H) / 1000],
    [(r * W) / 1000, (t * H) / 1000],
    [(l * W) / 1000, (b * H) / 1000],
    [(r * W) / 1000, (b * H) / 1000],
  ]
  let minX = W,
    minY = H,
    maxX = 0,
    maxY = 0
  for (const [x, y] of corners) {
    const dx = x - cx,
      dy = y - cy
    const ox = cx + dx * cos - dy * sin
    const oy = cy + dx * sin + dy * cos
    if (ox < minX) minX = ox
    if (ox > maxX) maxX = ox
    if (oy < minY) minY = oy
    if (oy > maxY) maxY = oy
  }
  return [
    Math.max(0, Math.min(1000, Math.round((minX * 1000) / W))),
    Math.max(0, Math.min(1000, Math.round((minY * 1000) / H))),
    Math.max(0, Math.min(1000, Math.round((maxX * 1000) / W))),
    Math.max(0, Math.min(1000, Math.round((maxY * 1000) / H))),
  ]
}

export async function preparePageForScan(dataUrl, deadlineAt) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/jpeg;base64,')) return null
  const bytes = Buffer.from(dataUrl.slice(23), 'base64')
  if (bytes.length < 256) return null
  let origSharp, info, origRgb
  try {
    origSharp = sharp(bytes, { limitInputPixels: 2400 * 2400 })
    const decoded = await origSharp.clone().removeAlpha().raw().toBuffer({ resolveWithObject: true })
    origRgb = decoded.data
    info = decoded.info
  } catch {
    return null
  }
  const { width: W, height: H } = info
  if (W < 200 || H < 200) return null

  let firstDet = null
  try {
    firstDet = await callWorker({ type: 'det', rgb: origRgb, width: W, height: H },deadlineAt)
  } catch {
    firstDet = null
  }
  const skewDeg = firstDet?.skewDeg || 0
  let levelRgb = origRgb,
    levelSharp = origSharp.clone(),
    angleDeg = 0
  if (Math.abs(skewDeg) >= 0.6 && Math.abs(skewDeg) <= 12) {
    angleDeg = -skewDeg
    const rotBuf = await origSharp
      .clone()
      .rotate(angleDeg, { background: { r: 255, g: 255, b: 255, alpha: 1 } })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const rw = rotBuf.info.width,
      rh = rotBuf.info.height
    const offX = Math.max(0, Math.floor((rw - W) / 2))
    const offY = Math.max(0, Math.floor((rh - H) / 2))
    const cropped = sharp(rotBuf.data, { raw: { width: rw, height: rh, channels: 3 } }).extract({
      left: offX,
      top: offY,
      width: W,
      height: H,
    })
    levelRgb = await cropped.clone().raw().toBuffer()
    const levelJpg = await cropped.clone().jpeg({ quality: 94 }).toBuffer()
    levelSharp = sharp(levelJpg)
  }
  const rulerUrl = await addRuler(levelSharp, W, H)
  const redComps = analyzeRedComponents(levelRgb, W, H)
  return {
    width: W,
    height: H,
    angleDeg,
    levelRgb,
    levelSharp,
    rulerUrl,
    redComps,
    initialBoxes: angleDeg ? null : firstDet?.boxes || null,
  }
}

export async function recognizePageSpans(prepared, deadlineAt) {
  if (!prepared) return null
  try {
    return await callWorker({
      type: 'ocr',
      rgb: prepared.levelRgb,
      width: prepared.width,
      height: prepared.height,
      boxes: prepared.initialBoxes,
    },deadlineAt)
  } catch {
    return null
  }
}

export const cleanCompare = (s) =>
  (s || '')
    .normalize('NFKC')
    .replace(/[\s，。、；：！？""''‘’（）()\[\]【】._\-—~·:;,!?]/g, '')
    .toLowerCase()

const isSectionHeader = (text) => {
  const s = text.trim()
  if (/^[一二三四五六七八九十]+[、.．\s]/.test(s)) return true
  if (/^[-—一][、.．\s]*(?:填一填|填空|判断|选择|选一选|计算|应用|解答|口算|操作|解决问题)/.test(s))
    return true
  if (
    /(?:每空\s*\d*\s*分|每题\s*\d*\s*分|共\s*\d*\s*分|小[题空].*共.*分|对的画|将正确答案的序号)/.test(s) &&
    !/^\d+[.．、]/.test(s)
  )
    return true
  return false
}
const isPageHeader = (text) =>
  /^(?:题号|得分|总分|时间[:：]|满分[:：]|期末|期中|单元|学业|测试|评价|班级|姓名|学号|数学\s*计算练习)/.test(
    text.trim(),
  )
const isPageFooter = (s) =>
  (s.t > 860 && s.r - s.l < 130 && (s.l > 780 || s.r < 220)) ||
  (s.b < 30 && s.r - s.l < 250 && /练习|测试|年级/.test(s.text))

// Spans peeking in from the facing page across a book gutter/edge (e.g. x < 78 on far left
// or x > 926 touching far right edge 988..1000). Real right-aligned judgment brackets sit inside ~830..955.
const isAdjacentPageBleed = (s) =>
  (s.l <= 22 && s.r <= 78) || (s.l >= 926 && s.r >= 986) || s.l >= 955

const isRightMarginAnswerSpan = (s) => {
  if (s.l < 730 || s.r > 975 || s.r - s.l > 165) return false
  const t = (s.text || '').normalize('NFKC').trim()
  if (!t || t.length > 6) return false
  return /^[（(]?\s*[√✓✔×✕✖xXvV对错A-Ha-h]?\s*[)）]?$/.test(t)
}

function charOverlap(spanClean, targetClean) {
  if (!spanClean || !targetClean) return 0
  let uni = 0,
    bi = 0
  const tSet = new Set(targetClean)
  for (const ch of spanClean) if (tSet.has(ch)) uni++
  if (spanClean.length >= 2 && targetClean.length >= 2) {
    const tBi = new Set()
    for (let i = 0; i < targetClean.length - 1; i++) tBi.add(targetClean.slice(i, i + 2))
    for (let i = 0; i < spanClean.length - 1; i++) if (tBi.has(spanClean.slice(i, i + 2))) bi++
  }
  const uniScore = uni / Math.max(1, Math.min(spanClean.length, targetClean.length))
  const biScore =
    spanClean.length >= 2
      ? bi / Math.max(1, Math.min(spanClean.length - 1, targetClean.length - 1))
      : uniScore
  return 0.4 * uniScore + 0.6 * biScore
}

export function alignQuestionBoxes(items, spans, W, H, angleDeg = 0) {
  if (!Array.isArray(spans) || !spans.length || !items.length) {
    return items.map((q) => ({ levelBox: q.box, box: unrotateBox(q.box, W, H, angleDeg), grounded: false }))
  }
  const filteredSpans = spans
    .filter((s) => !isPageFooter(s) && !isAdjacentPageBleed(s))
    .sort((a, b) => a.t - b.t || a.l - b.l)
  if (!filteredSpans.length) {
    return items.map((q) => ({ levelBox: q.box, box: unrotateBox(q.box, W, H, angleDeg), grounded: false }))
  }
  const pageMaxRight = Math.min(975, Math.max(880, ...filteredSpans.map((s) => s.r)))

  // Detect shared parent instruction headers (e.g. multiple consecutive sub-problems under
  // "2. 脱式计算。" or "1. 在○里填上..."). Never confuse two separate sections that both number
  // their questions 1..6 (e.g. "一、填一填 1..6" and "二、判断 1..6") with a shared grid number!
  const firstLineCounts = new Map()
  for (const q of items) {
    const l0 = cleanCompare((q.prompt || '').split('\n')[0] || '')
    if (l0) firstLineCounts.set(l0, (firstLineCounts.get(l0) || 0) + 1)
  }
  const itemBodyPrompts = items.map((q) => {
    const lines = (q.prompt || '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    const l0Clean = cleanCompare(lines[0] || '')
    if (lines.length > 1 && (firstLineCounts.get(l0Clean) || 0) >= 2) {
      return lines.slice(1).join('\n')
    }
    return q.prompt || ''
  })
  const itemHasSharedNum = items.map((q, i) => {
    if (!q.sourceNumber) return false
    // Only count as shared number when an immediately adjacent item (or same vertical band) has the exact same sourceNumber
    return items.some((other, k) => {
      if (k === i || other.sourceNumber !== q.sourceNumber) return false
      if (Math.abs(k - i) === 1) return true
      return Math.abs(other.box[1] - q.box[1]) < 90
    })
  })
  const itemIsGridCell = items.map((q, i) => {
    const [ql, qt, qr, qb] = q.box
    if (itemHasSharedNum[i] || qr - ql < 460) return true
    // Also detect side-by-side sibling questions sharing the same vertical band
    return items.some((other, k) => {
      if (k === i) return false
      const [ol, ot, or_, ob] = other.box
      const ovY = Math.min(qb, ob) - Math.max(qt, ot)
      const ovX = Math.min(qr, or_) - Math.max(ql, ol)
      return ovY > 15 && ovX < Math.min(qr - ql, or_ - ol) * 0.25
    })
  })

  const itemCleans = items.map((q, i) => cleanCompare(itemBodyPrompts[i] + ' ' + (q.student || '')))
  const itemPromptCleans = itemBodyPrompts.map((p) => cleanCompare(p))
  const itemHeads = itemBodyPrompts.map((p) => cleanCompare(p.split('\n')[0] || p).slice(0, 18))
  const spanCleans = filteredSpans.map((s) => cleanCompare(s.text))

  const N = items.length,
    M = filteredSpans.length
  const startScore = Array.from({ length: N }, () => new Float64Array(M).fill(-1e9))
  for (let i = 0; i < N; i++) {
    const q = items[i]
    const [ql, qt, qr, qb] = q.box
    const vlmW = Math.max(20, qr - ql),
      vlmH = Math.max(15, qb - qt)
    const isCell = itemIsGridCell[i]
    const head = itemHeads[i],
      full = itemPromptCleans[i],
      srcNum = itemHasSharedNum[i] ? undefined : String(q.sourceNumber || '').split('-').at(-1)
    // Guard against matching far-away OCR spans in other sections or other columns.
    // Allow generous vertical drift for full-width rows because VLM ruler estimates on tilted
    // workbook photos can drift by 80–180 units toward the bottom of the page.
    const maxYDrift = isCell ? Math.max(95, vlmH * 1.15) : Math.max(215, vlmH * 1.65)
    const padX = isCell ? 45 : 95
    for (let j = 0; j < M; j++) {
      const s = filteredSpans[j],
        sc = spanCleans[j]
      if (!sc || isPageHeader(s.text) || isRightMarginAnswerSpan(s)) continue
      if (Math.min(qr + padX, s.r) - Math.max(ql - padX, s.l) < 0) continue
      if (Math.abs(s.t - qt) > maxYDrift) continue
      if (isCell) {
        const spanCx = (s.l + s.r) / 2
        if (spanCx < ql - 45 || spanCx > qr + 45) continue
      }
      if (/^[A-Ha-h][.．、)）]/.test(s.text.trim()) && !/^[A-Ha-h][.．、)）]/.test(itemBodyPrompts[i].trim()))
        continue
      let score = charOverlap(sc.slice(0, 22), head) * 5.0 + charOverlap(sc, full) * 1.5
      const numMatch = s.text.trim().match(/^[（(]?(\d{1,3})\s*[.．、)）]?/)
      if (srcNum && numMatch && numMatch[1] === srcNum) score += 3.0
      else if (srcNum && numMatch && numMatch[1] !== srcNum && !head.startsWith(numMatch[1]))
        score -= 2.5
      const colW = Math.max(isCell ? vlmW : 200, vlmW)
      if (!isCell && s.l > ql + colW * 0.35) score -= 4.0
      if (isSectionHeader(s.text)) {
        const headerBody = cleanCompare(s.text.replace(/^[一二三四五六七八九十]+[、.．\s]*/, ''))
        if (srcNum || isCell || charOverlap(headerBody, head) < 0.45) score -= 7.0
      }
      score -= (Math.abs(s.t - qt) / 1000) * (isCell ? 6.0 : 3.0)
      if (isCell) {
        score -= (Math.abs((s.l + s.r) / 2 - (ql + qr) / 2) / 1000) * 5.0
      }
      startScore[i][j] = score
    }
  }

  const SKIP = M
  const SKIP_PENALTY = -2.0
  const dp = Array.from({ length: N }, () => new Float64Array(M + 1).fill(-1e9))
  const prev = Array.from({ length: N }, () => new Int32Array(M + 1).fill(-1))
  const lastSpan = Array.from({ length: N }, () => new Int32Array(M + 1).fill(-1))
  for (let j = 0; j < M; j++) {
    dp[0][j] = startScore[0][j]
    if (dp[0][j] > -1e8) lastSpan[0][j] = j
  }
  dp[0][SKIP] = SKIP_PENALTY
  for (let i = 1; i < N; i++) {
    let bestSkip = -1e9,
      bestSkipK = -1
    for (let k = 0; k <= M; k++) {
      if (dp[i - 1][k] > bestSkip) {
        bestSkip = dp[i - 1][k]
        bestSkipK = k
      }
    }
    if (bestSkip > -1e8) {
      dp[i][SKIP] = bestSkip + SKIP_PENALTY
      prev[i][SKIP] = bestSkipK
      lastSpan[i][SKIP] = lastSpan[i - 1][bestSkipK]
    }
    for (let j = 0; j < M; j++) {
      if (startScore[i][j] < -1e8) continue
      let bestVal = -1e9,
        bestK = -1
      for (let k = 0; k <= M; k++) {
        if (dp[i - 1][k] < -1e8) continue
        const prevIdx = lastSpan[i - 1][k]
        if (prevIdx >= 0) {
          if (prevIdx === j) continue
          const sPrev = filteredSpans[prevIdx],
            sCur = filteredSpans[j]
          const overlapX = Math.min(sPrev.r, sCur.r) - Math.max(sPrev.l, sCur.l)
          const sameCol = overlapX > Math.min(sPrev.r - sPrev.l, sCur.r - sCur.l) * 0.25
          if (sameCol && sCur.t < sPrev.t + 6) continue
          if (!sameCol && sCur.l < sPrev.l && sCur.t <= sPrev.b - 6) continue
        }
        const val = dp[i - 1][k] + startScore[i][j]
        if (val > bestVal) {
          bestVal = val
          bestK = k
        }
      }
      dp[i][j] = bestVal
      prev[i][j] = bestK
      if (bestK >= 0) lastSpan[i][j] = j
    }
  }
  let bestLast = -1,
    bestTotal = -1e9
  for (let j = 0; j <= M; j++) {
    if (dp[N - 1][j] > bestTotal) {
      bestTotal = dp[N - 1][j]
      bestLast = j
    }
  }
  const anchors = new Array(N).fill(-1)
  if (bestLast >= 0) {
    let cur = bestLast
    for (let i = N - 1; i >= 0; i--) {
      anchors[i] = cur < M ? cur : -1
      cur = prev[i][cur]
    }
  }
  const validAnchor = anchors.map((idx, i) => {
    if (idx < 0) return null
    const s = filteredSpans[idx]
    const overlap = Math.max(
      charOverlap(spanCleans[idx].slice(0, 22), itemHeads[i]),
      charOverlap(spanCleans[idx], itemPromptCleans[i]),
    )
    const numMatch = s.text.trim().match(/^(\d{1,3})\s*[.．、)）]?/)
    const hasNum = !itemHasSharedNum[i] && items[i].sourceNumber && numMatch && numMatch[1] === items[i].sourceNumber
    const minOverlap = itemIsGridCell[i] ? 0.35 : 0.22
    return overlap >= minOverlap || hasNum ? s : null
  })

  const anchorSet = new Set(validAnchor.filter(Boolean))
  const standaloneHeaders = filteredSpans.filter(
    (s) => !anchorSet.has(s) && (isSectionHeader(s.text) || isPageHeader(s.text)),
  )
  const headerSet = new Set(standaloneHeaders)

  const colOverlaps = (l1, r1, l2, r2) => {
    const ov = Math.min(r1, r2) - Math.max(l1, l2)
    return ov > Math.min(r1 - l1, r2 - l2) * 0.3
  }

  const members = Array.from({ length: N }, (_, i) => (validAnchor[i] ? [validAnchor[i]] : []))
  const claimedRightSpans = new Set()

  // Pair right-aligned judgment / choice brackets (e.g. far-right "(×)" / "(√)" at x≈850..945)
  // 1-to-1 with their corresponding full-width question row anchors, accounting for slight page tilt.
  const rightSpans = filteredSpans.filter(
    (s) => !anchorSet.has(s) && !headerSet.has(s) && isRightMarginAnswerSpan(s),
  )
  let lastPairedAnchorIdx = -1
  for (const rs of rightSpans) {
    const rCy = (rs.t + rs.b) / 2
    let bestI = -1,
      bestDist = 44
    for (let i = Math.max(0, lastPairedAnchorIdx + 1); i < N; i++) {
      const a = validAnchor[i]
      if (!a || itemIsGridCell[i] || a.r > rs.l + 15) continue
      const aCy = (a.t + a.b) / 2
      // On slightly tilted pages, right margin can sit up to ~25 units higher or lower than left stem
      const dist = Math.abs(rCy - aCy)
      if (dist < bestDist) {
        bestDist = dist
        bestI = i
      }
    }
    if (bestI >= 0) {
      members[bestI].push(rs)
      claimedRightSpans.add(rs)
      lastPairedAnchorIdx = bestI
    }
  }

  for (let j = 0; j < M; j++) {
    const s = filteredSpans[j]
    if (anchorSet.has(s) || headerSet.has(s) || claimedRightSpans.has(s)) continue
    const sc = spanCleans[j]
    const cy = (s.t + s.b) / 2,
      cx = (s.l + s.r) / 2
    const candidates = []
    for (let i = 0; i < N; i++) {
      const a = validAnchor[i]
      if (!a) continue
      const [ql, , qr, qb] = items[i].box
      const isCell = itemIsGridCell[i]
      const colL = isCell ? Math.min(ql, a.l) : Math.min(ql, a.l),
        colR = isCell ? Math.max(qr, a.r) : Math.max(qr, a.r)
      if (isCell) {
        if (cx < colL - 20 || cx > colR + 20) continue
        if (s.r - s.l > (colR - colL) * 1.45 + 60) continue
      } else {
        if (Math.min(colR + 80, s.r) - Math.max(colL - 40, s.l) < 0) continue
      }
      let nextTop = 1000
      for (let k = i + 1; k < N; k++) {
        const na = validAnchor[k]
        if (na && colOverlaps(colL, colR, na.l, na.r) && na.t > a.t + 6) {
          nextTop = Math.min(nextTop, na.t)
          break
        }
      }
      // For grid cells, also stop above any sibling item's VLM box directly below in the same column
      if (isCell) {
        for (let k = 0; k < N; k++) {
          if (k === i) continue
          const [ol, ot, or_] = items[k].box
          if (colOverlaps(colL, colR, ol, or_) && ot > a.t + 20) {
            nextTop = Math.min(nextTop, ot)
          }
        }
      }
      let nextHeaderTop = 1000
      for (const h of standaloneHeaders) {
        if (Math.min(colR, h.r) - Math.max(colL, h.l) > 0 && h.t > a.t + 8) {
          nextHeaderTop = Math.min(nextHeaderTop, h.t)
          break
        }
      }
      if (cy >= nextHeaderTop - 2) continue
      const maxCellBottom = isCell ? Math.min(nextHeaderTop - 2, nextTop - 2, qb + 48) : Math.min(nextHeaderTop - 2, nextTop + 22)
      if (cy >= a.t - (isCell ? 10 : 18) && cy <= maxCellBottom) {
        const isLastBeforeGap = nextTop === 1000
        if (
          isLastBeforeGap &&
          !items[i].diagram &&
          !/连一连|竖式|画一画|看图|列式/.test(items[i].prompt) &&
          s.t > a.b + (isCell ? 75 : 95)
        )
          continue
        const textSim = charOverlap(sc, itemCleans[i])
        const insideStrict = cy >= a.t - 2 && cy <= nextTop - 2
        const diagramAnswerLine = items[i].diagram && cy >= a.t && cy <= nextTop + 14 && s.t < nextTop
        candidates.push({
          i,
          textSim,
          insideStrict: insideStrict || diagramAnswerLine,
          distToAnchor: Math.abs(cy - (a.t + a.b) / 2),
        })
      }
    }
    if (!candidates.length) continue
    if (candidates.length === 1) {
      const c = candidates[0]
      if (c.insideStrict || c.textSim >= 0.35) members[c.i].push(s)
    } else {
      candidates.sort((a, b) => {
        if (Math.abs(a.textSim - b.textSim) > 0.12) return b.textSim - a.textSim
        if (a.insideStrict !== b.insideStrict) return a.insideStrict ? -1 : 1
        return a.distToAnchor - b.distToAnchor
      })
      members[candidates[0].i].push(s)
    }
  }

  return items.map((q, i) => {
    const clampedVlmBox = [
      q.box[0],
      q.box[1],
      Math.min(q.box[2], Math.max(q.box[0] + 40, pageMaxRight + 16)),
      q.box[3],
    ]
    const anchor = validAnchor[i]
    if (!anchor)
      return { levelBox: clampedVlmBox, box: unrotateBox(clampedVlmBox, W, H, angleDeg), grounded: false }
    const [ql, qt, qrRaw, qb] = clampedVlmBox
    const qr = qrRaw
    const vlmW = Math.max(20, qr - ql),
      vlmH = Math.max(15, qb - qt)
    const isCell = itemIsGridCell[i]
    const colL = Math.min(ql, anchor.l),
      colR = Math.max(qr, anchor.r)
    let nextHeaderTop = 1000
    for (const h of standaloneHeaders) {
      if (Math.min(colR, h.r) - Math.max(colL, h.l) > 0 && h.t > anchor.t + 8) {
        nextHeaderTop = Math.min(nextHeaderTop, h.t - 4)
        break
      }
    }
    let nextAnchorTop = 1000
    for (let k = i + 1; k < N; k++) {
      const na = validAnchor[k]
      if (na && colOverlaps(colL, colR, na.l, na.r) && na.t > anchor.t + 6) {
        nextAnchorTop = Math.min(nextAnchorTop, na.t - 2)
        break
      }
    }
    let prevHeaderBottom = 0
    for (const h of standaloneHeaders) {
      if (Math.min(colR, h.r) - Math.max(colL, h.l) > 0 && h.b <= anchor.t + 8) {
        prevHeaderBottom = Math.max(prevHeaderBottom, h.b)
      }
    }
    let top = anchor.t,
      bottom = anchor.b,
      left = anchor.l,
      right = anchor.r
    for (const s of members[i]) {
      top = Math.min(top, s.t)
      bottom = Math.max(bottom, s.b)
      left = Math.min(left, s.l)
      right = Math.max(right, s.r)
    }
    const hardBottom = Math.min(nextHeaderTop, 1000)
    if (q.diagram || /连一连|竖式|画一画|画一个|看图|列式/.test(q.prompt)) {
      const diagLimit = Math.min(hardBottom, nextAnchorTop)
      bottom = Math.max(bottom, Math.min(diagLimit, Math.max(qb, diagLimit - 6)))
    } else if (isCell) {
      // Keep bottom generous enough to cover student's handwritten work right below a grid expression
      const cellLimit = Math.min(hardBottom, nextAnchorTop)
      bottom = Math.max(bottom, Math.min(cellLimit, qb))
    } else if (/解决问题|[？?]/.test(q.prompt) && nextAnchorTop < 1000 && qb > bottom) {
      // Word problems have multi-line handwritten equations & "答：..." below the printed stem
      bottom = Math.max(bottom, Math.min(hardBottom, nextAnchorTop - 2, qb))
    }
    top = Math.max(prevHeaderBottom ? prevHeaderBottom + 1 : 0, Math.max(0, top - 3))
    bottom = Math.min(hardBottom, Math.max(top + 16, bottom + 4))
    if (isCell) {
      left = Math.max(0, left - 10)
      right = Math.min(pageMaxRight + 14, right + 14)
    } else {
      left = Math.max(0, Math.min(left - 12, ql))
      right = Math.min(pageMaxRight + 16, Math.max(right + 14, qr))
    }

    // Fail-safe explosion/drift guard: if OCR alignment severely bloated or shifted
    // away from the VLM's tight estimate, keep the VLM's own tight box instead.
    const alignedW = right - left,
      alignedH = bottom - top
    const centerShiftY = Math.abs((top + bottom) / 2 - (qt + qb) / 2)
    const centerShiftX = Math.abs((left + right) / 2 - (ql + qr) / 2)
    const bloatedW = alignedW > Math.max(vlmW * 1.9, vlmW + 180)
    const bloatedH = !q.diagram && alignedH > Math.max(vlmH * 2.4, vlmH + 170)
    const drifted = isCell && (centerShiftY > 110 || centerShiftX > 140)
    if (bloatedW || bloatedH || drifted) {
      return { levelBox: q.box, box: unrotateBox(q.box, W, H, angleDeg), grounded: false }
    }

    const levelBox = [Math.round(left), Math.round(top), Math.round(right), Math.round(bottom)]
    return { levelBox, box: unrotateBox(levelBox, W, H, angleDeg), grounded: true }
  })
}
