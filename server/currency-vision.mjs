import sharp from 'sharp'
import { snapFigureRegion } from './figure-boundary.mjs'
import { structured } from './vision.mjs'

// The only input from grading is a location, never a transcription or proposed answer.
const cache = new WeakMap()
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const gray = (rgb, i) => (77 * rgb[i] + 150 * rgb[i + 1] + 29 * rgb[i + 2]) >> 8

// Max pool 2x2 to bridge fine gaps in the printed frame. The straight-edge
// fitter below runs on the original pixels, not on this coarse mask.
function frameSeeds({ width, height, levelRgb }) {
  const w = Math.ceil(width / 2),
    h = Math.ceil(height / 2)
  const ink = new Uint8Array(w * h)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (gray(levelRgb, 3 * (y * width + x)) < 160) ink[(y >> 1) * w + (x >> 1)] = 1
    }
  const queue = new Int32Array(ink.length),
    boxes = []
  for (let i = 0; i < ink.length; i++) {
    if (!ink[i]) continue
    queue[0] = i
    ink[i] = 0
    let end = 1,
      l = w,
      t = h,
      r = 0,
      b = 0
    for (let j = 0; j < end; j++) {
      const p = queue[j],
        x = p % w,
        y = (p / w) | 0
      l = Math.min(l, x)
      t = Math.min(t, y)
      r = Math.max(r, x)
      b = Math.max(b, y)
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const n = p + dy * w + dx
          if (x + dx < 0 || x + dx >= w || !ink[n]) continue
          ink[n] = 0
          queue[end++] = n
        }
    }
    if (r - l >= 30 && b - t >= 22 && end >= 2 * (r - l + b - t))
      boxes.push([l * 2, t * 2, Math.min(width, 2 * r + 2), Math.min(height, 2 * b + 2)])
  }
  return boxes
}

function selectFrames(prepared, q) {
  const box = q?._levelBox || q?.box
  if (!prepared?.levelRgb || !Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite))
    return []
  const [l, t, r, b] = box.map((v, i) => (v * (i % 2 ? prepared.height : prepared.width)) / 1000)
  if (!(l < r && t < b)) return []
  if (!cache.has(prepared)) cache.set(prepared, frameSeeds(prepared))
  const hits = []
  for (const seed of cache.get(prepared)) {
    const [x, y, u, v] = seed
    const area = (u - x) * (v - y)
    const overlap =
      Math.max(0, Math.min(r, u) - Math.max(l, x)) * Math.max(0, Math.min(b, v) - Math.max(t, y))
    if (overlap < 0.55 * Math.min(area, (r - l) * (b - t)) || area < 0.09 * (r - l) * (b - t)) continue
    const frame = snapFigureRegion(prepared, { box: seed })
    if (frame.quad) hits.push(frame)
  }
  return hits.sort((a, b) => a.box[0] - b.box[0])
}

function rectify({ width: W, height: H, levelRgb }, quad) {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = quad
  const w = Math.round((x1 - x0 + x2 - x3) / 2),
    h = Math.round((y3 - y0 + y2 - y1) / 2)
  const pixels = Buffer.alloc(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = y / (h - 1),
        u = x / (w - 1)
      const px = clamp(
        Math.round((1 - v) * ((1 - u) * x0 + u * x1) + v * ((1 - u) * x3 + u * x2)),
        0,
        W - 1,
      )
      const py = clamp(
        Math.round((1 - v) * ((1 - u) * y0 + u * y1) + v * ((1 - u) * y3 + u * y2)),
        0,
        H - 1,
      )
      pixels[y * w + x] = gray(levelRgb, 3 * (py * W + px))
    }
  return { pixels, w, h }
}

function runs(counts, minInk, gap) {
  const result = []
  let last
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] < minInk) continue
    if (!last || i - last[1] >= gap) {
      last = [i, i + 1]
      result.push(last)
    } else last[1] = i + 1
  }
  return result
}

