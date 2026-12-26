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

const OCR_POOL_SIZE=2
const WORKER_JOB_TIMEOUT_MS=45000
let nextId=1
const slots=Array.from({length:OCR_POOL_SIZE},()=>({worker:null,pending:new Map(),idleTimer:null,queue:Promise.resolve(),load:0}))
function scheduleIdle(slot){
  if(slot.idleTimer)clearTimeout(slot.idleTimer)
  slot.idleTimer=setTimeout(()=>{
    if(!slot.load&&!slot.pending.size&&slot.worker){const w=slot.worker;slot.worker=null;w.terminate().catch(()=>{})}
  },120000)
  slot.idleTimer.unref()
}
function getWorker(slot){
  if(slot.worker)return slot.worker
  const assets=findOcrAssets()
  if(!assets)return null
  const w=new Worker(new URL('./ocr-worker.mjs',import.meta.url),{workerData:assets})
  w.on('message',msg=>{
    const job=slot.pending.get(msg.id)
    if(!job||job.worker!==w)return
    slot.pending.delete(msg.id)
    if(!slot.pending.size){w.unref();scheduleIdle(slot)}
    if(msg.ok)job.resolve(msg.result)
    else job.reject(new Error(msg.error||'OCR worker failed'))
  })
  const failAll=err=>{
    for(const [id,job] of slot.pending)if(job.worker===w){slot.pending.delete(id);job.reject(err)}
    if(slot.worker===w)slot.worker=null
  }
  w.on('error',failAll)
  w.on('exit',code=>failAll(new Error('OCR worker exited '+code)))
  w.unref()
  slot.worker=w
  return w
}
function callWorker(payload,deadlineAt){
  const slot=slots.reduce((a,b)=>a.load<=b.load?a:b)
  slot.load++
  const run=()=>{
    if(Number.isFinite(deadlineAt)&&Date.now()>=deadlineAt)return Promise.resolve(null)
    const w=getWorker(slot)
    if(!w)return Promise.resolve(null)
    if(slot.idleTimer)clearTimeout(slot.idleTimer)
    w.ref()
    const id=nextId++
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        if(!slot.pending.delete(id))return
        if(slot.worker===w)slot.worker=null
        w.terminate().catch(()=>{})
        reject(new Error('OCR worker timeout'))
      },Math.max(1,Math.min(WORKER_JOB_TIMEOUT_MS,Number.isFinite(deadlineAt)?deadlineAt-Date.now():WORKER_JOB_TIMEOUT_MS)))
      timer.unref()
      slot.pending.set(id,{worker:w,resolve:v=>{clearTimeout(timer);resolve(v)},reject:e=>{clearTimeout(timer);reject(e)}})
      const copy=new Uint8Array(payload.rgb).buffer
      w.postMessage({...payload,id,rgb:copy},[copy])
    })
  }
  const job=slot.queue.then(run,run)
  slot.queue=job.then(()=>{},()=>{}).finally(()=>{slot.load--; if(!slot.load)scheduleIdle(slot)})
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
/** Tighten dense, numbered text rows using printed line centres instead of
 * padded detector rectangles.  OCR detection intentionally overlaps nearby
 * lines; those expanded rectangles are not safe question crop boundaries. */
