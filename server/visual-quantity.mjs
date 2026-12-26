/** Count only the printed illustration. The answer table is read separately,
 * never supplied to the illustration reader, even as a list of expected totals. */
import sharp from 'sharp'
import { structured } from './vision.mjs'
import { validBox } from './structure.mjs'

const tallyQuestion = /正.*字.*(?:整理|记录|统计)|(?:整理|记录|统计).*正.*字/
const sports = /足球|跳绳|踢[毽键]子?|毽子|游泳|篮球|跑步|羽毛球|乒乓球|跳远/g

export function wantsGroupCount(material, child) {
  const s = String(material?.text || '')
  return (
    material?.kind === 'figure' &&
    !/单价|价格|人民币|[元角]钱/.test(s) &&
    (tallyQuestion.test(child?.prompt) ||
      (/人数|个数|数量|统计|调查|组人物|组物体|组动物|组图|喜欢的运动/.test(s) &&
        /每组|各组|图中|下图|上图|分别|图示|插图/.test(s)))
  )
}
const canonical = (s) => {
  s = String(s || '')
    .trim()
    .replace(/^(?:喜欢|进行|正在)/, '')
    .replace(/的人(?:数)?$/, '')
  if (/足球/.test(s)) return '踢足球'
  if (/毽|踢键子/.test(s)) return '踢毽子'
  if (/跳绳/.test(s)) return '跳绳'
  if (/游泳/.test(s)) return '游泳'
  if (/篮球/.test(s)) return '篮球'
  if (/跑步/.test(s)) return '跑步'
  if (/羽毛球/.test(s)) return '羽毛球'
  if (/乒乓球/.test(s)) return '乒乓球'
  if (/跳远/.test(s)) return '跳远'
  return s
}

function runs(counts, minimum, gap) {
  const result = []
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] < minimum) continue
    const last = result.at(-1)
    if (!last || i - last[1] > gap) result.push([i, i + 1])
    else last[1] = i + 1
  }
  return result
}

const pageImage = (p) => sharp(p.levelRgb, { raw: { width: p.width, height: p.height, channels: 3 } })

// After deskewing a photograph the printed baseline may still slope locally.
// Look for a tall band with whitespace between groups, ignoring short text lines.
export async function splitPrintedGroups(prepared, box, expected = 0) {
  const { width: W, height: H } = prepared
  const [left, top, right, bottom] = box.map((v, i) => Math.round((v * (i % 2 ? H : W)) / 1000))
  const width = right - left,
    height = Math.min(H - top, bottom - top + Math.round(H * 0.02))
  if (width < 60 || height < 25 || width * height > 2500000) return []
  const gray = await pageImage(prepared)
    .extract({ left, top, width, height })
    .greyscale()
    .raw()
    .toBuffer()
  const unit = width / 900
  let best
  for (const slope of [0, 0.025, -0.025, 0.05, -0.05, 0.075, -0.075, 0.1, -0.1]) {
    const offset = Int32Array.from({ length: width }, (_, x) => Math.round((x - width / 2) * slope))
    const rows = new Uint16Array(height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (gray[y * width + x] < 148) rows[y - offset[x]]++
      }
    }
    for (const [t, b] of runs(rows, Math.max(2, Math.round(unit * 3)), Math.round(unit * 4))) {
      const h = b - t
      if (h < Math.max(20, width * 0.045, height * 0.17)) continue
      const cols = new Uint16Array(width)
      const lo = new Int32Array(width).fill(height),
        hi = new Int32Array(width)
      for (let x = 0; x < width; x++) {
        for (let y = Math.max(0, t + offset[x]); y < Math.min(height, b + offset[x]); y++) {
          if (gray[y * width + x] >= 155) continue
          cols[x]++
          lo[x] = Math.min(lo[x], y)
          hi[x] = y + 1
        }
      }
      const groups = runs(cols, Math.max(1, Math.round(unit * 2)), Math.round(unit * 9)).filter(
        ([l, r]) => r - l > h * 0.15,
      )
      if (groups.length < 2 || groups.length > 10) continue
      const gap = Math.min(...groups.slice(1).map(([l], i) => l - groups[i][1]))
      const regions = groups.map(([l, r]) => {
        const y0 = Math.min(...lo.subarray(l, r)),
          y1 = Math.max(...hi.subarray(l, r))
        const pad = Math.min(Math.round(h * 0.06), Math.floor(gap / 3))
        const x = Math.max(0, l - pad),
          y = Math.max(0, y0 - pad)
        return {
          left: left + x,
          top: top + y,
          width: Math.min(width, r + pad) - x,
          height: Math.min(height, y1 + pad) - y,
        }
      })
      const shortest = Math.min(...regions.map((r) => r.height))
      if (shortest < h * 0.35) continue
      const score = (shortest + Math.min(gap, h * 0.5)) * (expected === groups.length ? 1.6 : 1)
      if (!best || score > best.score) best = { score, regions }
    }
  }
  return best?.regions || []
}

