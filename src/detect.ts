import { clamp, id, type Question, type Rect } from './model'

// Work in a bounded raster for analysis. All returned coordinates are relative
// to the source page, independent of preview zoom or export resolution.
export function isRed(r: number, g: number, b: number) {
  return r > 75 && r - g > Math.max(26, r * 0.15) && r - b > Math.max(21, r * 0.115)
}

function crosses(red: Uint8Array, w: number, h: number): Rect[] {
  const seen = new Uint8Array(w * h),
    queue = new Int32Array(w * h),
    found: Rect[] = []
  for (let i = 0; i < red.length; i++) {
    if (!red[i] || seen[i]) continue
    let left = w,
      right = 0,
      top = h,
      bottom = 0,
      n = 1
    queue[0] = i
    seen[i] = 1
    for (let k = 0; k < n; k++) {
      const p = queue[k],
        x = p % w,
        y = Math.floor(p / w)
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      // Bridge small gaps in scanned pen strokes.
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const j = p + dy * w + dx
          if (red[j] && !seen[j] && x + dx >= 0 && x + dx < w) {
            queue[n++] = j
            seen[j] = 1
          }
        }
    }
    const rw = right - left + 1,
      rh = bottom - top + 1
    if (
      n < 12 ||
      rw < 6 ||
      rh < 6 ||
      rw > w * 0.23 ||
      rh > h * 0.19 ||
      rw / rh > 2.65 ||
      rh / rw > 2.7 ||
      n > rw * rh * 0.73
    )
      continue
    // An X has four arms extending from an inked junction. Test several
    // possible junctions, allowing for skew and different stroke lengths.
    let match = false
    for (let cy = 0.3; cy < 0.75 && !match; cy += 0.1)
      for (let cx = 0.3; cx < 0.75 && !match; cx += 0.1) {
        const arms = [0, 0, 0, 0]
        let center = 0,
          far = 0,
          diagonal = 0
        for (let k = 0; k < n; k++) {
          const p = queue[k],
            dx = ((p % w) - left + 0.5) / rw - cx,
            dy = (Math.floor(p / w) - top + 0.5) / rh - cy
          const a = Math.abs(dx),
            b = Math.abs(dy)
          if (a < 0.095 && b < 0.095) center++
          if (a + b < 0.32) continue
          far++
          if (a < 0.38 * b || b < 0.38 * a) continue
          diagonal++
          const arm = (dx > 0 ? 2 : 0) + (dy > 0 ? 1 : 0)
          if (a + b > 0.44) arms[arm]++
        }
        match = center > 0 && diagonal > far * 0.66 && Math.min(...arms) >= Math.max(1, n * 0.026)
      }
    if (match) found.push({ x: left, y: top, w: rw, h: rh })
  }
  return found
}

function inkMap(data: Uint8ClampedArray, w: number, h: number, red: Uint8Array) {
  // Local background mean handles shadows and uneven lighting.
  const gray = new Uint8Array(w * h),
    sum = new Uint32Array((w + 1) * (h + 1)),
    ink = new Uint8Array(w * h)
  const s = w + 1,
    r = Math.max(7, Math.round(w * 0.017))
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      const p = y * w + x
      row += gray[p] = (data[4 * p] + 2 * data[4 * p + 1] + data[4 * p + 2]) >> 2
      sum[(y + 1) * s + x + 1] = sum[y * s + x + 1] + row
    }
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x
      if (red[p] || gray[p] > 213) continue
      const l = Math.max(0, x - r),
        t = Math.max(0, y - r),
        b = Math.min(h, y + r + 1),
        a = Math.min(w, x + r + 1)
      const mean =
        (sum[b * s + a] - sum[b * s + l] - sum[t * s + a] + sum[t * s + l]) / ((a - l) * (b - t))
      if (gray[p] + 37 < mean) ink[p] = 1
    }
  return ink
}