export function tightenNumberedTextRows(items, spans, W, H, angleDeg=0) {
  if(!spans?.length)return
  const centre=s=>(s.t+s.b)/2
  const stem=q=>cleanCompare(String(q.prompt||'').replace(/^\s*(?:判断|填空)[：:]\s*/,''))
  const candidates=items.map((q,i)=>{
    if(q.diagram||q.material||q.flow||q._oralGrid||!q._levelBox||
       !/^\d{1,2}$/.test(q.sourceNumber||'')||q._levelBox[2]-q._levelBox[0]<480||
       !(/[（(]\s*[）)]|□|判断[:：]/.test(q.prompt)||/^[√✓✔×✕✖]$/.test(q.student||'')))return null
    const head=stem(q)
    if(head.length<7)return null
    const matched=spans.filter(s=>{
      if(s.l>220||Math.abs(centre(s)-(q._levelBox[1]+q._levelBox[3])/2)>95)return false
      const m=String(s.text).normalize('NFKC').match(/^\s*(\d{1,2})(?:[.、]\s*|\s+(?=\D)|(?=[\u3400-\u9fff]))(.*)$/)
      if(!m||m[1]!==q.sourceNumber)return false
      const chunk=cleanCompare(m[2])
      return chunk.length>=6 && charOverlap(chunk.slice(0,Math.min(18,head.length)),head.slice(0,24))>=.70
    }).sort((a,b)=>Math.abs(centre(a)-(q._levelBox[1]+q._levelBox[3])/2)-Math.abs(centre(b)-(q._levelBox[1]+q._levelBox[3])/2))
    return matched.length?{q,i,s:matched[0],head,choice:/[A-H][.、．]/.test(q.prompt),judgment:/^[√✓✔×✕✖]$/.test(q.student||'')}:null
  })
  for(const row of candidates.filter(Boolean)){
    const {q,i,s,head}=row, y=centre(s)
    const prev=candidates[i-1],next=candidates[i+1]
    const before=prev&&Number(prev.q.sourceNumber)+1===Number(q.sourceNumber)&&y>centre(prev.s)&&y-centre(prev.s)<100?prev:null
    const after=next&&Number(q.sourceNumber)+1===Number(next.q.sourceNumber)&&centre(next.s)>y&&centre(next.s)-y<100?next:null
    if(!before&&!after&&!row.choice)continue
    // Continuing printed text is a separate line, not the start of another
    // question. Require textual evidence and stop at the next printed number.
    const end=after?centre(after.s):Math.min(y+100,...spans.filter(x=>centre(x)>y+12&&x.l<220&&isSectionHeader(x.text)).map(centre))
    const continuations=spans.filter(x=>x!==s&&centre(x)>y+10&&centre(x)<end-5&&x.l<350&&
      !/^\s*\d{1,2}[.、．]/.test(x.text)&&!isSectionHeader(x.text)&&
      cleanCompare(x.text).length>=6&&charOverlap(cleanCompare(x.text),head)>=.68)
    const options=row.choice?spans.filter(x=>centre(x)>y+8&&centre(x)<end-3&&/^\s*[A-H][.、．]/i.test(x.text)&&x.r<950):[]
    if(row.choice&&new Set(options.map(x=>x.text.trim()[0].toUpperCase())).size<3)continue
    const last=Math.max(y,...continuations.map(centre),...options.map(centre))
    const gapAfter=after?centre(after.s)-last:Math.min(34,end-last)
    const gapBefore=before?y-centre(before.s):Math.min(34,after?centre(after.s)-y:30)
    const step=Math.max(16,Math.min(34,gapBefore,gapAfter>12?gapAfter:34))
    let top=y-step*.48,bottom=last+step*.48
    if(before&&!row.choice){
      const priorSpans=spans.filter(x=>centre(x)>centre(before.s)+10&&centre(x)<y-5&&x.l<350&&!/^\s*\d{1,2}[.、．]/.test(x.text)&&cleanCompare(x.text).length>=6&&charOverlap(cleanCompare(x.text),before.head)>=.68)
      const lastPrior=Math.max(centre(before.s),...priorSpans.map(centre))
      top=Math.max(top,(lastPrior+y)/2+1)
    }
    if(row.choice)top=Math.max(top,y-18)
    if(after)bottom=Math.min(bottom,(last+centre(after.s))/2-1)
    else if(end<y+100)bottom=Math.min(bottom,(last+end)/2-1)
    // Preserve enough width for the full printed prompt and handwritten slot.
    // Convert the row boundary at its centre to the original page, avoiding
    // the extra AABB expansion from the rotation (which reintroduces overlap).
    if(row.judgment){
      const marks=spans.filter(x=>x.l>700&&x.r<980&&x.r-x.l<120&&String(x.text).length<=5&&centre(x)<=y+5&&centre(x)>=y-25).sort((a,b)=>Math.abs(centre(a)-y)-Math.abs(centre(b)-y))
      if(marks.length)top=Math.min(top,centre(marks[0])-11)
    }
    const prior=q._levelBox
    const box=[prior[0],Math.round(top),prior[2],Math.round(bottom)]
    const original=unrotateBox(box,W,H,angleDeg)
    const mid=(box[0]+box[2])/2
    const axis=unrotateBox([mid,box[1],mid,box[3]],W,H,angleDeg)
    original[1]=axis[1];original[3]=axis[3]
    if(original[3]-original[1]<12)continue
    q._levelBox=box;q.box=original;q.grounded=true;q._tightRow=true
  }
}

/** A verified section heading is a hard boundary for the preceding diagram.
 * Generous model diagram boxes must not extend into the next exercise group. */
export function boundDiagramSections(items,spans,W,H,angleDeg=0){
  if(!spans?.length)return
  const centre=x=>(x.t+x.b)/2
  const headings=spans.filter(s=>s.l<210&&isSectionHeader(s.text)).sort((a,b)=>a.t-b.t)
  for(const q of items){
    if(!q._levelBox||q.material||q.flow||!q.diagram)continue
    const [l,t,r,b]=q._levelBox
    const h=headings.find(s=>centre(s)>t+65&&centre(s)<b+10)
    if(!h)continue
    const edge=Math.round(centre(h)-9)
    if(edge<=t+50)continue
    // Sorting operands can be close to the following section. Use the heading
    // rather than a partially recognised last operand as the lower boundary.
    const ordering=/排排队|排队|从小到大|从大到小/.test(q.prompt)
    if(edge>=b&&!ordering)continue
    const level=[l,t,r,edge]
    const rect=unrotateBox(level,W,H,angleDeg)
    const boundary=unrotateBox([h.l,edge,h.l,edge],W,H,angleDeg)[1]
    if(boundary<rect[1]+45)continue
    rect[3]=boundary
    q._levelBox=level;q.box=rect;q._tightRow=true
  }
}

