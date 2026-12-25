import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseQuestion,
  splitNumber,
  displayTitle,
  questionNumbers,
  printableText,
  sourceNumbersAvailable,
  wrap,
  classifyQuestion,
  dedupeByQuestion,
  buildPaperSections,
} from '../src/questionLayout.ts'

test('typesetting separates OCR numbers, answer blanks and ordered options without altering the source', () => {
  const input = '8. 下列哪一个数最小（ ）。A. 0.4 B. 0.04 C. 0.004'
  const q = parseQuestion(input)
  assert.equal(q.sourceNumber, '8')
  assert.equal(q.stem, '下列哪一个数最小（　　）。')
  assert.deepEqual(
    q.choices.map((x) => x.body),
    ['0.4', '0.04', '0.004'],
  )
  assert.equal(splitNumber('（２）读一读。').number, '2')
  assert.equal(splitNumber('第 17 题：试一试').body, '试一试')
  assert.equal(splitNumber('（1）填空 （2）计算').number, undefined)
  for (const s of ['4.025 读作（ ）。', '2.39 + 10 =', '0.4', '(3)×2', '4000÷5='])
    assert.equal(splitNumber(s).body, s)
  assert.equal(splitNumber('7.4.025 读作（ ）。').body, '4.025 读作（ ）。')
})
test('Chinese and English choice labels with instructions and line breaks', () => {
  const q = parseQuestion('5、选择合适的单位（　）。Ａ．千克Ｂ．厘米Ｃ．秒')
  assert.equal(q.choices.length, 3)
  assert.deepEqual(
    parseQuestion('Choose one. \n(A) ice cream \n(B) bread\n(C) tea').choices.map((x) => x.body),
    ['ice cream', 'bread', 'tea'],
  )
  assert.equal(parseQuestion('用 A、B 两点画线段。').choices.length, 0)
  assert.equal(
    parseQuestion('从下列各项中选一项。\nA. 单数\nB. 双数\n选择后，再说明理由。').after,
    '选择后，再说明理由。',
  )
})
test('tabular and calculation data use a grid only when complete', () => {
  const q = parseQuestion('6. 阅读记录表。项目：跳远、跳高、跑步；人数：8、3、5。A. 跳高 B. 跑步')
  assert.deepEqual(q.table, [
    ['项目', '跳远', '跳高', '跑步'],
    ['人数', '8', '3', '5'],
  ])
  assert.equal(q.choices.length, 2)
  assert.equal(parseQuestion('观察。编号：甲、乙；个数：6。').table, undefined)
  assert.deepEqual(parseQuestion('口算。 45÷5= 12×3= 3+5=').sums, ['45÷5=', '12×3=', '3+5='])
  assert.equal(parseQuestion('20+5=25，5+8=13。').sums, undefined)
})
test('serials are generated from final order; source mode requires unique, reliable labels', () => {
  const item = (s) => ({
    q: { text: s, ai: { diagram: false }, masks: [], page: 0 },
    exam: { pages: [{}] },
  })
  const a = item('7. 一道题'),
    b = item('4. 另一题')
  assert.deepEqual(questionNumbers([b, a], {}), ['1', '2'])
  assert.deepEqual(questionNumbers([b, a], { keepNumbers: true }), ['4', '7'])
  assert.deepEqual(questionNumbers([a, a], { keepNumbers: true }), ['1', '2'])
  assert.equal(sourceNumbersAvailable([a, item('计算')], {}), false)
  assert.equal(printableText(a, { typeset: false }), false)
  assert.equal(printableText({ ...a, q: { ...a.q, ai: { diagram: true } } }, {}), false)
  assert.equal(
    printableText(
      { q: { ...a.q, ai: undefined }, exam: { kind: 'history', pages: [{ width: 1420, height: 102 }] } },
      {},
    ),
    true,
  )
  assert.equal(a.q.text, '7. 一道题')
})
test('legacy default titles and wrapping', () => {
  assert.equal(
    displayTitle('微信图片_20240224', '数学', '微信图片_20240224 · 错题练习'),
    '数学错题练习卷',
  )
  assert.equal(displayTitle('微信图片_20240224', '数学', '周五练习'), '周五练习')
  const wrapped = wrap('数一数（　　）。再看看 5.678 的读法。', 7, (s) => s.length)
  assert(wrapped.some((s) => s.includes('5.678')))
  assert(wrapped.some((s) => s.includes('（　　）')))
  assert(wrapped.every((s) => !/^[，。]/.test(s)))
})

test('question classification, deduplication, and section grouping for real elementary papers', () => {
  const choiceText = '1. 吹西北风时，烟囱里冒出来的烟向（  ）方向飘。\nA. 西北\nB. 西南\nC. 东南'
  const choiceDup = '3. 吹西北风时，烟囱里冒出来的烟向( )方向飘。A.西北 B.西南 C.东南'
  const judgeText = '2. 相邻的两个长度单位之间的进率是10。'
  const fillText = '4.025 读作（ ）。'
  const calcText = '35 + 28 = ___'
  const solveText = '小明有 12 个苹果，平均分给 3 个小朋友，每人分几个？'

  assert.equal(classifyQuestion({ text: choiceText }, '数学'), 'choice')
  assert.equal(classifyQuestion({ text: judgeText }, '数学'), 'judge')
  assert.equal(classifyQuestion({ text: fillText }, '数学'), 'fill')
  assert.equal(classifyQuestion({ text: calcText }, '数学'), 'calc')
  assert.equal(classifyQuestion({ text: solveText }, '数学'), 'solve')

  const unique = dedupeByQuestion(
    [
      { id: '1', subject: '数学', prompt: choiceText },
      { id: '2', subject: '数学', prompt: judgeText },
      { id: '3', subject: '数学', prompt: choiceDup },
    ],
    (x) => x.subject,
    (x) => x.prompt,
  )
  assert.equal(unique.length, 2)
  assert.deepEqual(
    unique.map((x) => x.id),
    ['1', '2'],
  )

  const makeItem = (text) => ({
    exam: { subject: '数学', kind: 'history', pages: [{ width: 1420, height: 160 }] },
    q: { text, textOnly: true, masks: [], page: 0 },
  })
  const sections = buildPaperSections([makeItem(choiceText), makeItem(judgeText)], { sections: true })
  assert.equal(sections.length, 2)
  assert.equal(sections[0].ordinal, '一')
  assert.equal(sections[0].title, '判断题')
  assert.equal(sections[0].items[0].label, '1')
  assert.equal(sections[1].ordinal, '二')
  assert.equal(sections[1].title, '选择题')
  assert.equal(sections[1].items[0].label, '1')
})
