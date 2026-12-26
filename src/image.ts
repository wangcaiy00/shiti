import { exams } from './samples'
import { detect, isRed } from './detect'
import { samplePage, type Page, type Question, type Rect } from './model'

export const waitFrame = () => new Promise((resolve) => setTimeout(resolve, 20))
const imageCache = new Map<string, Promise<HTMLImageElement>>()
export function imageOf(url: string) {
  if (url.startsWith('blob:')) {
    return (async () => {
      const img = new Image()
      img.src = url
      await img.decode()
      return img
    })()
  }
  const hit = imageCache.get(url)
  if (hit) {
    imageCache.delete(url)
    imageCache.set(url, hit)
    return hit
  }
  const task = (async () => {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  })()
  task.catch(() => {
    if (imageCache.get(url) === task) imageCache.delete(url)
  })
  imageCache.set(url, task)
  if (imageCache.size > 16) {
    const oldest = imageCache.keys().next().value
    if (oldest !== undefined) imageCache.delete(oldest)
  }
  return task
}
function surface(w: number, h: number) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w))
  canvas.height = Math.max(1, Math.round(h))
  const ctx = canvas.getContext('2d', { alpha: false })!
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  return ctx
}
export async function readSheets(
  files: File[],
  sample: string | undefined,
  offset: number,
  report: (s: string) => void,
  reprint = false,
) {
  const pages: Page[] = [],
    questions: Question[] = []
  const fileIndex: number[] = []
  let text = ''
  async function add(canvas: HTMLCanvasElement, fixed?: Page) {
    report(
      (reprint ? '正在读取原卷第 ' : '正在识别第 ') +
        (offset + pages.length + 1) +
        (reprint ? ' 页…' : ' 页的批改标记…'),
    )
    await waitFrame()
    if (!reprint) questions.push(...detect(canvas, offset + pages.length))
    pages.push(
      fixed ?? { url: canvas.toDataURL('image/jpeg', 0.94), width: canvas.width, height: canvas.height },
    )
    canvas.width = 1
  }
  const limit = 20 - offset,
    max = 2400
  const checkLimit = (n: number) => {
    if (n + pages.length > limit) throw new Error('每份试卷最多支持 20 页，请拆分后再上传。')
  }
  if (sample) {
    const page = samplePage(sample),
      ctx = surface(page.width, page.height)
    ctx.drawImage(await imageOf(page.url), 0, 0)
    await add(ctx.canvas, page)
    const prompts = exams.find((s) => s[0] === sample)?.[3]
    for (const q of questions) {
      const row = Math.round(((q.y + q.h / 2) * page.height - 510) / 205)
      q.text = prompts?.[row]?.join('\n')
    }
  }
  for (const [index, file] of files.entries()) {
    if (file.size > 20 * 1024 * 1024) throw new Error(file.name + ' 超过 20 MB，请压缩后再上传。')
    if (!file.size) throw new Error(file.name + ' 是空文件。')
    checkLimit(1)
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      report('正在读取 PDF…')
      const pdfjs = await import('pdfjs-dist')
      pdfjs.GlobalWorkerOptions.workerSrc = (
        await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
      ).default
      const task = pdfjs.getDocument({
        data: await file.arrayBuffer(),
        cMapUrl: '/pdf-assets/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/pdf-assets/standard_fonts/',
        wasmUrl: '/pdf-assets/wasm/',
      })
      try {
        const doc = await task.promise
        checkLimit(doc.numPages)
        for (let i = 1; i <= doc.numPages; i++) {
          const page = await doc.getPage(i)
          const base = page.getViewport({ scale: 1 })
          const viewport = page.getViewport({ scale: max / Math.max(base.width, base.height) })
          const ctx = surface(viewport.width, viewport.height)
          await page.render({ canvas: ctx.canvas, viewport }).promise
          const parts = (await page.getTextContent()).items.flatMap((o) => {
            if (!('str' in o)) return []
            const [x, y] = viewport.convertToViewportPoint(o.transform[4], o.transform[5])
            return [
              { x: x / viewport.width, y: y / viewport.height, str: o.str + (o.hasEOL ? '\n' : ' ') },
            ]
          })
          if (!text)
            text = parts
              .map((o) => o.str)
              .join('')
              .slice(0, 150)
          const start = questions.length
          await add(ctx.canvas)
          pages[pages.length - 1].pdfPage = i
          pages[pages.length - 1].pdfSize = [base.width, base.height]
          for (const q of questions.slice(start)) {
            q.text = parts
              .filter((o) => o.x >= q.x && o.x <= q.x + q.w && o.y >= q.y && o.y <= q.y + q.h)
              .map((o) => o.str)
              .join('')
              .trim()
              .slice(0, 5000)
          }
          page.cleanup()
        }
      } catch (e) {
        if (e instanceof Error && e.name === 'PasswordException')
          throw new Error('PDF 有密码保护，请先解除密码再上传。')
        if (e instanceof pdfjs.InvalidPDFException) throw new Error('无法读取 PDF，请检查文件是否损坏。')
        throw e
      } finally {
        await task.destroy()
      }
    } else if (
      /\.(jpg|jpeg|png|webp)$/i.test(file.name) ||
      ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
    ) {
      const url = URL.createObjectURL(file)
      try {
        const img = await imageOf(url),
          s = Math.min(1, max / Math.max(img.width, img.height))
        const ctx = surface(img.width * s, img.height * s)
        ctx.drawImage(img, 0, 0, ctx.canvas.width, ctx.canvas.height)
        await add(ctx.canvas)
      } catch {
        throw new Error(file.name + ' 无法打开，请检查图片是否完整。')
      } finally {
        URL.revokeObjectURL(url)
      }
    } else throw new Error('暂不支持该文件类型，请上传 JPG、PNG、WebP 或 PDF。')
    while (fileIndex.length < pages.length) fileIndex.push(index)
  }
  if (!pages.length) throw new Error('没有可导入的试卷页。')
  return { pages, questions, text, fileIndex }
}

