import sharp from 'sharp'
import { structured } from './vision.mjs'
import { extractCleanFigureImage } from './figure-crop.mjs'
import { snapFigureRegion } from './figure-boundary.mjs'
import { recognizePageSpans } from './ocr-locate.mjs'
import { FIGURE_CROP_VERSION } from '../src/figure-cache.mjs'

const clamp = (v, min, max) => Math.min(max, Math.max(min, v))
const bounds = (box, w, h) => {
  const [l, t, r, b] = box
  return [
    clamp(Math.floor((l * w) / 1000), 0, w),
    clamp(Math.floor((t * h) / 1000), 0, h),
    clamp(Math.ceil((r * w) / 1000), 0, w),
    clamp(Math.ceil((b * h) / 1000), 0, h),
  ]
}
const validBox = (b) =>
  Array.isArray(b) &&
  b.length === 4 &&
  b.every((v) => Number.isFinite(v) && v >= 0 && v <= 1000) &&
  b[2] - b[0] >= 8 &&
  b[3] - b[1] >= 8
const normalize = (s) =>
  String(s || '')
    .normalize('NFKC')
    .replace(/\s/g, '')
    .replace(/／/g, '/')
const priceOnly = (s) => /^\d+(?:\.\d+)?元(?:\/[\p{L}个只袋件套支本盒斤千米]+)?$/u.test(normalize(s))
export const isolatedPriceRow = (block) =>
  block?.type === 'grid' &&
  (block.space || 0) <= 1 &&
  block.rows?.length === 1 &&
  block.rows[0].length >= 2 &&
  block.rows[0].every(priceOnly)
    ? block.rows[0].map(normalize)
    : null

// The model first sees the entire page. Reinspect an enlarged local region before cutting.
// Coordinates on this input refer to the inner image (rulers lie outside the real pixels).
export async function buildFigureProbe(prepared, box) {
  const { width: W, height: H, levelRgb } = prepared
  const [l, t, r, b] = box
  const [x, y, x2, y2] = bounds(
    [Math.max(0, l - 85), Math.max(0, t - 55), Math.min(1000, r + 85), Math.min(1000, b + 55)],
    W,
    H,
  )
  const w = x2 - x,
    h = y2 - y
  if (w < 20 || h < 20) throw Error('figure probe too small')
  const raw = await sharp(levelRgb, { raw: { width: W, height: H, channels: 3 } })
    .extract({ left: x, top: y, width: w, height: h })
    .resize({ width: 1000, withoutEnlargement: false })
    .png()
    .toBuffer({ resolveWithObject: true })
  const iw = raw.info.width,
    ih = raw.info.height,
    m = 45,
    tw = iw + 2 * m,
    th = ih + 2 * m
  const lines = []
  for (let n = 0; n <= 1000; n += 50) {
    const px = (n * tw) / 1000,
      py = (n * th) / 1000,
      major = n % 100 === 0
    lines.push(
      `<path d="M${px},${m - 5} V${m + 4} M${px},${m + ih - 4} V${m + ih + 5} M${m - 5},${py} H${m + 4} M${m + iw - 4},${py} H${m + iw + 5}" stroke="#006ca1" stroke-width="1.5"/>`,
    )
    if (major && px >= m && px <= m + iw && py >= m && py <= m + ih) {
      lines.push(
        `<path d="M${px},${m} V${m + ih} M${m},${py} H${m + iw}" stroke="#2a9dd8" stroke-opacity=".14" stroke-width="1" stroke-dasharray="3,7"/>`,
        `<text x="${px}" y="${m - 10}" text-anchor="middle" fill="#005b94" font-size="16">${n}</text>`,
        `<text x="${px}" y="${m + ih + 20}" text-anchor="middle" fill="#005b94" font-size="16">${n}</text>`,
        `<text x="${m - 7}" y="${py + 5}" text-anchor="end" fill="#005b94" font-size="16">${n}</text>`,
        `<text x="${m + iw + 7}" y="${py + 5}" fill="#005b94" font-size="16">${n}</text>`,
      )
    }
  }
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${tw}" height="${th}">${lines.join('')}</svg>`,
  )
  const image = await sharp({ create: { width: tw, height: th, channels: 3, background: 'white' } })
    .composite([{ input: raw.data, top: m, left: m }, { input: svg }])
    .jpeg({ quality: 94 })
    .toBuffer()
  return { image: 'data:image/jpeg;base64,' + image.toString('base64'), x, y, w, h, iw, ih, m, tw, th }
}

