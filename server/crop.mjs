import sharp from 'sharp'

// Coordinates are model estimates or OCR-grounded bounds.
// Use local row background contrast so shadowed paper works and dark table edges aren't mistaken for ink.
function rowContrast(gray, width, left, right, y) {
  const span = right - left
  if (span <= 2) return { ink: 0, ratio: 0 }
  // Sample background luminance across the row (75th percentile approximation via trimmed mean of upper half).
  const step = Math.max(1, Math.floor(span / 64))
  let sum = 0,
    count = 0
  const vals = []
  for (let x = left; x < right; x += step) {
    vals.push(gray[y * width + x])
  }
  vals.sort((a, b) => a - b)
  const bg = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.78))] || 220
  const thresh = Math.min(185, Math.max(40, bg - 34))
  let ink = 0
  for (let x = left; x < right; x++) {
    if (gray[y * width + x] < thresh) ink++
  }
  return { ink, ratio: ink / span }
}

export function questionRect(q, items, gray, width, height) {
  const [l, t, r, b] = q.box
  // When box is already OCR-grounded, preserve its exact boundaries with tiny safe margin
  // (avoids clipping tilted neighbor corners or climbing upward into score tables).
  if (q.grounded) {
    const left = Math.max(0, Math.floor(((l - 6) * width) / 1000))
    const right = Math.min(width, Math.ceil(((r + 6) * width) / 1000))
    const py=q._tightRow||q.topic==='口算'?0:3
    const top = Math.max(0, Math.floor(((t - py) * height) / 1000))
    const bottom = Math.min(height, Math.ceil(((b + py) * height) / 1000))
    const w = Math.max(1, right - left),
      h = Math.max(1, bottom - top)
    // Check interior 90% width so outer table borders don't mask a truly blank crop.
    const inL = left + Math.floor(w * 0.05),
      inR = Math.max(inL + 1, right - Math.floor(w * 0.05))
    let inkedRows = 0
    for (let y = top; y < bottom; y += Math.max(1, Math.floor(h / 40))) {
      if (rowContrast(gray, width, inL, inR, y).ratio >= 0.004) inkedRows++
    }
    return { left, top, width: w, height: h, blank: inkedRows === 0 }
  }

  // Fallback for ungrounded VLM boxes: expand gently to nearby white space,
  // stopping before solid horizontal table rules and bounded by neighbouring questions.
  const left = Math.max(0, Math.floor(((l - 18) * width) / 1000))
  const right = Math.min(width, Math.ceil(((r + 18) * width) / 1000))
  const pad = Math.max(3, Math.round(height * 0.01))
  let lo = Math.max(0, Math.floor(((t - 32) * height) / 1000))
  let hi = Math.min(height, Math.ceil(((b + 32) * height) / 1000))
  for (const other of items) {
    if (other === q) continue
    const [x, y, z, w] = other.box
    if (Math.min(r, z) - Math.max(l, x) < 0.2 * Math.min(r - l, z - x)) continue
    if (w <= t) lo = Math.max(lo, Math.floor(((w + t) * height) / 2000))
    if (y >= b) hi = Math.min(hi, Math.ceil(((y + b) * height) / 2000))
  }
  let top = Math.max(lo, Math.floor(((t - 8) * height) / 1000))
  let bottom = Math.min(hi, Math.ceil(((b + 8) * height) / 1000))
  const inL = left + Math.floor((right - left) * 0.04)
  const inR = Math.max(inL + 1, right - Math.floor((right - left) * 0.04))
  const rowStats = (y) => rowContrast(gray, width, inL, inR, y)
  const hasInk = (y) => rowStats(y).ratio >= 0.004
  const isRule = (y) => rowStats(y).ratio >= 0.55

  let first = bottom,
    last = top
  for (let y = top; y < bottom; y++)
    if (hasInk(y)) {
      first = Math.min(first, y)
      last = y
    }
  if (first > last) return { left, top, width: right - left, height: bottom - top, blank: true }
  if (first - top < pad * 1.5) {
    for (let y = top - 1; y >= lo && first - y < pad * 1.5; y--) {
      if (isRule(y)) break
      if (hasInk(y)) first = y
    }
  }
  if (bottom - last < pad * 1.5) {
    for (let y = bottom; y < hi && y - last < pad * 1.5; y++) {
      if (isRule(y)) break
      if (hasInk(y)) last = y
    }
  }
  top = Math.max(lo, first - pad)
  bottom = Math.min(hi, last + pad + 1)
  return { left, top, width: right - left, height: bottom - top, blank: false }
}
// Stack only the referenced regions. In particular the space between a table
// and its second child contains another answer and must not enter its crop.
export async function compositeCrop(regions) {
  const inputs = []
  let width = 0,
    height = 0
  for (const { image, rect } of regions) {
    const { width: w, height: h } = await image.metadata()
    const left = Math.max(0, Math.floor(rect.x * w))
    const top = Math.max(0, Math.floor(rect.y * h))
    const right = Math.min(w, Math.ceil((rect.x + rect.w) * w))
    const bottom = Math.min(h, Math.ceil((rect.y + rect.h) * h))
    const input = await image
      .clone()
      .extract({ left, top, width: right - left, height: bottom - top })
      .png()
      .toBuffer()
    inputs.push({ input, left: 0, top: height })
    width = Math.max(width, right - left)
    height += bottom - top + 12
  }
  const buf = await sharp({ create: { width, height: height - 12, channels: 3, background: 'white' } })
    .composite(inputs)
    .png()
    .toBuffer()
  const { data, info } = await sharp(buf)
    .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 94 })
    .toBuffer({ resolveWithObject: true })
  return { crop: data, w: info.width, h: info.height }
}

/** Mask the bounding rectangle with its source-page polygon, keeping adjacent
 * slanted rows out of the saved wrong-question picture. */
export async function polygonCrop(image,rect,polygon){
  const {width:W,height:H}=await image.metadata()
  const {left,top,width,height}=rect
  const crop=image.clone().extract({left,top,width,height})
  if(!Array.isArray(polygon)||polygon.length!==4||polygon.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>!Number.isFinite(v)||v<0||v>1)))return crop.jpeg({quality:94}).toBuffer()
  const points=polygon.map(([x,y])=>[(x*W-left).toFixed(2),(y*H-top).toFixed(2)].join(',')).join(' ')
  const mask=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'"><polygon fill="white" points="'+points+'"/></svg>')
  const masked=await crop.ensureAlpha().composite([{input:mask,blend:'dest-in'}]).png().toBuffer()
  return sharp(masked).flatten({background:'#ffffff'}).jpeg({quality:94}).toBuffer()
}