const median = (values) => values.sort((a, b) => a - b)[values.length >> 1]

// Detect dense clusters using the original luminance, before stretching contrast.
// A single threshold can join two heads or split off a sleeve. Require a stable
// set of compact components across neighbouring thresholds.
export async function darkHeadCandidates(buffer) {
  const { data, info } = await sharp(buffer).greyscale().raw().toBuffer({ resolveWithObject: true })
  const W = info.width,
    H = info.height,
    size = Math.min(W, H)
  if (W < 50 || H < 35 || W * H > 1000000) return []
  let stable = []
  for (let th = 43; th <= 103; th += 3) {
    const seen = new Uint8Array(W * H),
      comps = []
    for (let j = 0; j < W * H; j++) {
      if (seen[j] || data[j] > th) continue
      const q = [j]
      let l = W,
        r = 0,
        t = H,
        b = 0
      seen[j] = 1
      for (let k = 0; k < q.length; k++) {
        const m = q[k],
          x = m % W,
          y = (m / W) | 0
        l = Math.min(l, x)
        r = Math.max(r, x)
        t = Math.min(t, y)
        b = Math.max(b, y)
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const X = x + dx,
              Y = y + dy
            if (X < 0 || Y < 0 || X >= W || Y >= H) continue
            const n = Y * W + X
            if (!seen[n] && data[n] <= th) {
              seen[n] = 1
              q.push(n)
            }
          }
      }
      const bw = r - l + 1,
        bh = b - t + 1
      if (
        q.length >= Math.max(8, size * size * 0.00065) &&
        bw >= size * 0.04 &&
        bh >= size * 0.018 &&
        bw < size * 0.28 &&
        bh < size * 0.28
      )
        comps.push({ l, t, r, b, n: q.length })
    }
    const area = median(comps.map((c) => c.n)),
      span = median(comps.map((c) => c.r - c.l + 1))
    const boxes = comps.filter((c) => c.n >= area * 0.18 && c.r - c.l + 1 >= span * 0.42)
    if (boxes.length < 5 || boxes.length > 35 || area < Math.max(12, size * size * 0.0012)) {
      stable = []
      continue
    }
    const last = stable.at(-1)
    if (
      last &&
      (last.length !== boxes.length ||
        !last.every((a) => boxes.some((c) => a.l <= c.r && a.r >= c.l && a.t <= c.b && a.b >= c.t)))
    )
      stable = []
    stable.push(boxes)
    if (stable.length === 3) return stable[1].sort((a, b) => a.l - b.l || a.t - b.t)
  }
  return []
}

const svg = (w, h, body) =>
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">' + body + '</svg>',
  )
const asPhoto = (bytes) => 'data:image/jpeg;base64,' + bytes.toString('base64')

