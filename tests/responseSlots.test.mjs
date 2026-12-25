import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rebuildPaper, expressionSlot, moneyConversion, normalizePromptSlot, splitResponse } from '../src/responseSlots.mjs'
import { classifyQuestion,parseQuestion } from '../src/questionLayout.ts'
import {variation} from '../src/variants.ts'
const page=blocks=>({schema:1,blocks})
test('answer-aware blank worksheet keeps original number, unit and location even when the reading repeats the whole equation',()=>{
  const rect={x:.08,y:.65,w:.82,h:.07}
  const q={sourceNumber:'12',mark:'cross',prompt:'5角8分＝5.8元',student:'5角8分=5.8元',confidence:.98,rect}
  const raw=page([{type:'question',text:'12. 5角8分＝5.8元 ×'}])
  const result=rebuildPaper(raw,[q])
  assert.equal(result.blocks[0].text,'12. 5角8分 = （　　）元')
  assert.deepEqual(result.blocks[0].position,rect)
  assert.equal(raw.blocks[0].text,'12. 5角8分＝5.8元 ×')
  assert.deepEqual(rebuildPaper(result,[q]),result)
  assert.equal(moneyConversion('5角8分= 元').display,'0.58元')
  assert.equal(splitResponse('7.5-3.4=4.2','7.5-3.4=4.2').prompt,'7.5-3.4 =')
})
test('preserve printed givens, equations, judgement, drawings, choices and mismatched answers',()=>{
  const q={sourceNumber:'2',mark:'none',prompt:'3×4=',student:'12',confidence:.98}
  const blocks=[
    {type:'text',text:'已知 a+b=12，求 a。'},
    {type:'question',text:'x+5=7'},
    {type:'question',text:'2. 3×4=13'},
    {type:'question',text:'3×4=12',choices:['A. 对','B. 错']},
    {type:'figure',items:[{icon:'circle',box:[0,0,50,50]}]},
    {type:'grid',rows:[['2. 3×4＝12 ✓','6÷3=( )']]},
    {type:'section',text:'判断题'},
    {type:'question',text:'3×4=12'},
  ]
  const out=rebuildPaper(page(blocks),[q]).blocks
  assert(out[2].uncertain)
  for(const i of [0,1,2,3,4,6,7])assert.equal(out[i].text,blocks[i].text)
  assert.deepEqual(out[4].items,blocks[4].items)
  assert.equal(rebuildPaper(page([blocks[5]]),[q]).blocks[0].rows[0][0],'2. 3×4 = ______')
  assert.throws(()=>rebuildPaper(page([{type:'title',text:'习题'}])))
  assert.equal(expressionSlot('2+3=5=10÷2'),undefined)
})
test('unit conversions get writable spaces in originals and variants',()=>{
  for(const text of ['5角8分 = 元','6角7分＝元','8米=厘米','2千克=___克']){
    assert.equal(classifyQuestion({text},'数学'),'fill')
    assert.match(parseQuestion(text).stem,/（　　）/)
  }
  const v=variation('5角8分 = 元')
  assert.equal(classifyQuestion({text:v.prompt},'数学'),'fill')
  assert.equal(moneyConversion(v.prompt).display,v.answer)
  const v2 = variation('5角8分 = （　　）元')
  assert.equal(moneyConversion(v2.prompt).display, v2.answer)
  const vd = variation('7.5 - 3.4 =')
  assert.match(vd.prompt, /________/)
  assert.match(vd.answer, /^\d+(?:\.\d{1,2})?$/)
  assert.equal(normalizePromptSlot('5角8分 = 元'), '5角8分 = （　　）元')
  assert.equal(splitResponse('5角8分 = （5.8）元', '5.8元')?.prompt, '5角8分 = （　　）元')
  assert.equal(parseQuestion('已知 a = 3 米，求面积。').stem,'已知 a = 3 米，求面积。')
})