// Look for a continuous central gutter before splitting a two-column sheet.
function gutter(ink: Uint8Array, w: number, h: number) {
  let best = 0,
    split = 0,
    start = 0
  const a = Math.floor(w * 0.36),
    b = Math.ceil(w * 0.64)
  for (let x = a; x <= b; x++) {
    let n = 0
    for (let y = Math.floor(h * 0.12); y < h * 0.94; y++) n += ink[y * w + x]
    if (n < h * 0.004 && x < b) {
      if (!start) start = x
    } else if (start) {
      if (start > a && x < b && x - start > best) {
        best = x - start
        split = (x + start) >> 1
      }
      start = 0
    }
  }
  return best > w * 0.035 ? split : 0
}

function regions(ink: Uint8Array, w: number, h: number, left: number, right: number) {
  const rows: { start: number; end: number; indent: number }[] = []
  const col = right - left
  for (let y = 0; y < h; y++) {
    let n = 0,
      indent = right
    for (let x = left + Math.ceil(col * 0.015); x < right - col * 0.015; x++) {
      if (ink[y * w + x] && ++n === 2) indent = x
    }
    if (n < Math.max(3, col * 0.0045)) continue
    const last = rows.at(-1)
    if (last && y - last.end < Math.max(3, col * 0.006)) {
      last.end = y + 1
      last.indent = Math.min(last.indent, indent)
    } else rows.push({ start: y, end: y + 1, indent })
  }
  const lines = rows.filter((l) => l.end - l.start >= Math.max(2, col * 0.003))
  const heights = lines.map((l) => l.end - l.start).sort((a, b) => a - b)
  const typical = clamp(heights[heights.length >> 1] || col * 0.02, col * 0.012, col * 0.04)
  const groups: typeof lines = []
  for (const line of lines) {
    const last = groups.at(-1)
    // Indented lines are often options, diagrams or a wrapped prompt. A
    // return to the left margin is more likely to start a new question.
    const indented = last && line.indent - last.indent > typical * 0.64
    const gapLimit = typical * (indented ? 2.12 : 0.88)
    if (last && line.start - last.end < gapLimit && line.end - last.start < col * 0.37)
      last.end = line.end
    else groups.push({ ...line })
  }
  return (mark: Rect): Rect => {
    const y = mark.y + mark.h / 2
    const distance = (l: (typeof lines)[number]) => Math.max(0, l.start - y, y - l.end)
    const index = groups.reduce(
      (best, l, i) => (best < 0 || distance(l) < distance(groups[best]) ? i : best),
      -1,
    )
    let top = y - col * 0.046,
      bottom = y + col * 0.064
    if (index >= 0 && distance(groups[index]) < col * 0.105) {
      const g = groups[index]
      const prev = groups[index - 1]?.end ?? 0,
        next = groups[index + 1]?.start ?? h
      top = g.start - Math.min((g.start - prev) * 0.47, typical)
      bottom = g.end + Math.min((next - g.end) * 0.47, typical * 1.3)
    }
    top = clamp(top, 0, h - 1)
    bottom = clamp(bottom, top + 1, h)
    return { x: (left + col * 0.018) / w, y: top / h, w: (col * 0.964) / w, h: (bottom - top) / h }
  }
}

export function detect(canvas: HTMLCanvasElement, page: number) {
  const scale = Math.min(1, 1400 / Math.max(canvas.width, canvas.height))
  const temp = document.createElement('canvas')
  const w = (temp.width = Math.max(1, Math.round(canvas.width * scale))),
    h = (temp.height = Math.max(1, Math.round(canvas.height * scale)))
  const ctx = temp.getContext('2d')!
  ctx.drawImage(canvas, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h).data,
    red = new Uint8Array(w * h)
  for (let p = 0; p < red.length; p++)
    if (isRed(data[p * 4], data[p * 4 + 1], data[p * 4 + 2])) red[p] = 1
  const marks = crosses(red, w, h)
  if (!marks.length) return []
  const ink = inkMap(data, w, h, red),
    split = gutter(ink, w, h)
  const left = regions(ink, w, h, 0, split || w),
    right = split ? regions(ink, w, h, split, w) : left
  const questions: Question[] = []
  for (const m of marks.sort((a, b) => a.y - b.y)) {
    const box = (m.x + m.w * 0.5 < split ? left : right)(m)
    if (questions.some((q) => q.x === box.x && Math.abs(q.y - box.y) < 0.004)) continue
    questions.push({ ...box, id: id(), page, selected: true, masks: [] })
  }
  return questions
}