async function groupSheet(prepared, regions, people) {
  const columns = regions.length <= 4 ? 2 : 3
  const w = columns === 2 ? 700 : 490,
    h = Math.round(w * 0.72)
  const layers = [],
    candidates = []
  for (const [i, region] of regions.entries()) {
    const bytes = await pageImage(prepared).extract(region).png().toBuffer()
    const boxes = people ? await darkHeadCandidates(bytes) : []
    candidates.push(boxes.length)
    const scale = Math.min((w - 20) / region.width, (h - 54) / region.height)
    const width = Math.round(region.width * scale),
      height = Math.round(region.height * scale)
    const left = (i % columns) * w,
      top = Math.floor(i / columns) * h
    const tile = sharp(bytes).normalise().resize(width, height).sharpen({ sigma: 1 })
    if (boxes.length) {
      const marks = boxes.map(
        (c, j) =>
          '<rect x="' +
          c.l * scale +
          '" y="' +
          c.t * scale +
          '" width="' +
          (c.r - c.l + 1) * scale +
          '" height="' +
          (c.b - c.t + 1) * scale +
          '" fill="none" stroke="#0070ed" stroke-width="1.8"/>' +
          '<text x="' +
          c.l * scale +
          '" y="' +
          Math.max(14, c.t * scale - 2) +
          '" fill="#a10055" font-size="16">' +
          (j + 1) +
          '</text>',
      )
      tile.composite([{ input: svg(width, height, marks.join('')) }])
    }
    layers.push({
      input: await tile.png().toBuffer(),
      left: left + Math.round((w - width) / 2),
      top: top + 40,
    })
    layers.push({
      input: svg(
        w,
        h,
        '<rect x="1" y="1" width="' +
          (w - 3) +
          '" height="' +
          (h - 3) +
          '" fill="none" stroke="#33aaff"/><text x="15" y="28" font-size="27" fill="#0088aa">#' +
          (i + 1) +
          '</text>',
      ),
      left,
      top,
    })
  }
  const sheet = await sharp({
    create: {
      width: columns * w,
      height: Math.ceil(regions.length / columns) * h,
      channels: 3,
      background: 'white',
    },
  })
    .composite(layers)
    .jpeg({ quality: 96 })
    .toBuffer()
  return { photo: asPhoto(sheet), candidates }
}

