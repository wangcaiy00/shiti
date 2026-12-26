import { parentPort, workerData } from 'node:worker_threads'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

let ready
async function init() {
  const ort = await import(pathToFileURL(workerData.ortPath).href)
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmBinary = readFileSync(workerData.wasmPath)
  const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }
  const [det, rec] = await Promise.all([
    ort.InferenceSession.create(readFileSync(workerData.detPath), opts),
    ort.InferenceSession.create(readFileSync(workerData.recPath), opts),
  ])
  const chars = [
    '',
    ...readFileSync(workerData.dictPath, 'utf8')
      .split(/\r?\n/)
      .filter((c) => c.length > 0),
  ]
  return { ort, det, rec, chars }
}

async function detect(rgb, W, H) {
  const { ort, det } = await (ready ??= init())
  const scale = Math.min(2.5, 768 / Math.max(W, H))
  const w = Math.max(32, Math.round((W * scale) / 32) * 32)
  const h = Math.max(32, Math.round((H * scale) / 32) * 32)
  const tensor = new Float32Array(w * h * 3)
  const mean = [0.485, 0.456, 0.406],
    std = [0.229, 0.224, 0.225]
  const plane = w * h
  for (let y = 0; y < h; y++) {
    const sy = Math.min(H - 1, Math.floor(((y + 0.5) * H) / h))
    const rowOff = sy * W
    const dstOff = y * w
    for (let x = 0; x < w; x++) {
      const sx = Math.min(W - 1, Math.floor(((x + 0.5) * W) / w))
      const src = (rowOff + sx) * 3
      const dst = dstOff + x
      tensor[dst] = (rgb[src] / 255 - mean[0]) / std[0]
      tensor[plane + dst] = (rgb[src + 1] / 255 - mean[1]) / std[1]
      tensor[2 * plane + dst] = (rgb[src + 2] / 255 - mean[2]) / std[2]
    }
  }
  const input = new ort.Tensor('float32', tensor, [1, 3, h, w])
  const out = (await det.run({ [det.inputNames[0]]: input }))[det.outputNames[0]]
  input.dispose()
  const map = out.data,
    mw = out.dims[3],
    mh = out.dims[2]
  const seen = new Uint8Array(mw * mh),
    queue = new Int32Array(mw * mh)
  const boxes = [],
    angles = []
  const sxScale = W / mw,
    syScale = H / mh
  for (let i = 0; i < mw * mh; i++) {
    if (seen[i] || map[i] < 0.36) continue
    let l = mw,
      t = mh,
      b = 0,
      r = 0,
      n = 1,
      sum = 0,
      sx = 0,
      sy = 0
    seen[i] = 1
    queue[0] = i
    for (let k = 0; k < n; k++) {
      const j = queue[k],
        x = j % mw,
        y = Math.floor(j / mw)
      sum += map[j]
      sx += x
      sy += y
      if (x < l) l = x
      if (x > r) r = x
      if (y < t) t = y
      if (y > b) b = y
      if (x > 0 && !seen[j - 1] && map[j - 1] > 0.36) {
        seen[j - 1] = 1
        queue[n++] = j - 1
      }
      if (x + 1 < mw && !seen[j + 1] && map[j + 1] > 0.36) {
        seen[j + 1] = 1
        queue[n++] = j + 1
      }
      if (y > 0 && !seen[j - mw] && map[j - mw] > 0.36) {
        seen[j - mw] = 1
        queue[n++] = j - mw
      }
      if (y + 1 < mh && !seen[j + mw] && map[j + mw] > 0.36) {
        seen[j + mw] = 1
        queue[n++] = j + mw
      }
    }
    if (n < 10 || sum / n < 0.47 || b - t < 2 || r - l < 2) continue
    const rwPx = (r - l + 1) * sxScale,
      rhPx = (b - t + 1) * syScale
    let lineAngle=null
    if (rwPx > rhPx * 3.5 && rwPx > W * 0.14) {
      const cx = (sx / n) * sxScale,
        cy = (sy / n) * syScale
      let m20 = 0,
        m02 = 0,
        m11 = 0
      for (let k = 0; k < n; k++) {
        const j = queue[k]
        const dx = (j % mw) * sxScale - cx
        const dy = Math.floor(j / mw) * syScale - cy
        m20 += dx * dx
        m02 += dy * dy
        m11 += dx * dy
      }
      const deg = (0.5 * Math.atan2(2 * m11, m20 - m02) * 180) / Math.PI
      if (Math.abs(deg) <= 12) {angles.push({ deg, weight: rwPx });lineAngle=deg}
    }
    const pad = (0.75 * (b - t) * (r - l)) / (b - t + r - l)
    const x = Math.max(0, l - pad),
      y = Math.max(0, t - pad)
    boxes.push({
      angleDeg: lineAngle,
      x: x * sxScale,
      y: y * syScale,
      w: (Math.min(mw, r + pad + 1) - x) * sxScale,
      h: (Math.min(mh, b + pad + 1) - y) * syScale,
    })
  }
  out.dispose()
  let skewDeg = 0
  if (angles.length >= 2) {
    angles.sort((a, b) => a.deg - b.deg)
    const totalW = angles.reduce((s, a) => s + a.weight, 0)
    let acc = 0
    for (const a of angles) {
      acc += a.weight
      if (acc >= totalW / 2) {
        skewDeg = a.deg
        break
      }
    }
  }
  return { boxes, skewDeg }
}

