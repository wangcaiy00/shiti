import { renderData,rearrange } from '../src/schoolFigures.ts'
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

test('a material can change the order, category and counts without changing the three questions',()=>{
  const input='下图是同学喜欢的运动项目。跑步、游泳、跳远和踢足球。喜欢哪项的人最多？最少呢？喜欢游泳和跳远的共有多少人？'
  const plan={kind:'pictograph',labels:['跳远','跑步','踢足球','游泳'],values:[7,12,9,4]}
  const v=diagramVariation(input,'统计','数学',true,plan)
  const d=v.figure.data
  assert.deepEqual(d.values,[12,4,7,9])
  assert.equal(v.prompt.match(/（\s*）/g).length,5)
  assert.match(v.answer,/跑步，12人；游泳，4人；4＋7＝11人/)
  assert.equal(v.figure.items.filter(x=>!['lines','label','rect'].includes(x.icon)).length,32)
  const changed=renderData({...d,values:[10,8,6,15]},input)
  assert.match(changed.answer,/踢足球，15人；跳远，6人；8＋6＝14人/)
  assert.equal(changed.figure.items.filter(x=>!['lines','label','rect'].includes(x.icon)).length,39)
  const moved=renderData(rearrange(changed.figure.data),input)
  assert.equal(moved.answer,changed.answer)
  assert.throws(()=>renderData({...d,values:[7,8,10,10]},input))
  const table=diagramVariation('根据下表的统计表，喜欢梨、香蕉、橘子和苹果的同学中，哪种最多？最少？梨和香蕉一共有多少人？')
  assert.equal(table.figure.data.kind,'surveyTable')
  assert.equal(table.prompt.match(/（\s*）/g).length,5)
})

test('line diagrams, cuboid projections, shape categories and price tags have verifiable answers',()=>{
  for(let round=0;round<20;round++){
    const views=diagramVariation('观察长方体，从右面看到的图形是（ ）')
    assert.match(views.prompt,/右面/)
    assert.doesNotMatch(views.prompt,/体积/)
    const options=views.figure.items.filter(x=>x.icon==='rect')
    assert.equal(options.length,3)
    const h=views.figure.height
    assert.equal(options.findIndex(({box:[l,t,r,b]})=>r-l<(b-t)*h/1000),'ABC'.indexOf(views.answer))
    assert.equal(classifyQuestion({text:views.prompt,answer:views.answer,figure:views.figure},'数学'),'choice')
    const classified=diagramVariation('数一数，下面的图中正方形、三角形、长方形和圆各有几个？')
    assert.equal(classified.figure.data.kind,'shapeCount')
    const icons={正方形:'square',长方形:'rect',三角形:'triangle',圆形:'circle'}
    for (const [name,icon] of Object.entries(icons)){
      const n=classified.figure.items.filter(x=>x.icon===icon).length
      assert.ok(n && classified.answer.includes(name+n+'个'))
    }
    const prices=diagramVariation('下面的文具价签中有铅笔、橡皮、尺子和文具盒。买其中一件付了10元，应找回多少钱？')
    const tags=prices.figure.items.filter(el=>el.icon==='label' && /元$/.test(el.text))
    const {labels,values}=prices.figure.data
    assert.deepEqual(tags.map(el=>Math.round(parseFloat(el.text)*10)),values)
    const cost=values[labels.findIndex(n=>prices.prompt.includes('买'+n+'一件'))]
    const paid=Number(prices.prompt.match(/付了(\d+)元/)[1])
    assert.ok(prices.answer.endsWith(((paid*10-cost)/10).toFixed(1)+'（元）'))
    const segments=diagramVariation('下图中哪两条线段互相平行？找出一组互相垂直的直线。')
    const paths=segments.figure.items.filter(el=>el.icon==='lines').map(el=>el.paths[0])
    const names=segments.figure.items.filter(el=>el.icon==='label').map(el=>el.text).join('').match(/../g)
    assert.ok(segments.answer.includes(names[0]+' ∥ '+names[1]))
    assert.ok(segments.answer.includes(names[2]+' ⊥ '+names[0]))
    assert.ok(paths[0][1]===paths[0][3] && paths[1][1]===paths[1][3] && paths[2][0]===paths[2][2])
  }
})