export async function readGroupCounts(model, prepared, material, following, spans) {
  if (!wantsGroupCount(material, following) || !prepared?.levelRgb || !validBox(material.box))
    return null
  const context = String(material.text || '') + ' ' + String(following?.prompt || '')
  // Missing category names can be read from the printed table headers.
  // Only complete labels from a closed vocabulary are passed to the model.
  const names = (context.match(sports) || []).map(canonical)
  if (validBox(following?.box) && tallyQuestion.test(following.prompt)) {
    const [l, t, r, b] = following.box
    for (const s of spans || []) {
      if (s.l >= l && s.t >= t && s.r <= r && s.b <= b && s.text && s.text.match(sports)?.[0] === s.text)
        names.push(canonical(s.text))
    }
  }
  const labels = [...new Set(names)].sort()
  const regions = await splitPrintedGroups(prepared, material.box, labels.length)
  if (regions.length < 2) return null
  const choices = labels.length >= regions.length ? labels : []
  const people = Boolean(labels.length || /人|同学|学生|运动/.test(context))
  const { photo, candidates } = await groupSheet(prepared, regions, people)
  const instruction =
    '独立观察每个蓝色大格中的一组印刷插图，不解题。辨认具体类别，逐个点数。' +
    (people
      ? '按不同人头计数，包括戴帽、背对和身体被遮挡的人。球、绳、浪花、衣物不是人。'
      : '按不同物体的轮廓计数。') +
    '按从上到下的自然行列出各行数量和该格总数。类别候选无顺序。' +
    (candidates.some(Boolean)
      ? '红色编号的小蓝框只标出了深色头发，戴浅色帽子的人容易漏框。逐个核对，列出误框或重复编号 rejected，逐一列出未框人头的位置 missed，特别留意戴帽者，没有则空数组。'
      : '') +
    '返回 {"groups":[{"id":大格序号,"name":"具体类别","rows":[各行数量],"count":总数,"rejected":[],"missed":[]}]}。不清楚的数量填null。'
  const groups = await structured(
    { ...model, maxStructuredAttempts: 1 },
    instruction,
    { 类别候选: choices },
    (r) => (Array.isArray(r?.groups) ? r.groups : []),
    photo,
  )
  const facts = []
  for (const [i, n] of candidates.entries()) {
    const matches = groups.filter((g) => g?.id === i + 1)
    if (matches.length !== 1) continue
    const g = matches[0],
      name = canonical(g.name)
    if (!name || name.length > 28 || (choices.length && !choices.includes(name))) continue
    const rows =
      Array.isArray(g.rows) && g.rows.length && g.rows.every((x) => Number.isInteger(x) && x > 0)
        ? g.rows.reduce((a, b) => a + b, 0)
        : null
    let count = rows === g.count ? rows : null,
      method = 'isolated-rows'
    if (
      n &&
      Array.isArray(g.rejected) &&
      Array.isArray(g.missed) &&
      g.rejected.every((x) => Number.isInteger(x) && x >= 1 && x <= n) &&
      g.missed.every((x) => typeof x === 'string' && x.trim())
    ) {
      // Perform the addition here. The list of actual exceptions can be
      // correct even when a model misadds a row or counts a marked head twice.
      const missed = new Set(g.missed.map((s) => s.trim()))
      const checked = n - new Set(g.rejected).size + missed.size
      if (
        Number.isInteger(g.count) &&
        g.count > 0 &&
        (checked === g.count ||
          (Math.abs(checked - g.count) <= 1 && missed.size + g.rejected.length <= n / 2))
      ) {
        count = checked
        method = 'pixel-head-regions'
      } else count = null
    }
    if (count > 0 && count <= 100) facts.push({ name, count, method })
  }
  const found = facts.filter((a) => facts.filter((b) => b.name === a.name).length === 1)
  if (!found.length) return null
  const missing = choices.filter((name) => !found.some((f) => f.name === name))
  while (found.length < Math.max(regions.length, choices.length))
    found.push({
      name: missing.shift() || '未确认组' + (found.length + 1),
      count: null,
      method: 'unconfirmed',
    })
  return found
}
// Find long printed rules in the answer box, allowing for local perspective.
function gridRules(gray, width, height, vertical) {
  const length = vertical ? height : width,
    extent = vertical ? width : height
  const peak = new Float32Array(extent),
    slopes = new Float32Array(extent)
  const stride = vertical ? 1 : width
  const step = Math.max(1, Math.floor(length / 240))
  for (let k = -8; k <= 8; k++) {
    const slope = k * 0.01
    const votes = new Uint16Array(extent)
    for (let i = 0; i < length; i += step) {
      const shift = Math.round((i - length / 2) * slope)
      const start = vertical ? i * width : i
      for (let j = 3; j < extent - 3; j++) {
        const at = start + j * stride,
          v = gray[at]
        if (v < 172 && gray[at - 3 * stride] + gray[at + 3 * stride] > 2 * v + 36) votes[j - shift]++
      }
    }
    for (let j = 0; j < extent; j++) {
      const score = (votes[j] * step) / length
      if (score > peak[j]) {
        peak[j] = score
        slopes[j] = slope
      }
    }
  }
  return runs(peak, 0.32, 5).map(([l, r]) => {
    let pos = l
    for (let i = l + 1; i < r; i++) if (peak[i] > peak[pos]) pos = i
    return { pos, slope: slopes[pos], at: (i) => Math.round(pos + (i - length / 2) * slopes[pos]) }
  })
}

