import { readCurrencyPanels } from './currency-vision.mjs'
import { wantsCurrencyFacts, gradeCurrencyPanels } from './currency-grade.mjs'
import { wantsGroupCount, readGroupCounts, readTallyTable, supportsCountAnswer, countAnswer } from './visual-quantity.mjs'
import { separateInk, readStudentInk, readTeacherInk } from './ink-evidence.mjs'
import { rebuildOralGrid } from './oral-grid.mjs'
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
  tightenNumberedTextRows,
  boundDiagramSections,
  perspectiveRegions,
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
    .replace(/^(?:脱式计算|递等式计算|用递等式计算|列竖式计算|竖式计算|直接写出得数|直接写得数|口算|我会算|算一算|计算下列各题|计算)[。：:.,\s]+/, '')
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
  const t = (s || '').normalize('NFKC').trim().toLowerCase().replace(/^\(\s*|\s*\)$/g,'')
  if (/^(?:[√✓✔对t]|正确)$/.test(t)) return '√'
  if (/^(?:[×✕✖x错f]|错误)$/.test(t)) return '×'
  return null
}
// A mathematical proposition can be checked without another model request.
// Only accept a complete, unambiguous relation with compatible units.
export function exactBooleanAnswer(prompt) {
  const m=String(prompt||'').normalize('NFKC').trim().replace(/[。.]$/,'').match(/^(.+?)\s*([=<>≤≥])\s*(.+)$/)
  if(!m)return null
  const sides=[m[1],m[3]].map(s=>{
    const n=parseNumberWithUnit(s)
    return moneyConversion(s+'=（ ）元')||evaluateExpression(s)||(n?{value:n.num,unit:n.unit,display:n.raw||String(n.num)+n.unit}:null)
  })
  if(sides.some(x=>!x)||sides[0].unit!==sides[1].unit)return null
  const a=Number(sides[0].value),b=Number(sides[1].value)
  if(!Number.isFinite(a)||!Number.isFinite(b))return null
  const yes=m[2]==='='?a===b:m[2]==='<'?a<b:m[2]==='>'?a>b:m[2]==='≤'?a<=b:a>=b
  return {answer:yes?'√':'×',explanation:sides[0].display+' '+m[2]+' '+sides[1].display+'，'+(yes?'成立':'不成立')}
}
const strictBoolMark = (s) => {
  const t = (s || '').normalize('NFKC').trim()
  return /^[（(]?\s*(?:[√✓✔×✕✖对错]|正确|错误)\s*[)）]?$/.test(t)
}
const isBooleanItem = (q) =>
  /判断|对错|正误/.test(q.topic || '') ||
  strictBoolMark(q.student) ||
  strictBoolMark(q.answer) ||
  strictBoolMark(q.originalReading?.student) ||
  strictBoolMark(q.originalReading?.answer)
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

export function readPage(result) {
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
      const overlap=Math.max(0,Math.min(r,z)-Math.max(l,x))*Math.max(0,Math.min(b,w)-Math.max(t,y))
      if(overlap>=.65*Math.min((r-l)*(b-t),(z-x)*(w-y))){
        const oral=q=>!q.diagram&&!q.flow&&/^(?:口算[：:\s]*)?\d+(?:\.\d+)?\s*[+＋−\-－×*÷/]\s*\d+(?:\.\d+)?\s*[=＝]\s*$/.test(q.prompt)
        // The first oral calculation may be given the whole column's box.
        // Preserve distinct calculations for the OCR grid repair.
        valid(a.sourceNumber&&a.sourceNumber===u.sourceNumber&&oral(a)&&oral(u)&&cleanCompare(a.prompt)!==cleanCompare(u.prompt))
        a._layoutDisputed=true;u._layoutDisputed=true
      }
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
    ...(typeof r.prompt === 'string' && r.prompt.trim() && r.prompt.length <= 3000 ? { prompt: r.prompt.trim() } : {}),
  }
}

export async function verify(config, items) {
  const { checks } = await verifyDetailed(config, items)
  return checks
}

