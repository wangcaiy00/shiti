import {
  buildPaperSections,
  printableText,
  typesetQuestion,
  wrap,
} from './questionLayout'
import { cropCanvas, imageOf, waitFrame } from './image'
import type { Item, Options } from './model'

// The preview, PDF and print styles all use the same A4 rasters. A question
// and its answer space always move together to the next sheet.
const w = 1654,
  h = 2339,
  pad = 118

export async function compose(items: Item[], opt: Options, cancelled: () => boolean) {
  const result: string[] = []
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { alpha: false })!
  let y = 0,
    source = '',
    image: HTMLImageElement | undefined

  function text(
    str: string,
    x: number,
    yPos: number,
    size: number,
    bold = false,
    center = false,
    color = '#171717',
    maxWidth = w - 2 * pad,
  ) {
    ctx.fillStyle = color
    ctx.font = (bold ? 'bold ' : '') + size + 'px "Noto Sans CJK SC","Microsoft YaHei",sans-serif'
    ctx.textAlign = center ? 'center' : 'left'
    ctx.fillText(str, x, yPos, maxWidth)
  }
  function rule(at: number, color = '#b9b9b9') {
    ctx.fillStyle = color
    ctx.fillRect(pad, at, w - 2 * pad, 1.6)
  }
  function start() {
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, w, h)
    const title = opt.title.trim() || '错题练习卷'
    if (!result.length) {
      text(title, w / 2, 170, 62, true, true)
      y = 222
      if (opt.fields) {
        for (const [i, caption] of ['姓名', '班级', '日期'].entries()) {
          const x = pad + 48 + i * 470
          text(caption, x, 272, 36)
          ctx.fillStyle = '#333'
          ctx.fillRect(x + 92, 278, 295, 2)
        }
        y = 326
      }
    } else {
      text(title, w / 2, 104, 29, true, true)
      y = 139
    }
    rule(y, '#303030')
    y += 56
    text('—   ' + (result.length + 1) + '   —', w / 2, h - 62, 25, false, true, '#676767')
  }
  function drawSectionHeader(ordinal: string, title: string, guide: string) {
    const main = `${ordinal}、${title}`
    ctx.font = 'bold 42px "Noto Sans CJK SC","Microsoft YaHei",sans-serif'
    const mainW = ctx.measureText(main).width
    text(main, pad, y + 44, 42, true, false, '#141414')
    if (guide) {
      text(`（${guide}）`, pad + mainW + 10, y + 42, 31, false, false, '#555555', w - 2 * pad - mainW - 14)
    }
    y += 78
  }
  function flush() {
    result.push(canvas.toDataURL('image/jpeg', 0.95))
  }

  const sections = buildPaperSections(items, opt)
  start()

  let renderedCount = 0
  for (const [sIdx, section] of sections.entries()) {
    const hasHeading = Boolean(section.title)
    if (hasHeading && sIdx > 0) y += 22

    for (const [qIdx, entry] of section.items.entries()) {
      const { item, label, kind } = entry
      const { q, exam } = item
      if (cancelled()) return []
      const typeset = printableText(item, opt)
      let crop: HTMLCanvasElement
      if (typeset) {
        crop = typesetQuestion(q.text!, w - 2 * pad, label, kind)
      } else {
        const page = exam.pages[q.page]
        if (!image || source !== page.url) {
          source = page.url
          image = await imageOf(source)
        }
        crop = cropCanvas(image, q, opt.clean)
      }
      const ratio = crop.height / crop.width
      // Judge, choice, and short fill-in-the-blank questions already have inline answer slots.
      const compactKind = typeset && (kind === 'choice' || kind === 'judge' || kind === 'fill')
      const space =
        compactKind && !opt.lines && opt.space !== 215
          ? opt.space === 10
            ? 14
            : kind === 'judge'
              ? 28
              : 42
          : Math.max(opt.space * 1.68, opt.lines ? 70 : 0)
      const headingNeed = hasHeading && qIdx === 0 ? 78 : 0
      const width = Math.min(
        w - 2 * pad,
        Math.max(440, (typeset ? 1 : q.w) * (w - 2 * pad) * 1.5),
        (h - 382 - space - 156 - headingNeed) / ratio,
      )
      const height = width * ratio
      if (y + headingNeed + height + space + 32 > h - 100) {
        flush()
        start()
      }
      if (hasHeading && qIdx === 0) {
        drawSectionHeader(section.ordinal, section.title, section.guide)
      }
      // The number is part of the stem. Picture crops retain their original print.
      ctx.drawImage(crop, pad, Math.round(y), width, height)
      y += height
      if (opt.lines && !compactKind) {
        const rows = Math.max(1, Math.round(space / 67))
        for (let t = 1; t <= rows; t++) rule(y + (t * space) / rows, '#c7c7c7')
      } else if (opt.lines && compactKind) {
        const rows = Math.max(1, Math.round(space / 67))
        for (let t = 1; t <= rows; t++) rule(y + (t * space) / rows, '#c7c7c7')
      }
      y += space + 28
      crop.width = 1
      renderedCount++
      if (renderedCount % 4 === 0) await waitFrame()
    }
  }
  flush()

  if (opt.answers && items.some((i) => i.q.answer)) {
    const answerSheet = () => {
      start()
      text('参考答案', w / 2, y + 46, 44, true, true)
      y += 112
    }
    answerSheet()
    for (const [sIdx, section] of sections.entries()) {
      const hasHeading = Boolean(section.title)
      if (hasHeading) {
        if (sIdx > 0) y += 12
        if (y + 160 > h - 114) {
          flush()
          answerSheet()
        }
        text(`${section.ordinal}、${section.title}`, pad, y + 36, 36, true, false, '#141414')
        y += 98
      }
      for (const entry of section.items) {
        const raw = entry.item.q.answer || '未提供参考答案'
        const answer = raw.replace(/^第\s*\d{1,3}\s*题\s*[：:、.．]?\s*/, '')
        ctx.font = '32px "Noto Sans CJK SC","Microsoft YaHei",sans-serif'
        const lines = wrap(answer, w - 2 * pad - 100, (s) => ctx.measureText(s).width)
        if (y + 84 + lines.length * 52 > h - 114) {
          flush()
          answerSheet()
        }
        text(entry.label + '.', pad, y, 34, true)
        for (const s of lines) {
          text(s, pad + 84, y, 32)
          y += 52
        }
        y += 32
      }
    }
    flush()
  }
  canvas.width = 1
  return result
}

export async function downloadPdf(pages: string[], title: string) {
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  pdf.setTitle(title)
  for (const src of pages) {
    const image = await pdf.embedJpg(src)
    const page = pdf.addPage([595.28, 841.89])
    page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() })
  }
  const bytes = await pdf.save()
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }))
  link.download = (title.trim() || '错题练习卷').replace(/[\\/:*?"<>|]/g, '_') + '.pdf'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}