async function recognize(rgb, W, H, boxes) {
  const { ort, rec, chars } = await (ready ??= init())
  const sorted = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x)
  const spans = []
  for (const box of sorted) {
    const x0 = Math.max(0, Math.floor(box.x)),
      y0 = Math.max(0, Math.floor(box.y))
    const rw = Math.min(W - x0, Math.max(2, Math.ceil(box.w)))
    const rh = Math.min(H - y0, Math.max(2, Math.ceil(box.h)))
    if (rw < W * 0.02 && rh < H * 0.012) continue
    if (rh > rw * 3 && rw < W * 0.04) continue
    const scaledW = Math.min(1280, Math.max(1, Math.ceil((48 * rw) / rh)))
    // Recognition uses a dynamic-width tensor. Short arithmetic cells do
    // not need hundreds of white padding columns.
    const tw = Math.max(96, Math.ceil(scaledW / 32) * 32),
      th = 48
    const tensor = new Float32Array(tw * th * 3).fill(1)
    const plane = tw * th
    for (let y = 0; y < th; y++) {
      const sy = Math.min(H - 1, y0 + Math.floor(((y + 0.5) * rh) / th))
      const rowOff = sy * W,
        dstRow = y * tw
      for (let x = 0; x < scaledW; x++) {
        const sx = Math.min(W - 1, x0 + Math.floor(((x + 0.5) * rw) / scaledW))
        const src = (rowOff + sx) * 3
        const dst = dstRow + x
        tensor[dst] = rgb[src + 2] / 127.5 - 1
        tensor[plane + dst] = rgb[src + 1] / 127.5 - 1
        tensor[2 * plane + dst] = rgb[src] / 127.5 - 1
      }
    }
    const rIn = new ort.Tensor('float32', tensor, [1, 3, th, tw])
    const rOut = (await rec.run({ [rec.inputNames[0]]: rIn }))[rec.outputNames[0]]
    rIn.dispose()
    const data = rOut.data,
      classes = rOut.dims[2]
    let last = -1,
      str = ''
    for (let k = 0; k < data.length; k += classes) {
      let best = 0
      for (let j = 1; j < classes; j++) if (data[k + j] > data[k + best]) best = j
      if (best && best !== last && chars[best]) str += chars[best]
      last = best
    }
    rOut.dispose()
    if (!str.trim()) continue
    spans.push({
      l: (x0 * 1000) / W,
      t: (y0 * 1000) / H,
      r: ((x0 + rw) * 1000) / W,
      b: ((y0 + rh) * 1000) / H,
      text: str.trim(),
      angleDeg: box.angleDeg,
    })
  }
  return spans
}

parentPort.on('message', async (msg) => {
  try {
    const rgb = new Uint8Array(msg.rgb)
    if (msg.type === 'det') {
      const result = await detect(rgb, msg.width, msg.height)
      parentPort.postMessage({ id: msg.id, ok: true, result })
    } else if (msg.type === 'ocr') {
      const boxes = msg.boxes || (await detect(rgb, msg.width, msg.height)).boxes
      const spans = await recognize(rgb, msg.width, msg.height, boxes)
      parentPort.postMessage({ id: msg.id, ok: true, result: spans })
    } else {
      parentPort.postMessage({ id: msg.id, ok: false, error: 'unknown command' })
    }
  } catch (e) {
    parentPort.postMessage({ id: msg.id, ok: false, error: e?.message || String(e) })
  }
})