async function verifyDetailed(config, items) {
  // A malformed or truncated verification list must not downgrade every
  // answer on a dense page. Keep short independent, ordered batches.
  if(items.length>5){
    const batches=[]
    for(let i=0;i<items.length;i+=5)batches.push(items.slice(i,i+5))
    const results=await Promise.all(batches.map(batch=>verifyDetailed(config,batch).catch(()=>({checks:batch.map(()=>false),matches:batch.map(()=>null)}))))
    return {checks:results.flatMap(r=>r.checks),matches:results.flatMap(r=>r.matches)}
  }
  const hasStudent = items.some((i) => i.student)
  const guide = hasStudent
    ? '独立求解每道题，分别输出两个独立数组 checks 与 matches：1) checks[i] 仅检验「题目条件完整，且候选参考答案 answer 与解析 explanation 本身正确」——绝不能因为学生 student 写错就把 checks[i] 判为 false！（例如学生把 7×7+58 算错成 105，只要候选答案 107 与解析正确，checks[i] 必须为 true，matches[i] 必须为 false）；2) matches[i] 判断学生作答 student 与正确参考答案是否等价（完全等价为 true，明确答错/算错/漏答为 false，未作答或无法判定为 null）。按输入顺序返回 JSON {"checks":[true,false],"matches":[true,false,null]}。'
    : '独立求解，逐一检查题目是否能唯一或合理作答、候选答案与解析是否正确。缺图、歧义、条件不足、推导有误均为 false。按输入顺序返回 JSON {"checks":[true,false]}，每道题对应一个布尔值。'
  return structured(config, guide+' 每个数组必须恰好有'+items.length+'个元素，不得省略任何题。', items, (r) => {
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

export function preserveDiagramBox(initial, aligned) {
  const [l,t,r,b]=initial, [x,y,z,w]=aligned
  const overlapX=Math.min(r,z)-Math.max(l,x), overlapY=Math.min(b,w)-Math.max(t,y)
  if(overlapX<=0||overlapY<=0) return initial
  return [Math.min(l,x),Math.min(t,y),Math.max(r,z),Math.max(b,w)]
}
export function needsIndependentInkReading(q) {
  if(q.flow)return false
  const text=[q.student,q.reason,q.originalReading?.student,q.originalReading?.reason].join(' ')
  return /划[掉去]|涂改|订正|改写|废稿|覆盖|不够.{0,80}够/.test(text) ||
    (q.diagram && /人民币|纸币|硬币|读一读.{0,6}写一写/.test(q.prompt||'')) ||
    (!!q._redInfo?.hasLocalRedMark && !['tick','cross'].includes(q.mark)) ||
    (!!q._redInfo?.hasLocalRedMark && q.originalReading?.mark!==q.mark)
}
export function applyIndependentInk(q, student, teacher) {
  const before=q.student
  if(teacher && teacher.confidence>=.80){
    q.mark=teacher.mark
    q.inkEvidence={...q.inkEvidence,teacherMark:teacher.mark,teacherCorrection:teacher.correction||''}
  }
  if(student&&student.confidence>=.80 && ['written','corrected'].includes(student.status)&&student.student){
    q.inkEvidence={...q.inkEvidence,studentStatus:student.status,discarded:student.discarded,evidence:student.evidence}
    // A local transcription that only says an answer is missing is not
    // enough to erase a full-page answer. A partially answered multi-blank
    // item with separately confirmed red ink is real evidence of omission.
    if(student.status==='corrected'||student.confidence>=.86||sameAnswerReading(before,student.student)){
      q.student=student.student
      if(!sameAnswerReading(before,q.student)){
        q._initialCorrect=null
        q._recheckedCorrect=answersEquivalent(q.student,q.answer)
        // Never carry over a stale wrong reason computed from old crossed-out ink.
        q.reason=''
        q._inkChanged=true
      }
    }
    if(teacher?.correction && student.confidence>=.88 && /未填/.test(q.student)){
      q._inkIncomplete=true
    }
  }else if(student?.status==='unclear'){
    q.inkEvidence={...q.inkEvidence,studentStatus:'unclear',discarded:student.discarded,evidence:student.evidence}
  }
  return q
}
export function shouldKeepInitialStudent(q, audit) {
  return Boolean(q.student && !audit.student)
}
async function recheckQuestion(config, prepared, q, mode = 'graded') {
  const [l, t, r, b] = q._levelBox || q.box
  const W = prepared.width,
    H = prepared.height
  const narrow = r - l < 460
  const padL = narrow ? 12 : 24
  const padR = narrow ? 16 : 42
  // For full-width questions near the left margin, include page-margin space (down to x≈25)
  // so student cross-out corrections written in the left margin are never clipped.
  const leftBound = l < 220 && (!narrow || q.diagram) ? Math.min(l - padL, 28) : l - padL
  const left = Math.max(0, Math.floor((leftBound * W) / 1000))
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
          [q.material.box, [left/W*1000,top/H*1000,right/W*1000,bottom/H*1000]].map((box) => ({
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
    (mode === 'homework' ? homeworkRecheckInstructions : recheckInstructions) +
      (q.diagram ? '\n题干参考文字中的图形数量、货币面额、数据可能是第一次误识别，必须以本图原始印刷内容为准，独立逐个数清读清。不允许从学生作答倒推参考答案。若图或答案不完整请返回 studentCorrect:null，而不是猜测未答。另返回 prompt：重新抄录本小题及准确的必要图示条件（不得包含手写答案）；只有看清全部必要条件才填写。' : ''),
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

function expandBundledGridItems(page, spans) {
  if (!page.items?.length) return
  const expanded = []
  const gridNumbers = new Map()
  for (const q of page.items) {
    if (q.diagram || q.flow || q.material || /排排队|排队|排列|排序|从大到小|从小到大|按大小顺序/.test(q.prompt) || /比一比/.test(q.prompt) && /[<>＜＞]/.test(q.student||'')) {
      expanded.push(q)
      continue
    }
    // Extract individual arithmetic expressions when VLM bundled a multi-problem grid (e.g. 9 oral calcs or 4 vertical calcs)
    const rawTokens = q.prompt
      .split(/(?:\r?\n|[；;　]|\s{2,})+/)
      .map((s) => s.trim())
      .filter(Boolean)
    const exprs = []
    for (const tok of rawTokens) {
      const cleaned = tok.replace(/^(?:\d{1,2}[.．、]\s*)?(?:口算|直接写出得数|直接写得数|脱式计算|竖式计算|列竖式计算)[：:。\s]*(?:[（(]\d+分[）)])?\s*/,'').replace(/^\d{1,2}[.．、)\s]+(?=\d+\s*[+＋−\-－×*÷/])/, '').trim()
      if (arithmetic(cleaned) !== undefined || evaluateExpression(cleaned)) {
        exprs.push(cleaned.endsWith('=') ? cleaned : cleaned.replace(/[=＝]\s*$/, '') + '=')
      }
    }
    if (exprs.length < 2) {
      expanded.push(q)
      continue
    }
    const studentParts = (q.student || '')
      .split(/[；;\n，,]+/)
      .map((s) => s.trim())
    const answerParts = (q.answer || '')
      .split(/[；;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    const [ql, qt, qr, qb] = q.box
    const narrowColumn=(qr-ql)<240 && (qb-qt)>(qr-ql)*.38
    const key=String(q.sourceNumber||'')
    const prior=gridNumbers.get(key)
    const start=prior && Math.abs(prior.top-qt)<100 ? prior.count : 0
    gridNumbers.set(key,{top:qt,count:start+exprs.length})
    const localSpans = (spans || []).filter(
      (s) => s.r > ql - 35 && s.l < qr + 35 && s.b > qt - 25 && s.t < qb + 35,
    )
    const isVertical = /竖式/.test(q.prompt) || qb - qt > 220
    const usedSpans = new Set()
    const matchedBoxes = exprs.map((expr) => {
      const lhs = cleanCompare(expr.replace(/[=＝].*$/, ''))
      let best = null,
        bestScore = 0
      for (const s of localSpans) {
        if (usedSpans.has(s) || /^[1-9][.．、]/.test(s.text.trim())) continue
        const sc = cleanCompare(s.text)
        let hits = 0
        for (const ch of lhs) if (sc.includes(ch)) hits++
        const score = lhs.length ? hits / lhs.length : 0
        if (score > bestScore && score >= 0.6) {
          bestScore = score
          best = s
        }
      }
      if (best) usedSpans.add(best)
      return best
    })

    // Only split if we can give valid non-overlapping boxes (either via OCR spans or clean grid subdivision)
    const cellItems = exprs.map((expr, idx) => {
      const sp = matchedBoxes[idx]
      let box
      if (sp) {
        let bottom = sp.b + 4
        if (isVertical) {
          // Extend downward through vertical calculation work until the next expression row in the same column
          let limit = qb
          for (const other of matchedBoxes) {
            if (!other || other === sp) continue
            const ovX = Math.min(sp.r + 40, other.r + 40) - Math.max(sp.l - 30, other.l - 30)
            if (ovX > 20 && other.t > sp.b + 10) limit = Math.min(limit, other.t - 6)
          }
          for (const ws of localSpans) {
            if (ws.t >= sp.t && ws.b <= limit + 12 && ws.r > sp.l - 35 && ws.l < sp.r + 45) {
              bottom = Math.max(bottom, ws.b + 4)
            }
          }
          bottom = Math.max(bottom, Math.min(limit, sp.b + 95))
        }
        box = [
          Math.max(0, Math.round(sp.l - 8)),
          Math.max(0, Math.round(sp.t - 3)),
          Math.min(1000, Math.round(sp.r + 16)),
          Math.min(1000, Math.round(bottom)),
        ]
      } else {
        const cols = narrowColumn ? 1 : exprs.length % 3 === 0 ? 3 : exprs.length % 2 === 0 ? 2 : 1
        const rowsCount = Math.ceil(exprs.length / cols)
        const c = idx % cols,
          r = Math.floor(idx / cols)
        const cw = (qr - ql) / cols,
          rh = (qb - qt) / rowsCount
        box = [
          Math.round(ql + c * cw),
          Math.round(qt + r * rh),
          Math.round(ql + (c + 1) * cw - 4),
          Math.round(qt + (r + 1) * rh - 4),
        ]
      }
      const ev = evaluateExpression(expr)
      let st = studentParts.length === exprs.length ? studentParts[idx] : ''
      if (st.includes('=')) st = st.split('=').at(-1).trim()
      const ans = ev ? ev.display : answerParts.length === exprs.length ? answerParts[idx] : ''
      return {
        ...q,
        box,
        sourceNumber: q.sourceNumber ? `${q.sourceNumber}-${start+idx+1}` : String(start+idx+1),
        prompt: expr,
        student: st,
        mark: 'none',
        answerBox: undefined,
        confidence: st && extractStudentNumber(st) ? q.confidence : Math.min(q.confidence,.55),
        answer: ans,
        explanation: ev ? `${expr.replace(/=$/, '')} = ${ev.display}` : q.explanation,
        reason: st && ev && extractStudentNumber(st)?.num !== Number(ev.value) ? `计算错误，应为 ${ev.display}` : '',
        _initialCorrect:
          st && ev && extractStudentNumber(st)
            ? extractStudentNumber(st).num === Number(ev.value)
            : undefined,
      }
    })
    expanded.push(...cellItems)
  }
  page.items = expanded
}

export async function grade(config, image, { mode = 'graded', pageBudgetMs } = {}) {
  const homework = mode === 'homework'
  const bounded=Number.isFinite(pageBudgetMs)
  const deadlineAt=bounded?Date.now()+pageBudgetMs:Infinity
  const prepared = await preparePageForScan(image,bounded?Math.min(deadlineAt,Date.now()+7000):undefined)
  const initialConfig=bounded?{...config,deadlineAt:Math.min(deadlineAt,Date.now()+35000),timeoutMs:Math.min(config.timeoutMs,35000)}:config
  const [page, spans] = await Promise.all([
    structured(
      initialConfig,
      homework ? homeworkInstructions : instructions,
      homework ? '逐题识别并批改整页作业。' : '逐题识别整页。',
      readPage,
      prepared?.rulerUrl || image,
    ),
    recognizePageSpans(prepared,bounded?Math.min(deadlineAt,Date.now()+28000):undefined),
  ])
  // Optional specialist audits share a single wall-clock budget; a timed-out
  // specialist leaves its question unconfirmed, not the entire page spinning.
  if(bounded) config={...config,deadlineAt:Math.min(deadlineAt,Date.now()+22000),timeoutMs:Math.min(config.timeoutMs,10000),maxStructuredAttempts:1}

  locatePageEdges(page, spans)
  for(const q of page.items){
    // A numbered continuation can be independently answerable on this page.
    // A complete, explicitly ordered list does not require the prior page.
    if(q.flow==='previous'&&/从小到大|由小到大|从大到小|由大到小/.test(q.prompt)&&exactOrderAnswer(q.prompt,q.student))delete q.flow
  }
  if(prepared) await rebuildOralGrid(config,prepared,page,spans).catch(()=>false)
  expandBundledGridItems(page, spans)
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
  // One independent count of each printed material is shared by every child.
  // Start it early; it must use the picture, never a pupil's completed table.
  const quantityMaterials = new Map()
  if (prepared) for (const m of page.materials) {
    const child = page.items.find(q => q.material === m && supportsCountAnswer(q.prompt))
    if (child && wantsGroupCount(m,child)) quantityMaterials.set(m,child)
  }
  const quantityJobs = Promise.all([...quantityMaterials].map(async ([m,child]) => ({
    m, facts: await readGroupCounts(config,prepared,m,child,spans).catch(() => null),
  })))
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
      q._levelBox = q._oralGrid ? q.box : constrained
        ? [
            Math.min(l, x),
            Math.max(t - 12, Math.min(t, y)),
            Math.max(r, z),
            Math.min(b + 16, Math.max(b, w)),
          ]
        : q.diagram ? preserveDiagramBox(q.box, aligned[i].levelBox) : aligned[i].levelBox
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
      // Nearby side-by-side picture subtasks must retain their own visual
      // panel and the entire shared answer band. OCR frequently detects only
      // a single coin or a fragment of the handwritten decimal.
      if (q.diagram && !q.material) {
        const [ql,qt,qr,qb]=q._levelBox
        const near=page.items.filter(other=>other!==q&&other.diagram&&!other.material&&other.sourceNumber===q.sourceNumber&&
          Math.min(b,other.box[3])-Math.max(t,other.box[1])>15&&
          Math.min(r,other.box[2])-Math.max(l,other.box[0])<.15*Math.min(r-l,other.box[2]-other.box[0]))
        if (near.length) {
          const tops=near.map(other=>other.box[1]), bottoms=near.map(other=>other.box[3])
          const leftmost=near.every(other=>other.box[0]>=l)
          const rightmost=near.every(other=>other.box[2]<=r)
          q._levelBox=[leftmost?Math.min(ql,35):ql,Math.min(qt,...tops),
            rightmost?Math.max(qr, Math.min(970,qr+35)):qr,Math.min(1000,Math.max(qb,...bottoms)+16)]
        }
      }
      q._preAlignBox=q.box
      q.box = originalBox(q._levelBox)
      q.grounded = q._oralGrid || aligned[i].grounded
      q._redInfo = inspectBoxRedInk(q._levelBox, prepared.redComps)
      withMaterial(q, q.material)
    })
    // In a multi-column calculation row, a single missed OCR text block
    // must not leave that cell a full row below its two verified siblings.
    const regular=page.items.filter(q=>!q._oralGrid&&!q.diagram&&!q.flow&&!q.material&&q._preAlignBox&&evaluateExpression(q.prompt))
    const rectUpdates=new Map()
    for(const q of regular){
      const [l,t,r,b]=q._preAlignBox
      const peers=regular.filter(x=>x!==q&&x.grounded&&Math.abs(x._preAlignBox[1]-t)<35&&
        Math.min(r,x._preAlignBox[2])-Math.max(l,x._preAlignBox[0])<.15*Math.min(r-l,x._preAlignBox[2]-x._preAlignBox[0]))
      if(peers.length<2||Math.max(...peers.map(x=>x._levelBox[1]))-Math.min(...peers.map(x=>x._levelBox[1]))>25)continue
      const tops=peers.map(x=>x._levelBox[1]),ends=peers.map(x=>x._levelBox[3])
      let box=q.grounded?[...q._levelBox]:[Math.max(0,l-12),Math.max(0,Math.min(...tops)-7),Math.min(1000,r+6),Math.min(1000,Math.max(...ends)+5)]
      if(box[1]<Math.min(...tops)-15)box[1]=Math.min(...tops)-7
      // Bound the work area by the next calculation row or printed heading,
      // rather than allowing a lower-row crop to spill into the next exercise.
      const nextRows=regular.filter(x=>x.grounded&&x._preAlignBox[1]>t+35&&x._levelBox[1]>box[1]+25).map(x=>x._levelBox[1])
      const headings=(spans||[]).filter(s=>s.t>box[1]+30&&s.l<450&&/^\s*\d{1,2}[.、．]\s*(?:比一比|排序|解决问题|列式|看图|填一填|判断|选一选)/.test(s.text)).map(s=>s.t)
      const limit=Math.min(1000,...nextRows,...headings)
      if(limit>box[1]+25)box[3]=Math.min(box[3],Math.round(limit-3))
      if(validBox(box))rectUpdates.set(q,box)
    }
    for(const [q,box] of rectUpdates){q._levelBox=box;q.box=originalBox(box);q.grounded=true;q._redInfo=inspectBoxRedInk(box,prepared.redComps)}
    // An exact, unique printed formula is strong evidence even if the page
    // model drifted horizontally into the facing page.  Re-anchor to that
    // formula independently of the estimated column.
    const formulaKey=s=>String(s||'').normalize('NFKC').replace(/[\s]/g,'').replace(/[−–—]/g,'-').replace(/[xX*]/g,'×').replace(/=$/,'')
    const formulaAnchors=regular.map(q=>{
      const key=formulaKey(q.prompt)
      const matches=(spans||[]).filter(s=>formulaKey(s.text)===key&&s.l>35&&s.r<900)
      return matches.length===1?{q,s:matches[0]}:null
    }).filter(Boolean)
    for(const {q,s} of formulaAnchors){
      const box=q._levelBox,sc=(s.l+s.r)/2,bc=(box[0]+box[2])/2
      if(Math.abs(sc-bc)<65&&Math.abs((s.t+s.b)/2-box[1])<65&&s.l>=box[0]-12&&s.r<=box[2]+12)continue
      const below=formulaAnchors.filter(a=>a.q!==q&&Math.abs((a.s.l+a.s.r)/2-sc)<85&&a.s.t>s.t+30).map(a=>a.s.t)
      const boundary=Math.min(s.t+115,...below.map(y=>y-2),...(spans||[]).filter(x=>x.t>s.t+40&&x.l<450&&/^\s*\d{1,2}[.、．]\s*(?:比一比|排序|解决问题|列式|看图|填一填|判断|选一选)/.test(x.text)).map(x=>x.t-2))
      const left=Math.max(0,Math.round(s.l-60)),right=Math.min(930,Math.round(s.r+58))
      const work=(spans||[]).filter(x=>x.t>=s.t-8&&x.t<boundary&&x.l>=left-10&&x.r<=right+10)
      const fixed=[left,Math.max(0,Math.round(s.t-9)),right,Math.min(1000,Math.round(Math.min(boundary,Math.max(s.b+20,...work.map(x=>x.b+4)))))]
      if(validBox(fixed)){q._levelBox=fixed;q.box=originalBox(fixed);q.grounded=true;q._tightRow=true}
    }
    // On two-by-three calculation exercises, four exact OCR anchors can
    // establish both rows and columns even when the left formula was split.
    if(regular.length===6&&formulaAnchors.length>=4){
      const groups=[regular.slice(0,3),regular.slice(3)]
      const anchors=groups.map(g=>g.map(q=>formulaAnchors.find(a=>a.q===q)?.s))
      const rowTops=anchors.map(g=>g.filter(Boolean).map(x=>x.t))
      if(rowTops.every(g=>g.length>=2&&Math.max(...g)-Math.min(...g)<35)&&
         Math.min(...rowTops[1])-Math.max(...rowTops[0])>30){
        const colCenters=[0,1,2].map(i=>{
          const known=anchors.map(g=>g[i]).filter(Boolean)
          return known.length?known.reduce((a,x)=>a+(x.l+x.r)/2,0)/known.length:
            groups.reduce((a,g)=>a+(g[i]._levelBox[0]+g[i]._levelBox[2])/2,0)/2
        })
        if(colCenters[1]-colCenters[0]>95&&colCenters[2]-colCenters[1]>95&&colCenters[2]<870){
          const first=Math.min(...rowTops[0])-8,second=Math.min(...rowTops[1])-8
          const after=Math.min(1000,...(spans||[]).filter(x=>x.t>second+40&&x.l<450&&/^\s*\d{1,2}[.、．]\s*(?:比一比|排序|解决问题|列式|看图|填一填|判断|选一选)/.test(x.text)).map(x=>x.t-3))
          for(let ri=0;ri<2;ri++)for(let ci=0;ci<3;ci++){
            const q=groups[ri][ci],sc=colCenters[ci],a=anchors[ri][ci],other=anchors[1-ri][ci]
            const l=ci===0?Math.max(0,Math.min(q._levelBox[0],groups[1-ri][ci]._levelBox[0])):(colCenters[ci-1]+sc)/2+5
            const r=ci===2?Math.min(930,sc+Math.max(75,(sc-colCenters[ci-1])*.45)):(sc+colCenters[ci+1])/2-5
            const t=ri===0?first:second,b=ri===0?second-2:Math.min(after,second+(second-first)+18)
            const fixed=[Math.round(l),Math.round(t),Math.round(r),Math.round(b)]
            if(validBox(fixed)&&(!a||(fixed[0]<=a.l&&fixed[2]>=a.r))&&(!other||(fixed[0]<=other.l&&fixed[2]>=other.r))){
              q._levelBox=fixed;q.box=originalBox(fixed);q.grounded=true;q._tightRow=true
            }
          }
        }
      }
    }
    // Multiple-choice stems have printed question numbers. Their following
    // stem is a reliable boundary, so do not include neighbouring options.
    const choices=page.items.filter(q=>!q.diagram&&!q.material&&!q.flow&&/^\d+$/.test(q.sourceNumber||'')&&/[A-H][.、．]/.test(q.prompt))
    const anchors=choices.map(q=>{const head=cleanCompare(q.prompt).slice(0,8);const span=(spans||[]).find(s=>Math.abs(s.t-q._levelBox[1])<45&&new RegExp('^\\s*'+q.sourceNumber+'[.、．]').test(s.text)&&cleanCompare(s.text).includes(head));return {q,span}}).filter(x=>x.span).sort((a,b)=>a.span.t-b.span.t)
    for(const [i,{q,span}] of anchors.entries()){
      const box=[...q._levelBox];box[1]=Math.max(0,Math.round(span.t-4));const next=anchors[i+1]
      if(next&&Number(next.q.sourceNumber)===Number(q.sourceNumber)+1&&next.span.t>box[1]+25){
        const options=[...q.prompt.matchAll(/([A-H])[.、．]\s*([^\n]+?)(?=\s+[A-H][.、．]|\n|$)/g)]
        const found=options.map(m=>(spans||[]).find(s=>s.t>box[1]&&s.b<box[3]+15&&s.l<box[2]&&s.r>box[0]&&cleanCompare(s.text).includes(cleanCompare(m[1]+m[2]))))
        if(options.length>=2&&found.every(Boolean))box[3]=Math.min(box[3],Math.round(Math.max(next.span.t-3,...found.map(s=>s.b+3))))
      }
      if(validBox(box)){q._levelBox=box;q.box=originalBox(box);q._redInfo=inspectBoxRedInk(box,prepared.redComps)}
    }
    // Ordering drawings have a complete line of printed operands followed
    // by another line of written operands. Exclude the footer/blank margin.
    for(const q of page.items){
      if(!/排排队|排队|从小到大|从大到小/.test(q.prompt)||!(q._levelBox||q.box))continue
      const box=[...q._levelBox],exprs=[...q.prompt.matchAll(/\d+\s*[×÷+−-]\s*\d+/g)].map(x=>cleanCompare(x[0]));if(exprs.length<3)continue
      const matches=(spans||[]).filter(s=>s.t>=box[1]-10&&s.b<=box[3]+10&&s.l<box[2]&&s.r>box[0]&&exprs.some(e=>cleanCompare(s.text).includes(e)))
      if(matches.length>=exprs.length+2){const last=Math.max(...matches.map(s=>s.b));if(last>box[1]+70&&last<box[3]-15){box[3]=Math.min(box[3],Math.round(last+14));q._levelBox=box;q.box=originalBox(box)}}
    }
    boundDiagramSections(page.items,spans,prepared.width,prepared.height,prepared.angleDeg)
    tightenNumberedTextRows(page.items,spans,prepared.width,prepared.height,prepared.angleDeg)
    for(const q of page.items){q._redInfo=inspectBoxRedInk(q._levelBox,prepared.redComps);delete q._preAlignBox}

    // The currency specialty reads only segmented printed coins/notes. Do not
    // send the child's answer or the whole-page model's guessed denomination
    // to the currency recognizer.
    const currencyCandidates=page.items.filter(q=>!q.flow&&wantsCurrencyFacts(q))
    const currencyJobs=Promise.all(currencyCandidates.map(async q=>({q,panels:await readCurrencyPanels(config,prepared,q).catch(()=>[])})))
    // Start correction-ink transcription alongside printed currency recognition;
    // ordinary crop reviews must not consume its whole time budget.
    const currencyInkJobs=currencyCandidates.length?Promise.all(currencyCandidates.filter(needsIndependentInkReading).map(async q=>{
      const layers=separateInk(prepared.levelRgb,prepared.width,prepared.height)
      const [student,teacher]=await Promise.all([
        readStudentInk(config,prepared,layers,q,spans).catch(()=>null),
        readTeacherInk(config,prepared,layers,q).catch(()=>null)
      ])
      applyIndependentInk(q,student,teacher)
    })):Promise.resolve([])
    const initialHasMarks = page.items.some((q) => ['cross', 'tick'].includes(q.mark))
    const recheckMode = homework || !initialHasMarks ? 'homework' : mode

    // Pick suspect/candidate questions for unbiased high-res crop recheck (capped for latency).
    // When the page has NO teacher red marks at all (!initialHasMarks), treat recheck
    // just like homework mode so diagram/table/wrong questions are properly verified!
    const candidates = []
    for (const q of page.items) {
      if (q.flow || currencyCandidates.includes(q)) continue
      if(q._oralGrid&&!q._oralUncertain&&q.student&&q.confidence>=.90&&!q._redInfo?.hasLocalRedMark&&!q._redInfo?.coveredBySectionStroke)continue
      // A single shared illustration audit replaces repeated reads of the
      // same picture. Preserve the crop check for unclear or corrected ink.
      if (quantityMaterials.has(q.material) && supportsCountAnswer(q.prompt) &&
          q.student && q.confidence >= .85 && !q._redInfo?.hasLocalRedMark &&
          !needsIndependentInkReading(q)) continue
      if (!q.diagram && isBooleanItem(q) && normBool(q.student) && exactBooleanAnswer(q.prompt) && q.confidence>=.90 && !q._redInfo?.hasLocalRedMark) continue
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
    await runPool(candidates.slice(0, bounded?6:homework || !initialHasMarks ? 12 : 8), 4, async ({ q }) => {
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
        // A partial crop is not evidence that an initially visible answer
        // disappeared. Do not replace a nonempty full-page reading with blank.
        if (shouldKeepInitialStudent(q,audit) ||
          (q.diagram && q.student && !sameAnswerReading(q.student,audit.student) && ocrConfirmsInitialNumber(q,spans))) {

          q._recheckedCorrect = null
          q._cropDisputed = true
          return
        }
        if (q.diagram && q.student && audit.student && audit.confidence < .82 &&
          q.confidence >= .90 && !sameAnswerReading(q.student,audit.student)) {
          q._cropDisputed = true
          q._recheckedCorrect = null
          return
        }
        q.mark = mark
        if (strictBoolMark(q.student) && !strictBoolMark(audit.student)) {
          // Keep the actual check/cross sign rather than a re-transcribed
          // printed equation misreported as the student's answer.
          q._cropDisputed = true
          return
        }
        if (audit.student || q.mark !== 'cross') q.student = audit.student
        if (q.diagram && !q.material && audit.prompt && audit.confidence >= .86 && audit.studentCorrect !== null) {
          q.originalReading.prompt = q.prompt
          q.prompt = audit.prompt
        }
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
    const inkCandidates=page.items.filter(q=>!currencyCandidates.includes(q)&&needsIndependentInkReading(q))
    // A dark crossed-out student answer can never itself constitute a red
    // teacher mark. Real red marks are retained for the independent audit.
    for(const q of page.items){
      if(!q._redInfo?.hasLocalRedMark&&!q._redInfo?.coveredBySectionStroke&&
        ['cross','tick'].includes(q.mark)&&needsIndependentInkReading(q))q.mark='none'
    }
    if(inkCandidates.length){
      const layers=separateInk(prepared.levelRgb,prepared.width,prepared.height)
      await runPool(inkCandidates.slice(0,bounded?5:10),3,async q=>{
        const [student,teacher]=await Promise.all([
          readStudentInk(config,prepared,layers,q,spans).catch(()=>null),
          readTeacherInk(config,prepared,layers,q).catch(()=>null)
        ])
        applyIndependentInk(q,student,teacher)
      })
    }
    await currencyInkJobs
    for(const {q,panels:found} of await currencyJobs) {
      let panels=found
      const original=q.prompt,needReading=/读作|读一读.{0,6}写一写/.test(original)
      const both=/左图.*右图|右图.*左图/s.test(original)
      if(!both&&panels.length>1&&/左图|右图/.test(original))panels=/左图/.test(original)?[panels[0]]:[panels.at(-1)]
      const multi=both||(panels.length>1)
      // Keep the actual text and picture but remove guessed denomination
      // descriptions from the first model's prompt.
      if(needReading){
        const side=multi?'左图、右图':/左图/.test(original)?'左图':/右图/.test(original)?'右图':'图中'
        q.prompt='读一读，写一写。'+side+'人民币：'+(multi?'分别填写':'填写')+'（　　）元，读作：（　　）元。'
      }
      q.currencyEvidence=panels.map(p=>({certain:p.certain,amount:p.amount,reason:p.reason||'',denominations:(p.pieces||[]).map(v=>!Number.isInteger(v.cents)?'面额未确认':String(v.value)+v.unit)}))
      const expectedCount=multi?2:1
      const decision=panels.length===expectedCount?gradeCurrencyPanels(panels,q.student,needReading):null
      if(decision){
        if(!['written','corrected'].includes(q.inkEvidence?.studentStatus))decision.match=null
        q.answer=decision.answer;q.explanation=decision.explanation;q._currencyDecision=decision
      }else{
        q._currencyUnverified=true
        q.answer='';q.explanation=''
      }
    }
  }

  for (const {m,facts} of await quantityJobs) {
    const children = page.items.filter(q => q.material === m)
    if (facts?.length) m.quantityFacts = facts
    for (const q of children) {
      if (facts?.length) q.quantityEvidence = facts
      const table = facts?.length
        ? await readTallyTable(prepared,q,spans,facts.map(f => f.name)).catch(() => []) : []
      const result = countAnswer(facts,q.prompt,q.student,table)
      if (result) {
        if (result.transcription) q.student = result.transcription
        q.answer = result.answer
        q.explanation = result.explanation
        if (result.partial) q._quantityPartial = result
        else if (typeof result.match === 'boolean') q._quantityDecision = result
        else if (result.numericMatch === true) {
          q._quantityTallyPending = true
          q.verified = true
          q.solution = result.answer
          q.detail = result.explanation
        }
      } else if (!facts?.length || facts.some(f => !Number.isInteger(f.count))) {
        // Preserve the ordinary question-level assessment if a specialist
        // timed out. A missing group is never treated as a count of zero.
        const partial = corroboratedSubsetError(q,children,facts || [])
        if (partial) q._quantityPartial = partial
      }
    }
  }
  for (const q of page.items) {
    if (!prepared) withMaterial(q, q.material)
    if(q.diagram&&q.confidence>=.88&&q.student===q.originalReading?.student){
      const result=comparedTotal(q.prompt,q.student,spans,q._levelBox||q.box)
      if(result)q._comparedTotal=result
    }
    delete q.material
    delete q.answerBox
  }
  return decidePage(config, page, mode, {prepared,spans})
}

export function sameAnswerReading(a,b) {
  if(answersEquivalent(a,b)===true)return true
  const nums=v=>String(v||'').normalize('NFKC').match(/-?\d+(?:\.\d+)?/g)||[]
  const x=nums(a),y=nums(b)
  if(x.length<2||x.length!==y.length||!x.every((n,i)=>Number(n)===Number(y[i]))) return false
  const letters=v=>String(v||'').match(/[\p{L}]+/gu)||[]
  const shorter=letters(a).join('').length<=letters(b).join('').length?letters(a):letters(b)
  const longer=letters(a).join('').length<=letters(b).join('').length?b:a
  return shorter.filter(w=>w.length>1).every(w=>String(longer).includes(w))
}
export function ocrConfirmsInitialNumber(q, spans) {
  const initial=String(q.student||'').trim()
  if(!/^-?\d+(?:\.\d+)?$/.test(initial)||!Array.isArray(spans))return false
  const [l,t,r,b]=q._levelBox||q.box
  return spans.some(s=>s.r>l&&s.l<r&&s.b>=t-28&&s.t<=b&&
    String(s.text||'').normalize('NFKC').match(/\(\s*(-?\d+(?:\.\d+)?)\s*\)/g)?.some(v=>v.replace(/[()\s]/g,'')===initial))
}
function priorWrongAndSameStudent(q) {
  return q._initialCorrect === false && Boolean(q.originalReading?.reason) &&
    sameAnswerReading(q.student,q.originalReading.student)
}
export function exactZeroChoice(prompt,student){
  const text=String(prompt||'').normalize('NFKC');const m=text.match(/积的末尾有\s*(\d{1,2})\s*个\s*0/)
  if(!m||!/[A-H][.、．]/.test(text))return null
  const options=[...text.matchAll(/([A-H])[.、．]\s*(\d+\s*[×*]\s*\d+)(?=\s|$)/g)]
  if(options.length<2||new Set(options.map(x=>x[1])).size!==options.length)return null
  const vals=options.map(x=>({id:x[1],expr:x[2],n:arithmetic(x[2])}))
  if(vals.some(x=>!Number.isSafeInteger(x.n)||x.n<=0))return null
  const correct=vals.filter(x=>(String(x.n).match(/0*$/)?.[0].length||0)===Number(m[1]))
  const selected=String(student||'').trim().toUpperCase()
  if(correct.length!==1||!vals.some(x=>x.id===selected))return null
  return {answer:correct[0].id,match:correct[0].id===selected,explanation:vals.map(x=>x.id+'.'+x.expr+'='+x.n).join('；')+'。正确选项为'+correct[0].id+'。'}
}
export function exactOrderAnswer(prompt,student){
  const text=String(prompt||'').normalize('NFKC')
  if(!/排队|排排队|排列|排序|从大到小|从小到大|按大小顺序/.test(text))return null
  const re=/\d+(?:\.\d+)?\s*[×*÷+−-]\s*\d+(?:\.\d+)?/g
  const key=s=>s.normalize('NFKC').replace(/\s/g,'').replace(/\*/g,'×').replace(/[−－]/g,'-')
  const source=[...text.matchAll(re)].map(x=>key(x[0]))
  const answer=String(student||'').normalize('NFKC').trim();const parts=answer.split(/([<>])/)
  if(source.length<3||source.length>10||new Set(source).size!==source.length||parts.length!==source.length*2-1)return null
  const seq=parts.filter((_,i)=>i%2===0).map(s=>key(s.trim())), signs=parts.filter((_,i)=>i%2===1)
  if(new Set(signs).size!==1||seq.length!==source.length||new Set(seq).size!==source.length||seq.some(e=>!source.includes(e)))return null
  const values=Object.fromEntries(source.map(e=>[e,evaluateExpression(e)?.value]));if(Object.values(values).some(n=>n===undefined)||new Set(Object.values(values)).size!==source.length)return null
  const given=/从小到大|由小到大/.test(text)?'<':/从大到小|由大到小/.test(text)?'>':null
  const order=given||signs[0],correct=source.slice().sort((a,b)=>order==='<'?Number(values[a])-Number(values[b]):Number(values[b])-Number(values[a]))
  const match=signs[0]===order&&seq.every((e,i)=>e===correct[i])
  if(match&&!given)return null // if print direction was not captured, cannot independently prove correctness
  return {answer:correct.join(' '+order+' '),match,explanation:source.map(e=>e+'='+values[e]).join('；')+'。'}
}
export function comparedTotal(prompt,student,spans,box){
  const text=String(prompt||'').normalize('NFKC')
  const m=text.match(/有(\d+)\s*(本|个|人|只|支|袋|千克)[，,，。；;].*?比[^。；;]*?(多|少)(\d+)\s*\2[，,。；;].*?(?:一共有|共有|总共|合计)/)
  if(!m||!Array.isArray(spans)||!box)return null
  const nums=[Number(m[1]),Number(m[4])],other=m[3]==='多'?nums[0]+nums[1]:nums[0]-nums[1]
  if(other<0||!nums.every(Number.isSafeInteger))return null
  const [l,t,r,b]=box;const inside=spans.filter(s=>s.r>l-10&&s.l<r+10&&s.t<b&&s.b>t-10)
  if(!nums.every(n=>inside.some(s=>String(s.text).normalize('NFKC').match(/\d+/g)?.includes(String(n)))))return null
  const read=extractStudentNumber(student);if(!read||read.unit&&read.unit!==m[2])return null
  const answer=nums[0]+other
  return {answer:String(answer)+m[2],match:read.num===answer,explanation:nums[0]+(m[3]==='多'?'+':'-')+nums[1]+'='+other+'；'+nums[0]+'+'+other+'='+answer+m[2]+'。'}
}
// A failed count audit cannot erase an independently demonstrable addition
// error. Cross-check the read student table AND its first-pass reference AND
// the child's answer in both readings; don't fabricate a complete figure key.
export function corroboratedSubsetError(q,children,facts=[]) {
  const question=String(q.prompt||'').split('\n').at(-1)
  const match=question.match(/喜欢([^；。？?，,]+?)的共有/)
  if(!match||q.confidence<.90||q.originalReading?.confidence<.90)return null
  const names=match[1].split(/和|与|、/).map(x=>x.trim()).filter(Boolean)
  if(names.length!==2||names.some(n=>n.length<2))return null
  const numbers=x=>String(x||'').normalize('NFKC').match(/\d+(?:\.\d+)?/g)?.map(Number)||[]
  const first=numbers(q.originalReading?.student),now=numbers(q.student),key=numbers(q.originalReading?.answer)
  if(!first.length||!now.length||!key.length||first.at(-1)!==now.at(-1))return null
  const tables=children.filter(x=>x!==q&&/正.*字.*(?:整理|记录)|(?:整理|记录).*正.*字/.test(String(x.prompt||'').split('\n').at(-1))&&x.confidence>=.85&&x.originalReading?.confidence>=.85)
  for(const table of tables){
    const value=(s,name)=>{
      // Reference prose uses name followed directly by an integer; table
      // transcriptions may place tally marks and a comma before the number.
      const escaped=name.replace(/[.*+?^$${}()|[\]\\]/g,'\\$&')
      const found=String(s||'').normalize('NFKC').match(new RegExp(escaped+'(?:[：: ]*)(?:[正下止丁一丨＋+0-9画 ]*[，,：: ]+)?(\\d+)\\s*(?:人)?(?=[；;，,、。\\n]|$)'))
      return found?Number(found[1]):null
    }
    const read=names.map(n=>[value(table.student,n),value(table.originalReading.student,n),value(table.originalReading.answer,n)])
    if(read.some(a=>a.some(v=>!Number.isInteger(v))||!a.every(v=>v===a[0])))continue
    if(names.some((n,i)=>facts.some(f=>f.name===n&&Number.isInteger(f.count)&&f.count!==read[i][0])))continue
    const sum=read.reduce((a,x)=>a+x[0],0)
    if(sum!==key.at(-1)||sum===now.at(-1))continue
    return {answer:names.join('和')+'共有'+sum+'人；其他空待核验',match:false,partial:true,explanation:'按已识别的统计表及题目参考值，'+read.map(x=>x[0]).join('+')+'='+sum+'，学生写成'+now.at(-1)+'。'}
  }
  return null
}
export async function decidePage(config, page, mode, {prepared,spans}={}) {
  const homework = mode === 'homework'
  const pending = []
  const contradictory = []
  for (const q of page.items) {
    if (q.flow) continue
    if(q._currencyDecision){
      const result=q._currencyDecision
      q.verified=true;q.solution=result.answer;q.answer=result.answer;q.detail=result.explanation
      if(typeof result.match==='boolean')q.matches=result.match
      q.reason=result.match===false?'独立核对印刷币面并合计，正确结果：'+result.answer:''
      continue
    }
    if(q._currencyUnverified){q.verified=false;q.solution='';q.reason='印刷币面未能可靠辨认，不能使用猜测的总额。';continue}
    if(q._quantityPartial){
      q.answer=q._quantityPartial.answer;q.solution=q.answer;q.detail=q._quantityPartial.explanation
      q.verified=false
      continue
    }
    if(q._quantityDecision){
      const result=q._quantityDecision
      q.verified=true
      q.solution=result.answer
      q.answer=result.answer
      q.detail=result.explanation
      q.matches=result.match
      q._recheckedCorrect=result.match
      q.reason=result.match?'':'按原图逐组核验，正确结果：'+result.answer
      continue
    }
    const order=exactOrderAnswer(q.prompt,q.student)
    const exactChoice=exactZeroChoice(q.prompt,q.student)||order||q._comparedTotal
    const stableReading=String(q.student||'').normalize('NFKC').replace(/\s/g,'')===String(q.originalReading?.student||'').normalize('NFKC').replace(/\s/g,'')
    if(exactChoice&&q.confidence>=.88&&stableReading&&(!q.diagram||order||q._comparedTotal)){
      q._exactChoice=exactChoice;q.answer=exactChoice.answer;q.solution=q.answer;q.detail=exactChoice.explanation;q.verified=true;q.matches=exactChoice.match;continue
    }
    const boolItem = isBooleanItem(q)
    const exactBool=boolItem&&!q.diagram?exactBooleanAnswer(q.prompt):null
    const sign=normBool(q.student),initialSign=normBool(q.originalReading?.student)
    if(exactBool&&sign&&q.confidence>=.88&&(!initialSign||initialSign===sign)){
      q._exactBoolean={...exactBool,match:sign===exactBool.answer}
      q.answer=exactBool.answer;q.solution=q.answer;q.detail=exactBool.explanation
      q.verified=true;q.matches=q._exactBoolean.match
      continue
    }
    const split =
      !q.diagram &&
      !boolItem &&
      (!/[=＝]/.test(q.student) || ['tick', 'cross'].includes(q.mark)) &&
      splitResponse(q.prompt, q.student)
    if (split) {
      q.originalReading.prompt = q.prompt
      q.prompt = split.prompt
      q.student = split.student
    }
    const formattedPrompt = !q.diagram && !boolItem ? normalizePromptSlot(q.prompt) : q.prompt
    if (formattedPrompt !== q.prompt) {
      if (!q.originalReading.prompt) q.originalReading.prompt = q.prompt
      q.prompt = formattedPrompt
    }
    // Guard against VLM echoing the student's wrong multi-blank answer verbatim into q.answer
    // while simultaneously reporting studentCorrect=false or an explicit error reason!
    const priorWrongEcho=q._initialCorrect===false && q.originalReading?.reason &&
      /错|应为|应该|误|写成/.test(q.originalReading.reason) &&
      sameAnswerReading(q.student,q.answer) &&
      sameAnswerReading(q.originalReading.student,q.student)
    if(priorWrongEcho && !q.reason) q.reason=q.originalReading.reason
    const explicitlyFlaggedWrong =
      priorWrongEcho || q._recheckedCorrect === false ||
      (q._recheckedCorrect === undefined && q._initialCorrect === false) ||
      (q.mark === 'none' && Boolean(q.reason) && /错|应为|应该是|误/.test(q.reason))
    if (
      explicitlyFlaggedWrong &&
      q.student &&
      q.answer &&
      sameAnswerReading(q.student, q.answer)
    ) {
      q._contradictoryEcho = true
      contradictory.push(q)
    }

    const intAnswer = !boolItem ? arithmetic(q.prompt) : undefined
    const exprAnswer =
      !boolItem && intAnswer === undefined
        ? moneyConversion(q.prompt) || evaluateExpression(q.prompt)
        : null
    q.verified = false
    q._arithmetic = !q.diagram && !boolItem && (intAnswer !== undefined || !!exprAnswer)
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
    } else if (q.answer && q.explanation && !q.diagram && !q._contradictoryEcho) pending.push(q)
  }
  if (contradictory.length) {
    await Promise.all(
      contradictory.map(async (q) => {
        try {
          const fixed = await structured(
            config,
            '本题学生作答有误，但之前生成的参考答案误抄了学生的错误填写。请结合题干、学生作答和错因说明，给出订正后的标准正确答案 answer（只写正确结果，绝不可保留学生的错数）和简明解法 explanation。只返回 JSON {"answer":"标准正确答案","explanation":"简短解法"}。',
            { 题干: q.prompt, 学生错答: q.student, 错因说明: q.reason },
            (r) => ({
              answer: field(r?.answer ?? '', 360, true),
              explanation: field(r?.explanation ?? '', 500),
            }),
          )
          if (fixed.answer && !sameAnswerReading(q.student, fixed.answer)) {
            q.answer = fixed.answer
            if (fixed.explanation) q.explanation = fixed.explanation
            q.verified = true
            q.solution = fixed.answer
            q.detail = q.explanation
            q._contradictoryEcho = false
            q._verifyMatch = false
            // Only use a corrected visual reference when the two readings
            // actually identify the same wrong student response.
            if (priorWrongAndSameStudent(q)) q._recheckedCorrect = false
          }
        } catch {
          q.answer = ''
        }
      }),
    )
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

  if(prepared)perspectiveRegions(page.items,spans,prepared.width,prepared.height,prepared.angleDeg)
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
    if(q._currencyDecision&&!['tick','cross'].includes(q.mark)){
      const result=q._currencyDecision
      q.verdict=result.match===null?'review':result.match?'right':'wrong'
      q.basis=result.match===null?'币面已核验，作答未完整读清':'逐件面额核验 · 程序合计'+(result.match?'正确':'判错')
      q.verified=true
      q.reason=result.match===false?'独立核对印刷币面并合计，正确结果：'+result.answer:''
      delete q._inkChanged
    }
    if(q._currencyUnverified){
      if(!['tick','cross'].includes(q.mark)){q.verdict='review';q.basis='人民币面额未可靠核验'}
      q.reason='印刷币面未能可靠辨认，不使用猜测的参考总额。'
      q.verified=false;q.answer='';q.solution='';q.detail=''
    }
    delete q._currencyDecision
    delete q._currencyUnverified
    const provenPartial=q._quantityPartial
    if(q._quantityPartial&&!['tick','cross'].includes(q.mark)){
      const result=q._quantityPartial
      q.verdict=result.match===false?'wrong':'review'
      q.basis=result.match===false?'图中已核验的小问判错':'部分数量已核验'
      q.answer=result.answer;q.solution=result.answer;q.detail=result.explanation;q.verified=false
      q.reason=result.match===false?'已单独验证其中一空有误，其余数量仍需核对。':'部分数量尚未确认。'
    }
    delete q._quantityPartial
    if(q._quantityDecision&&!['tick','cross'].includes(q.mark)){
      q.verdict=q._quantityDecision.match?'right':'wrong'
      q.basis='图形逐组计数 · 程序核算'+(q._quantityDecision.match?'正确':'判错')
      q.verified=true
    }
    delete q._quantityDecision
    if(q._quantityTallyPending){
      q.verified=true;q.solution=q.answer;q.detail=q.explanation
      if(q.verdict!=='right'&&!['tick','cross'].includes(q.mark)){
        q.verdict='review';q.basis='原图人数已核验，正字记录待核对';q.reason='人数与图示相符，正字笔画尚未可靠辨认。'
      }
    }
    delete q._quantityTallyPending
    if (q._inkIncomplete && !['tick','cross'].includes(q.mark)) {
      q.verdict='wrong'
      q.basis='学生有空未填 · 红笔补写已分离'
      q.reason='孩子的黑色作答存在未填空格，红笔补写不计为学生作答。'
    } else if(q._inkChanged && q.diagram && !['tick','cross'].includes(q.mark) && q.matches===undefined &&
      answersEquivalent(q.student,q.answer)!==true && q.verdict==='wrong'){
      q.verdict='review'
      q.basis='已识别学生订正，图示参考答案需核对'
    }
    delete q._inkIncomplete
    delete q._inkChanged
    if (q._cropDisputed && q.verdict === 'wrong' && !['tick','cross'].includes(q.mark) && q.matches===undefined) {
      q.verdict='review'
      q.basis='整页与局部作答识别不一致，请核对'
    }
    delete q._cropDisputed
    if (q._contradictoryEcho) {
      q.solution = ''
      q.answer = ''
      q.verified = false
      q.verdict = 'review'
      q.basis = '参考答案与错因冲突，待核对'
    }
    // Never let a failed optional audit override objective proof.
    if(provenPartial?.match===false&&!['tick','cross'].includes(q.mark)){
      q.verdict='wrong';q.basis='已核验的小问判错';q.reason=provenPartial.explanation
      q.answer=provenPartial.answer;q.solution=q.answer;q.detail=provenPartial.explanation;q.verified=false
    }
    if(q._exactBoolean){
      const r=q._exactBoolean
      q.verdict=r.match?'right':'wrong';q.basis='数学关系精确核验'+(r.match?'正确':'判错')
      q.answer=r.answer;q.solution=r.answer;q.detail=r.explanation;q.verified=true
      q.reason=r.match?'':'该判断应为 '+r.answer+'。'+r.explanation
    }
    if(q._exactChoice&&q.mark==='none'){
      const r=q._exactChoice;q.verdict=r.match?'right':'wrong';q.basis='数学关系精确核验'+(r.match?'正确':'判错');q.answer=r.answer;q.solution=r.answer;q.detail=r.explanation;q.verified=true;q.reason=r.match?'':r.explanation
    }
    delete q._exactChoice
    delete q._comparedTotal
    if(q._oralGrid){
      if(q.solution)q.answer=q.solution
      if(!q._oralUncertain&&q.matches!==undefined&&q.confidence>=.90&&q.mark==='none'&&!q._redInfo?.hasLocalRedMark){
        q.verdict=q.matches?'right':'wrong';q.basis='独立口算单元核验'+(q.matches?'正确':'判错');q.reason=q.matches?'':'正确结果：'+q.solution
      }
      if(q._oralUncertain&&!q.student&&!['tick','cross'].includes(q.mark)){
        q.verdict='review';q.basis='该格手写答案未读清';q.reason='未能可靠转录作答，不按空白判错。'
      }
    }
    delete q._oralGrid
    delete q._oralUncertain
    if(q._layoutDisputed&&!q.grounded){q.verdict='review';q.basis='口算区域重叠，定位尚未核验';q.reason='请重新识别该页，避免将邻题作答错配。'}
    delete q._layoutDisputed
    delete q._exactBoolean
    if (q.verdict === 'wrong' && !q.reason) q.reason = '需结合解题步骤核对'
    delete q._contradictoryEcho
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
