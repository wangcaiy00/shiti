import assets from './ocr-assets.json'
import type { InferenceSession } from 'onnxruntime-web/wasm'
import { clamp } from './model'

type Engine = typeof import('onnxruntime-web/wasm')
type Region = { x: number; y: number; w: number; h: number }
async function load(name: keyof typeof assets, hosted: boolean) {
  const { url, integrity } = assets[name]
  const res = await fetch(hosted ? url : '/ocr/' + name, {
    integrity,
    cache: 'force-cache',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(120000),
  })
  if (!res.ok) throw new Error('识别模型下载失败。')
  return res.arrayBuffer()
}
async function init(hosted: boolean) {
  const [ort, wasm, det, rec, dict] = await Promise.all([
    import('onnxruntime-web/wasm'),
    load('ocr.wasm', hosted),
    load('det.ort', hosted),
    load('rec.onnx', hosted),
    load('dict.txt', hosted),
  ])
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmBinary = wasm
  const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' as const }
  const detector = await ort.InferenceSession.create(new Uint8Array(det), options)
  const reader = await ort.InferenceSession.create(new Uint8Array(rec), options)
  return {
    ort,
    detector,
    reader,
    chars: [
      '',
      ...new TextDecoder()
        .decode(dict)
        .split(/\r?\n/)
        .filter((c) => c.length > 0),
    ],
  }
}
let ready: ReturnType<typeof init> | undefined

// Paddle's detector uses RGB with ImageNet normalization. The sequence
// recognizer expects BGR, normalised to [-1,1] and padded to a minimum width.
async function run(ort: Engine, net: InferenceSession, img: HTMLCanvasElement, r: Region, read = false) {
  const scale = Math.min(2.5, 960 / Math.max(r.w, r.h))
  const scaled = Math.min(1536, Math.ceil((48 * r.w) / r.h))
  const w = read ? Math.max(320, scaled) : Math.max(32, Math.round((r.w * scale) / 32) * 32)
  const h = read ? 48 : Math.max(32, Math.round((r.h * scale) / 32) * 32)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  const width = read ? scaled : w
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, width, h)
  const pixels = ctx.getImageData(0, 0, w, h).data
  const tensor = new Float32Array(w * h * 3)
  if (read) tensor.fill(1)
  const mean = [0.485, 0.456, 0.406],
    std = [0.229, 0.224, 0.225]
  for (let y = 0; y < h; y++)
    for (let x = 0; x < width; x++) {
      const i = y * w + x
      for (let k = 0; k < 3; k++) {
        tensor[k * w * h + i] = read
          ? pixels[4 * i + 2 - k] / 127.5 - 1
          : (pixels[4 * i + k] / 255 - mean[k]) / std[k]
      }
    }
  const input = new ort.Tensor('float32', tensor, [1, 3, h, w])
  const output = (await net.run({ [net.inputNames[0]]: input }))[net.outputNames[0]]
  input.dispose()
  return output
}

function regions(map: Float32Array, w: number, h: number, img: HTMLCanvasElement) {
  const seen = new Uint8Array(w * h),
    queue = new Int32Array(w * h)
  const boxes: Region[] = []
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || map[i] < 0.34) continue
    let l = w,
      t = h,
      b = 0,
      r = 0,
      n = 1,
      sum = 0
    seen[i] = 1
    queue[0] = i
    for (let k = 0; k < n; k++) {
      const j = queue[k],
        x = j % w,
        y = Math.floor(j / w)
      sum += map[j]
      l = Math.min(l, x)
      t = Math.min(t, y)
      r = Math.max(r, x)
      b = Math.max(b, y)
      if (x > 0 && !seen[j - 1] && map[j - 1] > 0.34) {
        seen[j - 1] = 1
        queue[n++] = j - 1
      }
      if (x + 1 < w && !seen[j + 1] && map[j + 1] > 0.34) {
        seen[j + 1] = 1
        queue[n++] = j + 1
      }
      if (y > 0 && !seen[j - w] && map[j - w] > 0.34) {
        seen[j - w] = 1
        queue[n++] = j - w
      }
      if (y + 1 < h && !seen[j + w] && map[j + w] > 0.34) {
        seen[j + w] = 1
        queue[n++] = j + w
      }
    }
    if (n < 12 || sum / n < 0.47 || b - t < 2 || r - l < 2) continue
    const pad = (0.8 * (b - t) * (r - l)) / (b - t + r - l)
    const x = Math.max(0, l - pad),
      y = Math.max(0, t - pad)
    boxes.push({
      x: (x * img.width) / w,
      y: (y * img.height) / h,
      w: ((Math.min(w, r + pad + 1) - x) * img.width) / w,
      h: ((Math.min(h, b + pad + 1) - y) * img.height) / h,
    })
  }
  // Merge horizontally adjacent pieces of a line to keep equations together.
  const lines: Region[] = []
  for (const box of boxes.sort((a, b) => a.x - b.x)) {
    const row = lines.find(
      (r) =>
        Math.abs(r.y + r.h / 2 - box.y - box.h / 2) < 0.42 * Math.max(r.h, box.h) &&
        box.x - r.x - r.w < Math.max(r.h, box.h) * 1.8,
    )
    if (!row) {
      lines.push(box)
      continue
    }
    row.w = Math.max(row.w, box.x - row.x + box.w)
    const bottom = Math.max(row.y + row.h, box.y + box.h)
    row.y = Math.min(row.y, box.y)
    row.h = bottom - row.y
  }
  if (!lines.length && img.width > 2 * img.height)
    lines.push({ x: 0, y: 0, w: img.width, h: img.height })
  return lines.sort((a, b) => (Math.abs(a.y - b.y) < 0.4 * Math.min(a.h, b.h) ? a.x - b.x : a.y - b.y))
}

export async function recognize(img: HTMLCanvasElement, hosted: boolean, report: (s: string) => void) {
  report('加载手写识别模型…')
  ready ??= init(hosted).catch((err) => {
    ready = undefined
    console.warn('模型载入失败', err)
    throw new Error('模型未能加载，请检查网络或使用新版浏览器，也可直接录入文字。')
  })
  const { ort, detector, reader, chars } = await ready
  report('正在定位文字行…')
  const map = await run(ort, detector, img, { x: 0, y: 0, w: img.width, h: img.height })
  const lines = regions(map.data as Float32Array, map.dims[3], map.dims[2], img)
  map.dispose()
  if (lines.length > 35) throw new Error('文字过多，请每次框选一道题。')
  let text = '',
    score = 0,
    count = 0
  for (const [i, line] of lines.entries()) {
    report('正在识别文字行 ' + (i + 1) + ' / ' + lines.length)
    await new Promise((r) => setTimeout(r, 0))
    const out = await run(ort, reader, img, line, true)
    const data = out.data as Float32Array,
      classes = out.dims[2]
    let last = -1,
      str = ''
    for (let k = 0; k < data.length; k += classes) {
      let best = 0
      for (let j = 1; j < classes; j++) if (data[k + j] > data[k + best]) best = j
      if (best && best !== last && chars[best]) {
        str += chars[best]
        score += data[k + best]
        count++
      }
      last = best
    }
    if (str.trim()) text += str.trim() + '\n'
    out.dispose()
  }
  if (!text.trim()) throw new Error('未读出清晰文字，请缩小选框、转正图片或手动录入。')
  return { text: text.trim().slice(0, 5000), score: Math.round(clamp(score / count, 0, 1) * 100) }
}
