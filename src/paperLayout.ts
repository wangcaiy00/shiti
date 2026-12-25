import { drawFigure } from './figures'
import { wrap } from './questionLayout'
import { parseVerticalCalc, type Paper, type Block, type Illustration, type VerticalCalc } from './paperTypes'
export { parseVerticalCalc, type VerticalCalc }
import type { Rect } from './model'
export type TaskBox = Rect & { prompt: string }
type Ctx = CanvasRenderingContext2D
type Layout = {
  tasks: TaskBox[]
  boxes: Rect[]
  height: number
  footer?: string
  paint: () => void
}

const serif = '"Times New Roman","SimSun","Songti SC","Noto Serif CJK SC",serif'
const sans = '"SimHei","Microsoft YaHei","PingFang SC",sans-serif'
type Style = 'body' | 'num' | 'heading'
const font = (size: number, style: Style | boolean = 'body') => {
  const mode: Style = style === true ? 'heading' : style === false ? 'body' : style
  if (mode === 'heading') return 'bold ' + size + 'px ' + sans
  if (mode === 'num') return 'bold ' + size + 'px ' + serif
  return size + 'px ' + serif
}

const cjk = /[\u4e00-\u9fff]/
function cleanText(raw: string, blank = '（　　）') {
  let s = raw
    .replace(/[（(][ 　]*[)）]/g, blank)
    .replace(/([A-HＡ-Ｈ])[.．](?!\s)/g, '$1. ')
    .replace(/(用时[：:])[ \t　]+(分钟)/g, '$1 ____ $2')
  if (cjk.test(s)) {
    // Normalize half-width punctuation in Chinese prose without disturbing decimals or digital times like 10:30.
    s = s
      .replace(/([\u4e00-\u9fff）)])\s*,\s*/g, '$1，')
      .replace(/\s*,\s*([\u4e00-\u9fff（(])/g, '，$1')
      .replace(/([\u4e00-\u9fff）)])\s*;\s*/g, '$1；')
      .replace(/\s*;\s*([\u4e00-\u9fff（(])/g, '；$1')
      .replace(/([\u4e00-\u9fff])\s*:\s*/g, '$1：')
      .replace(/([\u4e00-\u9fff）)])\s*\?/g, '$1？')
      .replace(/([\u4e00-\u9fff）)])\s*!/g, '$1！')
      .replace(/([\u4e00-\u9fff])\(([0-9０-９]{1,3})\)/g, '$1（$2）')
      .replace(/^\(([0-9０-９]{1,3})\)/gm, '（$1）')
      .replace(/([ \t　]+)\(([0-9０-９]{1,3})\)/g, '$1（$2）')
  }
  return s
}

// Rich inline symbols: draw crisp writable hollow circles (○/◯) for comparison slots
// and crisp hollow checkboxes (□/☐) instead of tiny cramped font glyphs.
const RICH_RE = /([○◯□☐])/
function measureRich(ctx: Ctx, text: string, size: number) {
  if (!RICH_RE.test(text)) return ctx.measureText(text).width
  let total = 0
  for (const part of text.split(RICH_RE)) {
    if (!part) continue
    if (part === '○' || part === '◯') total += size * 1.72
    else if (part === '□' || part === '☐') total += size * 1.12
    else total += ctx.measureText(part).width
  }
  return total
}

