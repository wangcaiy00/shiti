import { drawFigure } from './figures.ts'
import type { QuestionFigure } from './diagramVariants'
import { drawingNames } from './paperTypes.ts'
import {expressionSlot} from './responseSlots.mjs'
import type { Item, Options, Question } from './model'

export interface Choice {
  label: string
  body: string
}
export interface PaperQuestion {
  sourceNumber?: string
  stem: string
  choices: Choice[]
  table?: string[][]
  sums?: string[]
  after: string
}

// Keep source strings intact. Only the typeset copy loses a printed prefix.
// A point followed by a digit normally starts a decimal, not a serial number.
const numberPrefix =
  /^(?:第\s*([0-9０-９]{1,3})\s*题\s*[：:、.．]?|[（(]([0-9０-９]{1,3})[)）]|([0-9０-９]{1,3})\s*(?:[、)）]|[.．](?![0-9０-９])|[.．](?=[0-9０-９]+[.．][0-9０-９])))\s*/u
export function splitNumber(raw: string) {
  const s = raw.trim()
  const m = s.match(numberPrefix)
  if (
    !m ||
    !s.slice(m[0].length).trim() ||
    (m[2] && /^[+\-×÷=]/.test(s.slice(m[0].length))) ||
    (m[2] && /[（(]\s*[2-9２-９]\s*[)）]/.test(s.slice(m[0].length)))
  )
    return { body: s }
  return { body: s.slice(m[0].length), number: (m[1] || m[2] || m[3]).normalize('NFKC') }
}

function choicesOf(body: string) {
  const hits = [
    ...body.matchAll(/(?<![a-zA-Z])(?:[（(]([A-HＡ-Ｈ])[）)]|([A-HＡ-Ｈ])\s*[.．、)）：:])/gu),
  ]
  const at = hits.findIndex(
    (m, i) =>
      i + 1 < hits.length &&
      (m[1] || m[2]).normalize('NFKC') === 'A' &&
      (hits[i + 1][1] || hits[i + 1][2]).normalize('NFKC') === 'B',
  )
  if (at < 0 || !body.slice(0, hits[at].index).trim()) return
  const parts = hits.slice(at)
  if (parts.some((m, i) => (m[1] || m[2]).normalize('NFKC') !== String.fromCharCode(65 + i))) return
  let after = ''
  const choices = parts.map((m, i) => {
    let value = body.slice(m.index! + m[0].length, parts[i + 1]?.index).trim()
    if (i === parts.length - 1) {
      const end = value.search(/\n\s*(?:请|说明|选择后|写出|[（(]\d[）)]|[解析提示]{2}[：:])/)
      if (end > 0) {
        after = value.slice(end).trim()
        value = value.slice(0, end).trim()
      }
    }
    return { label: String.fromCharCode(65 + i), body: value }
  })
  if (choices.some((o) => !o.body)) return
  return { stem: body.slice(0, parts[0].index).trim(), choices, after }
}

// Restore tabular data when the recognizer returned delimited rows with
// the same arity. Ambiguous text remains verbatim.
function tableOf(s: string) {
  const match = s.match(
    /(?:^|[。\n？?])\s*([^：:；;。\n]{1,10}[：:][^；;。\n]+(?:[；;\n]\s*[^：:；;。\n]{1,10}[：:][^；;。\n]+)+)[。]?\s*$/,
  )
  if (!match) return
  const rows = match[1].split(/[；;\n]/).map((row) =>
    row
      .trim()
      .split(/[：:、，,]/)
      .map((t) => t.trim()),
  )
  if (
    rows[0].length < 3 ||
    rows[0].length > 9 ||
    rows.some((row) => row.length !== rows[0].length || row.some((t) => !t || t.length > 12))
  )
    return
  return { stem: s.slice(0, s.lastIndexOf(match[1])).trim(), table: rows }
}