export async function rotate(page: Page, index: number, skipDetect = false) {
  const ctx = surface(page.height, page.width)
  ctx.translate(page.height, 0)
  ctx.rotate(Math.PI / 2)
  ctx.drawImage(await imageOf(page.url), 0, 0)
  return {
    page: {
      fileName: page.fileName,
      pdfPage: page.pdfPage,
      pdfSize: page.pdfSize ? ([page.pdfSize[1], page.pdfSize[0]] as [number, number]) : undefined,
      turns: ((page.turns || 0) + 1) % 4,
      fileId: page.fileId,
      url: ctx.canvas.toDataURL('image/jpeg', 0.94),
      width: page.height,
      height: page.width,
    },
    questions: skipDetect ? [] : detect(ctx.canvas, index),
  }
}

// Masks use page coordinates so that a later change to a crop can't move an
// erasure over a different word. The original image always stays intact.
export function drawCrop(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  q: Question,
  clean: boolean,
  masks: Rect[] = q.masks,
) {
  const iw = img.naturalWidth,
    ih = img.naturalHeight,
    w = ctx.canvas.width,
    h = ctx.canvas.height
  ctx.save()
  if (q.polygon?.length === 4) {
    ctx.beginPath()
    q.polygon.forEach(([x,y],i) => {
      const px=(x-q.x)*w/q.w,py=(y-q.y)*h/q.h
      if(i===0) ctx.moveTo(px,py); else ctx.lineTo(px,py)
    })
    ctx.closePath()
    ctx.clip()
  }
  ctx.drawImage(img, q.x * iw, q.y * ih, q.w * iw, q.h * ih, 0, 0, w, h)
  ctx.restore()
  if (clean) {
    const pixels = ctx.getImageData(0, 0, w, h),
      d = pixels.data
    const mask = new Uint8Array(w * h)
    for (let i = 0; i < d.length; i += 4) {
      if (
        isRed(d[i], d[i + 1], d[i + 2]) ||
        (d[i] > 148 && d[i] - d[i + 1] > 16 && d[i] - d[i + 2] > 12)
      ) {
        const p = i >> 2
        mask[p] = 2
        // Cover faint JPEG halos along the edge of a red pen stroke.
        for (let y = -2; y <= 2; y++)
          for (let x = -2; x <= 2; x++) {
            const k = p + y * w + x
            if (!mask[k] && (p % w) + x >= 0 && (p % w) + x < w) mask[k] = 1
          }
      }
    }
    for (let p = 0; p < mask.length; p++) {
      const i = p * 4
      if (
        mask[p] === 2 ||
        (mask[p] && d[i] > 173 && d[i + 1] > 162 && d[i + 2] > 156) ||
        (d[i] > 237 && d[i + 1] > 237 && d[i + 2] > 237)
      )
        d[i] = d[i + 1] = d[i + 2] = 255
    }
    ctx.putImageData(pixels, 0, 0)
  }
  ctx.fillStyle = 'white'
  for (const r of masks)
    ctx.fillRect(((r.x - q.x) * w) / q.w, ((r.y - q.y) * h) / q.h, (r.w * w) / q.w, (r.h * h) / q.h)
}

export function cropCanvas(img: HTMLImageElement, q: Question, clean: boolean) {
  const ctx = surface(img.width * q.w, img.height * q.h)
  drawCrop(ctx, img, q, clean)
  return ctx.canvas
}

// Keep masks in their own page coordinates. Never take the bounding rectangle
// of a material and a child: that would also capture the intervening children.
export function cropLayout(pages: Page[], q: Question) {
  const parts = q.parts || []
  const rows = [
    ...parts.filter((p) => p.role === 'material'),
    { page: q.page, rect: q, masks: q.masks },
    ...parts.filter((p) => p.role === 'continuation'),
  ].map((p) => {
    const page = pages[p.page]
    return { ...p, page, width: page.width * p.rect.w, height: page.height * p.rect.h }
  })
  const width = Math.max(...rows.map((p) => p.width))
  const height = rows.reduce((sum, p) => sum + p.height, 0) + (rows.length - 1) * 12
  const scale = Math.min(1, 2400 / Math.max(width, height))
  return {
    rows,
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  }
}

export async function questionCanvas(pages: Page[], q: Question, clean: boolean) {
  const { rows, width, height, scale } = cropLayout(pages, q)
  if (rows.length === 1) return cropCanvas(await imageOf(rows[0].page.url), q, clean)
  const ctx = surface(width, height)
  let y = 0
  for (const row of rows) {
    const img = await imageOf(row.page.url)
    const region = cropCanvas(img, { ...q, ...row.rect, polygon: row.rect.polygon, masks: row.masks || [] }, clean)
    ctx.drawImage(region, 0, y, row.width * scale, row.height * scale)
    y += (row.height + 12) * scale
    region.width = 1
  }
  return ctx.canvas
}