/** Recover a page-coordinate quadrilateral for dense printed rows. The page
 * rotation only removes the average skew; the residual slope changes down a
 * photographed workbook page. Keep a rectangle fallback when evidence is
 * incomplete, and never change a grading verdict from this geometry. */
export function perspectiveRegions(items,spans,W,H,angleDeg=0){
  if(!spans?.length||!W||!H)return
  const cx=s=>(s.l+s.r)/2,cy=s=>(s.t+s.b)/2
  const slope=s=>Math.tan((s.angleDeg||0)*Math.PI/180)*W/H
  const at=(s,x,k=slope(s))=>cy(s)+(x-cx(s))*k
  const mark=q=>/^[√✓✔×✕✖]$/.test(String(q.student||'').trim())
  const heading=s=>isSectionHeader(s.text)
  const anchor=(q)=>{
    if(!/^\d{1,2}$/.test(q.sourceNumber||'')||q.material||q.flow||q.parts?.length||q._oralGrid)return null
    const p=cleanCompare(String(q.prompt||'').replace(/^\s*(?:判断|填空)[：:]\s*/,'').split('\n')[0])
    if(p.length<6)return null
    const box=q._levelBox||q.box
    const candidates=spans.filter(s=>s.l>65&&s.l<310&&s.r-s.l>80&&Math.abs(cy(s)-(box[1]+box[3])/2)<135&&!heading(s))
      .map(s=>{
        const m=String(s.text).normalize('NFKC').match(/^\s*(\d{1,2})[.、]\s*(.*)$/)
        if(m&&m[1]!==q.sourceNumber)return null
        const raw=m?m[2]:s.text.replace(/^\s*[.、]\s*/,'');const txt=cleanCompare(raw);const withoutAnswers=cleanCompare(raw.normalize('NFKC').replace(/\([^)]*\)/g,''))
        const sim=Math.max(charOverlap(txt.slice(0,Math.min(20,p.length)),p.slice(0,28)),m?.[1]===String(q.sourceNumber)&&(txt.slice(0,5)===p.slice(0,5)||withoutAnswers.slice(0,6)===p.slice(0,6))?0.9:0)
        return sim>=(m?.[1]===String(q.sourceNumber)?0.65:0.88)?{s,sim}:null
      }).filter(Boolean).sort((a,b)=>b.sim-a.sim||Math.abs(cy(a.s)-box[1])-Math.abs(cy(b.s)-box[1]))
    return candidates.length?{q,s:candidates[0].s,judgment:mark(q)}:null
  }
  const rad=-angleDeg*Math.PI/180,cos=Math.cos(rad),sin=Math.sin(rad)
  function point(x,y){
    const dx=(x-500)*W/1000,dy=(y-500)*H/1000
    return [Math.max(0,Math.min(1,.5+(dx*cos-dy*sin)/W)),Math.max(0,Math.min(1,.5+(dx*sin+dy*cos)/H))]
  }
  function install(q,l,r,top,bottom){
    if(r-l<90||bottom(l)-top(l)<9||bottom(r)-top(r)<9)return
    const polygon=[point(l,top(l)),point(r,top(r)),point(r,bottom(r)),point(l,bottom(l))]
    const xs=polygon.map(x=>x[0]),ys=polygon.map(x=>x[1])
    q.polygon=polygon;q.box=[Math.floor(Math.min(...xs)*1000),Math.floor(Math.min(...ys)*1000),Math.ceil(Math.max(...xs)*1000),Math.ceil(Math.max(...ys)*1000)]
    q.grounded=true;q._tightRow=true
  }
  const candidates=items.map(anchor)
  const groups=[]
  for(let i=0;i<candidates.length;){
    const a=candidates[i]
    if(!a||a.q.diagram||(!a.judgment&&!/[（(]\s*[）)]|□|○/.test(a.q.prompt))){i++;continue}
    const g=[a];let j=i+1
    while(j<candidates.length){
      const b=candidates[j],prev=g.at(-1)
      if(!b||b.q.diagram||b.judgment!==a.judgment||(!b.judgment&&!/[（(]\s*[）)]|□|○/.test(b.q.prompt))||Number(b.q.sourceNumber)!==Number(prev.q.sourceNumber)+1||cy(b.s)<=cy(prev.s)||cy(b.s)-cy(prev.s)>115)break
      g.push(b);j++
    }
    if(g.length>=2)groups.push(g)
    i=j
  }
  for(const g of groups){
    if(Math.abs(angleDeg)<1.2&&g.every(a=>Math.abs(a.s.angleDeg||0)<1.2))continue
    if(g[0].judgment){
      const from=cy(g[0].s),to=cy(g.at(-1).s)
      const marks=spans.filter(s=>s.l>700&&s.r-s.l<145&&cy(s)>=from-45&&cy(s)<=to+45&&/^[（(]?\s*[×Xx√✓✔VWwv对错]\s*[)）]?$/.test(String(s.text).trim())).sort((a,b)=>cy(a)-cy(b))
      if(marks.length!==g.length||marks.some((s,i)=>Math.abs(cy(s)-cy(g[i].s))>45||cx(s)-cx(g[i].s)<260))continue
      const center=g.map((a,i)=>{const m=marks[i],k=(cy(m)-cy(a.s))/(cx(m)-cx(a.s));return x=>at(a.s,x,k)})
      const left=Math.max(20,Math.min(...g.map(a=>a.s.l))-12),right=Math.min(985,Math.max(...marks.map(s=>s.r))+6)
      // Reject a mismatched pair: boundaries must be ordered on both sides.
      if(center.slice(1).some((f,i)=>[left,right].some(x=>f(x)-center[i](x)<13||f(x)-center[i](x)>55)))continue
      for(let i=0;i<g.length;i++){
        const current=center[i],previous=center[i-1],next=center[i+1]
        const top=x=>previous?(previous(x)+current(x))/2+0.45:current(x)-Math.min(18,(next(x)-current(x))/2)
        const bottom=x=>next?(current(x)+next(x))/2-0.45:current(x)+Math.min(18,(current(x)-previous(x))/2)
        install(g[i].q,left,right,top,bottom)
      }
      continue
    }
    // Use the local printed-line slope, not the detector's tall padded AABB.
    // Assign intervening ink lines to the same question until the next printed
    // numbered anchor (or section header), retaining multiline answers.
    const rows=g.map((a,i)=>{
      const k=slope(a.s),y=at(a.s,500,k)
      const next=g[i+1],stop=next?at(next.s,500):Math.min(y+100,...spans.filter(s=>heading(s)&&at(s,500)>y+12).map(s=>at(s,500)))
      const hits=spans.filter(s=>{
        if(s===a.s)return true
        if(s.l<70||s.r>980||s.r-s.l<50||heading(s))return false
        const v=at(s,500,k)
        return v>=y-9&&v<stop-7&&!g.some(other=>other!==a&&other.s===s)
      })
      const last=Math.max(y,...hits.map(s=>at(s,500,k)))
      return {a,k,y,last,stop,hits}
    })
    const firstAt=items.indexOf(g[0].q),prior=candidates[firstAt-1]
    if(prior?.q.diagram&&Number(prior.q.sourceNumber)+1===Number(g[0].q.sourceNumber)){
      const first=rows[0],a=prior.s,k=slope(a),y=at(a,500,k),stop=first.y
      if(stop-y>65&&stop-y<320){
        const hits=spans.filter(x=>x.l>65&&x.r<980&&!heading(x)&&at(x,500,k)>=y-10&&at(x,500,k)<stop-8)
        const priorBox=prior.q._levelBox||prior.q.box
        const l=Math.max(15,Math.min(priorBox[0],...hits.map(x=>x.l))-4),r=Math.min(985,Math.max(priorBox[2],...hits.map(x=>x.r))+8)
        // The next text row's own top line supplies the lower boundary.
        // Preserve all drawing and answer ink before that line.
        const last=Math.max(y,...hits.map(x=>at(x,500,k)))
        const finish=Math.min(stop-17,(last+stop)/2-0.5)
        const top=x=>y-17+(x-500)*k
        const bottom=x=>finish+(x-500)*first.k
        if(finish-y>45)install(prior.q,l,r,top,bottom)
      }
    }
    for(let i=0;i<rows.length;i++){
      const row=rows[i],previous=rows[i-1],next=rows[i+1],{a,k,y,last,stop,hits}=row
      if(last-y>95||stop-last<8)continue
      const l=Math.max(20,Math.min(a.s.l,...hits.map(s=>s.l))-12),r=Math.min(985,Math.max(a.s.r,...hits.map(s=>s.r))+12)
      const start=previous?Math.max(y-16,(previous.last+y)/2+0.5):y-16
      const finish=Math.min(last+16,(last+stop)/2-0.5)
      if(finish-start<13)continue
      const topSlope=previous?(previous.k+k)/2:k
      const bottomSlope=next?(k+next.k)/2:k
      install(a.q,l,r,x=>start+(x-500)*topSlope,x=>finish+(x-500)*bottomSlope)
    }
  }
}