function sumsOf(s: string) {
  const parts = [...s.matchAll(/(?:\d+(?:\.\d+)?\s*[-−－+＋×÷*/]\s*)+\d+(?:\.\d+)?\s*[=＝]\s*[_＿]*/gu)]
  if (
    parts.length < 2 ||
    parts.some((m, i) => s.slice(m.index! + m[0].length, parts[i + 1]?.index).trim())
  )
    return
  return { stem: s.slice(0, parts[0].index).trim(), sums: parts.map((m) => m[0].trim()) }
}

export type QuestionKind = 'fill' | 'judge' | 'choice' | 'calc' | 'solve' | 'other'

export const SECTION_ORDER: QuestionKind[] = ['fill', 'judge', 'choice', 'calc', 'solve', 'other']
const CN_NUMS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
export const chineseOrdinal = (index: number) => CN_NUMS[index] || String(index + 1)

export function sectionMeta(kind: QuestionKind, subject = ''): { title: string; guide: string } {
  switch (kind) {
    case 'fill':
      return { title: '填空题', guide: '把正确答案填在括号或横线上' }
    case 'judge':
      return { title: '判断题', guide: '对的在括号里打“√”，错的打“×”' }
    case 'choice':
      return { title: '选择题', guide: '把正确答案的序号填在括号里' }
    case 'calc':
      return { title: '计算题', guide: '直接写出得数或写出计算过程' }
    case 'solve':
      return subject === '语文' || subject === '英语'
        ? { title: '阅读与解答题', guide: '按题目要求认真作答' }
        : { title: '解决问题', guide: '写出必要的解答过程' }
    default:
      return { title: '综合练习题', guide: '按题目要求作答' }
  }
}

/**
 * Canonical deduplication key for a question prompt so minor whitespace,
 * full-width/half-width punctuation, or leading serial numbers never cause duplicates.
 */
export function questionKey(raw?: string): string {
  const s = (raw || '').trim()
  if (!s) return ''
  const { body } = splitNumber(s.replace(/\r\n?/g, '\n'))
  return body
    .normalize('NFKC')
    .replace(/[（(]\s*[)）]/g, '()')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[。．.,，、；;：:!！?？]+$/g, '')
    .toLowerCase()
}

export function dedupeByQuestion<T>(
  list: T[],
  getSubject: (item: T) => string,
  getPrompt: (item: T) => string,
): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const item of list) {
    const k = questionKey(getPrompt(item))
    if (!k) {
      out.push(item)
      continue
    }
    const full = (getSubject(item) || '') + '|' + k
    if (seen.has(full)) continue
    seen.add(full)
    out.push(item)
  }
  return out
}

const boolValue = (s?: string) => {
  const t = (s || '').normalize('NFKC').trim().toLowerCase()
  return /^[√✓✔对正确t×✕✖x错错误f]$/.test(t) || /^(?:对|错|正确|错误|true|false)$/.test(t)
}