export const figureRefinementGuide = `你是印刷插图裁切员，不是答题老师。输入是原纸面插图附近的放大照片，不是新试题。请只圈要保留的原印刷图形和图内必要标注，用真实坐标出图，不转写图内元素，不猜答案。必须仔细查边缘。坐标必须基于输入的整张图像边缘（包括四周白边）归一化到0-1000，蓝色标尺作为辅助。水平和垂直分别计量；边缘蓝尺不属于图。输出 {"regions":[{"box":[左,上,右,下],"quad":[左上x,左上y,右上x,右上y,右下x,右下y,左下x,左下y]}],"captions":["实际已完整包含在regions内的价格标签"],"certain":true}。quad可省略；歪斜的矩形边框、银行卡/纸币整组框建议用quad精确围住外框，绝不圈框下作答。独立图组、不同商品及各自价格、左右两框等分开成多个region；数量统计人物、点阵、连续完整图形保持一组，不漏对象；不要圈学生手写答案、批改或题干上下文字。原印刷价格、坐标、读数、图例和促销牌必须完整保留，不能切断边框、数字和右侧物体。题干以及已重排的填空行不应出现在截图中。若上一段识别框切掉了右侧或其他图形，充分使用当前放大图的外围区域补足。只使用最小完整图形范围，边缘留很小白边，不要误把截取范围扩大到其他题。对价格标签：若图中完整的已知印刷价格存在，请与商品作为同块保留并按原顺序在captions重复提供文字供校验，不包括答案。若任何位置不确定、图和手写难分、看不清全部图，certain=false。只返回JSON。`

export function readFigureRefinement(r) {
  if (
    !r ||
    !Array.isArray(r.regions) ||
    r.regions.length < 1 ||
    r.regions.length > 24 ||
    !r.regions.every((k) => validBox(k?.box))
  )
    throw Error('bad figure regions')
  const regions = r.regions.map((k) => {
    const b = k.box.map(Math.round)
    let q
    if (
      Array.isArray(k.quad) &&
      k.quad.length === 8 &&
      k.quad.every((v) => Number.isFinite(v) && v >= 0 && v <= 1000)
    ) {
      const xs = k.quad.filter((_, i) => i % 2 === 0),
        ys = k.quad.filter((_, i) => i % 2 === 1)
      // Reject implausible points, collapsed/bow-tie quads, or a shape that disagrees with its stated bounds.
      const signs = []
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4,
          l = (i + 2) % 4
        signs.push((xs[j] - xs[i]) * (ys[l] - ys[j]) - (ys[j] - ys[i]) * (xs[l] - xs[j]))
      }
      if (
        signs.every((v) => v > 0) &&
        Math.min(...xs) >= b[0] - 30 &&
        Math.max(...xs) <= b[2] + 30 &&
        Math.min(...ys) >= b[1] - 30 &&
        Math.max(...ys) <= b[3] + 30
      )
        q = k.quad.map(Math.round)
    }
    return { box: b, ...(q && { quad: q }) }
  })
  // Distinct regions can touch but must not substantially duplicate the same object.
  for (let i = 0; i < regions.length; i++)
    for (let j = i + 1; j < regions.length; j++) {
      const a = regions[i].box,
        b = regions[j].box,
        overlap =
          Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
          Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
      if (overlap > 0.15 * Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1])))
        throw Error('overlapping figure regions')
    }
  const captions = Array.isArray(r.captions) ? r.captions.filter(priceOnly).map(normalize) : []
  return { regions, captions, certain: r.certain === true }
}