// The last character may be unfinished. A detached lower-left vertical
// distinguishes four strokes from three; a bottom bar closes a full 正.
function readStrokes(ink, l, r, height) {
  const w = r - l,
    rows = new Uint16Array(height)
  for (let y = 0; y < height; y++) for (let x = l; x < r; x++) if (ink(x, y)) rows[y]++
  const t = rows.findIndex(Boolean),
    b = rows.findLastIndex(Boolean) + 1,
    h = b - t
  if (h < height * 0.33 || w < h * 0.3 || w > h * 1.55) return null
  const vertical = (x, y0, y1) => {
    let n = 0
    for (let y = Math.round(t + h * y0); y < t + h * y1; y++) {
      if (ink(x, y) || ink(x + 1, y)) n++
    }
    return n
  }
  let stem = l,
    length = 0
  for (let x = l; x < r - 1; x++) {
    const n = vertical(x, 0.2, 0.78)
    if (n > length) {
      stem = x
      length = n
    }
  }
  if (length < h * 0.35) return null
  let top = 0,
    arm = 0,
    base = 0,
    leg = 0
  for (let x = l; x < r; x++) {
    if (vertical(x, 0, 0.33)) top++
    if (x > stem + w * 0.14 && vertical(x, 0.33, 0.63)) arm++
    if (x < stem - w * 0.14) leg = Math.max(leg, vertical(x, 0.54, 0.91))
    if (vertical(x, 0.72, 1)) base++
  }
  if (top < w * 0.37) return null
  if (base >= w * 0.66 && leg >= h * 0.13) return 5
  if (arm < w * 0.13 || base > w * 0.56) return null
  return leg >= h * 0.2 ? 4 : leg < h * 0.1 ? 3 : null
}

function tallyCell(gray, width, xLines, yLines, row, threshold) {
  const mid = (yLines[row].pos + yLines[row + 1].pos) / 2
  const start = xLines[1].at(mid) + 3,
    end = xLines[2].at(mid) - 3
  const height = yLines[row + 1].pos - yLines[row].pos
  if (height < 15 || end - start < 12) return null
  const ink = (x, y) => y >= 3 && y < height - 3 && gray[(yLines[row].at(x) + y) * width + x] < threshold
  const cols = new Uint16Array(end - start)
  for (let x = start; x < end; x++) for (let y = 0; y < height; y++) if (ink(x, y)) cols[x - start]++
  const glyphs = runs(cols, Math.max(2, Math.round(height * 0.04)), 1)
    .filter(([l, r]) => r - l >= height * 0.13)
    .map(([l, r]) => readStrokes(ink, start + l, start + r, height))
  if (!glyphs.length || glyphs.some((n, i) => !n || (n !== 5 && i !== glyphs.length - 1))) return null
  return glyphs.reduce((a, b) => a + b, 0)
}

const rowText = (s) =>
  String(s || '')
    .normalize('NFKC')
    .replaceAll('踢键子', '踢毽子')
const tally = (n) => {
  const complete = '正'.repeat(Math.floor(n / 5)),
    rest = n % 5
  return complete + (rest ? (complete ? '＋' : '') + rest + '画' : '') || '0画'
}

export function supportsCountAnswer(prompt) {
  const s = String(prompt || '')
    .split('\n')
    .at(-1)
  return (
    tallyQuestion.test(s) ||
    (/最多/.test(s) && /最少/.test(s) && /共有|一共/.test(s)) ||
    (/(?:共有|一共)(?:有)?\s*[（(]\s*[）)]\s*(?:名|个|位|只|人|件)/.test(s) &&
      !/最多|最少|和|比|加|减/.test(s))
  )
}

