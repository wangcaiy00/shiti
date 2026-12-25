import type { InkRegion } from './blankImage'

// The model only supplies rough bounds. Segment strokes in original pixels,
// never clear a model rectangle or re-typeset the printed page.
export function cleanRegion(ctx: CanvasRenderingContext2D, r: InkRegion, global = false) {
  const W = ctx.canvas.width,
    H = ctx.canvas.height
  const link = r.kind === 'link'
  const padX = global ? 0 : Math.round(W * (link ? 0.028 : 0.025)),
    padY = global ? 0 : Math.round(H * 0.034)
  const x0 = Math.max(0, Math.floor(W * r.x) - padX),
    y0 = Math.max(0, Math.floor(H * r.y) - padY)
  const w = Math.min(W, Math.ceil(W * (r.x + r.w)) + padX) - x0
  const h = Math.min(H, Math.ceil(H * (r.y + r.h)) + padY) - y0
  if (!(w > 0 && h > 0)) return
  const im = ctx.getImageData(x0, y0, w, h),
    d = im.data
  const l = W * r.x - x0,
    t = H * r.y - y0,
    rw = W * r.w,
    rh = H * r.h
  const n = w * h,
    mask = new Uint8Array(n)
  const gray = (i: number) => (d[i * 4] + d[i * 4 + 1] * 2 + d[i * 4 + 2]) >> 2
  const chroma = (i: number) => {
    const a = d[4 * i],
      b = d[4 * i + 1],
      c = d[4 * i + 2]
    return r.ink === 'blue'
      ? c - Math.max(a, b)
      : r.ink === 'red'
        ? a - Math.max(b, c)
        : Math.max(a, b, c) - Math.min(a, b, c)
  }
  const color = !['gray', 'black'].includes(r.ink)
  let count = 0
  if (color) {
    for (let i = 0; i < n; i++) {
      const sat = chroma(i)
      if (sat > Math.max(23, gray(i) * 0.15) && gray(i) > 30) {
        mask[i] = 1
        count++
      }
    }
    // Preserve nearby coloured print if it does not intersect the target.
    if (!global && count) filterComponents(true)
  }
  if (
    !color ||
    (!global &&
      !mask.includes(1) &&
      r.kind === 'answer' &&
      rw < 0.22 * W &&
      rh < 0.11 * H &&
      r.confidence >= 0.9)
  ) {
    mask.fill(0)
    let light = 0
    for (let i = 0; i < n; i += 5) light = Math.max(light, gray(i))
    if (light < 110) return
    for (let i = 0; i < n; i++) {
      const g = gray(i)
      if (
        g < light - 23 &&
        Math.max(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) - Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) <
          34
      )
        mask[i] = 1
    }
    if (link) protectDots(mask, w, h, W)
    if (!link) {
      // Remove long straight rules from the candidate mask before finding
      // connected ink. This also isolates digits resting on an underline.
      function protect(start: number, step: number, len: number, min: number) {
        let first = -1
        for (let k = 0; k <= len; k++) {
          const i = start + step * k
          if (k < len && mask[i]) {
            if (first < 0) first = k
          } else if (first >= 0) {
            if (k - first >= min) for (let j = first; j < k; j++) mask[start + j * step] = 2
            first = -1
          }
        }
      }
      for (let y = 0; y < h; y++)
        protect(y * w, 1, w, Math.max(W * 0.043, Math.min(W * 0.085, rw * 0.72)))
      for (let x = 0; x < w; x++) protect(x, w, h, Math.max(W * 0.058, rh * 1.18))
    }
    filterComponents(false)
  }
  function filterComponents(colored: boolean) {
    const queue = new Int32Array(n)
    for (let i = 0; i < n; i++) {
      if (mask[i] !== 1) continue
      let size = 1,
        left = w,
        top = h,
        right = 0,
        bottom = 0,
        inside = 0
      queue[0] = i
      mask[i] = 3
      for (let k = 0; k < size; k++) {
        const p = queue[k],
          x = p % w,
          y = (p / w) | 0
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
        if (x >= l && x <= l + rw && y >= t && y <= t + rh) inside++
        for (let v = -1; v <= 1; v++)
          for (let u = -1; u <= 1; u++) {
            const next = p + v * w + u
            if (x + u >= 0 && x + u < w && mask[next] === 1) {
              queue[size++] = next
              mask[next] = 3
            }
          }
      }
      const cw = right - left + 1,
        ch = bottom - top + 1
      const cx = (left + right) / 2,
        cy = (top + bottom) / 2
      const near =
        cx >= l - rw * 0.22 && cx <= l + rw * 1.22 && cy >= t - rh * 0.25 && cy <= t + rh * 1.4
      const covers = inside >= 0.12 * size || near
      const suitable = colored
        ? covers
        : link
          ? inside > 0.3 * size && Math.max(cw, ch) > 0.25 * Math.max(rw, rh)
          : covers &&
            cw < rw * 1.6 &&
            ch < rh * 1.6 &&
            size < cw * ch * 0.91 &&
            left > 0 &&
            right < w - 1 &&
            top > 0 &&
            bottom < h - 1
      const keep = size >= Math.max(2, W * 0.0014) && suitable
      for (let k = 0; k < size; k++) mask[queue[k]] = keep ? 4 : 0
    }
    for (let i = 0; i < n; i++) if (mask[i] === 4) mask[i] = 1
  }
  if (!mask.includes(1)) return
  // Expand through anti-aliased edges only. Preserve black print under or
  // adjacent to coloured ink (notably the end dots of a matching exercise).
  const radius = Math.min(4, Math.max(1, Math.round(W / 880)))
  const colored = color && mask.some((val, i) => val === 1 && chroma(i) > 35)
  for (let i = 0; i < n; i++)
    if (mask[i] === 1) {
      const x = i % w
      for (let a = -radius; a <= radius; a++)
        for (let b = -radius; b <= radius; b++) {
          const j = i + a * w + b
          if (x + b < 0 || x + b >= w || mask[j] !== 0) continue
          if (colored ? (chroma(j) > 6 && gray(j) > 110) || gray(j) > 180 : gray(j) > 165) mask[j] = 5
        }
    }
  // Reconstruct paper using nearby light pixels on both axes.
  // Do not replace a whole bounding box with a flat white rectangle.
  const erased = (i: number) => mask[i] === 1 || mask[i] === 5
  const reach = Math.max(12, Math.round(W * 0.025))
  for (let i = 0; i < n; i++)
    if (erased(i)) {
      const x = i % w,
        y = (i / w) | 0
      let best = 0,
        next = 0,
        a = 0,
        b = 0
      for (let depth = 1; depth <= reach; depth++) {
        for (const delta of [-1, 1, -w, w]) {
          if (
            (delta === -1 && x < depth) ||
            (delta === 1 && x + depth >= w) ||
            (delta === -w && y < depth) ||
            (delta === w && y + depth >= h)
          )
            continue
          const j = i + delta * depth
          if (erased(j) || gray(j) < 145) continue
          const val = gray(j)
          if (val > a) {
            next = best
            b = a
            best = j
            a = val
          } else if (val > b) {
            next = j
            b = val
          }
        }
        if (depth >= radius + 1 && b > 200) break
      }
      for (let c = 0; c < 3; c++)
        d[i * 4 + c] = a ? (b ? (d[4 * best + c] + d[4 * next + c]) / 2 : d[4 * best + c]) : 255
    }
  ctx.putImageData(im, x0, y0)
}