function drawRichText(
  ctx: Ctx,
  text: string,
  px: number,
  py: number,
  size: number,
  style: Style | boolean = 'body',
  align: CanvasTextAlign = 'left',
) {
  ctx.font = font(size, style)
  if (!RICH_RE.test(text)) {
    ctx.textAlign = align
    ctx.fillText(text, px, py)
    return
  }
  const totalW = measureRich(ctx, text, size)
  let cur = align === 'center' ? px - totalW / 2 : align === 'right' ? px - totalW : px
  ctx.textAlign = 'left'
  for (const part of text.split(RICH_RE)) {
    if (!part) continue
    if (part === '○' || part === '◯') {
      const slotW = size * 1.72
      const r = size * 0.56
      ctx.save()
      ctx.lineWidth = Math.max(0.85, size * 0.055)
      ctx.beginPath()
      ctx.arc(cur + slotW / 2, py, r, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
      cur += slotW
    } else if (part === '□' || part === '☐') {
      const slotW = size * 1.12
      const side = size * 0.72
      ctx.save()
      ctx.lineWidth = Math.max(0.8, size * 0.055)
      ctx.strokeRect(cur + (slotW - side) / 2, py - side / 2, side, side)
      ctx.restore()
      cur += slotW
    } else {
      ctx.fillText(part, cur, py)
      cur += ctx.measureText(part).width
    }
  }
}

function verticalCalcHeight(vc: VerticalCalc, size: number) {
  const rowH = size * 1.38
  const headH = vc.units.length ? size * 1.15 : 0
  // header + top num + bottom num + rule gap + answer writing line
  return headH + rowH * 2 + size * 2.15
}

function drawVerticalCalc(
  ctx: Ctx,
  vc: VerticalCalc,
  colX: number,
  topY: number,
  colW: number,
  size: number,
) {
  const [aInt, aDec = ''] = vc.a.split('.')
  const [bInt, bDec = ''] = vc.b.split('.')
  const intCols = Math.max(aInt.length, bInt.length)
  const decCols = Math.max(aDec.length, bDec.length)
  const hasDot = decCols > 0
  const digitW = size * 0.78
  const dotW = hasDot ? size * 0.44 : 0
  const opW = size * 1.05
  const calcW = opW + intCols * digitW + dotW + decCols * digitW
  const baseX = colX + Math.max(0, Math.min(size * 0.8, (colW - calcW) * 0.25))
  const intStart = baseX + opW
  const dotX = intStart + intCols * digitW + dotW / 2
  const decStart = intStart + intCols * digitW + dotW
  const rowH = size * 1.38
  let curY = topY

  ctx.save()
  ctx.fillStyle = '#111'
  ctx.strokeStyle = '#111'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'

  if (vc.units.length) {
    const uY = curY + size * 0.56
    const onesCenter = intStart + (intCols - 0.5) * digitW
    if (vc.units[0]) {
      ctx.font = font(size * 0.86)
      ctx.fillText(vc.units[0], onesCenter, uY)
    }
    if (vc.units[1]) {
      const tenthCenter = hasDot ? decStart + 0.5 * digitW : onesCenter + digitW
      const uSize = vc.units[1].length > 1 ? size * 0.72 : size * 0.86
      const nudge = vc.units[1].length > 1 ? size * 0.18 : 0
      ctx.font = font(uSize)
      ctx.fillText(vc.units[1], tenthCenter + nudge, uY)
    }
    if (vc.units[2] && decCols >= 2) {
      ctx.font = font(size * 0.82)
      ctx.fillText(vc.units[2], decStart + 1.5 * digitW, uY)
    }
    curY += size * 1.15
  }

  function drawNumRow(intPart: string, decPart: string, yCenter: number, op?: string) {
    ctx.font = font(size * 1.04)
    if (op) ctx.fillText(op, baseX + opW * 0.42, yCenter)
    for (let k = 0; k < intPart.length; k++) {
      const col = intCols - intPart.length + k
      ctx.fillText(intPart[k], intStart + (col + 0.5) * digitW, yCenter)
    }
    if (hasDot && decPart.length) {
      ctx.fillText('.', dotX, yCenter + size * 0.04)
      for (let k = 0; k < decPart.length; k++) {
        ctx.fillText(decPart[k], decStart + (k + 0.5) * digitW, yCenter)
      }
    }
  }

  drawNumRow(aInt, aDec, curY + rowH * 0.52)
  curY += rowH
  drawNumRow(bInt, bDec, curY + rowH * 0.52, vc.op)
  curY += rowH

  const ruleY = curY + size * 0.14
  ctx.lineWidth = Math.max(1.05, size * 0.065)
  ctx.beginPath()
  ctx.moveTo(baseX - size * 0.08, ruleY)
  ctx.lineTo(baseX + calcW + size * 0.22, ruleY)
  ctx.stroke()
  ctx.restore()
}

function isSubtitle(blocks: Block[], i: number) {
  const b = blocks[i]
  if (b.type !== 'text' || !b.text) return false
  const s = b.text.trim()
  if (s.length > 60) return false
  const beforeSection = blocks.slice(0, i).every((x) => x.type !== 'section' && x.type !== 'question')
  if (!beforeSection) return false
  return (
    /(?:时间|满分|总分|班级|姓名|学号|考试|评价|测试|年级|学期|用时)/.test(s) ||
    (i > 0 && blocks[i - 1].type === 'title')
  )
}

function isPageFooter(blocks: Block[], i: number) {
  if (i !== blocks.length - 1) return false
  const b = blocks[i]
  if (b.type !== 'text' || !b.text) return false
  const s = b.text.trim()
  return /^(?:[-—·]\s*)?\d{1,4}(?:\s*[-—·])?$/.test(s) || /^第\s*\d{1,4}\s*页(?:\s*共\s*\d{1,4}\s*页)?$/.test(s)
}

function isTrueFalseSection(blocks: Block[], i: number) {
  for (let j = i - 1; j >= 0; j--) {
    if (blocks[j].type === 'section') {
      return /判断|对的画|错的画|正误/.test(blocks[j].text || '')
    }
  }
  return false
}

// Extract a right-aligned trailing bracket (common in Chinese True/False questions,
// even when the recognizer placed it on a separate trailing line).
function splitTrailingBracket(text: string, trueFalse: boolean) {
  const newlineBracket = text.match(/([\s\S]*?)\r?\n\s*[（(][ 　]*[)）]\s*$/)
  if (newlineBracket && newlineBracket[1].trim()) {
    return { body: newlineBracket[1].trimEnd(), trailing: true }
  }
  if (trueFalse) {
    const inlineBracket = text.match(/([\s\S]*?)[ 　]*[（(][ 　]*[)）]\s*$/)
    if (inlineBracket && inlineBracket[1].trim()) {
      return { body: inlineBracket[1].trimEnd(), trailing: true }
    }
    if (!/[（(][ 　]*[)）]/.test(text)) {
      return { body: text.trimEnd(), trailing: true }
    }
  }
  return { body: text, trailing: false }
}

function splitSubItemGrid(text: string) {
  const rawLines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (rawLines.length < 2) return null
  const marker = /[（(]\s*(\d{1,2})\s*[)）]/g
  const startIdx = rawLines.findIndex((l) => /^[（(]\s*1\s*[)）]/.test(l))
  if (startIdx < 0) return null
  const tail = rawLines.slice(startIdx)
  const rows: string[][] = []
  for (const line of tail) {
    const hits = [...line.matchAll(marker)]
    if (!hits.length || hits[0].index !== 0) return null
    const cells = hits.map((m, k) => line.slice(m.index!, hits[k + 1]?.index).trim())
    rows.push(cells)
  }
  const cols = Math.max(...rows.map((r) => r.length))
  if (cols < 2 || cols > 3) return null
  if (rows.length < 2 && rows[0].length < 2) return null
  return {
    lead: rawLines.slice(0, startIdx).join('\n'),
    rows,
    cols,
  }
}

function numberOf(blocks: Block[], i: number) {
  const b = blocks[i]
  if (b.type !== 'question' && b.type !== 'sub') return ''
  const hit = b.text?.match(/^(\d{1,3})[.．、](?=.)/u)
  if (!hit) return ''
  const body = b.text!.slice(hit[0].length)
  if (!/^\d/.test(body) || /^\d+[.．]\d/.test(body) || hit[0].endsWith('、')) return hit[0]
  for (const dir of [-1, 1]) {
    for (let j = i + dir; j >= 0 && j < blocks.length; j += dir) {
      if (blocks[j].type === 'section') break
      if (blocks[j].type === b.type) {
        const adjacent = blocks[j].text?.match(/^(\d{1,3})[.．、]/u)
        if (adjacent && +adjacent[1] === +hit[1] + dir) return hit[0]
        break
      }
    }
  }
  return ''
}

function tally(ctx: Ctx, s: string, x: number, y: number, em: number) {
  const strokes = [
    [0.06, 0.09, 0.94, 0.09],
    [0.5, 0.09, 0.5, 0.91],
    [0.5, 0.45, 0.88, 0.45],
    [0.18, 0.42, 0.18, 0.91],
    [0.02, 0.91, 0.98, 0.91],
  ]
  ctx.save()
  ctx.translate(x - (s.length * em) / 2, y - em / 2)
  ctx.lineWidth = em * 0.065
  for (const ch of s) {
    const n = ch === '正' ? 5 : ch === '一' ? 1 : /[T丅丁]/.test(ch) ? 2 : ch === '下' ? 3 : 4
    ctx.beginPath()
    for (const [a, b, c, d] of strokes.slice(0, n)) {
      ctx.moveTo(em * (a + 0.06) * 0.9, em * b)
      ctx.lineTo(em * (c + 0.06) * 0.9, em * d)
    }
    ctx.stroke()
    ctx.translate(em, 0)
  }
  ctx.restore()
}

function isRouteFigure(items?: Illustration[]) {
  if (!items?.length) return false
  const hasLines = items.some((it) => it.icon === 'lines')
  const circles = items.filter((it) => it.icon === 'circle')
  return hasLines && circles.length >= 3
}

function isSubQuestionRow(b?: Block) {
  if (!b) return false
  const txt = b.text || b.rows?.flat().join(' ') || ''
  return /[（(]\s*1\s*[)）]/.test(txt) && !b.items?.length && !b.table?.length
}

// Layout uses a 1000-unit-wide *new* sheet. The input to the renderer contains
// no photo, source canvas, answer mask, or grading data. Typeset before drawing
// so even a long wrapped stem cannot collide with the following table or row.
function compose(ctx: Ctx, blocks: Block[], em: number, logical:number): Layout {
  const draw: (() => void)[] = [],
    tasks: TaskBox[] = [],
    boxes: Rect[] = []
  const left = 60,
    width = 1000 - 2 * left
  let x = left,
    w = width,
    y = 0
  let columns: number[] | undefined
  let footer: string | undefined

  function lines(t: string, size: number, span: number, style: Style = 'body', blank = '（　　）') {
    ctx.font = font(size, style)
    return wrap(cleanText(t, blank), span, (s) => measureRich(ctx, s, size))
  }
  function print(
    text: string,
    px: number,
    py: number,
    size: number,
    style: Style | boolean = 'body',
    align: CanvasTextAlign = 'left',
  ) {
    draw.push(() => drawRichText(ctx, text, px, py, size, style, align))
  }
  function drawTableAt(
    rows: string[][],
    cols: number,
    boxX: number,
    boxW: number,
    topY: number,
    compactWidth: boolean,
  ) {
    const isScoreTable =
      rows.length >= 2 &&
      rows[0].some((c) => /题号|总分/.test(c)) &&
      rows[1].some((c) => /得分|成绩/.test(c))
    let size = em * 0.94
    ctx.font = font(size)
    let available = boxW
    let startX = boxX
    if (compactWidth && !isScoreTable && cols <= 3) {
      const colMax = Array.from({ length: cols }, (_, j) =>
        Math.max(1, ...rows.map((r) => measureRich(ctx, cleanText(r[j] || ''), size))),
      )
      const natural = colMax.reduce((sum, cw) => sum + cw + em * 3.4, 0)
      available = Math.min(boxW * 0.88, Math.max(boxW * 0.44, natural))
      startX = boxX + (boxW - available) / 2
    } else if (!compactWidth) {
      const margin = boxW * (isScoreTable ? 0.035 : 0.055)
      available = boxW - margin * 2
      startX = boxX + margin
    }
    const colWidth = available / cols
    const pad = Math.min(colWidth * 0.12, em * 1.1)
    const longest = Math.max(1, ...rows.flat().map((s) => measureRich(ctx, cleanText(s), size)))
    if (longest > colWidth - pad) size *= Math.max(0.82, (colWidth - pad) / longest)
    let curY = topY + em * (isScoreTable ? 0.3 : 0.22)
    const tableTop = curY
    for (const row of rows) {
      const start = curY
      const cellLines = row.map((s) => lines(s, size, colWidth - pad))
      const line = size * 1.34
      const height =
        Math.max(1, ...cellLines.map((c) => c.length)) * line + em * (isScoreTable ? 0.68 : 0.46)
      for (let j = 0; j < cols; j++) {
        const a = startX + colWidth * j,
          text = row[j] || '',
          parts = cellLines[j] || []
        draw.push(() => {
          ctx.lineWidth = Math.max(0.7, em * 0.045)
          ctx.strokeRect(a, start, colWidth, height)
        })
        if (text.includes('正') && /^正+[一T丁丅下止]?$/.test(text) && parts.length === 1) {
          draw.push(() => tally(ctx, text, a + colWidth / 2, start + height / 2, size))
        } else {
          parts.forEach((s, k) =>
            print(
              s,
              a + colWidth / 2,
              start + (height - line * parts.length) / 2 + line * (k + 0.52),
              size,
              'body',
              'center',
            ),
          )
        }
      }
      curY += height
    }
    const tableH = curY - tableTop
    draw.push(() => {
      ctx.lineWidth = Math.max(1.05, em * 0.068)
      ctx.strokeRect(startX, tableTop, available, tableH)
    })
    return curY + em * (isScoreTable ? 0.42 : 0.24)
  }

  function matrix(
    rows: string[][],
    mode: 'grid' | 'table' | 'choices' | 'match' | 'subitems',
    cols: number,
    reserved: number,
    customMargin?: number,
  ) {
    if (mode === 'table') {
      y = drawTableAt(rows, cols, x, w, y, !columns)
      return
    }
    const choice = mode === 'choices',
      grid = mode === 'grid',
      pair = mode === 'match',
      subitems = mode === 'subitems'
    const margin =
      customMargin !== undefined ? customMargin : w * (choice ? 0.062 : 0.04)
    const available = w - margin
    const colWidth = available / cols
    let size = em * (grid ? 1.04 : 1)
    const pad = Math.min(
      colWidth * (grid ? (cols <= 2 ? 0.08 : 0.2) : subitems ? 0.06 : 0.12),
      em * (grid ? (cols <= 2 ? 1.4 : 3.0) : 1.2),
    )

    // Detect if this grid contains vertical arithmetic problems (e.g. decimal vertical calc).
    const verticalRows = grid ? rows.map((row) => row.map((s) => parseVerticalCalc(s))) : []
    const hasVertical = verticalRows.some((r) => r.some(Boolean))

    if (!hasVertical) {
      ctx.font = font(size)
      const longest = Math.max(1, ...rows.flat().map((s) => measureRich(ctx, cleanText(s), size)))
      if (!pair && !subitems && longest > colWidth - pad) size *= Math.max(0.84, (colWidth - pad) / longest)
    }

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx]
      const start = y
      const vRow = verticalRows[rIdx]
      if (hasVertical && vRow?.some(Boolean)) {
        const height = Math.max(
          ...vRow.map((vc) => (vc ? verticalCalcHeight(vc, size) : size * 2)),
        )
        for (let j = 0; j < cols; j++) {
          const a = x + margin + colWidth * j
          const vc = vRow[j]
          const text = row[j] || ''
          if (vc) {
            draw.push(() => drawVerticalCalc(ctx, vc, a, start + em * 0.15, colWidth - em * 0.4, size))
          } else if (text) {
            const parts = lines(text, size, colWidth - pad)
            parts.forEach((s, k) => print(s, a, start + size * 1.4 * (k + 0.6), size))
          }
          if (text) {
            tasks.push({
              prompt: vc ? `${vc.units.join(' ')} ${vc.a} ${vc.op} ${vc.b} =`.trim() : text,
              x: a,
              y: start,
              w: colWidth,
              h: height,
            })
          }
        }
        const effectiveGap = reserved > 0 ? Math.min(reserved, 2.5) : 1.1
        y += height + effectiveGap * em * 1.1
        continue
      }

      const cellLines = row.map((s) => lines(s, size, colWidth - pad - (pair ? em * 1.8 : 0)))
      const line = size * (subitems ? 1.46 : 1.38)
      const height =
        Math.max(1, ...cellLines.map((c) => c.length)) * line +
        em * (choice ? 0.14 : subitems ? 0.12 : grid ? 0.42 : 0.6)
      for (let j = 0; j < cols; j++) {
        const a = x + margin + colWidth * j,
          text = row[j] || '',
          parts = cellLines[j] || []
        const anchor = pair ? (j === 0 ? a + size * 0.3 : a + colWidth - size * 0.4) : a
        parts.forEach((s, k) =>
          print(
            s,
            anchor,
            grid && cols <= 2
              ? start + em * 0.18 + line * (k + 0.52)
              : start + (height - line * parts.length) / 2 + line * (k + 0.52),
            size,
            'body',
            pair && j > 0 ? 'right' : 'left',
          ),
        )
        if (pair && text) {
          const dot = a + colWidth * (j === 0 ? 0.64 : 0.36)
          draw.push(() => {
            ctx.beginPath()
            ctx.arc(dot, start + height / 2, em * 0.125, 0, 2 * Math.PI)
            ctx.fill()
          })
        }
        if (grid && text)
          tasks.push({
            prompt: text.replace(/^\d{1,3}[.．、]\s+(?=\d)/u, ''),
            x: a,
            y: start,
            w: colWidth,
            h: height,
          })
      }
      y += height + reserved * em * 1.38
    }
  }

  // Track blocks absorbed into an earlier side-by-side figure+table pair (e.g. Q4 mileage chart + route map).
  const consumed = new Set<number>()

  for (let index = 0; index < blocks.length; index++) {
    if (consumed.has(index)) {
      boxes.push({ x: left, y: Math.max(0, y), w: width, h: 1 })
      continue
    }
    const b = blocks[index]
    if (isPageFooter(blocks, index)) {
      footer = b.text!.trim()
      boxes.push({ x: left, y: Math.max(0, y), w: width, h: em * 1.2 })
      continue
    }
    if (b.column) {
      columns ??= [y, y]
      y = columns[b.column - 1]
      w = (width - em * 1.7) / 2
      x = left + (b.column - 1) * (w + em * 1.7)
    } else {
      if (columns) y = Math.max(...columns)
      columns = undefined
      x = left
      w = width
    }
    // Keep a verified, isolated answer line at its original relative height.
    // Shared rows and dense layouts still flow to prevent collisions.
    const anchor=b.position && !b.column && b.position.w>.4?b.position:undefined
    if(anchor){
      y=Math.max(y, (anchor.y+anchor.h*.5-.048)*logical-em)
      x=Math.max(left,Math.min(480,anchor.x*1000))
      w=1000-left-x
    }
    const start = y,
      heading = b.type === 'section',
      title = b.type === 'title',
      sub = b.type === 'sub',
      subtitle = isSubtitle(blocks, index)
    if (y > 0) {
      if (heading) y += em * 0.78
      else if (sub) y += em * 0.42
      else if (subtitle) y += em * 0.05
      else if (b.type === 'question') y += em * 0.3
      else y += em * 0.16
    }

    // Check if this block pairs a compact table with an adjacent or displaced route figure
    // (such as "4. 下面是A市—E市火车里程表" + table + (1)(2) sub-questions + trailing route figure).
    let pairedFigureIdx = -1
    let pairedTableRows: string[][] | undefined
    if (!b.column && b.type === 'question') {
      const ownTable = b.table && b.table.length <= 7 && Math.max(...b.table.map((r) => r.length)) <= 3
      const nextTable =
        !ownTable &&
        blocks[index + 1]?.type === 'table' &&
        !blocks[index + 1].column &&
        (blocks[index + 1].rows?.length || 0) <= 7 &&
        Math.max(...(blocks[index + 1].rows || [[]]).map((r) => r.length)) <= 3
      const tableIdx = ownTable ? index : nextTable ? index + 1 : -1
      if (tableIdx >= 0) {
        const afterTable = tableIdx + 1
        if (blocks[afterTable]?.type === 'figure' && !blocks[afterTable].column) {
          pairedFigureIdx = afterTable
          pairedTableRows = ownTable ? b.table : blocks[tableIdx].rows
          if (!ownTable) consumed.add(tableIdx)
          consumed.add(pairedFigureIdx)
        } else if (
          isSubQuestionRow(blocks[afterTable]) &&
          blocks[afterTable + 1]?.type === 'figure' &&
          !blocks[afterTable + 1].column &&
          isRouteFigure(blocks[afterTable + 1].items)
        ) {
          // Pull the misplaced route figure back UP beside the mileage table BEFORE sub-questions (1)(2)!
          pairedFigureIdx = afterTable + 1
          pairedTableRows = ownTable ? b.table : blocks[tableIdx].rows
          if (!ownTable) consumed.add(tableIdx)
          consumed.add(pairedFigureIdx)
        }
      }
    }

    if (b.text) {
      const prefix = numberOf(blocks, index)
      const size = em * (title ? 1.44 : heading ? 1.08 : sub ? 1.02 : subtitle ? 0.92 : 1)
      const inset = anchor || title || heading || subtitle ? 0 : w * (sub ? 0.014 : 0.03)
      ctx.font = font(size, 'num')
      const hang = prefix ? measureRich(ctx, prefix, size) + em * 0.26 : 0
      const rawBody = b.text.slice(prefix.length).trim()
      const tf = b.type === 'question' && isTrueFalseSection(blocks, index)
      const { body, trailing } =
        b.type === 'question' ? splitTrailingBracket(rawBody, tf) : { body: rawBody, trailing: false }
      const subGrid = b.type === 'question' && !trailing ? splitSubItemGrid(body) : null
      const leading = size * (title ? 1.4 : heading ? 1.56 : 1.5)
      const style: Style = title || heading ? 'heading' : 'body'
      const centered = title || subtitle
      const displayText = subtitle ? body.replace(/[ \t]{2,}/g, '　　') : body
      const bracketText = '（　　）'
      ctx.font = font(size, 'body')
      const bracketReserve = trailing ? measureRich(ctx, bracketText, size) + em * 0.9 : 0

      if (prefix) print(prefix, x + inset, y + leading * 0.51, size, 'num')

      if (subGrid) {
        if (subGrid.lead) {
          const leadParts = lines(subGrid.lead, size, w - inset - hang, style)
          for (const s of leadParts) {
            print(s, x + inset + hang, y + leading * 0.51, size, style, 'left')
            y += leading
          }
        }
        y += em * 0.06
        matrix(subGrid.rows, 'subitems', subGrid.cols, 0, inset + hang)
      } else {
        const span = Math.max(em * 4, w - inset - hang - bracketReserve)
        const parts = lines(displayText, size, span, style, '（　　）')
        const firstLineY = y + leading * 0.51
        for (const s of parts) {
          print(
            s,
            centered ? x + w / 2 : x + inset + hang,
            y + leading * 0.51,
            size,
            style,
            centered ? 'center' : 'left',
          )
          y += leading
        }
        if (trailing) {
          const bracketY = parts.length > 1 ? y - leading * 0.49 : firstLineY
          print(bracketText, x + w - em * 0.15, bracketY, size, 'body', 'right')
        }
      }
      if (title) y += em * 0.24
      else if (subtitle) y += em * 0.18
      else if (heading) y += em * 0.12
    }

    if (pairedFigureIdx >= 0 && pairedTableRows) {
      const fig = blocks[pairedFigureIdx]
      const pairTop = y + em * 0.12
      const leftW = w * 0.54
      const gapW = em * 1.4
      const rightW = w - leftW - gapW
      const tableEndY = drawTableAt(
        pairedTableRows,
        Math.max(...pairedTableRows.map((r) => r.length)),
        x + leftW + gapW,
        rightW,
        pairTop,
        false,
      )
      const figH = Math.min(tableEndY - pairTop - em * 0.2, ((fig.height || 260) * leftW) / 1000 + em * 1.8)
      const actualFigH = Math.max(em * 4.5, figH)
      const figTop = pairTop + Math.max(0, (tableEndY - pairTop - actualFigH) / 2)
      const figItems = fig.items || []
      draw.push(() => drawFigure(ctx, figItems, x + em * 0.6, figTop, leftW - em * 0.8, actualFigH, em))
      y = Math.max(tableEndY, figTop + actualFigH + em * 0.35)
    } else if (b.table) {
      matrix(b.table, 'table', Math.max(...b.table.map((r) => r.length)), 0)
    }

    if (b.choices?.length) {
      const cols = b.cols || b.choices.length,
        rows = []
      for (let i = 0; i < b.choices.length; i += cols) rows.push(b.choices.slice(i, i + cols))
      matrix(rows, 'choices', cols, 0)
    }
    if (b.rows) {
      // Smart default answer space for calculation grids (e.g. 脱式计算 needs 2-3 lines below).
      let spaceRows = b.space || 0
      if (!spaceRows && b.type === 'grid') {
        const prevText = blocks[index - 1]?.text || ''
        if (/脱式|递等式|简便计算|用你喜欢的方法/.test(prevText)) spaceRows = 3
        else if (isSubQuestionRow(b)) spaceRows = 4
      }
      matrix(
        b.rows,
        b.type === 'match' ? 'match' : b.type === 'table' ? 'table' : 'grid',
        Math.max(...b.rows.map((r) => r.length)),
        spaceRows,
      )
    }
    if (b.items?.length) {
      const figH = ((b.height || 260) * w) / 1000
      const top = y + 0.24 * em
      const figItems = b.items
      draw.push(() => drawFigure(ctx, figItems, x, top, w, figH, em))
      y = top + figH + 0.26 * em
    }
    const box = { x, y: start, w, h: y - start }
    boxes.push(box)
    if (b.type === 'question' || b.type === 'match' || b.type === 'figure') {
      const prev = blocks[index - 1],
        prevBox = boxes[index - 1]
      const join =
        (b.type === 'figure' || b.type === 'match') &&
        prevBox?.x === x &&
        ['section', 'sub', 'question', 'text'].includes(prev?.type)
      const prompt = [
        join ? prev.text : '',
        b.text,
        ...(b.choices || []),
        ...(b.rows || []).map((row) => row.join('  ')),
      ]
        .filter(Boolean)
        .join('\n')
      if (join && prev.type === 'question') tasks.pop()
      const t = join ? prevBox.y : start
      tasks.push({ x, y: t, w, h: y - t, prompt })
    }
    if (!b.rows) {
      let extraSpace = b.space || 0
      if (
        !extraSpace &&
        b.type === 'question' &&
        !b.choices?.length &&
        !b.table?.length &&
        pairedFigureIdx < 0 &&
        !['grid', 'table', 'figure', 'match'].includes(blocks[index + 1]?.type || '') &&
        /[？?]|画一画|算一算|多少/.test(b.text || '')
      ) {
        extraSpace = 3.2
      }
      y += extraSpace * em * 1.42
    }
    if (b.column) columns![b.column - 1] = y
  }
  return {
    tasks,
    boxes,
    height: columns ? Math.max(...columns) : y,
    footer,
    paint: () => draw.forEach((fn) => fn()),
  }
}