export function classifyQuestion(q: Pick<Question, 'text' | 'answer' | 'ai' | 'figure'>, subject = ''): QuestionKind {
  const raw = (q.text || '').trim()
  if (!raw) return 'other'
  const parsed = parseQuestion(raw)
  const stem = parsed.stem.trim()
  const ans = (q.ai?.solution || q.answer || '').trim()
  const firstAns = ans.split(/[\s\n]+/)[0] || ''
  const topic = (q.ai?.topic || '').trim()

  // 1. Multiple choice
  if (parsed.choices.length >= 2) return 'choice'
  if (/^[（(]?[A-H][)）]?$/i.test(firstAns) && /[（(][\s　]*[)）]/.test(stem)) return 'choice'

  // 2. True / False (判断题)
  if (
    boolValue(q.ai?.solution) ||
    boolValue(firstAns) ||
    (boolValue(q.ai?.student) && !/[?？]/.test(stem)) ||
    /判断|对错/.test(topic)
  ) {
    return 'judge'
  }

  if(expressionSlot(stem)?.conversion)return 'fill'
  // 3. Calculation (计算题)
  if (
    parsed.sums?.length ||
    /^(?:直接写出得数|口算|竖式计算|用竖式计算|脱式计算|简便计算|列式计算|解方程|计算)/.test(stem) ||
    (/^[\d０-９\s.+＋−\-－×*÷/=＝()（）_＿?？]+$/.test(stem) && /[+＋−\-－×*÷/=＝]/.test(stem))
  ) {
    return 'calc'
  }

  // 4. Fill in the blank (填空题)
  // A bracket sitting AFTER a sentence-ending period (e.g. "相邻的两个长度单位之间的进率是10。（  ）")
  // is a Judge answer slot; a bracket INSIDE the sentence (e.g. "4.025 读作（  ）。") is a Fill blank!
  const withoutPostPeriodBracket = stem.replace(/[。.]\s*[（(][\s　]*[)）]\s*$/, '。').trim()
  const hasBlank =
    /[（(][\s　]*[)）]/.test(withoutPostPeriodBracket) || /_{2,}|＿{2,}/.test(withoutPostPeriodBracket)
  if (hasBlank || /^(?:填一填|在括号里填|看拼音写词语|默写|补充)/.test(stem)) {
    return 'fill'
  }

  // A generated diagram with no answer blank is an operation/solution task, not a true/false statement.
  if (q.figure || /^在.*(?:画|标出|连线)/.test(stem) || /^将图中/.test(stem)) return 'solve'
  // 5. Declarative statement without question mark or blanks -> Judge (判断题)
  const hasQuestionMark = /[?？]/.test(stem)
  const isPromptImperative =
    /^(?:请|画|连|求|写出|算出|列式|比较|把下面|将下面|用|根据|看图|回答|简述|说明|作文|写一段)/.test(stem) ||
    /(?:多少|几[个只条本元米分秒时天人页辆棵块支张件名]|为什么|怎样|如何|吗|呢|求.*)[。.?？]?$/.test(
      withoutPostPeriodBracket,
    )
  if (
    !hasQuestionMark &&
    !isPromptImperative &&
    withoutPostPeriodBracket.length >= 4 &&
    withoutPostPeriodBracket.length <= 80 &&
    /[。]$/.test(withoutPostPeriodBracket)
  ) {
    return 'judge'
  }

  // 6. Word problem / open-ended
  if (hasQuestionMark || isPromptImperative || q.ai?.diagram || subject === '数学') return 'solve'
  return 'other'
}

export interface PaperSection {
  kind: QuestionKind
  ordinal: string
  title: string
  guide: string
  items: Array<{ item: Item; sourceIndex: number; label: string; kind: QuestionKind }>
}

export function shouldUseSections(items: Item[], opt: Options): boolean {
  if (opt.sections === false) return false
  if (opt.keepNumbers && sourceNumbersAvailable(items, opt)) return false
  // Only group into titled sections when at least one item is printable text or classified.
  return items.some((it) => printableText(it, opt) || classifyQuestion(it.q, it.exam.subject) !== 'other')
}

export function buildPaperSections(items: Item[], opt: Options): PaperSection[] {
  const subject = items[0]?.exam.subject || ''
  const useSections = shouldUseSections(items, opt)
  if (!useSections) {
    const labels = questionNumbers(items, opt)
    return [
      {
        kind: 'other',
        ordinal: '',
        title: '',
        guide: '',
        items: items.map((item, i) => ({
          item,
          sourceIndex: i,
          label: labels[i],
          kind: classifyQuestion(item.q, item.exam.subject),
        })),
      },
    ]
  }
  const buckets = new Map<QuestionKind, Array<{ item: Item; sourceIndex: number; kind: QuestionKind }>>()
  items.forEach((item, sourceIndex) => {
    const kind = classifyQuestion(item.q, item.exam.subject)
    if (!buckets.has(kind)) buckets.set(kind, [])
    buckets.get(kind)!.push({ item, sourceIndex, kind })
  })
  const orderedKinds = SECTION_ORDER.filter((k) => buckets.has(k))
  return orderedKinds.map((kind, sIdx) => {
    const meta = sectionMeta(kind, subject)
    const entries = buckets.get(kind)!
    return {
      kind,
      ordinal: chineseOrdinal(sIdx),
      title: meta.title,
      guide: meta.guide,
      items: entries.map((entry, qIdx) => ({
        ...entry,
        label: String(qIdx + 1),
      })),
    }
  })
}

