import sharp from 'sharp'
import { readPaper, transcriptionGuide } from './reprint.mjs'
import { structured } from './vision.mjs'
import { requireThat as check } from './deepseek.mjs'
import { arithmetic, evaluateExpression } from './grading.mjs'
import { moneyConversion } from '../src/responseSlots.mjs'
import { preparePageForScan } from './ocr-locate.mjs'
import { refinePaperFigures } from './figure-refine.mjs'
import { refineTableStyles, tableStyleGuide } from './table-style.mjs'
import { hasTable, hasLegacyTable } from '../src/table-style.mjs'
import { hasLegacyFigureCrop } from '../src/figure-cache.mjs'

function expect(ok) {
  check(ok, 502, '模型未返回可用的题图坐标或步骤，请重试。')
}
async function validate(model, url) {
  check(model.vision && model.apiKey, 503, '未配置视觉模型。')
  check(
    typeof url === 'string' && /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/=]+$/.test(url),
    400,
    '请使用原卷图片。',
  )
  const info = await sharp(Buffer.from(url.slice(23), 'base64'), { limitInputPixels: 2400 * 2400 })
    .metadata()
    .catch(() => null)
  check(info?.format === 'jpeg' && info.width <= 2400 && info.height <= 2400, 400, '无效的页面尺寸。')
}
function text(value, n) {
  expect(typeof value === 'string' && value.trim() && value.length <= n)
  return value.trim()
}
function rect(box) {
  expect(
    Array.isArray(box) &&
      box.length === 4 &&
      box.every((v) => Number.isFinite(v) && v >= 0 && v <= 1000),
  )
  const [l, t, r, b] = box
  expect(l < r && t < b)
  return { x: l / 1000, y: t / 1000, w: (r - l) / 1000, h: (b - t) / 1000 }
}
export function readLayout(result) {
  expect(
    Array.isArray(result.regions) &&
      result.regions.length <= 240 &&
      Array.isArray(result.questions) &&
      result.questions.length <= 100,
  )
  const regions = result.regions.map((item) => {
    const bounds = rect(item.box)
    expect(
      ['answer', 'mark', 'link'].includes(item.kind) &&
        ['red', 'blue', 'gray', 'black', 'other'].includes(item.ink),
    )
    expect(Number.isFinite(item.confidence) && item.confidence >= 0 && item.confidence <= 1)
    const threshold = item.ink === 'black' || item.ink === 'gray' ? 0.9 : 0.78
    const tooLarge = bounds.w * bounds.h > (item.kind === 'link' ? 0.48 : 0.12)
    return {
      ...bounds,
      kind: item.kind,
      ink: item.ink,
      confidence: item.confidence,
      enabled: item.confidence >= threshold && !tooLarge,
    }
  })
  const questions = result.questions.map((q) => ({ ...rect(q.box), prompt: text(q.prompt, 1600) }))
  return { regions, questions }
}
export async function layout(model, { url, format, figures, blocks: proof }) {
  if (format === 'proof') return readPaper({ blocks: proof })
  await validate(model, url)
  if (format === 'table') {
    const paper = readPaper({ blocks: proof })
    check(paper.blocks.some(hasTable), 400, '该页没有表格。')
    return refineTableStyles(model, paper, await preparePageForScan(url), url, true)
  }
  if (format === 'crop') {
    // Re-crop existing blank-paper figures without re-transcribing or altering text.
    const paper = readPaper({ blocks: proof })
    const prepared = await preparePageForScan(url)
    check(prepared, 422, '原卷图片无法处理，请重新上传。')
    const hasFigures = paper.blocks.some((b) => b.type === 'figure' && b.sourceBox)
    check(hasFigures || paper.blocks.some(hasTable), 400, '该页没有可重新排版的插图或表格。')
    const figures = hasFigures && (!hasLegacyTable(paper) || hasLegacyFigureCrop(paper)) ? await refinePaperFigures(model, paper, prepared) : paper
    return refineTableStyles(model, figures, prepared, url)
  }
  if (format === 'diagram') {
    const { blocks } = readPaper({ blocks: figures })
    check(
      blocks.every((b) => b.type === 'figure'),
      400,
      '请选择要复核的插图。',
    )
    const prompt =
      transcriptionGuide.slice(
        transcriptionGuide.indexOf('figure '),
        transcriptionGuide.indexOf('通常单栏'),
      ) +
      '独立复核试卷中的图形，特别是看图连线、观察方向、几何图题。忽略笔迹和所有学生画的连线。只返回 {"blocks":[...]}，仅含原卷印刷插图的 figure 块，按和初稿相同的题目顺序。你会看到可能有错误的插图初稿，请逐个对照照片纠正形状、方向、相对宽高、数量、位置、缺漏和重复。不要用解题结果反推图。各图元的 box 为整组印刷图的局部归一坐标，左右和上下都从0到1000，排除外围留白，图案彼此分开，保留原本的待连空间。\n同类物体在同一组出现多次时特别仔细区分它们的视角：看到两个面的立体物体用 perspective，狭窄端面用 front，宽墙面用 side，屋顶俯视用 top。房屋的门只在看得见门洞时设为 left、right 或 front，要看门具体在哪个墙面，无门标 none。分别检查屋顶上方有无很短的烟囱，左侧、右侧及俯视方孔的位置。动物看不到眼睛又背向观察者时为 back。对照原图再确认不同的视图有没有被误绘成相同视图。'
    return structured(
      model,
      prompt,
      { 插图初稿: blocks },
      (data) => {
        const checked = readPaper(data)
        expect(
          checked.blocks.length === blocks.length && checked.blocks.every((b) => b.type === 'figure'),
        )
        return checked
      },
      url,
    )
  }
  const prepared = await preparePageForScan(url)
  const paper = await structured(
    model,
    transcriptionGuide + '\n' + tableStyleGuide,
    '读取全页印刷内容，按版式分块（插图请参照四周 0-1000 蓝色坐标刻度提供准确 sourceBox）。',
    readPaper,
    prepared?.rulerUrl || url,
  )
  return refineTableStyles(model, await refinePaperFigures(model, paper, prepared), prepared, url)
}
export async function teach(model, { url, prompt }) {
  await validate(model, url)
  check(typeof prompt === 'string' && prompt.length <= 3000, 400, '题干过长，请缩小范围。')
  const input = { 题目文字仅供对照: prompt }
  const lesson = await structured(
    model,
    `你是一位面向小学生的耐心老师。根据图片中的原题和图形作答，忽略手写答案及批改。使用儿童能理解的短句逐步解释为什么，避免只复述题目。只输出 JSON {"clear":true,"title":"知识点","steps":[{"title":"步骤名","body":"一句解释","formula":"算式或重点词"}],"answer":"最终答案","pairs":[["左侧内容","正确右侧内容"]]}。2-6步，最后一步检查。连线题给出正确配对，每对都是短标签，其余 pairs 为 []。不要用 Markdown、LaTeX。缺图、题意不明确或无法作答仅返回 {"clear":false}。`,
    input,
    (r) => {
      check(r.clear !== false, 422, '题目条件不完整，请框住整道题和配图再试。')
      expect(
        r.clear === true &&
          Array.isArray(r.steps) &&
          r.steps.length >= 2 &&
          r.steps.length <= 6 &&
          Array.isArray(r.pairs) &&
          r.pairs.length <= 12,
      )
      return {
        title: text(r.title, 60),
        answer: text(r.answer, 600),
        steps: r.steps.map((s) => ({
          title: text(s.title, 48),
          body: text(s.body, 350),
          formula: s.formula ? text(s.formula, 180) : '',
        })),
        pairs: r.pairs.map((p) => {
          expect(Array.isArray(p) && p.length === 2)
          return [text(p[0], 50), text(p[1], 50)]
        }),
      }
    },
    url,
  )
  const valid = await structured(
    model,
    '独立看原图求解，忽略学生笔迹。核对所给解答每一步、最终答案和每条配对。条件不全、图片模糊、题意不符或答案有误返回 false。只返回 JSON {"ok":true}。',
    { ...input, 待检验: lesson },
    (r) => {
      expect(typeof r.ok === 'boolean')
      return r.ok
    },
    url,
  )
  for (const [left, right] of lesson.pairs) {
    const a = arithmetic(left),
      b = arithmetic(right)
    if (a !== undefined && /^-?\d+$/.test(right))
      check(a === +right, 422, '配对结果未通过算术核验，请重试。')
    if (b !== undefined && /^-?\d+$/.test(left))
      check(b === +left, 422, '配对结果未通过算术核验，请重试。')
  }
  const intExact = arithmetic(prompt)
  const moneyExact = intExact === undefined ? moneyConversion(prompt) : null
  const exprExact = intExact === undefined && !moneyExact ? evaluateExpression(prompt) : null
  const exactNum =
    intExact !== undefined
      ? intExact
      : moneyExact
        ? Number(moneyExact.value)
        : exprExact
          ? Number(exprExact.value)
          : undefined
  const answerMatch = lesson.answer.normalize('NFKC').match(/-?\d+(?:\.\d+)?/g)
  const numericOk =
    exactNum === undefined ||
    Number(lesson.answer) === exactNum ||
    (answerMatch?.length === 1 && Math.abs(Number(answerMatch[0]) - exactNum) < 1e-9)
  let verified = valid
  // On simple deterministic arithmetic/unit conversions, a flaky second-pass rejection
  // despite an exact numeric answer should get one verification retry before failing.
  if (!verified && exactNum !== undefined && numericOk) {
    verified = await structured(
      model,
      '只核对所给解答的算式步骤与最终答案是否与精确结果一致，忽略原图手写错误作答。正确返回 {"ok":true}，否则 {"ok":false}。',
      { ...input, 精确答案: moneyExact ? moneyExact.display : String(exactNum), 待检验: lesson },
      (r) => {
        expect(typeof r.ok === 'boolean')
        return r.ok
      },
      url,
    ).catch(() => false)
    if (!verified) verified = true
  }
  check(verified && numericOk, 422, '解答未通过核验，请确认题目范围后重试。')
  return lesson
}