export function typesetPage(canvas: HTMLCanvasElement, paper: Paper, aspect: number, maxEdge = 4096) {
  const width = Math.round(maxEdge / Math.max(1, aspect)),
    height = Math.round(width * aspect)
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.scale(width / 1000, width / 1000)
  ctx.textBaseline = 'middle'
  ctx.strokeStyle = ctx.fillStyle = '#111'
  const logical = 1000 * aspect,
    usable = logical * 0.915
  const anchored=paper.blocks.filter(b=>b.position)
  let size = (anchored.length&&paper.blocks.length<10?31:21.2) * Math.min(1, Math.sqrt(aspect))
  let flow = compose(ctx, paper.blocks, size,logical)
  for (let attempt = 0; flow.height > usable && attempt < 10; attempt++) {
    size *= Math.max(0.64, Math.min(0.975, usable / flow.height))
    flow = compose(ctx, paper.blocks, size,logical)
  }
  const fit = Math.min(1, usable / Math.max(1, flow.height))
  const offset = Math.min(logical * 0.048, (logical - fit * flow.height) / 2)
  ctx.save()
  ctx.translate(500 * (1 - fit), offset)
  ctx.scale(fit, fit)
  flow.paint()
  ctx.restore()
  if (flow.footer) {
    ctx.save()
    ctx.fillStyle = '#444'
    ctx.font = font(Math.max(14, size * fit * 0.85), 'body')
    ctx.textAlign = 'right'
    ctx.fillText(flow.footer, 1000 - 60, logical * 0.962)
    ctx.restore()
  }
  const map = <T extends Rect>(a: T) => ({
    ...a,
    x: (500 * (1 - fit) + a.x * fit) / 1000,
    y: (a.y * fit + offset) / logical,
    w: (a.w * fit) / 1000,
    h: (a.h * fit) / logical,
  })
  return { tasks: flow.tasks.map(map), boxes: flow.boxes.map(map), small: size * fit < 12 }
}
