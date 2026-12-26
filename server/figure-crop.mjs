import sharp from 'sharp'
import { isRedPixel } from './ocr-locate.mjs'

const lum = (r, g, b) => (r * 77 + g * 150 + b * 29) >> 8

/**
 * Estimate fine local skew angle (in degrees, within [-5.5, +5.5]) of a cropped figure
 * by maximizing the variance of projected horizontal edge energy across candidate angles.
 * Rotating by -skewDeg makes picture frames, price tags, tables, and text labels dead-level 0.0°!
 */
function estimateLocalSkewDeg(gray, w, h) {
  if (w < 40 || h < 24) return 0
  // Downsample to <= 420px wide for sub-millisecond angle search
  const step = Math.max(1, Math.floor(Math.max(w, h) / 360))
  const sw = Math.floor(w / step),
    sh = Math.floor(h / step)
  if (sw < 24 || sh < 14) return 0

  // Compute vertical gradient |I(x, y+1) - I(x, y-1)| emphasizing horizontal rules/frames/baselines
  const grad = new Float32Array(sw * sh)
  for (let y = 1; y < sh - 1; y++) {
    const py0 = (y - 1) * step,
      py1 = (y + 1) * step
    for (let x = 1; x < sw - 1; x++) {
      const px = x * step
      const d = Math.abs(gray[py1 * w + px] - gray[py0 * w + px])
      grad[y * sw + x] = d > 18 ? d : 0
    }
  }

  const cx = sw / 2
  let bestAngle = 0,
    bestVar = -1
  const proj = new Float64Array(sh + 40)
  const offset = 20

  for (let deg = -5.5; deg <= 5.5; deg += 0.25) {
    const tanA = Math.tan((deg * Math.PI) / 180)
    proj.fill(0)
    for (let y = 1; y < sh - 1; y++) {
      const rowOff = y * sw
      for (let x = 1; x < sw - 1; x++) {
        const g = grad[rowOff + x]
        if (!g) continue
        const ry = Math.round(y - (x - cx) * tanA) + offset
        if (ry >= 0 && ry < proj.length) proj[ry] += g
      }
    }
    let sum = 0,
      sumSq = 0
    for (let i = 0; i < proj.length; i++) {
      sum += proj[i]
      sumSq += proj[i] * proj[i]
    }
    const mean = sum / proj.length
    // Slight preference for 0° only to break ties on isotropic drawings
    const variance = sumSq / proj.length - mean * mean - Math.abs(deg) * 12
    if (variance > bestVar) {
      bestVar = variance
      bestAngle = deg
    }
  }
  return bestAngle
}

/**
 * Normalize a cropped figure's uneven photo illumination, shadows, and backside bleed-through
 * to pure printable #FFFFFF (rgb 255,255,255) while preserving rich halftone grayscale detail
 * (such as RMB banknotes/coins) and crisp black line art, removing any red pen marks.
 */
function cleanAndWhitenCropRgb(rgb, w, h) {
  const cell = 20
  const gw = Math.ceil(w / cell),
    gh = Math.ceil(h / cell)
  const bg = new Float32Array(gw * gh)
  const samples = []

  for (let gy = 0; gy < gh; gy++) {
    const y0 = gy * cell,
      y1 = Math.min(h, y0 + cell)
    for (let gx = 0; gx < gw; gx++) {
      const x0 = gx * cell,
        x1 = Math.min(w, x0 + cell)
      samples.length = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 3
          samples.push(lum(rgb[i], rgb[i + 1], rgb[i + 2]))
        }
      }
      samples.sort((a, b) => a - b)
      bg[gy * gw + gx] = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.88))] || 220
    }
  }

  // Dilate local max over radius 3 cells (~60px) so dark halftone interiors (RMB notes)
  // use the surrounding white paper brightness rather than washing out!
  const dil = new Float32Array(gw * gh)
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let m = 0
      for (let dy = -3; dy <= 3; dy++) {
        const ny = Math.max(0, Math.min(gh - 1, gy + dy))
        for (let dx = -3; dx <= 3; dx++) {
          const nx = Math.max(0, Math.min(gw - 1, gx + dx))
          if (bg[ny * gw + nx] > m) m = bg[ny * gw + nx]
        }
      }
      dil[gy * gw + gx] = m
    }
  }

  const sm = new Float32Array(gw * gh)
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let s = 0,
        c = 0
      for (let dy = -1; dy <= 1; dy++) {
        const ny = gy + dy
        if (ny < 0 || ny >= gh) continue
        for (let dx = -1; dx <= 1; dx++) {
          const nx = gx + dx
          if (nx < 0 || nx >= gw) continue
          s += dil[ny * gw + nx]
          c++
        }
      }
      sm[gy * gw + gx] = Math.max(120, s / c)
    }
  }

  const sampleBg = (fx, fy) => {
    const x0 = Math.max(0, Math.min(gw - 1, Math.floor(fx))),
      y0 = Math.max(0, Math.min(gh - 1, Math.floor(fy)))
    const x1 = Math.min(gw - 1, x0 + 1),
      y1 = Math.min(gh - 1, y0 + 1)
    const tx = Math.max(0, Math.min(1, fx - x0)),
      ty = Math.max(0, Math.min(1, fy - y0))
    const top = sm[y0 * gw + x0] * (1 - tx) + sm[y0 * gw + x1] * tx
    const bot = sm[y1 * gw + x0] * (1 - tx) + sm[y1 * gw + x1] * tx
    return top * (1 - ty) + bot * ty
  }

  // Detect red-ink pixels + 2px halo
  const n = w * h
  const redMask = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    if (isRedPixel(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])) redMask[i] = 1
  }
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x
      if (redMask[i] !== 1) continue
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const j = (y + dy) * w + (x + dx)
          if (!redMask[j] && lum(rgb[j * 3], rgb[j * 3 + 1], rgb[j * 3 + 2]) > 140) redMask[j] = 2
        }
      }
    }
  }

  const outGray = new Uint8Array(n)
  const whiteClip = 0.815
  const darkFloor = 0.17

  for (let y = 0; y < h; y++) {
    const fy = (y + 0.5) / cell - 0.5
    for (let x = 0; x < w; x++) {
      const p = y * w + x
      if (redMask[p]) {
        outGray[p] = 255
        continue
      }
      const fx = (x + 0.5) / cell - 0.5
      const bVal = sampleBg(fx, fy)
      const lVal = lum(rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2])
      const ratio = lVal / bVal
      if (ratio >= whiteClip) {
        outGray[p] = 255
      } else {
        const t = Math.max(0, (ratio - darkFloor) / (whiteClip - darkFloor))
        outGray[p] = Math.max(14, Math.min(255, Math.round(14 + t * 241)))
      }
    }
  }

  // Remove tiny isolated 1-5px dust specks so background is 100% pure white #FFFFFF
  const seen = new Uint8Array(n)
  const queue = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    if (outGray[i] === 255 || seen[i]) continue
    let sz = 1
    seen[i] = 1
    queue[0] = i
    for (let k = 0; k < sz; k++) {
      const p = queue[k],
        px = p % w,
        py = (p / w) | 0
      for (let dy = -1; dy <= 1; dy++) {
        const ny = py + dy
        if (ny < 0 || ny >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          const nx = px + dx
          if (nx < 0 || nx >= w) continue
          const j = ny * w + nx
          if (outGray[j] < 255 && !seen[j]) {
            seen[j] = 1
            queue[sz++] = j
          }
        }
      }
    }
    if (sz <= 5) {
      for (let k = 0; k < sz; k++) outGray[queue[k]] = 255
    }
  }

  return outGray
}