// First split the horizontal bands; then find columns independently in
// each band. Coins and banknotes can occupy the same row.
export function segmentCurrency(prepared, q) {
  const frames = selectFrames(prepared, q)
  if (frames.length !== 1) return null
  return segmentFrame(prepared, frames[0])
}
function segmentFrame(prepared, frame) {
  const { pixels, w, h } = rectify(prepared, frame.quad)
  const scale = Math.min(w, h) / 120
  const inset = clamp(Math.round(7.5 * scale), 5, 14)
  const rows = new Uint16Array(h)
  const ink = (x, y) => pixels[y * w + x] < 145
  for (let y = inset; y < h - inset; y++)
    for (let x = inset; x < w - inset; x++) if (ink(x, y)) rows[y]++
  const objects = []
  for (const [t, b] of runs(
    rows,
    Math.max(3, Math.round(scale * 5)),
    Math.max(2, Math.round(scale * 4)),
  )) {
    if (b - t < 6) continue
    const cols = new Uint16Array(w)
    for (let x = inset; x < w - inset; x++) for (let y = t; y < b; y++) if (ink(x, y)) cols[x]++
    for (const [l, r] of runs(
      cols,
      Math.max(2, Math.round((b - t) * 0.06)),
      Math.max(2, Math.round((b - t) * 0.13)),
    )) {
      if (r - l < 4) continue
      const band = new Uint16Array(h)
      for (let y = t; y < b; y++) for (let x = l; x < r; x++) if (ink(x, y)) band[y]++
      const top = band.findIndex((n) => n >= 2),
        bottom = band.findLastIndex((n) => n >= 2) + 1
      const width = r - l,
        height = bottom - top,
        ratio = width / height
      const kind =
        ratio >= 1.55 && ratio <= 2.95 ? 'note' : ratio >= 0.76 && ratio <= 1.29 ? 'coin' : null
      if (width < 14 || height < 14 || !kind || objects.length >= 24) return null
      objects.push({ kind, width, height, left: l, top })
    }
  }
  if (!objects.length) return null
  return { frame: frame.box, pixels, w, h, objects }
}

async function sheet(panel) {
  const { objects, pixels, w, h } = panel
  const cols = Math.min(3, objects.length),
    cellW = 490,
    cellH = 430
  const width = cols * cellW,
    height = Math.ceil(objects.length / cols) * cellH
  const layers = [],
    labels = []
  for (const [i, o] of objects.entries()) {
    const x = (i % cols) * cellW,
      y = Math.floor(i / cols) * cellH
    const image = sharp(pixels, { raw: { width: w, height: h, channels: 1 } })
    const draw = async (x0, y0, x1, y1, dx, dy, dw, dh) => {
      const left = o.left + Math.round(x0 * o.width),
        top = o.top + Math.round(y0 * o.height)
      const region = {
        left,
        top,
        width: o.left + Math.round(x1 * o.width) - left,
        height: o.top + Math.round(y1 * o.height) - top,
      }
      const input = await image
        .clone()
        .extract(region)
        .resize({ width: dw, height: dh, fit: 'contain', background: 'white' })
        .sharpen({ sigma: 1.25 })
        .normalise({ lower: 2, upper: 95 })
        .png()
        .toBuffer()
      layers.push({ input, left: x + dx, top: y + dy })
    }
    if (o.kind === 'note') {
      await draw(0, 0, 1, 1, 12, 32, 466, 225)
      await draw(0, 0, 0.44, 0.96, 12, 265, 216, 155)
      await draw(0.54, 0.16, 1, 1, 240, 265, 235, 155)
    } else {
      await draw(0, 0, 1, 1, 12, 56, 294, 294)
      await draw(0.3, 0.01, 0.72, 0.4, 312, 47, 170, 152)
      await draw(0.25, 0.32, 0.74, 0.75, 312, 207, 170, 162)
    }
    labels.push(
      '<rect x="' +
        (x + 2) +
        '" y="' +
        (y + 2) +
        '" width="486" height="426" fill="none" stroke="#93b7ca"/><text x="' +
        (x + 10) +
        '" y="' +
        (y + 24) +
        '" font-size="22" fill="#00609a">#' +
        (i + 1) +
        '</text>',
    )
  }
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    width +
    '" height="' +
    height +
    '">' +
    labels.join('') +
    '</svg>'
  layers.push({ input: Buffer.from(svg), left: 0, top: 0 })
  const sheet = await sharp({ create: { width, height, channels: 3, background: 'white' } })
    .composite(layers)
    .jpeg({ quality: 97 })
    .toBuffer()
  return 'data:image/jpeg;base64,' + sheet.toString('base64')
}

