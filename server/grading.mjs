import { compositeCrop } from './crop.mjs'
import { locatePageEdges, organize, toRect, validBox, withMaterial } from './structure.mjs'
import { moneyConversion, normalizePromptSlot, splitResponse } from '../src/responseSlots.mjs'
import {
  structured,
  instructions,
  recheckInstructions,
  homeworkInstructions,
  homeworkRecheckInstructions,
} from './vision.mjs'
import { requireThat as check } from './deepseek.mjs'
import {
  unrotateBox,
  preparePageForScan,
  recognizePageSpans,
  alignQuestionBoxes,
  inspectBoxRedInk,
  cleanCompare,
} from './ocr-locate.mjs'

const valid = (condition) => check(condition, 502, '模型结果不完整或坐标无效，请重试。')
function field(v, max, required = false) {
  valid(typeof v === 'string' && v.length <= max && (!required || v.trim()))
  return v.trim()
}
const UNIT_RE =
  '(?:千米|厘米|分米|毫米|公里|千克|毫升|个月|元钱|分钟|小时|平方米|平方厘米|平方分米|米|元|角|分|克|吨|升|时|秒|天|年|个|颗|页|本|只|棵|人|次|块|名|道|辆|箱|袋|瓶|支|条|段|km|cm|mm|dm|m|kg|g)'

// Exact rational arithmetic (BigInt numerator/denominator) to evaluate multi-step
// elementary expressions like "7×7+58", "72÷(12-6)", "21.3元-13.9元=" without
// IEEE-754 floating-point drift (e.g. 21.3 - 13.9 === 7.4 exactly).
const gcdBig = (a, b) => {
  a = a < 0n ? -a : a
  b = b < 0n ? -b : b
  while (b) {
    const t = a % b
    a = b
    b = t
  }
  return a || 1n
}
function ratFromDecimal(s) {
  const m = s.match(/^(\d+)(?:\.(\d+))?$/)
  if (!m) return null
  const frac = m[2] || ''
  if (frac.length > 4) return null
  const den = 10n ** BigInt(frac.length)
  const num = BigInt(m[1] + frac)
  const g = gcdBig(num, den)
  return { n: num / g, d: den / g }
}
function ratToString(r) {
  if (!r || r.d <= 0n) return null
  // Only allow exact terminating decimals (denominator factors are only 2 and 5, up to 4 decimal places).
  let d = r.d,
    twos = 0,
    fives = 0
  while (d % 2n === 0n) {
    d /= 2n
    twos++
  }
  while (d % 5n === 0n) {
    d /= 5n
    fives++
  }
  if (d !== 1n) return null
  const scale = Math.max(twos, fives)
  if (scale > 4) return null
  const mul = 10n ** BigInt(scale)
  const scaled = (r.n * mul) / r.d
  const neg = scaled < 0n
  const abs = neg ? -scaled : scaled
  if (scale === 0) return (neg ? '-' : '') + abs.toString()
  const raw = abs.toString().padStart(scale + 1, '0')
  const intPart = raw.slice(0, -scale)
  const fracPart = raw.slice(-scale).replace(/0+$/, '')
  return (neg ? '-' : '') + (fracPart ? intPart + '.' + fracPart : intPart)
}
function ratOp(a, op, b) {
  if (!a || !b) return null
  let n, d
  if (op === '+') {
    n = a.n * b.d + b.n * a.d
    d = a.d * b.d
  } else if (op === '-') {
    n = a.n * b.d - b.n * a.d
    d = a.d * b.d
  } else if (op === '*') {
    n = a.n * b.n
    d = a.d * b.d
  } else {
    if (b.n === 0n) return null
    n = a.n * b.d
    d = a.d * b.n
  }
  if (d < 0n) {
    n = -n
    d = -d
  }
  const g = gcdBig(n, d)
  return { n: n / g, d: d / g }
}