// Table order need not agree with figure order. Locate columns and rows from
// printed rules, then read the marks without consulting either numerical column
// or the expected counts. Row labels only associate independently read cells.
export async function readTallyTable(prepared, q, spans, names) {
  const box = q._levelBox || q.box
  if (!validBox(box) || !tallyQuestion.test(String(q.prompt).split('\n').at(-1)) || names.length < 2)
    return []
  const [left, top, right, bottom] = box.map((v, i) =>
    Math.round((v * (i % 2 ? prepared.height : prepared.width)) / 1000),
  )
  const width = right - left,
    height = bottom - top
  const gray = await pageImage(prepared)
    .extract({ left, top, width, height })
    .greyscale()
    .raw()
    .toBuffer()
  const xs = gridRules(gray, width, height, true),
    ys = gridRules(gray, width, height, false)
  if (xs.length !== 4 || ys.length !== names.length + 2) return []
  const text = rowText(q.student)
  const order = names
    .filter((name) => text.includes(name))
    .sort((a, b) => text.indexOf(a) - text.indexOf(b))
  const data = (spans || []).map((s) => ({
    text: rowText(s.text),
    x: ((s.l + s.r) * prepared.width) / 2000 - left,
    y: ((s.t + s.b) * prepared.height) / 2000 - top,
  }))
  const rows = []
  for (let i = 1; i < ys.length - 1; i++) {
    const cells = data.filter((s) => s.y > ys[i].at(s.x) && s.y < ys[i + 1].at(s.x))
    const label = cells.find(
      (s) => s.x >= xs[0].at(s.y) && s.x < xs[1].at(s.y) && names.includes(canonical(s.text)),
    )
    const number = cells.find(
      (s) => s.x > xs[2].at(s.y) && s.x < xs[3].at(s.y) && /^\d{1,3}$/.test(s.text),
    )
    const name = label ? canonical(label.text) : order.length === names.length ? order[i - 1] : null
    const votes = [96, 106, 116, 126]
      .map((th) => tallyCell(gray, width, xs, ys, i, th))
      .filter(Number.isInteger)
    const strokes = votes.length >= 2 && new Set(votes).size === 1 ? votes[0] : null
    if (name) rows.push({ name, strokes, value: number ? Number(number.text) : null })
  }
  return new Set(rows.map((r) => r.name)).size === rows.length ? rows : []
}

// Only sum groups explicitly named by the question. In particular, two
// known groups from a list of three do not prove the requested total.
function namedGroups(text, facts) {
  const clause = text.match(/([^；。?？，,]+?)(?:的)?(?:共有|一共)/)?.[1]
  const names = clause?.split(/和|与|、|及/).map((s) => s.trim().replace(/^喜欢/, ''))
  if (!names || names.length < 2) return []
  const matched = names.map((name) =>
    facts.find((f) => f.name === name || canonical(f.name) === canonical(name)),
  )
  return matched.every((f) => Number.isInteger(f?.count)) && new Set(matched).size === names.length
    ? matched
    : []
}