const guide =
  '请独立鉴别中国人民币。浅蓝格框每格仅一件，蓝色索引不是面值；纸币下方是该币左右两端的细节，硬币右方是同一枚上端及中央的细节。只辨版式和币面数字，不计算金额。小学教材图可能为低清晰度黑白缩印，请通过版式、数字位置和字形相互验证，不要求所有文字都能读出。版式编码：\nA 角券。老版人像在左，右半部为菱形面额文字“壹角、贰角、伍角”等，角落数字表示角；不要因为看见角落1就判元。\nB 元券。单人领袖像在右、左侧有大阿拉伯数字和防伪标，数字表示元，按实际印刷面额读。\nC 分币。周边麦穗，中央是大汉字而非大数字，顶部小数字才是面额。看顶部数字的笔画到底是直竖的1、斜弯有底横的2还是5。相同版式下直径可作旁证（1分18毫米、2分21毫米、5分24毫米）。不可跨币种比较。\nD 角币。中央特别醒目的大数字1或5，细看“角”、拼音、斜体字形和边缘。\nE 元币。中央大数字1带“元”或YUAN元币标识。U 不确定。\n每个对象先说能观察到的位置、版式、形状，再报告版式码和阿拉伯面额数字。数字无法确认请填null，不能捏造。禁止将蓝色序号当作面额。严格返回 {"pieces":[{"id":序号,"evidence":"简短的视觉证据","series":"A|B|C|D|E|U","digit":整数或null,"confidence":0到1}]}。'