// A dark student line can form one component with the printed dots.
// Locate larger circular cores near the margins via chamfer distances
// before separating the long, narrow connecting strokes.
function protectDots(mask: Uint8Array, w: number, h: number, pageWidth: number) {
  const dist = new Uint16Array(mask.length)
  const maxRadius = Math.max(6, Math.ceil(pageWidth * 0.02))
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      if (mask[i])
        dist[i] = Math.min(dist[i - 1] + 3, dist[i - w] + 3, dist[i - w - 1] + 4, dist[i - w + 1] + 4)
    }
  const histogram = new Uint32Array(maxRadius * 3 + 1)
  for (let y = h - 2; y > 0; y--)
    for (let x = w - 2; x > 0; x--) {
      const i = y * w + x
      if (!dist[i]) continue
      const v = (dist[i] = Math.min(
        dist[i],
        dist[i + 1] + 3,
        dist[i + w] + 3,
        dist[i + w - 1] + 4,
        dist[i + w + 1] + 4,
      ))
      if (
        v < histogram.length &&
        v >= dist[i + 1] &&
        v >= dist[i + w] &&
        v >= dist[i - 1] &&
        v >= dist[i - w]
      )
        histogram[v]++
    }
  const total = histogram.reduce((a, b) => a + b, 0)
  let normal = 0,
    sum = 0
  while (sum < total / 2) sum += histogram[normal++]
  const threshold = Math.max(pageWidth * 0.009, normal * 1.38, 8)
  for (let i = w + 1; i < mask.length - w - 1; i++) {
    const v = dist[i]
    if (v < threshold || v > maxRadius * 3 || mask[i] !== 1) continue
    const x = i % w,
      y = Math.floor(i / w)
    if (x > w * 0.21 && x < w * 0.79 && y > h * 0.21 && y < h * 0.79) continue
    if ([1, -1, w, -w, w + 1, w - 1, 1 - w, -1 - w].some((d) => dist[i + d] > v)) continue
    const radius = Math.ceil(v / 3)
    let exits = 0
    for (let s = 0; s < 16; s++) {
      const angle = (s * Math.PI) / 8
      const dx = Math.round(Math.cos(angle) * radius * 1.35),
        dy = Math.round(Math.sin(angle) * radius * 1.35)
      if (x + dx >= 0 && x + dx < w && mask[i + dy * w + dx]) exits++
    }
    if (exits > 5) continue
    for (let dy = -radius; dy <= radius; dy++)
      for (let dx = -radius; dx <= radius; dx++) {
        const p = i + dy * w + dx
        if (x + dx >= 0 && x + dx < w && dx * dx + dy * dy <= (radius + 0.5) ** 2 && mask[p]) mask[p] = 2
      }
  }
}