export async function refineFigure(model, prepared, block, previous, following) {
  const probe = await buildFigureProbe(prepared, block.sourceBox)
  const knownLabels =
    block.items
      ?.filter((item) => item.icon === 'label' && priceOnly(item.text))
      .map((item) => normalize(item.text)) || []
  const knownPrices = isolatedPriceRow(following) || (knownLabels.length >= 2 ? knownLabels : null)
  const result = await structured(
    model,
    figureRefinementGuide,
    {
      上一段印刷题干: previous?.text || '',
      下一段已重排文字: following?.text || following?.rows || '',
      已知价格行: knownPrices || [],
    },
    readFigureRefinement,
    probe.image,
  )
  if (!result.certain) throw Error('uncertain crop')
  const W = prepared.width,
    H = prepared.height
  const localX = (n) => probe.x + (((n * probe.tw) / 1000 - probe.m) * probe.w) / probe.iw,
    localY = (n) => probe.y + (((n * probe.th) / 1000 - probe.m) * probe.h) / probe.ih
  const regions = result.regions.map(({ box }) => {
    const [a, b, c, d] = box
    const x1 = localX(a),
      y1 = localY(b),
      x2 = localX(c),
      y2 = localY(d)
    return { box: [x1, y1, x2, y2] }
  })
  // Some first-pass transcriptions keep prices only as figure labels, with no
  // separate grid. Recover the same prices from OCR + the refinement response.
  const prices = knownPrices || (result.captions.length >= 2 ? result.captions : null)
  const verifiedPrices =
    prices &&
    result.captions.length === prices.length &&
    prices.every((s, i) => s === result.captions[i])
  const spans =
    verifiedPrices || result.captions.length || regions.length >= 3
      ? await (prepared.figureOcr ||= recognizePageSpans(prepared))
      : null
  const assignments = verifiedPrices ? assignPriceRegions(regions, prices, spans, W, H) : null
  const snapped = regions.map((region, i) => {
    const assignment = assignments?.get(i)
    const [l, t, r, b] = region.box
    // Printed boxed prices lie just above the following question. OCR of the exact
    // printed label gives the bottom boundary; expanding farther can copy its text.
    const boxedPrice = !assignment ? findBoxedPriceLimit(region, result.captions, spans, W, H) : null
    const maxBottom = assignment?.top ?? boxedPrice?.bottom
    if (maxBottom != null) region = { box: [l, t, r, assignment ? Math.min(b, maxBottom) : maxBottom] }
    const limits = neighborLimits(regions, i, W, H)
    const loose = !result.captions.length && regions.length >= 3 && safeLooseRegion(region, spans, W, H)
    const snapped = snapFigureRegion(prepared, region, { limits, maxBottom, loose })
    return { ...snapped, ...(assignment && { caption: assignment.text, captionY: assignment.y }) }
  })
  const combined = await composeFigureRegions(prepared, snapped)
  return {
    ...combined,
    suppressFollowing: Boolean(assignments),
    verifiedCaptions: assignments ? prices : null,
    regions: snapped,
    localResult: result,
    probe,
  }
}

// Stop each expanded rectangle at the whitespace midpoint between nearby sibling
// illustrations. Nothing may extend into its neighbor's own source region.
// Counting pictures often contain separate heads, limbs and figures. Give them
// more vertical room only if the local OCR sees no adjacent long text in that strip.
export function safeLooseRegion(region, spans, W, H) {
  if (!Array.isArray(spans)) return false
  const [l, t, r, b] = region.box,
    margin = Math.min(54, Math.max(26, (b - t) * 0.62))
  return !spans.some(
    (s) =>
      normalize(s.text).length >= 5 &&
      (s.r * W) / 1000 > l - 10 &&
      (s.l * W) / 1000 < r + 10 &&
      (s.b * H) / 1000 > t - margin &&
      (s.t * H) / 1000 < b + margin,
  )
}

export function neighborLimits(regions, i, W, H) {
  const [l, t, r, b] = regions[i].box
  let L = 0,
    T = 0,
    R = W,
    B = H
  for (let j = 0; j < regions.length; j++) {
    if (j === i) continue
    const [x1, y1, x2, y2] = regions[j].box
    if (Math.min(b, y2) - Math.max(t, y1) > Math.min(b - t, y2 - y1) * 0.28) {
      if (x2 <= l) L = Math.max(L, (x2 + l) / 2)
      if (x1 >= r) R = Math.min(R, (r + x1) / 2)
    }
    if (Math.min(r, x2) - Math.max(l, x1) > Math.min(r - l, x2 - x1) * 0.28) {
      if (y2 <= t) T = Math.max(T, (y2 + t) / 2)
      if (y1 >= b) B = Math.min(B, (b + y1) / 2)
    }
  }
  return [L, T, R, B]
}