// Test alternative glyphs at the small top numeral of aluminium fen coins.
// The models are strokes, not image templates from any worksheet.
const strokes = {
  1: [
    [-0.18, -0.33],
    [0, -0.5],
    [0, 0.5],
  ],
  2: [
    [-0.26, -0.22],
    [-0.24, -0.39],
    [-0.1, -0.5],
    [0.14, -0.48],
    [0.26, -0.32],
    [0.25, -0.15],
    [-0.26, 0.5],
    [0.27, 0.5],
  ],
  5: [
    [0.22, -0.48],
    [-0.17, -0.48],
    [-0.23, -0.05],
    [-0.04, -0.15],
    [0.19, -0.08],
    [0.25, 0.17],
    [0.2, 0.39],
    [0, 0.5],
    [-0.22, 0.4],
    [-0.27, 0.23],
  ],
}
function stroke(x, y, path) {
  let d = Infinity
  for (let i = 1; i < path.length; i++) {
    const [l, t] = path[i - 1],
      dx = path[i][0] - l,
      dy = path[i][1] - t
    const alpha = Math.min(1, Math.max(0, ((x - l) * dx + (y - t) * dy) / (dx * dx + dy * dy)))
    d = Math.min(d, (x - l - alpha * dx) ** 2 + (y - t - alpha * dy) ** 2)
  }
  return Math.exp(-d / (2 * 0.115 ** 2))
}
function correlate(panel, obj) {
  const { w, pixels } = panel
  const { width, height, top, left } = obj
  const scores = []
  for (const [digit, path] of Object.entries(strokes)) {
    let best = 0
    for (let sz of [0.145, 0.17, 0.195]) {
      const h = sz * height,
        r = Math.ceil(h * 0.58),
        b = Math.round(h * 0.6)
      let grid = [],
        num = 0,
        sum = 0,
        xx = 0
      for (let j = -b; j <= b; j++)
        for (let i = -r; i <= r; i++) {
          let p = stroke(i / h, j / h, path)
          grid.push(p)
          num++
          sum += p
          xx += p * p
        }
      for (let cy = Math.round(height * 0.155); cy <= Math.round(height * 0.215); cy++) {
        for (let cx = Math.round(width * 0.44); cx <= Math.round(width * 0.56); cx++) {
          if (cy - b < 2) continue
          let sy = 0,
            yy = 0,
            xy = 0,
            k = 0
          for (let j = -b; j <= b; j++)
            for (let i = -r; i <= r; i++) {
              const y = 255 - pixels[(top + cy + j) * w + left + cx + i]
              sy += y
              yy += y * y
              xy += y * grid[k++]
            }
          const dev = Math.sqrt(yy / num - (sy / num) ** 2)
          const score =
            dev >= 6
              ? (xy - (sum * sy) / num) / Math.sqrt((xx - (sum * sum) / num) * (yy - (sy * sy) / num))
              : 0
          best = Math.max(best, score)
        }
      }
    }
    scores.push({ digit: Number(digit), best })
  }
  return scores.sort((a, b) => b.best - a.best)
}

const series = {
  A: { kind: 'note', unit: '角', values: [1, 2, 5], factor: 10 },
  B: { kind: 'note', unit: '元', values: [1, 2, 5, 10, 20, 50, 100], factor: 100 },
  C: { kind: 'coin', unit: '分', values: [1, 2, 5], factor: 1 },
  D: { kind: 'coin', unit: '角', values: [1, 5], factor: 10 },
  E: { kind: 'coin', unit: '元', values: [1], factor: 100 },
}

function readPieces(data, objects) {
  if (!Array.isArray(data?.pieces) || data.pieces.length !== objects.length) throw Error('币面数量不符')
  return objects.map((obj, i) => {
    const row = data.pieces.find((r) => r?.id === i + 1)
    if (!row) throw Error('币面序号不完整')
    const type = series[row.series],
      digit = row.digit
    const evidence =
      typeof row.evidence === 'string' ? row.evidence.trim().slice(0, 160).replace(/。$/, '') : ''
    const confidence =
      Number.isFinite(row.confidence) && row.confidence <= 1 && row.confidence >= 0 ? row.confidence : 0
    const credible =
      type?.kind === obj.kind && evidence && type.values.includes(digit) && confidence >= 0.8
    return {
      id: i + 1,
      kind: obj.kind,
      series: type?.kind === obj.kind ? row.series : 'U',
      value: credible ? digit : null,
      unit: type?.unit,
      confidence,
      evidence,
      cents: credible ? digit * type.factor : null,
    }
  })
}