export function sortItemsBySection<T>(
  list: T[],
  classify: (item: T) => QuestionKind,
): T[] {
  return [...list]
    .map((item, idx) => ({ item, idx, rank: SECTION_ORDER.indexOf(classify(item)) }))
    .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
    .map((x) => x.item)
}

export function parseQuestion(raw: string): PaperQuestion {
  const { body, number } = splitNumber(raw.replace(/\r\n?/g, '\n'))
  const parsed = choicesOf(body) ?? { stem: body, choices: [], after: '' }
  const extra = tableOf(parsed.stem) ?? (!parsed.choices.length ? sumsOf(parsed.stem) : undefined)
  let stem = (extra?.stem ?? parsed.stem).replace(/[（(][\s　]*[)）]/g, '（　　）')
  if (parsed.choices.length) {
    stem = stem.replace(/[（(]\s*[A-HＡ-Ｈ]\s*[)）](?=[^A-Za-z]|$)/g, '（　　）')
  }
  const slot=expressionSlot(stem)
  if(!parsed.choices.length && slot?.conversion && !slot.value)stem=slot.empty
  return { ...parsed, ...extra, stem, sourceNumber: number }
}
export function originalNumber(q: Question) {
  const source = q.sourceNumber || q.ai?.sourceNumber || splitNumber(q.text || '').number
  return source && /^(?:\d{1,3}|[一二三四五六七八九十百]{1,4})(?:-(?:\d{1,3}|[一二三四五六七八九十百]{1,4}))?$/.test(source)
    ? source : undefined
}
export function printableText({ exam, q }: Item, opt: Options) {
  if (!q.text?.trim() || q.masks.length) return false
  if (exam.kind === 'variant' || q.textOnly) return true
  const page = exam.pages[q.page]
  // Legacy history used a 1420-pixel synthetic page with 58px lines.
  if (
    exam.kind === 'history' &&
    q.textOnly === undefined &&
    page.width === 1420 &&
    (page.height - 44) % 58 === 0
  )
    return true
  return opt.typeset !== false && !!q.ai && !q.ai.diagram
}
export function sourceNumbersAvailable(items: Item[], opt: Options) {
  const numbers = items.map(({ q }) => originalNumber(q))
  return (
    items.length > 0 &&
    items.every((item) => printableText(item, opt)) &&
    numbers.every(Boolean) &&
    new Set(numbers).size === numbers.length
  )
}
export function questionNumbers(items: Item[], opt: Options) {
  const keep = opt.keepNumbers && sourceNumbersAvailable(items, opt)
  return items.map((item, i) =>
    keep || !printableText(item, opt) ? originalNumber(item.q) || String(i + 1) : String(i + 1),
  )
}

export function suggestedTitle(name: string, subject = '') {
  const clean = name.trim()
  const machine =
    /^(?:(?:微信图片|微信截图|图片|截图|扫描件|文档扫描|image|img|dsc|pxl|photo|wx_camera|mmexport|screenshot|scan|camera|wechat(?:img)?|codex-clipboard)[\s_()-]*[\da-f]{3,}|\d{8,}|[0-9a-f]{8}-[0-9a-f]{4}-)/i
  if (!clean || machine.test(clean) || clean === '未命名试卷')
    return (subject === '其他' ? '' : subject) + '错题练习卷'
  return clean.slice(0, 28) + ' · 错题练习'
}
export function displayTitle(name: string, subject: string, title: string) {
  // Upgrade only the old auto-filled title. Keep explicit user edits.
  return title === name.slice(0, 28) + ' · 错题练习' ? suggestedTitle(name, subject) : title
}