/**
 * Extract, fine-deskew (0.0°), shadow-whiten (#FFFFFF), and tightly trim an original
 * printed figure region [l, t, r, b] (in 0-1000 coordinates of prepared.levelRgb).
 */
export async function extractCleanFigureImage(prepared, sourceBox) {
  if (!prepared || !Array.isArray(sourceBox) || sourceBox.length !== 4) return null
  const [l, t, r, b] = sourceBox
  const { width: W, height: H, levelRgb } = prepared
  const padX = 6,
    padY = 5
  const left = Math.max(0, Math.floor(((l - padX) * W) / 1000))
  const top = Math.max(0, Math.floor(((t - padY) * H) / 1000))
  const right = Math.min(W, Math.ceil(((r + padX) * W) / 1000))
  const bottom = Math.min(H, Math.ceil(((b + padY) * H) / 1000))
  const cw = right - left,
    ch = bottom - top
  if (cw < 32 || ch < 20) return null

  const cropSharp = sharp(levelRgb, { raw: { width: W, height: H, channels: 3 } }).extract({
    left,
    top,
    width: cw,
    height: ch,
  })

  // Step 1: Whiten before rotation so rotated background fill matches pure #FFFFFF seamlessly
  const rawCrop = await cropSharp.raw().toBuffer()
  const whitened0 = cleanAndWhitenCropRgb(rawCrop, cw, ch)

  // Step 2: Estimate fine local tilt (corrects page curvature tilt so frames & price tags are 0.0° level!)
  const localSkew = estimateLocalSkewDeg(whitened0, cw, ch)
  let finalGray = whitened0,
    fw = cw,
    fh = ch

  if (Math.abs(localSkew) >= 0.35 && Math.abs(localSkew) <= 6) {
    const rot = await sharp(whitened0, { raw: { width: cw, height: ch, channels: 1 } })
      .rotate(-localSkew, { background: { r: 255, g: 255, b: 255, alpha: 1 } })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true })
    finalGray = new Uint8Array(rot.data)
    fw = rot.info.width
    fh = rot.info.height
    // Re-threshold anti-aliased near-white background (>242 -> 255)
    for (let i = 0; i < finalGray.length; i++) {
      if (finalGray[i] > 244) finalGray[i] = 255
    }
  }

  // Step 3: Tightly trim pure-white outer borders around actual ink
  let minX = fw,
    maxX = -1,
    minY = fh,
    maxY = -1
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      if (finalGray[y * fw + x] < 235) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < minX || maxY < minY || maxX - minX < 20 || maxY - minY < 14) return null

  const margin = 6
  const tx0 = Math.max(0, minX - margin),
    ty0 = Math.max(0, minY - margin)
  const tw = Math.min(fw, maxX + margin + 1) - tx0
  const th = Math.min(fh, maxY + margin + 1) - ty0

  // Convert 1-channel crisp greyscale to PNG (pure #FFFFFF background, 100% greyscale R===G===B!)
  const pngBuf = await sharp(finalGray, { raw: { width: fw, height: fh, channels: 1 } })
    .extract({ left: tx0, top: ty0, width: tw, height: th })
    .sharpen({ sigma: 0.65 })
    .png({ compressionLevel: 8 })
    .toBuffer()

  const widthFrac = Math.min(0.94, Math.max(0.28, tw / (W * 0.86)))
  return {
    imageUrl: 'data:image/png;base64,' + pngBuf.toString('base64'),
    imageAspect: Number((th / tw).toFixed(4)),
    widthFrac: Number(widthFrac.toFixed(4)),
  }
}