// Verify old fen coins using their own face and the measured outline of
// other confirmed coins of this series in THIS panel only.
// PBOC, 《不宜流通人民币硬币》. Compare diameter ratios, never absolute pixel size.
const diameterMM = { 1: 18, 2: 21, 5: 24 }
function resolveFen(panel, pieces) {
  const candidates = []
  for (const p of pieces) {
    if (p.series !== 'C' || !p.evidence || !p.confidence) continue
    const o = panel.objects[p.id - 1]
    if (Math.abs(o.width / o.height - 1) > 0.1) {
      p.cents = p.value = null
      continue
    }
    const scores = correlate(panel, o)
    const [best, second] = scores
    const clear = best.best >= 0.55 && best.best - second.best >= 0.08
    const conflict = clear && p.value !== null && p.value !== best.digit
    if (conflict) {
      p.cents = p.value = null
      continue
    }
    if (clear) {
      p.cents = p.value = best.digit
      p.confidence = Math.max(p.confidence, 0.86)
      p.evidence += '；顶部数字轮廓独立匹配' + best.digit
    }
    candidates.push({ p, scores, diameter: Math.sqrt(o.width * o.height), clear })
  }
  const anchors = candidates
    .filter((c) => c.clear)
    .map((c) => ({ diameter: c.diameter, value: c.p.value }))
  if (!anchors.length) return
  for (const { p, diameter, scores, clear } of candidates) {
    // Use a ratio only if the outline is round, the upper glyph plausibly
    // matches, and every independent anchor gives the same scale (within 6%).
    const supported = scores.filter(
      (s) =>
        s.best >= 0.45 &&
        s.best >= scores[0].best - 0.06 &&
        anchors.every(
          (a) =>
            Math.abs(diameter / a.diameter / (diameterMM[s.digit] / diameterMM[a.value]) - 1) < 0.06,
        ),
    )
    if (supported.length !== 1 || (p.value && p.value !== supported[0].digit)) {
      p.value = p.cents = null
      continue
    }
    if (!clear) {
      p.value = p.cents = supported[0].digit
      const anchor = anchors[0]
      p.evidence +=
        '；与同框' +
        anchor.value +
        '分币的直径比约' +
        (diameter / anchor.diameter).toFixed(2) +
        '，结合顶部字形判为' +
        p.value +
        '分'
      p.confidence = 0.82
    }
  }
}

function thumbnail(p, o, dx, dy) {
  const { pixels, w } = p
  const a = []
  for (let j = 2; j < 14; j++)
    for (let i = 2; i < 34; i++) {
      const x = o.left + Math.floor(((i + 0.5 + dx) * o.width) / 36),
        y = o.top + Math.floor(((j + 0.5 + dy) * o.height) / 16)
      let sum = 0
      for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) sum += pixels[(y + v) * w + x + u]
      a.push(sum / 9)
    }
  const mean = a.reduce((v, z) => v + z, 0) / a.length
  const norm = Math.sqrt(a.reduce((v, z) => v + (z - mean) ** 2, 0))
  return a.map((z) => (z - mean) / (norm || 1))
}
function similarity(panel, a, b) {
  let best = 0
  const x = thumbnail(panel, a, 0, 0)
  for (let dx = -1; dx <= 1; dx += 0.5)
    for (let dy = -1; dy <= 1; dy += 0.5) {
      const y = thumbnail(panel, b, dx, dy)
      best = Math.max(
        best,
        x.reduce((v, z, i) => v + z * y[i], 0),
      )
    }
  return best
}
// Large central numeral on an open field vs raised central Chinese characters
// surrounded by wheat. This only vetoes contradictions; it cannot set a value.
function coinLayout(panel, o) {
  const { pixels, w } = panel
  let core = 0,
    ring = 0,
    n = 0,
    k = 0,
    pale = 0
  for (let i = 0; i < o.width; i++)
    for (let j = 0; j < o.height; j++) {
      const radius = Math.hypot((i + 0.5) / o.width - 0.5, (j + 0.5) / o.height - 0.5)
      const v = pixels[(o.top + j) * w + o.left + i]
      if (radius <= 0.22) {
        core += v
        n++
      }
      if (radius >= 0.25 && radius <= 0.4) {
        ring += v
        k++
        if (v >= 142) pale++
      }
    }
  const difference = ring / k - core / n
  if (difference > 13 && pale / k > 0.75) return 'centralNumeral'
  if (Math.abs(difference) < 10 && pale / k < 0.7) return 'textured'
}