export function evaluateExpression(prompt) {
  if (typeof prompt !== 'string') return null
  // Reject spaces between adjacent digits (e.g. "1 2+5"), exponents, percentages, fractions without ÷, or equations with answers.
  if (/[\d０-９]\s+[\d０-９]/.test(prompt)) return null
  let raw = prompt
    .normalize('NFKC')
    .replace(/^(?:脱式计算|递等式计算|用递等式计算|列竖式计算|竖式计算|直接写出得数|直接写得数|口算|我会算|算一算|计算下列各题|计算)[。：:.,\s]*\n/, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/[−－]/g, '-')
    .replace(/[＋]/g, '+')
    .replace(/[×*]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/[＝]/g, '=')
    .trim()
  // Strip optional trailing "=( )" / "=___" / "=?" / "="
  raw = raw.replace(/=(?:_+|\(\s*\)|\?|？)?\s*$/, '').trim()
  // Must NOT contain another '=' or '/' used as fraction (only allow '÷' originally or '/' with clear ops)
  if (!raw || raw.includes('=') || /[a-zA-Z%²³]/.test(raw)) return null
  // Reject bare fractions like "3/4" when input originally used "/" without other ops
  if (/^\d+\/\d+$/.test(raw) && !prompt.includes('÷')) return null
  // Reject leading unary negative like "-2+4" to keep elementary arithmetic strict
  if (/^-/.test(raw)) return null

  // Extract optional consistent unit attached to operands (e.g. "21.3元-13.9元")
  const unitRegex = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${UNIT_RE})`, 'g')
  const foundUnits = new Set()
  const expr = raw
    .replace(unitRegex, (_, num, u) => {
      foundUnits.add(u)
      return num
    })
    .replace(/\s+/g, '')
  if (foundUnits.size > 1) return null
  if (/[^\d.+\-*/()]/.test(expr)) return null
  // Must contain at least one arithmetic operator
  if (!/[+\-*/]/.test(expr)) return null

  const tokens = []
  let i = 0
  while (i < expr.length) {
    if (/\d/.test(expr[i])) {
      let j = i
      while (j < expr.length && /[\d.]/.test(expr[j])) j++
      const r = ratFromDecimal(expr.slice(i, j))
      if (!r) return null
      tokens.push({ type: 'num', val: r })
      i = j
    } else if ('+-*/()'.includes(expr[i])) {
      tokens.push({ type: 'op', val: expr[i] })
      i++
    } else {
      return null
    }
  }
  let pos = 0
  const parseExpr = () => {
    let left = parseTerm()
    if (!left) return null
    while (pos < tokens.length && tokens[pos].type === 'op' && '+-'.includes(tokens[pos].val)) {
      const op = tokens[pos++].val
      const right = parseTerm()
      if (!right) return null
      left = ratOp(left, op, right)
      if (!left) return null
    }
    return left
  }
  const parseTerm = () => {
    let left = parseFactor()
    if (!left) return null
    while (pos < tokens.length && tokens[pos].type === 'op' && '*/'.includes(tokens[pos].val)) {
      const op = tokens[pos++].val
      const right = parseFactor()
      if (!right) return null
      left = ratOp(left, op, right)
      if (!left) return null
    }
    return left
  }
  const parseFactor = () => {
    const tok = tokens[pos]
    if (!tok) return null
    if (tok.type === 'num') {
      pos++
      return tok.val
    }
    if (tok.type === 'op' && tok.val === '(') {
      pos++
      const val = parseExpr()
      if (!val || pos >= tokens.length || tokens[pos].val !== ')') return null
      pos++
      return val
    }
    return null
  }
  const res = parseExpr()
  if (!res || pos !== tokens.length) return null
  const value = ratToString(res)
  if (value === null) return null
  const unit = foundUnits.size === 1 ? [...foundUnits][0] : ''
  return { value, unit, display: unit ? value + unit : value }
}

export function extractStudentNumber(student) {
  if (typeof student !== 'string') return null
  const norm = student
    .normalize('NFKC')
    .replace(/[−－]/g, '-')
    .replace(/[＝]/g, '=')
    .trim()
  if (!norm) return null
  // For multi-step脱式计算 like "=47+58\n=105" or "=1000-270=730", inspect the final "=" segment.
  const parts = norm.split('=')
  const tail = parts[parts.length - 1].trim()
  if (!tail || /[+×*÷/]/.test(tail)) return null
  const m = tail.match(new RegExp(`^(-?\\d+(?:\\.\\d+)?)\\s*(?:[（(]?(${UNIT_RE})[)）]?)?\\.?$`))
  if (!m) return null
  return { num: Number(m[1]), raw: m[1], unit: m[2] || '' }
}

export function arithmetic(prompt) {
  if (/[^\d０-９+＋−\-－×*÷/=＝?？()（）_\s]/.test(prompt) || /[\d０-９]\s+[\d０-９]/.test(prompt))
    return
  const m = prompt
    .normalize('NFKC')
    .replace(/\s/g, '')
    .match(/^(-?\d{1,7})([+−\-×*÷/])(-?\d{1,7})(?:=(_+|\(\)|\?)?)?$/)
  if (!m) return
  const a = +m[1],
    b = +m[3]
  const n = m[2] === '+' ? a + b : '−-'.includes(m[2]) ? a - b : '×*'.includes(m[2]) ? a * b : a / b
  if (Number.isSafeInteger(n)) return n
}

const normBool = (s) => {
  const t = (s || '').normalize('NFKC').trim().toLowerCase()
  if (/^[√✓✔对正确t]$/.test(t)) return '√'
  if (/^[×✕✖x错错误f]$/.test(t)) return '×'
  return null
}
const normChoice = (s) => {
  const m = (s || '').normalize('NFKC').trim().match(/^[（(]?\s*([A-H])\s*[)）]?$/i)
  return m ? m[1].toUpperCase() : null
}
const parseNumberWithUnit = (s) => {
  const m = (s || '')
    .normalize('NFKC')
    .replace(/[−－]/g, '-')
    .trim()
    .match(new RegExp(`^(-?\\d+(?:\\.\\d+)?)\\s*(?:[（(]?(${UNIT_RE})[)）]?)?$`))
  return m ? { num: Number(m[1]), unit: m[2] || '' } : null
}
export function answersEquivalent(student, answer) {
  const s = (student || '').trim(),
    a = (answer || '').trim()
  if (!s || !a) return null
  const bs = normBool(s),
    ba = normBool(a)
  if (bs && ba) return bs === ba
  const cs = normChoice(s),
    ca = normChoice(a)
  if (cs && ca) return cs === ca
  const ns = cleanCompare(s),
    na = cleanCompare(a)
  if (!ns || !na) return null
  if (ns === na) return true
  // Compare pure numbers or numbers with optional elementary units (e.g. "7.5" vs "7.4元", "24.3" vs "24.3米").
  const pS = parseNumberWithUnit(s) || extractStudentNumber(s),
    pA = parseNumberWithUnit(a)
  if (pS && pA) {
    if (pS.unit && pA.unit && pS.unit !== pA.unit) return false
    return pS.num === pA.num
  }
  return null
}

function readPage(result) {
  const subject = field(result.subject, 20, true)
  valid(Array.isArray(result.items) && result.items.length <= 60)
  const { items: rows, materials } = organize(result)
  valid(rows.length || materials.length)
  const items = rows.map((i) => {
    valid(validBox(i?.box))
    // A partial answer may have no prompt/solution yet. It is never scored
    // until the matching page supplies the missing context.
    if (i.flow) {
      i.mark ??= 'none'
      i.confidence ??= 0
      i.diagram ??= false
      i.student ??= ''
      i.reason ??= ''
      i.answer ??= ''
      i.explanation ??= ''
    }
    valid(
      ['cross', 'tick', 'none', 'unclear'].includes(i.mark) &&
        Number.isFinite(i.confidence) &&
        i.confidence >= 0 &&
        i.confidence <= 1 &&
        typeof i.diagram === 'boolean',
    )
    return {
      box: i.box,
      sourceNumber: i.sourceNumber,
      parentNumber: i.parentNumber,
      material: i.material,
      flow: i.flow,
      answerBox: validBox(i.answerBox) ? i.answerBox : undefined,
      mark: i.mark,
      confidence: i.confidence,
      diagram: i.diagram,
      prompt: field(i.prompt || (i.flow === 'previous' ? '接上页作答' : ''), 3000, true),
      student: field(i.student, 1800),
      topic: field(i.topic || (i.flow ? '跨页题' : ''), 80, true),
      reason: field(i.reason, 300),
      answer: field(i.answer, 360),
      explanation: field(i.explanation, 500),
      _initialCorrect:
        typeof i.studentCorrect === 'boolean' || i.studentCorrect === null
          ? i.studentCorrect
          : undefined,
    }
  })
  for (const [i, a] of items.entries()) {
    const [l, t, r, b] = a.box
    for (const u of items.slice(i + 1)) {
      const [x, y, z, w] = u.box
      valid(
        Math.max(0, Math.min(r, z) - Math.max(x, l)) * Math.max(0, Math.min(b, w) - Math.max(y, t)) <
          0.65 * Math.min((r - l) * (b - t), (z - x) * (w - y)),
      )
    }
  }
  return { subject, items, materials }
}

function readRecheck(r) {
  valid(
    r &&
      typeof r === 'object' &&
      ['cross', 'tick', 'none', 'unclear'].includes(r.mark) &&
      Number.isFinite(r.confidence) &&
      r.confidence >= 0 &&
      r.confidence <= 1 &&
      (r.studentCorrect === null || typeof r.studentCorrect === 'boolean'),
  )
  return {
    student: field(r.student ?? '', 1800),
    mark: r.mark,
    answer: field(r.answer ?? '', 360),
    explanation: field(r.explanation ?? '', 500),
    studentCorrect: r.studentCorrect,
    reason: field(r.reason ?? '', 300),
    confidence: r.confidence,
  }
}

export async function verify(config, items) {
  const { checks } = await verifyDetailed(config, items)
  return checks
}

async function verifyDetailed(config, items) {
  const hasStudent = items.some((i) => i.student)
  const guide = hasStudent
    ? '独立求解每道题，分别输出两个独立数组 checks 与 matches：1) checks[i] 仅检验「题目条件完整，且候选参考答案 answer 与解析 explanation 本身正确」——绝不能因为学生 student 写错就把 checks[i] 判为 false！（例如学生把 7×7+58 算错成 105，只要候选答案 107 与解析正确，checks[i] 必须为 true，matches[i] 必须为 false）；2) matches[i] 判断学生作答 student 与正确参考答案是否等价（完全等价为 true，明确答错/算错/漏答为 false，未作答或无法判定为 null）。按输入顺序返回 JSON {"checks":[true,false],"matches":[true,false,null]}。'
    : '独立求解，逐一检查题目是否能唯一或合理作答、候选答案与解析是否正确。缺图、歧义、条件不足、推导有误均为 false。按输入顺序返回 JSON {"checks":[true,false]}，每道题对应一个布尔值。'
  return structured(config, guide, items, (r) => {
    valid(
      Array.isArray(r.checks) &&
        r.checks.length === items.length &&
        r.checks.every((b) => typeof b === 'boolean'),
    )
    const matches =
      Array.isArray(r.matches) &&
      r.matches.length === items.length &&
      r.matches.every((m) => m === null || typeof m === 'boolean')
        ? r.matches
        : new Array(items.length).fill(null)
    return { checks: r.checks, matches }
  })
}

async function recheckQuestion(config, prepared, q, mode = 'graded') {
  const [l, t, r, b] = q._levelBox || q.box
  const W = prepared.width,
    H = prepared.height
  const narrow = r - l < 460
  const padL = narrow ? 12 : 24
  const padR = narrow ? 16 : 42
  const left = Math.max(0, Math.floor(((l - padL) * W) / 1000))
  const top = Math.max(0, Math.floor(((t - 8) * H) / 1000))
  const right = Math.min(W, Math.ceil(((r + padR) * W) / 1000))
  const bottom = Math.min(H, Math.ceil(((b + 12) * H) / 1000))
  const cropW = right - left,
    cropH = bottom - top
  if (cropW < 16 || cropH < 12) return null
  // Upscale small handwritten crops (e.g. a single column calculation cell) and
  // normalize contrast + lightly sharpen so faint pencil digits (8 vs 6, 0 vs 6)
  // are crystal clear to the VLM.
  let pipe = prepared.levelSharp.clone().extract({ left, top, width: cropW, height: cropH })
  if (cropW < 640 && cropH < 640) {
    const scale = Math.min(2.4, Math.max(1.5, 720 / Math.max(cropW, cropH)))
    pipe = pipe
      .resize({
        width: Math.round(cropW * scale),
        height: Math.round(cropH * scale),
        kernel: 'lanczos3',
      })
      .normalise({ lower: 2, upper: 98 })
      .sharpen({ sigma: 0.9 })
  }
  const cropBuf = q.material
    ? (
        await compositeCrop(
          [q.material.box, q._levelBox].map((box) => ({
            image: prepared.levelSharp,
            rect: toRect(box),
          })),
        )
      ).crop
    : await pipe.jpeg({ quality: 95 }).toBuffer()
  const cropUrl = 'data:image/jpeg;base64,' + cropBuf.toString('base64')
  // Intentionally do NOT pass red-ink hints or initial mark guesses so the VLM inspects pixels without bias.
  return structured(
    config,
    mode === 'homework' ? homeworkRecheckInstructions : recheckInstructions,
    {
      prompt: q.prompt,
      ...(q.material && { 说明: '上方是共用材料，下方才是本小题。结合材料，只核对下方小题。' }),
    },
    readRecheck,
    cropUrl,
  )
}

async function runPool(list, concurrency, fn) {
  const queue = [...list]
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length) {
      const item = queue.shift()
      await fn(item)
    }
  })
  await Promise.all(workers)
}

export async function grade(config, image, { mode = 'graded' } = {}) {
  const homework = mode === 'homework'
  const prepared = await preparePageForScan(image)
  const [page, spans] = await Promise.all([
    structured(
      config,
      homework ? homeworkInstructions : instructions,
      homework ? '逐题识别并批改整页作业。' : '逐题识别整页。',
      readPage,
      prepared?.rulerUrl || image,
    ),
    recognizePageSpans(prepared),
  ])

  locatePageEdges(page, spans)
  for (const q of page.items)
    q.originalReading = {
      student: q.student,
      answer: q.answer,
      mark: q.mark,
      reason: q.reason,
      confidence: q.confidence,
      studentCorrect: q._initialCorrect,
    }

  const originalBox = (box) =>
    prepared ? unrotateBox(box, prepared.width, prepared.height, prepared.angleDeg) : box
  for (const m of page.materials) m.rect = toRect(originalBox(m.box))
  for (const q of page.items) {
    if (q.answerBox) q.answerRect = toRect(originalBox(q.answerBox))
    if (q.material) q.diagram = true
  }
  if (spans?.length) {
    page.items.forEach((q, i) => {
      const [l, t, r, b] = q.box
      const lines = spans.filter((s) => s.l < r && s.r > l && s.b >= t - 85 && s.t < b)
      const inside = lines.filter((s) => (s.t + s.b) / 2 >= t && (s.t + s.b) / 2 <= b)
      const lineRect = (s) => toRect(originalBox([s.l, s.t, s.r, s.b]))
      const body = cleanCompare(q.prompt)
      const stem = inside.find(
        (s) => body.length >= 3 && cleanCompare(s.text).includes(body.slice(0, 12)),
      )
      if (stem) q.stemRect = lineRect(stem)
      const answer = inside.find(
        (s) => s !== stem && q.student && cleanCompare(s.text) === cleanCompare(q.student),
      )
      if (answer && !q.answerRect) q.answerRect = lineRect(answer)
      if (q.flow === 'previous') {
        const heading = lines.find((s) => s.t < t && /[接承续]上页|继续作答/.test(s.text))
        if (heading)
          q.box = [Math.min(l, heading.l), Math.max(0, heading.t - 5), Math.max(r, heading.r), b]
      }
      // A separated "6. 72 ÷ 9" is sometimes transcribed as "6.72 ÷ 9".
      // Require a numbered sequence AND matching printed line. A genuinely
      // numbered decimal has another prefix in that line and must survive.
      const prefix = q.sourceNumber + '.'
      const prompt = q.prompt.normalize('NFKC').replace(/\s/g, '')
      if (q.diagram || !/^\d+$/.test(q.sourceNumber) || !prompt.startsWith(prefix)) return
      const expression = prompt.slice(prefix.length)
      if (!/^\d/.test(expression) || arithmetic(expression) === undefined) return
      const numbered = [-1, 1].some(
        (d) => Number(page.items[i + d]?.sourceNumber) === Number(q.sourceNumber) + d,
      )
      if (
        numbered &&
        lines.some((s) => s.b > t && s.text.normalize('NFKC').replace(/\s/g, '') === prompt)
      ) {
        q.originalReading.prompt = q.prompt
        q.prompt = expression
      }
    })
  }
  if (prepared && page.items.length) {
    const aligned = alignQuestionBoxes(
      page.items,
      spans,
      prepared.width,
      prepared.height,
      prepared.angleDeg,
    )
    page.items.forEach((q, i) => {
      // Anchor by the child text, never by the shared stem. Diagram OCR can
      // otherwise expand through whitespace into an unrelated sibling.
      const [l, t, r, b] = q.box
      const [x, y, z, w] = aligned[i].levelBox
      const constrained = q.material || q.flow
      q._levelBox = constrained
        ? [
            Math.min(l, x),
            Math.max(t - 12, Math.min(t, y)),
            Math.max(r, z),
            Math.min(b + 16, Math.max(b, w)),
          ]
        : aligned[i].levelBox
      if (q.answerBox) {
        const [u, v, s, d] = q.answerBox
        // A separately detected answer area may extend below the printed line.
        if (
          v <= b + 40 &&
          d >= t &&
          u < r &&
          s > l &&
          !page.items.some(
            (other) =>
              other !== q &&
              other.box[1] >= b &&
              other.box[1] < d &&
              other.box[0] < s &&
              other.box[2] > u,
          )
        ) {
          const [x1, y1, x2, y2] = q._levelBox
          q._levelBox = [Math.min(u, x1), Math.min(v, y1), Math.max(s, x2), Math.max(d, y2)]
        }
      }
      q.box = originalBox(q._levelBox)
      q.grounded = aligned[i].grounded
      q._redInfo = inspectBoxRedInk(q._levelBox, prepared.redComps)
      withMaterial(q, q.material)
    })

    const initialHasMarks = page.items.some((q) => ['cross', 'tick'].includes(q.mark))
    const recheckMode = homework || !initialHasMarks ? 'homework' : mode

    // Pick suspect/candidate questions for unbiased high-res crop recheck (capped for latency).
    // When the page has NO teacher red marks at all (!initialHasMarks), treat recheck
    // just like homework mode so diagram/table/wrong questions are properly verified!
    const candidates = []
    for (const q of page.items) {
      if (q.flow) continue
      const eq = answersEquivalent(q.student, q.answer)
      const answersDiffer =
        eq === false ||
        (q.student && q.answer && eq === null && cleanCompare(q.student) !== cleanCompare(q.answer))
      let priority = 0
      if (homework || !initialHasMarks) {
        const simpleArith =
          (arithmetic(q.prompt) !== undefined || evaluateExpression(q.prompt)) && !q.diagram
        if (q.diagram) priority = 4
        else if (q._initialCorrect === false || answersDiffer || q.reason) priority = 4
        else if (q._initialCorrect === null || q.confidence < 0.9) priority = 3
        else if (!simpleArith && q.student && eq === null) priority = 2
      } else {
        const tripleConfirmedCross =
          q.mark === 'cross' && q.confidence >= 0.9 && q._redInfo.hasLocalRedMark && eq === false
        if (q.mark === 'cross' && !tripleConfirmedCross) priority = 4
        else if (q._redInfo.hasLocalRedMark && q.mark !== 'tick' && !tripleConfirmedCross) priority = 3
        else if (q.mark === 'unclear') priority = 3
        else if (q.mark === 'none' && (q.reason || answersDiffer)) priority = 2
        else if (q.mark === 'none' && q.diagram) priority = 1
      }
      if (priority > 0) candidates.push({ q, priority })
    }
    candidates.sort((a, b) => b.priority - a.priority)
    await runPool(candidates.slice(0, homework || !initialHasMarks ? 12 : 8), 4, async ({ q }) => {
      try {
        const audit = await recheckQuestion(config, prepared, q, recheckMode)
        if (!audit) return
        const eq = answersEquivalent(audit.student, audit.answer || q.answer)
        let mark = audit.mark
        if (
          mark === 'cross' &&
          !q._redInfo.hasLocalRedMark &&
          (audit.studentCorrect === true || eq === true)
        ) {
          mark = q._redInfo.coveredBySectionStroke ? 'tick' : 'none'
        } else if (
          q.diagram &&
          mark === 'cross' &&
          q._redInfo.coveredBySectionStroke &&
          !q._redInfo.hasLocalRedMark
        ) {
          mark = 'tick'
        }
        q.mark = mark
        if (audit.student || q.mark !== 'cross') q.student = audit.student
        if (audit.answer) q.answer = audit.answer
        if (audit.explanation) q.explanation = audit.explanation
        q.reason =
          (mark === 'tick' || (homework && audit.studentCorrect === true)) &&
          audit.studentCorrect === true
            ? ''
            : audit.reason
        q.confidence = audit.confidence
        q._recheckedCorrect = audit.studentCorrect
      } catch {
        /* Keep initial page reading if single-crop recheck fails. */
      }
    })
  }

  for (const q of page.items) {
    if (!prepared) withMaterial(q, q.material)
    delete q.material
    delete q.answerBox
  }
  return decidePage(config, page, mode)
}

async function decidePage(config, page, mode) {
  const homework = mode === 'homework'
  const pending = []
  for (const q of page.items) {
    if (q.flow) continue
    const split = !q.diagram && !/判断|对错/.test(q.topic) && (!/[=＝]/.test(q.student)||['tick','cross'].includes(q.mark)) && splitResponse(q.prompt,q.student)
    if(split){
      q.originalReading.prompt=q.prompt
      q.prompt=split.prompt
      q.student=split.student
    }
    const formattedPrompt = !q.diagram && !/判断|对错/.test(q.topic) ? normalizePromptSlot(q.prompt) : q.prompt
    if (formattedPrompt !== q.prompt) {
      if (!q.originalReading.prompt) q.originalReading.prompt = q.prompt
      q.prompt = formattedPrompt
    }
    const intAnswer = arithmetic(q.prompt)
    const exprAnswer = intAnswer === undefined ? (moneyConversion(q.prompt)||evaluateExpression(q.prompt)) : null
    q.verified = false
    q._arithmetic = !q.diagram && (intAnswer!==undefined || !!exprAnswer)
    if (intAnswer !== undefined && !q.diagram) {
      q.verified = true
      q.solution = String(intAnswer)
      q.detail =
        q.answer === q.solution && q.explanation
          ? q.explanation
          : q.prompt.replace(/=.*/, '') + ' = ' + intAnswer
      const parsedStudent = extractStudentNumber(q.student)
      if (parsedStudent && !parsedStudent.unit) q.matches = parsedStudent.num === intAnswer
    } else if (exprAnswer && !q.diagram) {
      q.verified = true
      q.solution = exprAnswer.display
      q.detail =
        q.explanation && answersEquivalent(q.answer, exprAnswer.display) === true
          ? q.explanation
          : q.prompt.replace(/=.*/, '').trim() + ' = ' + exprAnswer.display
      const parsedStudent = extractStudentNumber(q.student)
      if (parsedStudent) {
        if (parsedStudent.unit && exprAnswer.unit && parsedStudent.unit !== exprAnswer.unit) {
          q.matches = false
        } else {
          q.matches = parsedStudent.num === Number(exprAnswer.value)
        }
      }
    } else if (q.answer && q.explanation && !q.diagram) pending.push(q)
  }
  if (pending.length) {
    try {
      const { checks, matches } = await verifyDetailed(
        config,
        pending.map(({ prompt, answer, explanation, student }) => ({
          prompt,
          answer,
          explanation,
          ...(student ? { student } : {}),
        })),
      )
      pending.forEach((q, i) => {
        if (checks[i]) {
          q.verified = true
          q.solution = q.answer
          q.detail = q.explanation
          q._verifyMatch = matches[i]
        }
      })
    } catch {
      /* A failed verification cannot validate an answer. */
    }
  }

  const pageHasMarks = page.items.some((q) => ['cross', 'tick'].includes(q.mark))
  for (const q of page.items) {
    q.verdict = 'review'
    q.basis = '信息不足，请核对原卷'
    if (q.flow) {
      q.basis = '疑似跨页题，需结合' + (q.flow === 'next' ? '下' : '上') + '页复核'
      q.verified = false
      q.reason = ''
      delete q._initialCorrect
      delete q._levelBox
      delete q._redInfo
      continue
    }

    let studentMatch = null
    if (q.matches !== undefined) {
      studentMatch = q.matches
    } else if (q.verified && !q.diagram && q.student && q.solution) {
      const detEq = answersEquivalent(q.student, q.solution)
      if (detEq !== null) {
        studentMatch = detEq
      } else if (q._verifyMatch !== null && q._verifyMatch !== undefined) {
        // Require agreement if recheck also judged studentCorrect
        if (q._recheckedCorrect === undefined || q._recheckedCorrect === null || q._recheckedCorrect === q._verifyMatch) {
          studentMatch = q._verifyMatch
        }
      } else if (typeof q._recheckedCorrect === 'boolean') {
        studentMatch = q._recheckedCorrect
      }
    }

    if (homework) {
      // Homework grading mode: actively grade every question (including diagram/table problems!)
      // using arithmetic check, text verification, and high-res visual crop recheck.
      const visualJudge =
        typeof q._recheckedCorrect === 'boolean'
          ? q._recheckedCorrect
          : typeof q._initialCorrect === 'boolean'
            ? q._initialCorrect
            : null
      const visualConf = typeof q._recheckedCorrect === 'boolean' ? 0.84 : 0.9

      if (q.confidence >= 0.86 && ['cross', 'tick'].includes(q.mark)) {
        q.verdict = q.mark === 'cross' ? 'wrong' : 'right'
        q.basis = q.mark === 'cross' ? '批改判错' : '批改判对'
      } else if (q.matches !== undefined && q.confidence >= 0.85) {
        q.verdict = q.matches ? 'right' : 'wrong'
        q.basis = q.matches ? '算术批改正确' : '算术批改判错'
      } else if (!q.student && q.confidence >= 0.84) {
        q.verdict = 'wrong'
        q.basis = '未作答，建议补做'
        if (!q.reason) q.reason = '本题留空未作答'
        if (q.answer && !q.solution) {
          q.solution = q.answer
          q.detail = q.explanation || ''
        }
      } else if (!q.diagram && q.verified && q.student && studentMatch !== null && q.confidence >= 0.82) {
        q.verdict = studentMatch ? 'right' : 'wrong'
        q.basis = studentMatch ? 'AI 批改正确' : 'AI 批改判错'
      } else if (q.diagram && q.student && visualJudge !== null && q.confidence >= visualConf) {
        // Diagram/table problem verified by high-res visual crop recheck!
        const conflict =
          typeof q._recheckedCorrect === 'boolean' &&
          typeof q._initialCorrect === 'boolean' &&
          q._recheckedCorrect !== q._initialCorrect &&
          q.confidence < 0.92
        if (conflict) {
          q.verdict = 'review'
          q.basis = '两轮视觉判法存在分歧，请核对'
        } else {
          q.verdict = visualJudge ? 'right' : 'wrong'
          q.basis = visualJudge ? 'AI 视觉批改正确' : 'AI 视觉批改判错'
          if (q.answer) {
            q.verified = true
            q.solution = q.answer
            q.detail = q.explanation || ''
          }
        }
      } else if (!q.diagram && q.student && visualJudge !== null && q.confidence >= 0.88) {
        q.verdict = visualJudge ? 'right' : 'wrong'
        q.basis = visualJudge ? 'AI 批改正确' : 'AI 批改判错'
        if (q.answer && !q.solution) {
          q.solution = q.answer
          q.detail = q.explanation || ''
        }
      } else {
        q.verdict = 'review'
        q.basis =
          q.confidence < 0.82
            ? '画面模糊或字迹不清，请人工核对'
            : '条件或答案拿不准，请人工核对'
      }
    } else if (q.confidence >= 0.86 && ['cross', 'tick'].includes(q.mark)) {
      q.verdict = q.mark === 'cross' ? 'wrong' : 'right'
      q.basis = q.mark === 'cross' ? '批改判错' : '批改判对'
    } else if (
      q.mark === 'none' &&
      q.matches !== undefined &&
      q.confidence >= (pageHasMarks ? 0.95 : 0.85)
    ) {
      q.verdict = q.matches ? 'right' : 'wrong'
      q.basis = pageHasMarks
        ? '未批改 · 算术核验推断，可能有误'
        : q.matches
          ? '未批改 · 算术核验正确'
          : '未批改 · 算术核验判错'
    } else if (q.mark === 'none' && q.verified && !q.diagram && q.student && studentMatch !== null) {
      if (studentMatch === true && q.confidence >= (pageHasMarks ? 0.9 : 0.86)) {
        q.verdict = 'right'
        q.basis = pageHasMarks ? '未标批改 · 核验作答正确' : '未批改 · 核验作答正确'
      } else if (studentMatch === false) {
        if (!pageHasMarks && q.confidence >= 0.85) {
          q.verdict = 'wrong'
          q.basis = '未批改 · 核验判错，建议核对'
        } else if (pageHasMarks) {
          q.verdict = 'review'
          q.basis = '原卷未标错，但作答似有差异，请核对'
        }
      }
    } else if (
      !pageHasMarks &&
      q.mark === 'none' &&
      q.student &&
      typeof q._recheckedCorrect === 'boolean' &&
      q.confidence >= 0.85
    ) {
      // Unmarked workbook page verified by unbiased high-res crop recheck (covers diagram/table
      // questions and word problems whose first-pass reference answer was imperfect).
      q.verdict = q._recheckedCorrect ? 'right' : 'wrong'
      q.basis = q.diagram
        ? q._recheckedCorrect
          ? '未批改 · 视觉核验正确'
          : '未批改 · 视觉核验判错'
        : q._recheckedCorrect
          ? '未批改 · 复核作答正确'
          : '未批改 · 复核判错，建议核对'
      if (q.answer && !q.solution) {
        q.verified = true
        q.solution = q.answer
        q.detail = q.explanation || ''
      }
    }

    if (q.verdict === 'review' && q.basis === '信息不足，请核对原卷') {
      if (q.mark === 'unclear') q.basis = '批改不清，请核对原卷'
      else if (q.diagram && q.mark === 'none') q.basis = '含图示且未见明确批改，请核对原卷'
      else if (!q.verified && q.mark === 'none') q.basis = '未批改且答案未通过核验，请核对原卷'
      else if (q.confidence < 0.86) q.basis = '识别置信度偏低，请核对原卷'
    }

    // An observed mark is evidence about handwriting, not a proof of the answer.
    // Retain the pre-arbitration result even when the local calculation wins.
    q.initialDecision={verdict:q.verdict,basis:q.basis,mark:q.mark,student:q.student}
    const prior=extractStudentNumber(q.originalReading.student)
    const now=extractStudentNumber(q.student)
    const disagreement=prior && now && prior.num!==now.num
    const conflictingMark=(q.mark==='tick' && studentMatch===false) ||
      (q.mark==='cross' && studentMatch===true)
    const disputed=disagreement || (q.originalReading.mark==='cross' && q.mark==='tick')
    if(q.matches!==undefined && (conflictingMark || disputed || (q.matches===false && q.verdict==='right'))){
      const certain=!disagreement && !q.matches && q.confidence>=.90 && !q.diagram
      q.verdict=certain?'wrong':'review'
      q.basis=certain?'算术复核判错 · 与批改标记冲突':'作答或批改有分歧，待核对'
      q.reason=(disagreement?'两次读出的作答不同。':'模型读出的批改标记与算术核验不一致。')+
        '读到作答 '+q.student+'，精确计算为 '+q.solution+'。'
    } else if(conflictingMark || (disputed && q.verdict==='right') ||
      (q._arithmetic && q.matches===undefined && q.student && ['tick','cross'].includes(q.mark))){

      q.verdict='review'
      q.basis='批改与复核不一致，待核对'
      q.reason='请核对原卷的作答和批改标记。'
    }
    if (q.verdict === 'wrong' && !q.reason) q.reason = '需结合解题步骤核对'
    delete q._arithmetic
    delete q._levelBox
    delete q._redInfo
    delete q._recheckedCorrect
    delete q._initialCorrect
    delete q._verifyMatch
  }
  page.mode = mode
  return page
}

// One joint check per boundary, even when several children refer to the same
// material on the preceding page. Returned answers stay separate.
export async function gradeBoundary(config, plans, mode, crop) {
  const inputs = plans.map(({ main, material, continuation }) => ({
    题号: main.sourceNumber,
    题干: main.prompt,
    续页: continuation?.prompt,
    材料: material?.text,
  }))
  const multiple = plans.length > 1
  const audits = await structured(
    config,
    (mode === 'homework' ? homeworkRecheckInstructions : recheckInstructions) +
      '图片按顺序拼接自相邻两页。先判断是否同一道题或该小问依赖的共用材料。' +
      '在上述 JSON 另加 sameQuestion 布尔值和 prompt（合并完整印刷题干，不含作答、题号和换页提示）。不同题或线索不足返回 {"sameQuestion":false}。' +
      '不要把共用表、说明或页码当作未答。' +
      (multiple
        ? '共用材料在最上方。按输入小问顺序分别独立判断，返回 {"results":[每小问的上述 JSON]}，不得合并或漏掉。'
        : '一致时合并两部分作答，只判这一个小问。'),
    multiple ? inputs : inputs[0],
    (r) => {
      const list = multiple ? r.results : [r]
      valid(Array.isArray(list) && list.length === plans.length)
      return list.map((row, i) =>
        row?.sameQuestion === true
          ? { ...readRecheck(row), prompt: field(row.prompt || plans[i].main.prompt, 5000, true) }
          : null,
      )
    },
    'data:image/jpeg;base64,' + crop.toString('base64'),
  )
  return Promise.all(plans.map((plan, i) => decideBoundary(config, mode, plan, audits[i])))
}

async function decideBoundary(config, mode, { main, material, continuation }, audit) {
  if (!audit || audit.confidence < 0.8) return
  const q = { ...main }
  delete q.flow
  if (material) withMaterial(q, material, -1)
  if (continuation) {
    q.sourceNumber ||= continuation.sourceNumber
    q.parts = [...(q.parts || []), { role: 'continuation', delta: 1, rect: continuation.rect }]
  }
  const context =
    main.parts?.some((p) => p.role === 'material') && main.prompt.includes('\n')
      ? main.prompt.slice(0, main.prompt.lastIndexOf('\n'))
      : ''
  const merged =
    context && !audit.prompt.includes(context) ? context + '\n' + audit.prompt : audit.prompt
  Object.assign(q, audit, {
    prompt: material ? q.prompt : merged.slice(0, 5000),
    diagram: true,
    _recheckedCorrect: audit.studentCorrect,
    originalReading: {
      student: audit.student,
      answer: audit.answer,
      mark: audit.mark,
      reason: audit.reason,
      confidence: audit.confidence,
    },
  })
  await decidePage(config, { items: [q] }, mode)
  if (audit.studentCorrect === null && !['tick', 'cross'].includes(audit.mark)) {
    q.verdict = 'review'
    q.basis = '跨页条件或作答不清，请核对两页'
    q.verified = false
  }
  if (q.verdict !== 'review' && audit.answer) {
    q.verified = true
    q.solution = audit.answer
    q.detail = audit.explanation
  }
  return q
}

export async function checkedVariants(config, questions, generate) {
  const input = questions
  for (let i = 0; i < 2; i++) {
    try {
      const result = await generate(config, { questions: input })
      const norm = (p) => p.normalize('NFKC').replace(/\s/g, '')
      const seen = new Set(input.map((q) => norm(q.prompt)))
      for (const q of result.items) {
        valid(!seen.has(norm(q.prompt)))
        seen.add(norm(q.prompt))
        const n = arithmetic(q.prompt)
        if (n !== undefined) {
          const value = q.answer.trim().match(/^(?:答案[是为：:\s]*)?(-?\d+)(?![\d/]|[.]\d)/)
          valid(value && Number(value[1]) === n)
        }
      }
      valid((await verify(config, result.items)).every(Boolean))
      return result
    } catch (e) {
      if (e.status < 500 || i) throw e
    }
  }
}
