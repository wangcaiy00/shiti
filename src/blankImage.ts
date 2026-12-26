import { pageZip } from './pageZip'
import { type Page, type Rect } from './model'
import { mathSteps } from './mathSteps'
import { preloadPaperImages, typesetPage, type TaskBox } from './paperLayout'

// Pre-reconstruction records are kept intact with their source pages. They
// must never be used as printable content, even after restoring an old backup.
export interface InkRegion extends Rect {
  kind: 'answer' | 'mark' | 'link'
  ink: 'red' | 'blue' | 'gray' | 'black' | 'other'
  confidence: number
  enabled: boolean
}
export type Tool = 'erase' | 'restore' | 'line' | 'box' | 'solve' | 'move'
export type Point = { x: number; y: number }
export interface Stroke {
  tool: Tool
  size: number
  points: Point[]
}
export interface BlankPlan {
  regions: InkRegion[]
  questions: TaskBox[]
  strokes: Stroke[]
  overrides?: ('red' | 'blue')[]
  model?: boolean
  error?: string
  annotations?: boolean
}
export function pageAspect(page: Page) {
  return page.pdfSize ? page.pdfSize[1] / page.pdfSize[0] : page.height / page.width
}
async function originalSize(page: Page) {
  if (page.pdfSize || !page.pdfPage || !page.fileId) return page.pdfSize
  // Backups made before storing PDF dimensions only need the page metadata.
  try {
    const res = await fetch('/api/originals/' + page.fileId, {
      credentials: 'same-origin',
      cache: 'no-store',
    })
    if (!res.ok) return
    const pdf = await import('pdfjs-dist')
    pdf.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
    const task = pdf.getDocument({ data: await res.arrayBuffer() })
    try {
      const doc = await task.promise,
        p = await doc.getPage(page.pdfPage)
      const viewport = p.getViewport({ scale: 1, rotation: (p.rotate + 90 * (page.turns || 0)) % 360 })
      return [viewport.width, viewport.height]
    } finally {
      await task.destroy()
    }
  } catch {
    return
  }
}
function surface(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  const ctx = c.getContext('2d', { alpha: false, willReadFrequently: true })!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  return ctx
}
export function lessonImage(input: HTMLCanvasElement, r: TaskBox) {
  const { width: w, height: h } = input
  const x = Math.max(0, r.x - 0.015) * w,
    y = Math.max(0, r.y - (mathSteps(r.prompt) ? 0 : 0.02)) * h
  const width = Math.min(w, (r.x + r.w + 0.015) * w) - x,
    height = Math.min(h, (r.y + r.h + 0.024) * h) - y
  const scale = Math.min(1, 2100 / Math.max(width, height))
  const ctx = surface(width * scale, height * scale)
  ctx.drawImage(input, x, y, width, height, 0, 0, ctx.canvas.width, ctx.canvas.height)
  return ctx.canvas.toDataURL('image/jpeg', 0.96)
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name.replace(/[\\/:*?"<>|]/g, '_')
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
function png(c: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('图像过大，请分开导出。'))), 'image/png'),
  )
}
export async function downloadPng(c: HTMLCanvasElement, name: string, n: number) {
  download(await png(c), name + ' · 空白卷-' + (n + 1) + '.png')
}
export async function wholeBook(
  pages: Page[],
  name: string,
  report: (s: string) => void,
  format: 'pdf' | 'zip',
) {
  const zip = pageZip()
  const doc = format === 'pdf' ? await (await import('pdf-lib')).PDFDocument.create() : undefined
  doc?.setTitle(/空白卷[）)]?$/.test(name)?name:name+' · 空白卷')
  for (const [i, p] of pages.entries()) {
    report('正在导出 ' + (i + 1) + ' / ' + pages.length)
    if (!p.reprint?.blocks.length) throw Error('尚未完成排版')
    await preloadPaperImages(p.reprint)
    const canvas = document.createElement('canvas')
    typesetPage(canvas, p.reprint, pageAspect(p))

    const picture = await png(canvas)
    if (doc) {
      const pic = await doc.embedPng(await picture.arrayBuffer())
      const [pw, ph] =
        (await originalSize(p)) || (canvas.width > canvas.height ? [841.89, 595.28] : [595.28, 841.89])
      const scale = Math.min(pw / canvas.width, ph / canvas.height)
      const width = canvas.width * scale,
        height = canvas.height * scale
      doc.addPage([pw, ph]).drawImage(pic, { x: (pw - width) / 2, y: (ph - height) / 2, width, height })
      await doc.flush()
    } else await zip.add(picture)
    canvas.width = 1
  }
  if (!doc) return download(zip.finish(), name + ' · 空白卷图片.zip')
  download(
    new Blob([new Uint8Array(await doc.save())], { type: 'application/pdf' }),
    name + ' · 空白卷.pdf',
  )
}