export function countAnswer(facts, prompt, student, table = []) {
  if (!facts?.length) return null
  const text = String(prompt || '')
    .split('\n')
    .at(-1)
  const response = rowText(student).replace(/[一二三四五六\d]*\(\d+\)班/g, '')
  const numbers = response.match(/-?\d+(?:\.\d+)?/g)?.map(Number) || []
  const comparison = /最多/.test(text) && /最少/.test(text) && /共有|一共/.test(text)
  if (comparison && numbers.length === 3) {
    const matched = namedGroups(text, facts)
    if (!matched.length) return null
    const total = matched.reduce((a, f) => a + f.count, 0)
    const addition = matched.map((f) => f.count).join('+') + '=' + total
    if (facts.some((f) => !Number.isInteger(f.count))) {
      return {
        answer: matched.map((f) => f.name).join('和') + '共有' + total + '人；其他空待核验',
        match: numbers[2] === total ? null : false,
        partial: true,
        explanation: addition + '；其余数量未可靠确认',
      }
    }
    const counts = facts.map((f) => f.count)
    const highs = facts.filter((f) => f.count === Math.max(...counts)),
      lows = facts.filter((f) => f.count === Math.min(...counts))
    if (highs.length !== 1 || lows.length !== 1) return null
    const [high, low] = [highs[0], lows[0]]
    const [a, b] = text.indexOf('最多') < text.indexOf('最少') ? [high, low] : [low, high]
    const x = response.indexOf(a.name),
      y = response.indexOf(b.name)
    const match =
      numbers[0] !== a.count || numbers[1] !== b.count || numbers[2] !== total
        ? false
        : x < 0 || y < 0
          ? null
          : x < y
    return {
      answer: a.name + '，' + a.count + '；' + b.name + '，' + b.count + '；' + total,
      match,
      explanation: '最多' + high.name + high.count + '，最少' + low.name + low.count + '；' + addition,
    }
  }
  if (facts.some((f) => !Number.isInteger(f.count))) return null
  const sum = facts.reduce((a, f) => a + f.count, 0)
  if (tallyQuestion.test(text)) {
    const rows = rowText(student)
      .split(/[;\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
    const byName = (name) => table.find((r) => r.name === name)
    const ordered =
      table.length === facts.length && facts.every((f) => byName(f.name))
        ? table.map((r) => facts.find((f) => f.name === r.name))
        : facts
    const answer = ordered.map((f) => f.name + '：' + tally(f.count) + '，' + f.count + '人').join('；')
    const parsed = ordered.map((f) => {
      const cell = byName(f.name)
      const matched = rows.filter((r) => r.includes(f.name))
      const row = matched.length === 1 ? matched[0] : ''
      const value = row.match(/(?:[，,：:、=\s]|人数)(\d+)\s*(?:人)?[。.]?$/)
      const marks = value
        ? row
            .slice(row.indexOf(f.name) + f.name.length, row.lastIndexOf(value[0]))
            .replace(/[：:、，,\s（）()]/g, '')
        : ''
      const pure = marks.match(/^(正+)$/),
        partial = marks.match(/^(正*)[＋+]?([1-4])画$/)
      const explicit = pure
        ? pure[1].length * 5
        : partial
          ? partial[1].length * 5 + Number(partial[2])
          : null
      return {
        name: f.name,
        want: f.count,
        value: value ? Number(value[1]) : cell?.value,
        tallyCount: cell?.strokes ?? explicit,
        measured: Number.isInteger(cell?.strokes),
      }
    })
    const bad = parsed.filter((r) => Number.isInteger(r.value) && r.want !== r.value)
    const wrongMarks = parsed.filter((r) => r.measured && r.tallyCount !== r.want)
    const numericMatch = bad.length
      ? false
      : parsed.every((r) => Number.isInteger(r.value))
        ? true
        : null
    const tallyMatch = wrongMarks.length
      ? false
      : parsed.every((r) => r.tallyCount === r.want)
        ? true
        : null
    const match = numericMatch === false || tallyMatch === false ? false : numericMatch && tallyMatch
    const explanation =
      '图中逐组独立计数：' +
      ordered.map((f) => f.name + f.count + '人').join('、') +
      (numericMatch === true
        ? '；人数均正确'
        : bad.length
          ? '；数字不符：' + bad.map((r) => r.name + '应为' + r.want + '人').join('、')
          : '') +
      (tallyMatch === true
        ? '；正字笔画记录相符'
        : wrongMarks.length
          ? '；正字记录不符：' +
            wrongMarks.map((r) => r.name + '记了' + r.tallyCount + '画，应为' + r.want + '画').join('、')
          : '；正字笔画仍需核对原始字迹')
    const transcription = parsed.every((r) => r.measured && Number.isInteger(r.value))
      ? parsed.map((r) => r.name + '：' + tally(r.tallyCount) + '，' + r.value).join('；')
      : ''
    return { answer, match, numericMatch, tallyMatch, explanation, transcription }
  }

  if (!comparison && supportsCountAnswer(text) && numbers.length === 1)
    return {
      answer: String(sum),
      match: numbers[0] === sum,
      explanation: facts.map((f) => f.count).join('+') + '=' + sum,
    }
  return null
}
