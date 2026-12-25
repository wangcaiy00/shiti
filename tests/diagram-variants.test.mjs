import { test } from 'node:test'
import { classifyQuestion } from '../src/questionLayout.ts'
import assert from 'node:assert/strict'
import { createFigureVariant, diagramVariation, figureCatalog } from '../src/diagramVariants.ts'

test('all diagram templates create bounded printable figures and answers', () => {
  for (const type of Object.keys(figureCatalog))
    for (let i = 0; i < 10; i++) {
      const v = createFigureVariant(type, type === 'dots' ? '在点子图上画钝角' : '')
      assert.ok(v.prompt && v.answer && v.figure.items.length, type)
      for (const el of v.figure.items) {
        assert.ok(
          el.box.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000.01),
          type + ': ' + JSON.stringify(el),
        )
        assert.ok(el.box[0] < el.box[2] && el.box[1] < el.box[3], type)
        for (const path of el.paths || [])
          assert.ok(
            path.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000.01),
            type,
          )
      }
    }
})
test('money answers match denominations in new figure, never original handwriting', () => {
  for (let i = 0; i < 20; i++) {
    const v = diagramVariation(
      '读一读，写一写。（左图人民币纸币和硬币）____元。',
      '人民币的认识',
      '数学',
      true,
    )
    const figures = v.figure.items.filter((el) => ['banknote', 'coin'].includes(el.icon))
    const cents = (el) =>
      Number.parseInt(el.text) * (el.text.endsWith('元') ? 100 : el.text.endsWith('角') ? 10 : 1)
    const sides = [figures.filter((e) => e.box[0] < 500), figures.filter((e) => e.box[0] > 500)]
    const expected = sides.map((a) => (a.reduce((sum, e) => sum + cents(e), 0) / 100).toFixed(2))
    assert.equal(v.answer.match(/\d+\.\d{2}/g).join(','), expected.join(','))
    assert.ok(!v.prompt.includes(expected[0] + '元'))
  }
})
test('angle drawing task only contains blank dots; no copied or solved rays', () => {
  const v = diagramVariation('在点子图上画一个钝角。', '角的画法', '数学', true)
  assert.match(v.prompt, /钝角/)
  assert.ok(v.figure.items.every((i) => i.icon === 'dot'))
  assert.match(v.answer, /大于90°/)
  assert.equal(classifyQuestion({ text: v.prompt, answer: v.answer, figure: v.figure }, '数学'), 'solve')
  assert.equal(diagramVariation('看图回答无法确定的复杂装置问题', '未知', '数学', true), null)
})
test('upper grade figure variants are generated, not text-only', () => {
  for (const [s, kind] of [
    ['看图求圆面积', 'plane'],
    ['如图求圆锥体积', 'solids'],
    ['扇形统计图', 'pie'],
    ['看图按比例尺求距离', 'route'],
    ['方格纸旋转', 'transform'],
    ['看图：转盘可能性', 'probability'],
  ]) {
    const v = diagramVariation(s, '', '数学', true)
    assert.ok(v?.figure.items.length, kind)
    assert.ok(v.answer, kind)
  }
  assert.ok(diagramVariation('Look at the picture. 看图写单词。', '', '英语', true)?.figure)
  assert.equal(diagramVariation('3+4=', '', '数学', false), null)
})
test('train mileage table and square plane problems generate valid printable variants with exact answers', () => {
  const mileagePrompt =
    '下面是“A市—E市”沿线各大站的火车里程表。\nA市—B市185千米，A市—C市423千米，A市—D市650千米，A市—E市916千米。\n(1)B市到C市有多少千米？画一画，算一算。\n(2)B市到E市有多少千米？'
  for (let i = 0; i < 10; i++) {
    const v = diagramVariation(mileagePrompt, '里程表问题', '数学', true)
    assert.ok(v?.figure?.items.length > 10)
    assert.match(v.prompt, /火车里程表/)
    assert.match(v.prompt, /\(1\)/)
    assert.match(v.prompt, /\(2\)/)
    const nums = [...v.prompt.matchAll(/A市—[B-E]市(\d+)千米/g)].map((m) => Number(m[1]))
    assert.equal(nums.length, 4)
    assert.ok(nums[0] < nums[1] && nums[1] < nums[2] && nums[2] < nums[3])
    assert.ok(v.answer.includes(String(nums[1] - nums[0])))
  }
  const sq = diagramVariation('求图中正方形的周长。', '正方形周长', '数学', true)
  assert.ok(sq?.figure?.items.length)
  assert.match(sq.prompt, /正方形的周长/)
})
