// Refine approximate VLM coordinates against the pixels of the original photo.
// This module never guesses or redraws the content of an illustration.
const lum = (r, g, b) => (77 * r + 150 * g + 29 * b) >> 8
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
function median(ns) {
  const a = ns.slice().sort((x, y) => x - y)
  return a[Math.floor(a.length / 2)]
}
function fit(points, axis) {
  if (points.length < 8) return null
  const fit0 = (ps) => {
    let sx = 0,
      sy = 0,
      sxx = 0,
      sxy = 0
    for (const p of ps) {
      const x = p[axis],
        y = p[1 - axis]
      sx += x
      sy += y
      sxx += x * x
      sxy += x * y
    }
    const n = ps.length,
      k = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1)
    return { k, b: (sy - k * sx) / n }
  }
  let f = fit0(points)
  const errors = points.map((p) => Math.abs(p[1 - axis] - f.k * p[axis] - f.b))
  const m = median(errors)
  const kept = points.filter((_, i) => errors[i] <= Math.max(3, m * 2.5))
  if (kept.length < points.length * 0.65) return null
  f = fit0(kept)
  if (Math.abs(f.k) > 0.22) return null
  return f
}
function intersection(h, v) {
  const x = (v.k * h.b + v.b) / (1 - v.k * h.k),
    y = h.k * x + h.b
  return [x, y]
}

// When a visible printed rectangular outline encloses the entire figure, use its
// actual edges as a mask. It excludes a neighboring handwritten answer even on skewed photos.
function frameQuad(c, mask, w, h, origin, seed) {
  const cw = c.r - c.l + 1,
    ch = c.b - c.t + 1,
    sw = seed[2] - seed[0],
    sh = seed[3] - seed[1]
  if (cw < sw * 0.72 || ch < sh * 0.68 || cw > sw * 1.45 || ch > sh * 1.35 || cw < 45 || ch < 32)
    return null
  const top = [],
    bottom = [],
    left = [],
    right = []
  const xl = Math.floor(c.l + cw * 0.18),
    xr = Math.floor(c.r - cw * 0.18),
    yt = Math.floor(c.t + ch * 0.19),
    yb = Math.floor(c.b - ch * 0.19)
  // The component pixels belong to this exact connected outline, not other ink in the search region.
  for (let x = xl; x <= xr; x++) {
    let a = -1,
      b = -1
    for (let y = c.t; y <= c.b; y++)
      if (mask[y * w + x] === c.id) {
        if (a < 0) a = y
        b = y
      }
    if (a >= 0 && b - a >= ch * 0.63) {
      top.push([x, a])
      bottom.push([x, b])
    }
  }
  for (let y = yt; y <= yb; y++) {
    let a = -1,
      b = -1
    for (let x = c.l; x <= c.r; x++)
      if (mask[y * w + x] === c.id) {
        if (a < 0) a = x
        b = x
      }
    if (a >= 0 && b - a >= cw * 0.65) {
      left.push([a, y])
      right.push([b, y])
    }
  }
  if (top.length < (xr - xl) * 0.83 || left.length < (yb - yt) * 0.83) return null
  const a = fit(top, 0),
    b = fit(bottom, 0),
    d = fit(left, 1),
    e = fit(right, 1)
  if (!a || !b || !d || !e) return null
  // Ensure a true frame (straight edges), not an arbitrary connected drawing.
  const err = (ps, f, axis) => median(ps.map((p) => Math.abs(p[1 - axis] - f.k * p[axis] - f.b)))
  if (err(top, a, 0) > 3 || err(bottom, b, 0) > 3 || err(left, d, 1) > 3 || err(right, e, 1) > 3)
    return null
  a.b -= 2
  b.b += 2
  d.b -= 2
  e.b += 2
  const pts = [intersection(a, d), intersection(a, e), intersection(b, e), intersection(b, d)]
  if (pts.some(([x, y]) => x < -2 || y < -2 || x > w + 1 || y > h + 1)) return null
  return pts.flatMap(([x, y]) => [
    clamp(x + origin[0], 0, origin[0] + w),
    clamp(y + origin[1], 0, origin[1] + h),
  ])
}