// Only replace a separately typeset price row if both OCR and model match all of it.
// Merged OCR spans are accepted when their concatenated printed labels match, in order.
export function assignPriceRegions(regions, prices, spans, W, H) {
  if (!Array.isArray(spans) || !prices?.length) return null
  const found = new Map(),
    used = new Set()
  const order = regions
    .map((r, i) => ({ i, box: r.box }))
    .sort((a, b) => a.box[0] + a.box[2] - (b.box[0] + b.box[2]))
  for (const span of spans) {
    const actual = normalize(span.text),
      start = prices.findIndex((v) => actual.startsWith(v))
    if (start < 0) continue
    let end = start,
      text = ''
    while (end < prices.length && actual.startsWith(text + prices[end])) text += prices[end++]
    if (text !== actual || end === start) continue
    let candidates = order.filter(
      ({ i, box }) =>
        !used.has(i) &&
        (box[0] + box[2]) / 2 >= (span.l * W) / 1000 - 15 &&
        (box[0] + box[2]) / 2 <= (span.r * W) / 1000 + 15 &&
        Math.abs(box[3] - (span.t * H) / 1000) < H * 0.085,
    )
    if (candidates.length !== end - start) continue
    for (let k = 0; k < candidates.length; k++) {
      const i = candidates[k].i
      if (found.has(start + k)) return null
      found.set(start + k, {
        i,
        text: prices[start + k],
        top: Math.floor((span.t * H) / 1000) - 2,
        y: ((span.t + span.b) * H) / 2000,
      })
      used.add(i)
    }
  }
  if (found.size !== prices.length) return null
  const all = [...found.entries()].sort((a, b) => a[0] - b[0])
  if (all.some((v, i) => i && regions[v[1].i].box[0] <= regions[all[i - 1][1].i].box[0])) return null
  return new Map(all.map(([, v]) => [v.i, v]))
}

export function findBoxedPriceLimit(region, captions, spans, W, H) {
  if (!Array.isArray(spans) || !captions?.length) return null
  const [l, t, r, b] = region.box
  const matched = spans.filter(
    (s) =>
      captions.includes(normalize(s.text)) &&
      (s.l * W) / 1000 < r &&
      (s.r * W) / 1000 > l &&
      Math.abs((s.b * H) / 1000 - b) < Math.max(18, H * 0.035) &&
      (s.t * H) / 1000 > t + (b - t) * 0.33,
  )
  if (matched.length !== 1) return null
  return { bottom: Math.min(H, Math.ceil((matched[0].b * H) / 1000 + Math.max(5, H * 0.0075))) }
}