const family = '"Times New Roman","SimSun","Songti SC","Noto Serif CJK SC","Microsoft YaHei",serif'
const font = (size: number, weight = 'normal') => weight + ' ' + size + 'px ' + family
const closing = /^[，。、；：！？）》】”’…,.!?;:)]/
const opening = /[（《【“‘(]$/
export function wrap(text: string, max: number, measure: (s: string) => number) {
  const result: string[] = []
  for (const block of text.split('\n')) {
    if (!block.trim()) continue
    // Keep decimals, units, English words and the answer slot together.
    const tokens =
      block
        .trim()
        .match(
          /（[　 ]{1,6}）|[0-9０-９]+(?:[.．][0-9０-９]+)*(?:\s?(?:cm|mm|km|kg|mL|ml|m|g|%|％)(?:²|³)?)?|[A-Za-z]+(?:['’-][A-Za-z]+)*|./gu,
        ) || []
    let line = '',
      previous = ''
    function take(token: string) {
      if (!line && !token.trim()) return
      if (line && measure(line + token) > max) {
        let carry = ''
        if ((closing.test(token) || opening.test(line)) && previous) {
          const trimmed = line.trimEnd()
          if (
            trimmed.endsWith(previous) &&
            trimmed.length > previous.length &&
            measure(previous + token) <= max
          ) {
            carry = previous
            line = trimmed.slice(0, -previous.length)
          }
        }
        result.push(line.trimEnd())
        line = carry
      }
      if (line || token.trim()) line += token
      if (token.trim()) previous = token
    }
    for (const token of tokens) {
      if (measure(token) > max) {
        for (const ch of token) take(ch)
      } else take(token)
    }
    if (line.trim()) result.push(line.trimEnd())
  }
  return result
}

// Lay out at print resolution. Reuse the same renderer for the worksheet,
// generated history pages, and previews. Nothing is erased from the original.
export function typesetQuestion(
  raw: string,
  width: number,
  label?: string,
  kind?: QuestionKind,
  figure?: QuestionFigure,
) {
  const q = parseQuestion(raw)
  const isJudge = kind === 'judge' && !q.choices.length
  const c = document.createElement('canvas')
  c.width = Math.round(width)
  const ctx = c.getContext('2d', { alpha: false })!
  const size = 44,
    lineHeight = 72
  const left = label ? Math.max(71, label.length * 25 + 23) : 14
  const rightMargin = 12
  const bodyWidth = c.width - left - rightMargin
  const commands: (() => void)[] = []
  const measure = (s: string) => ctx.measureText(s).width
  function print(s: string, x: number, y: number, f = font(size)) {
    commands.push(() => {
      ctx.font = f
      ctx.fillText(s, x, y)
    })
  }
  const lines = (s: string, w: number, f = font(size)) => {
    ctx.font = f
    return wrap(s, w, measure)
  }
  let top = 8
  if (label) print(label + '.', 2, top + 49, font(size + 1, 'bold'))
  // For True/False (判断题), strip any duplicate trailing empty bracket and
  // render a clean right-aligned （　　） flush with the right edge of the sheet.
  let stemText = q.stem
  let judgeBracketWidth = 0
  const judgeSlot = '（　　）'
  if (isJudge) {
    stemText = stemText.replace(/\s*[（(][\s　]*[)）]\s*([。.]?)$/, '$1').trim()
    ctx.font = font(size)
    judgeBracketWidth = measure(judgeSlot) + 34
  }
  const stemWidth = Math.max(240, bodyWidth - judgeBracketWidth)
  const paragraphs = lines(stemText, stemWidth)
  for (const row of paragraphs) {
    print(row, left, top + 49)
    top += lineHeight
  }
  if (isJudge && paragraphs.length) {
    ctx.font = font(size)
    const slotW = measure(judgeSlot)
    const slotY = top - lineHeight + 49
    print(judgeSlot, c.width - rightMargin - slotW, slotY)
  }
  if (q.table) {
    const table = q.table,
      cellW = Math.floor((bodyWidth - 32) / table[0].length)
    const tableFont = font(40)
    top += 10
    for (const row of table) {
      const cells = row.map((t) => lines(t, cellW - 25, tableFont))
      const height = Math.max(...cells.map((cell) => cell.length)) * 55 + 31
      const at = top
      cells.forEach((cell, j) => {
        const x = left + 12 + j * cellW
        commands.push(() => {
          ctx.lineWidth = 2
          ctx.strokeStyle = '#222'
          ctx.strokeRect(x, at, cellW, height)
        })
        cell.forEach((t, k) =>
          print(
            t,
            x + (cellW - measure(t)) / 2,
            at + (height - cell.length * 55) / 2 + 41 + k * 55,
            tableFont,
          ),
        )
      })
      top += height
    }
    top += 16
  }
  if (q.choices.length || q.sums) {
    const choices = q.choices.length > 0
    const parts = choices ? q.choices.map((o) => o.body) : q.sums!
    const indent = choices ? 49 : 0
    const gap = choices ? 44 : 88
    const optionFont = font(43)
    ctx.font = optionFont
    const longest =
      Math.max(...parts.map((t) => Math.max(...t.split('\n').map((s) => measure(s))))) + indent
    const maxCols = choices && parts.length === 3 ? 3 : Math.min(4, parts.length)
    const cols =
      [maxCols, 2, 1].find(
        (n) =>
          n <= maxCols &&
          n * longest + (n - 1) * gap <= bodyWidth &&
          (parts.length % n === 0 || n === 1),
      ) || 1
    const cellW = Math.floor((bodyWidth + gap) / cols)
    if (top > 8) top += 10
    for (let i = 0; i < parts.length; i += cols) {
      let rows = 1
      parts.slice(i, i + cols).forEach((value, col) => {
        const x = left + cellW * col
        const wrapped = lines(value, cellW - gap - indent, optionFont)
        if (choices) print(q.choices[i + col].label + '.', x, top + 48, optionFont)
        wrapped.forEach((s, j) => print(s, x + indent, top + 48 + 64 * j, optionFont))
        rows = Math.max(rows, wrapped.length)
      })
      top += rows * 64 + 8
    }
  }
  for (const row of lines(q.after, bodyWidth)) {
    print(row, left, top + 49)
    top += lineHeight
  }
  if (figure) {
    if(!Number.isFinite(figure.height)||figure.height<50||figure.height>1600||!Array.isArray(figure.items)||!figure.items.length||figure.items.length>180||figure.items.some(item=>!item||!Object.hasOwn(drawingNames,item.icon)||!Array.isArray(item.box)||item.box.length!==4||item.box.some(v=>!Number.isFinite(v)||v<0||v>1000.01)||item.box[0]>=item.box[2]||item.box[1]>=item.box[3]||(item.text!==undefined&&(typeof item.text!=='string'||item.text.length>120))||(item.paths!==undefined&&(!Array.isArray(item.paths)||item.paths.length>100||item.paths.some(p=>!Array.isArray(p)||p.length<4||p.length>400||p.length%2||p.some(v=>!Number.isFinite(v)||v<0||v>1000.01)))))) throw new Error('题图组件数据无效，请重新生成。')
    const diagramTop = top + 14
    const diagramWidth = Math.min(bodyWidth - 24, 1250)
    const diagramHeight = diagramWidth * figure.height / 1000
    commands.push(() => drawFigure(ctx, figure.items, left + (bodyWidth - diagramWidth) / 2, diagramTop, diagramWidth, diagramHeight, 44, true))
    top += diagramHeight + 35
  }
  c.height = Math.max(80, top + 9)
  if (c.height > 16000) throw new Error('单题过长，请拆分题目后组卷。')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.fillStyle = '#101010'
  ctx.textBaseline = 'alphabetic'
  commands.forEach((draw) => draw())
  return c
}