// Supply only measured relationships, never a candidate value. Dense print
// and a sparse rim around a large numeral need different denomination cues.
function describe(panel) {
  return panel.objects.map((o, i) => {
    const { width, height, kind } = o
    const hint = { id: i + 1, width, height, kind }
    if (kind === 'coin') {
      const layout = coinLayout(panel, o)
      if (layout === 'centralNumeral')
        hint.观察重点 =
          '中心高对比、周围浅底。确认中央是否为大号阿拉伯数字；若是，排除麦穗分币，辨角或元。'
      if (layout === 'textured')
        hint.观察重点 = '中心和周围均为细密纹理。若是麦穗围绕汉字，请辨识上方的小数字。'
    } else {
      const j = panel.objects.findIndex(
        (other, k) => k < i && other.kind === 'note' && similarity(panel, o, other) > 0.88,
      )
      if (j >= 0)
        hint.观察重点 = '与#' + (j + 1) + '币面图案高度相似，核对是否同一印版，禁止按顺序猜不同面额。'
    }
    return hint
  })
}
function inconsistent(panel, pieces) {
  for (const [i, o] of panel.objects.entries()) {
    if (o.kind === 'note') {
      for (let j = 0; j < i; j++) {
        const before = panel.objects[j]
        if (
          before.kind === 'note' &&
          pieces[i].cents !== pieces[j].cents &&
          similarity(panel, o, before) > 0.88
        )
          return '像素高度相似的纸币面额不一致'
      }
    } else {
      const layout = coinLayout(panel, o)
      if (
        (layout === 'centralNumeral' && pieces[i].series === 'C') ||
        (layout === 'textured' && ['D', 'E'].includes(pieces[i].series))
      )
        return '模型币种与中央数字及币面纹理不一致'
    }
  }
}

const unknown = (reason, pieces = []) => ({
  certain: false,
  confidence: 0,
  cents: null,
  amount: null,
  reason,
  pieces,
})
async function readPanel(model, panel) {
  if (!panel) return unknown('币面分割不明确')
  try {
    const image = await sheet(panel)
    const pieces = await structured(
      model,
      guide,
      describe(panel),
      (r) => readPieces(r, panel.objects),
      image,
    )
    const conflict = inconsistent(panel, pieces)
    if (conflict) return unknown(conflict, pieces)
    resolveFen(panel, pieces)
    if (pieces.some((p) => p.cents === null)) return unknown('有面额待核对', pieces)
    const cents = pieces.reduce((sum, p) => sum + p.cents, 0)
    const amount = Math.floor(cents / 100) + '.' + String(cents % 100).padStart(2, '0')
    return {
      certain: true,
      confidence: Math.min(...pieces.map((p) => p.confidence)),
      cents,
      amount,
      pieces,
      answer: amount + '元',
      explanation: pieces.map((p) => p.cents).join(' + ') + ' = ' + cents + '分 = ' + amount + '元',
    }
  } catch {
    return unknown('币面复核未完成')
  }
}

/** One entry per printed panel, left to right. The box is in deskewed 0..1000 page coordinates.
 * Each entry: { certain, cents: integer|null, amount: "x.xx"|null, answer, explanation, pieces, confidence, box }.
 * Uncertain panels retain their positions. No frame => []. Never grade an uncertain entry.
 */
export async function readCurrencyPanels(model, prepared, q) {
  const frames = selectFrames(prepared, q)
  return Promise.all(
    frames.map(async (frame) => {
      const facts = await readPanel(model, segmentFrame(prepared, frame))
      const box = frame.box.map((n, i) =>
        Math.round((n * 1000) / (i % 2 ? prepared.height : prepared.width)),
      )
      return { ...facts, box }
    }),
  )
}

/** For a single-question box. A combined question exposes panels without a combined total. */
export async function readCurrencyFacts(model, prepared, q) {
  const panels = await readCurrencyPanels(model, prepared, q)
  if (panels.length === 1) return panels[0]
  return { ...unknown(panels.length ? '多个印刷框需分别核对' : '没有定位到印刷框'), panels }
}