export async function composeFigureRegions(prepared, regions) {
  const { width: W, height: H, levelRgb } = prepared
  const list = []
  for (const region of regions) {
    const [r1, t1, r2, t2] = region.box
    const l = clamp(Math.floor(r1), 0, W - 1),
      t = clamp(Math.floor(t1), 0, H - 1),
      r = clamp(Math.ceil(r2), l + 1, W),
      b = clamp(Math.ceil(t2), t + 1, H),
      w = r - l,
      h = b - t
    if (w < 20 || h < 16) throw Error('invalid crop dimensions')
    let pipe = sharp(levelRgb, { raw: { width: W, height: H, channels: 3 } }).extract({
      left: l,
      top: t,
      width: w,
      height: h,
    })
    if (region.quad) {
      const q = region.quad
      const poly = q
        .reduce((a, v, i) => {
          if (i % 2 === 0) a.push(`${v - l},${q[i + 1] - t}`)
          return a
        }, [])
        .join(' L ')
      const mask = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><path fill="white" fill-rule="evenodd" d="M0,0 H${w} V${h} H0 Z M${poly} Z"/></svg>`,
      )
      pipe = pipe.composite([{ input: mask }]).removeAlpha()
    }
    const decoded = await pipe.raw().toBuffer({ resolveWithObject: true })
    if (decoded.info.channels !== 3) throw Error('unexpected crop channels')
    const cleaned = await extractCleanFigureImage(
      { width: w, height: h, levelRgb: decoded.data },
      [0, 0, 1000, 1000],
    )
    if (!cleaned) throw Error('empty figure region')
    const img = await sharp(Buffer.from(cleaned.imageUrl.split(',')[1], 'base64')).metadata()
    list.push({
      image: Buffer.from(cleaned.imageUrl.split(',')[1], 'base64'),
      x: (l + r) / 2,
      y: (t + b) / 2,
      w: img.width,
      h: img.height,
      ...(region.caption && { caption: region.caption, captionY: region.captionY }),
    })
  }
  const font = Math.max(16, Math.min(22, Math.round(W * 0.019)))
  const captioned = list.filter((k) => k.caption)
  const captionY = captioned.length
    ? Math.max(...captioned.map((k) => Math.max(k.captionY, k.y + k.h / 2 + font * 0.72)))
    : 0
  const minX =
      Math.floor(
        Math.min(
          ...list.map((k) => k.x - Math.max(k.w, k.caption ? k.caption.length * font * 0.85 : 0) / 2),
        ),
      ) - 5,
    minY = Math.floor(Math.min(...list.map((k) => k.y - k.h / 2))) - 5,
    maxX =
      Math.ceil(
        Math.max(
          ...list.map((k) => k.x + Math.max(k.w, k.caption ? k.caption.length * font * 0.85 : 0) / 2),
        ),
      ) + 5,
    maxY =
      Math.ceil(Math.max(...list.map((k) => Math.max(k.y + k.h / 2, k.caption ? captionY + font : 0)))) +
      5,
    w = maxX - minX,
    h = maxY - minY
  if (w > W + 100 || h > H + 100) throw Error('composed figure exceeds page')
  const layers = list.map((k) => ({
    input: k.image,
    left: Math.round(k.x - k.w / 2 - minX),
    top: Math.round(k.y - k.h / 2 - minY),
  }))
  if (captioned.length) {
    const text = captioned
      .map(
        (k) =>
          `<text x="${k.x - minX}" y="${captionY - minY}" font-size="${font}" text-anchor="middle" font-family="Microsoft YaHei,SimSun,Noto Sans CJK SC,sans-serif" fill="#111">${k.caption}</text>`,
      )
      .join('')
    layers.push({
      input: Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${text}</svg>`,
      ),
      left: 0,
      top: 0,
    })
  }
  const png = await sharp({ create: { width: w, height: h, channels: 3, background: 'white' } })
    .composite(layers)
    .png({ compressionLevel: 8 })
    .toBuffer()
  return {
    imageUrl: 'data:image/png;base64,' + png.toString('base64'),
    imageAspect: Number((h / w).toFixed(4)),
    widthFrac: Number(Math.min(0.94, Math.max(0.28, w / (W * 0.86))).toFixed(4)),
  }
}
// Apply to the whole page, preserving the existing text blocks and edits. The
// only block eligible for removal is an adjacent duplicated price row validated
// against both the model and OCR. Failed crops remain visible but explicitly uncertain.
export async function refinePaperFigures(model, paper, prepared, refine = refineFigure) {
  if (!prepared) return paper
  const skip = new Set()
  const indices = paper.blocks
    .map((b, i) => (b.type === 'figure' && b.sourceBox ? i : -1))
    .filter((i) => i >= 0)
  // Keep per-page model concurrency bounded; OCR shares a single promise per page.
  for (let start = 0; start < indices.length; start += 2)
    await Promise.all(
      indices.slice(start, start + 2).map(async (i) => {
        const b = paper.blocks[i]
        try {
          const actualFollowing = paper.blocks[i + 1]
          const following = isolatedPriceRow(actualFollowing)
            ? actualFollowing
            : b.figureCaptions?.length
              ? { type: 'grid', rows: [b.figureCaptions] }
              : actualFollowing
          const result = await refine(model, prepared, b, paper.blocks[i - 1], following)
          if (!result?.imageUrl || result.imageUrl.length >= 2800000)
            throw Error('invalid refined figure image')
          b.imageUrl = result.imageUrl
          b.imageAspect = result.imageAspect
          b.widthFrac = result.widthFrac
          b.cropVersion = FIGURE_CROP_VERSION
          // The refined crop was reliable enough to replace the previous photo.
          delete b.uncertain
          if (result.suppressFollowing && result.verifiedCaptions) {
            b.figureCaptions = result.verifiedCaptions
            if (isolatedPriceRow(actualFollowing)) skip.add(i + 1)
          }
        } catch {
          b.uncertain = true
          if (!b.imageUrl) {
            try {
              const crop = await extractCleanFigureImage(prepared, b.sourceBox)
              if (crop && crop.imageUrl.length < 2800000) Object.assign(b, crop)
            } catch {
              /* retain original vector or review state */
            }
          }
        }
      }),
    )
  if (skip.size) paper.blocks = paper.blocks.filter((_, i) => !skip.has(i))
  return paper
}