export function snapFigureRegion(prepared, region, options = {}) {
  const { width: W, height: H, levelRgb } = prepared
  const [sl, st, sr, sb] = region.box,
    sw = sr - sl,
    sh = sb - st
  const px = Math.max(10, Math.min(36, Math.round(sw * 0.24))),
    py = options.loose
      ? Math.max(26, Math.min(54, Math.round(sh * 0.62)))
      : Math.max(10, Math.min(30, Math.round(sh * 0.24)))
  const [ml, mt, mr, mb] = options.limits || [0, 0, W, H]
  const l = clamp(Math.floor(sl - px), Math.max(0, Math.ceil(ml)), W - 1),
    t = clamp(Math.floor(st - py), Math.max(0, Math.ceil(mt)), H - 1),
    r = clamp(Math.ceil(sr + px), l + 1, Math.min(W, Math.floor(mr))),
    b = clamp(Math.ceil(sb + py), t + 1, Math.min(H, Math.floor(mb), options.maxBottom ?? H)),
    w = r - l,
    h = b - t,
    n = w * h
  const seed = [sl - l, st - t, sr - l, sb - t]
  const g = new Uint8Array(n),
    sample = []
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = ((t + y) * W + l + x) * 3,
        v = lum(levelRgb[i], levelRgb[i + 1], levelRgb[i + 2])
      g[y * w + x] = v
      if (x % 4 === 0 && y % 4 === 0) sample.push(v)
    }
  sample.sort((a, b) => a - b)
  const bg = sample[Math.floor(sample.length * 0.88)] || 210,
    threshold = clamp(bg - 38, 55, 160)
  const ink = new Uint8Array(n)
  for (let i = 0; i < n; i++) ink[i] = g[i] < threshold ? 1 : 0
  // Dilation bridges tiny gaps in printed outlines without merging adjacent text lines.
  const dense = ink.slice()
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      if (ink[i]) {
        dense[i - 1] = dense[i + 1] = dense[i - w] = dense[i + w] = 1
      }
    }
  const labels = new Int32Array(n),
    q = new Int32Array(n),
    comps = []
  let id = 0
  for (let i = 0; i < n; i++)
    if (dense[i] && !labels[i]) {
      id++
      let count = 1,
        used = 0,
        inside = 0,
        x0 = w,
        y0 = h,
        x1 = -1,
        y1 = -1
      labels[i] = id
      q[0] = i
      for (let k = 0; k < count; k++) {
        const j = q[k],
          x = j % w,
          y = (j / w) | 0
        if (ink[j]) {
          used++
          if (x >= seed[0] && x <= seed[2] && y >= seed[1] && y <= seed[3]) inside++
          if (x < x0) x0 = x
          if (x > x1) x1 = x
          if (y < y0) y0 = y
          if (y > y1) y1 = y
        }
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const a = x + dx,
              c = y + dy
            if (a < 0 || a >= w || c < 0 || c >= h) continue
            const k = c * w + a
            if (dense[k] && !labels[k]) {
              labels[k] = id
              q[count++] = k
            }
          }
      }
      if (used >= 4) comps.push({ id, l: x0, t: y0, r: x1, b: y1, used, inside })
    }
  const ordered = comps
    .filter((c) => c.inside > 0)
    .sort((a, b) => (b.r - b.l) * (b.b - b.t) - (a.r - a.l) * (a.b - a.t))
  for (const c of ordered) {
    const quad = frameQuad(c, labels, w, h, [l, t], seed)
    if (!quad) continue
    const xs = quad.filter((_, i) => i % 2 === 0),
      ys = quad.filter((_, i) => i % 2 === 1)
    return { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], quad }
  }
  // Include full connected ink crossing an approximate edge, and nearby parts of
  // the same drawing (e.g. detached limbs or a price tag), without unbounded expansion.
  const selected = new Set(comps.filter((c) => c.inside >= Math.max(3, c.used * 0.18)))
  for (let pass = 0; pass < 2; pass++)
    for (const c of comps) {
      if (selected.has(c) || c.used < 7) continue
      const near = [...selected].some(
        (a) =>
          Math.max(a.l - c.r - 1, c.l - a.r - 1, 0) <= 8 &&
          Math.max(a.t - c.b - 1, c.t - a.b - 1, 0) <= 8,
      )
      if (near) selected.add(c)
    }
  if (options.loose)
    for (const c of comps) {
      const cx = (c.l + c.r) / 2,
        cy = (c.t + c.b) / 2
      if (
        c.used >= 8 &&
        cx >= seed[0] - 9 &&
        cx <= seed[2] + 9 &&
        cy >= seed[1] - py * 0.7 &&
        cy <= seed[3] + py * 0.9
      )
        selected.add(c)
    }
  if (!selected.size) return region
  let x1 = Infinity,
    y1 = Infinity,
    x2 = -Infinity,
    y2 = -Infinity
  for (const c of selected) {
    x1 = Math.min(x1, c.l)
    y1 = Math.min(y1, c.t)
    x2 = Math.max(x2, c.r)
    y2 = Math.max(y2, c.b)
  }
  const fallback = {
    box: [
      clamp(Math.min(sl, l + x1 - 3), l, r - 1),
      clamp(Math.min(st, t + y1 - 3), t, b - 1),
      clamp(Math.max(sr, l + x2 + 4), l + 1, r),
      clamp(Math.max(sb, t + y2 + 4), t + 1, b),
    ],
  }
  if (options.maxBottom != null) fallback.box[3] = Math.min(fallback.box[3], options.maxBottom)
  // A close but disconnected fragment outside the first rectangle must not swallow a neighboring group.
  return fallback
}
