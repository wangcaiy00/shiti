import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyQuestion } from '../src/questionLayout.ts'
import { planVariations } from '../server/variation-plans.mjs'
import { variation } from '../src/variants.ts'

test('small changes preserve the answers derived from the new conditions', () => {
  for (let run = 0; run < 40; run++) {
    const eq = variation('1. 解方程 2x + 5 = 13')
    const [a, b, c] = eq.prompt.match(/\d+/g).map(Number)
    assert.notEqual(c, 13)
    assert.equal(eq.answer, 'x = ' + (c - b) / a)
    const abs = variation('若 |x + 1| = 3，则 x 的值为？')
    const [offset, value] = abs.prompt.match(/\d+/g).map(Number)
    const roots = abs.answer.match(/-?\d+/g).map(Number)
    assert.equal(new Set(roots).size, 2)
    for (const x of roots) assert.equal(Math.abs(x + offset), value)
    const square = variation('求解 x² - 6x + 8 = 0')
    const [u, v] = square.prompt
      .replaceAll('−', '-')
      .replace(/\s/g, '')
      .match(/[+-]\d+/g)
      .map(Number)
    for (const x of square.answer.match(/-?\d+/g).map(Number)) assert.equal(x * x + u * x + v, 0)
    const frac = variation('计算 2/3 - 1/5 =')
    const [n, d, p, q] = frac.prompt.match(/\d+/g).map(Number)
    const [numerator, denominator = 1] = frac.answer.split('/').map(Number)
    assert.equal(numerator * d * q, (n * q - p * d) * denominator)
  }
})

test('multiple choice changes order and never invents a missing key', () => {
  const item = variation('请选择正确答案 A. 选甲 B. 选乙 C. 选丙')
  assert.doesNotMatch(item.prompt, /A\. 选甲/)
  assert.equal(item.answer, '')
  assert.throws(() => variation(''))
})

test('calendar, proposition, weighing and ordinary arithmetic preserve the original task', () => {
  for(let i=0;i<20;i++) {
    const dates=variation('闰年有（ ）天，平年有（ ）天，合（ ）个星期零（ ）天。','数学',
      {kind:'days',values:[2100,2024]})
    const [a,b]=dates.prompt.match(/\d{4}/g).map(Number)
    assert.equal(new Date(Date.UTC(a,1,29)).getUTCMonth(),1)
    assert.equal(new Date(Date.UTC(b,1,29)).getUTCMonth(),2)
    assert.match(dates.answer,/366；365；52；1/)
    assert.equal(dates.prompt.match(/（\s*）/g).length,4)
    const money=variation('判断：3角6分＝0.36元。（ ）','数学')
    const [,j,f,n]=money.prompt.match(/(\d)角(\d)分＝([\d.]+)元/)
    assert.equal(money.answer.startsWith('√'),Number(j)*10+Number(f)===Math.round(Number(n)*100))
    assert.equal(classifyQuestion({text:money.prompt,answer:money.answer}),'judge')
    const product=variation('6×8=47','数学')
    const [x,y,z]=product.prompt.match(/\d+/g).map(Number)
    assert.equal(product.answer.startsWith('√'),x*y===z)
    const weighed=variation('一筐橘子连筐重29.9千克，取走一半后连筐重16.5千克，原来橘子重多少千克？','数学')
    const [full,remaining]=weighed.prompt.match(/\d+(?:\.\d+)?/g).map(n=>Math.round(+n*10))
    assert.ok(full>remaining && remaining*2>full)
    assert.ok(weighed.answer.endsWith((full-remaining)*2/10+'（千克）。'))
    assert.doesNotMatch(weighed.prompt,/回忆|补全|橘子/)
  }
  assert.throws(()=>variation('某道没有给出具体数据的题目。','数学'))
})

test('plan verification is indexed, isolated, and receives no source image or pupil data', async t=>{
  const calls=[]
  const replies=[{items:[
    {id:5,kind:'text',prompt:'水果店有30个梨，卖出6个，还剩几个？',answer:'999'},
    {id:2,kind:'pictograph',labels:['游泳','跑步','跳远'],values:[6,12,9]},
    {id:4,kind:'text',prompt:'两枝铅笔每枝2元，共多少钱？',answer:'4元'},
    {id:3,kind:'text',prompt:' 5   + 8 =',answer:'13'},
  ]},{checks:[{id:4,ok:true},{id:5,ok:false}]}]
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    calls.push(JSON.parse(options.body))
    return Response.json({choices:[{message:{content:JSON.stringify(replies.shift())}}]})
  })
  const source=['未识别','下图是运动项目。','5+8=','每枝铅笔3元，买两枝需要多少钱？','有十个梨，卖了一个还剩几个？']
  const questions=source.map(prompt=>({subject:'数学',prompt,picture:'private-picture',student:'private-answer',id:'secret-owner'}))
  const {items}=await planVariations({apiKey:'test-only',endpoint:'http://127.0.0.1/',timeoutMs:1000},questions)
  assert.equal(calls.length,2)
  assert.doesNotMatch(JSON.stringify(calls),/private-picture|private-answer|secret-owner/)
  assert.equal(items.length,5)
  assert.ok(items[0].error && items[2].error && items[4].error)
  assert.deepEqual(items[1],{kind:'pictograph',labels:['游泳','跑步','跳远'],values:[6,12,9]})
  assert.equal(items[3].answer,'4元')
})

test('known structured model codes recover misplaced category data without using arbitrary text', async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({choices:[{message:{content:JSON.stringify({items:[
    {id:'1',kind:'填空',labels:['pictograph'],values:['跑步','游泳','跳远',8,12,6]},
    {id:2,kind:'判断',labels:['moneyTruth'],values:[4,7]},
    {id:3,kind:'解答',labels:['boxHalf'],values:[35.4,18.2]},
    {id:4,kind:'未知',labels:['arbitrary'],values:[1,2]}
  ]})}}]}))
  const questions=['下面是运动统计图','4角7分等于4.7元','一箱橘子卖出一半','其他题'].map(prompt=>({subject:'数学',prompt}))
  const {items}=await planVariations({apiKey:'test-only',endpoint:'http://127.0.0.1/',timeoutMs:1000},questions)
  assert.deepEqual(items[0],{kind:'pictograph',labels:['跑步','游泳','跳远'],values:[8,12,6]})
  assert.deepEqual(items[1],{kind:'moneyTruth',labels:[],values:[4,7]})
  assert.deepEqual(items[2],{kind:'boxHalf',labels:[],values:[]})
  assert.ok(items[3].error)
})
