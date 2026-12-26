import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import {
  arithmetic,
  evaluateExpression,
  extractStudentNumber,
  answersEquivalent,
  grade,
  checkedVariants,
} from '../server/grading.mjs'
import { alignQuestionBoxes, inspectBoxRedInk } from '../server/ocr-locate.mjs'
import { questionRect } from '../server/crop.mjs'
import { local } from '../server/local.mjs'
import { modelConfig } from '../server/deepseek.mjs'

import { findOralGrid, rebuildOralGrid } from '../server/oral-grid.mjs'
import { readPage, exactZeroChoice, exactOrderAnswer, comparedTotal } from '../server/grading.mjs'
test('printed comparison totals are solved only with independent OCR of both given values',()=>{
  const prompt='故事书有230本，漫画书比故事书多60本，求两种书一共有多少本。'
  const spans=[{l:100,t:100,r:150,b:120,text:'230本'},{l:200,t:100,r:250,b:120,text:'多60本'}]
  assert.equal(comparedTotal(prompt,'230+230+60=520(本)',spans,[80,80,270,140])?.match,true)
  assert.equal(comparedTotal(prompt,'500本',spans,[80,80,270,140])?.match,false)
  assert.equal(comparedTotal(prompt,'520本',spans.slice(0,1),[80,80,270,140]),null)
})
test('a ranking exercise stays one exercise and detects reversed comparisons',()=>{
  const prompt='给算式重新排队，从小到大排列：24÷3、48÷4、15÷5。'
  assert.equal(exactOrderAnswer(prompt,'48÷4<24÷3<15÷5')?.match,false)
  assert.equal(exactOrderAnswer(prompt,'15÷5<24÷3<48÷4')?.match,true)
  assert.equal(exactOrderAnswer('给算式重新排队：24÷3、48÷4、15÷5。','15÷5<24÷3<48÷4'),null)
})
test('choice on trailing zeros computes the options rather than echoing a wrong key',()=>{
  assert.deepEqual(exactZeroChoice('积的末尾有2个0的是（ ）。A. 20×5\nB. 200×5\nC. 40×3','A')?.answer,'A')
  assert.equal(exactZeroChoice('积的末尾有2个0的是（ ）。A. 20×5\nB. 200×5\nC. 40×3','B')?.match,false)
})
test('overlapping oral calculation columns do not reject the entire scan',()=>{
  const base={sourceNumber:'1',topic:'口算',mark:'none',confidence:.98,diagram:false,reason:'',explanation:'',answer:'12',student:'12'}
  const a={...base,prompt:'3×4=',box:[100,100,250,240]}
  const b={...base,prompt:'5×2=',box:[100,150,250,185]}
  const p=readPage({subject:'数学',materials:[],items:[a,b]})
  assert.equal(p.items.length,2);assert.ok(p.items.every(q=>q._layoutDisputed))
  assert.throws(()=>readPage({subject:'数学',materials:[],items:[a,{...b,prompt:'有5盒苹果，一共有几个？'}]}))
})
test('oral calculation columns use independent rows, stable numbering, and recover a missing OCR cell', async t=>{
  const s=(text,l,y)=>({text,l,t:y,r:l+110,b:y+18})
  const spans=[{text:'1.口算。',l:60,t:100,r:180,b:120},
    s('4x6=24',150,145),s('30×390',150,205),
    s('42÷7=6',470,145),s('35÷S=7',470,175),s('70÷7=10',470,205),
    {text:'2.脱式计算。',l:60,t:250,r:220,b:270}]
  const original=[{prompt:'口算：4×6=\n8×2=\n30×3=',student:'24；16；90',sourceNumber:'1',box:[140,140,280,224]},
    {prompt:'口算：42÷7=\n35÷5=\n70÷7=',student:'6；7；9',sourceNumber:'1',box:[460,140,600,224]},
    {prompt:'30×3=',student:'90',box:[140,270,280,300]}]
  const unrelated={prompt:'90+3=',sourceNumber:'2',box:[140,280,250,310]}
  const page={subject:'数学',items:[...original,unrelated]}
  const grid=findOralGrid(page,spans)
  assert.equal(grid.cells.length,6)
  assert.equal(grid.cells[1].k,'8*2')
  assert.equal(grid.cells[1].inferred,true)
  assert.equal(grid.cells[4].k,'35/5')
  assert.ok(grid.cells[0].box[3]<=grid.cells[1].box[1])
  t.mock.method(globalThis,'fetch',async(_url,{body})=>{
    const request=JSON.parse(body)
    assert.doesNotMatch(request.messages[1].content[0].text,/8\*2|8×2|student|24/)
    const items=grid.cells.map((c,i)=>({id:c.id,printed:c.k+'=',student:['24','16','90','6','7','9'][i],status:'written',confidence:.98}))
    return Response.json({choices:[{message:{content:JSON.stringify({items})}}]})
  })
  const prepared={width:1000,height:1000,levelRgb:Buffer.alloc(3000000,255)}
  assert.equal(await rebuildOralGrid({endpoint:'http://127.0.0.1',timeoutMs:1000,maxTokens:1000},prepared,page,spans),true)
  assert.deepEqual(page.items.slice(0,6).map(q=>q.sourceNumber),['1-1','1-2','1-3','1-4','1-5','1-6'])
  assert.equal(page.items.at(-1),unrelated)
  assert.deepEqual(page.items.slice(0,6).map(q=>q.student),['24','16','90','6','7','9'])
  for(const q of page.items.slice(0,6))q.originalReading={student:q.student,answer:q.answer,mark:q.mark,confidence:q.confidence}
  await decidePage({}, {items:page.items.slice(0,6)},'homework')
  // Exact arithmetic judges wrong answers, rather than assuming all are correct.
  assert.equal(page.items[5].verdict,'wrong')
  assert.equal(page.items[5].answer,'10')
  assert.equal(page.items.slice(0,5).every(q=>q.verdict==='right'),true)
})


const sample = {
  box: [70, 150, 880, 245],
  prompt: '37 + 25 =',
  mark: 'cross',
  student: '52',
  confidence: 0.99,
  topic: '进位加法',
  reason: '',
  answer: '62',
  explanation: '37 + 25 = 62',
  diagram: false,
}
const payload = (items = [sample]) => JSON.stringify({ subject: '数学', items })
async function responder(t, answers, ink) {
  let calls = 0
  const server = createServer(async (req, res) => {
    let raw=''
    for await (const chunk of req) raw+=chunk
    let guide=''
    try { guide=JSON.parse(raw).messages[0].content } catch {}
    const typed=ink && (guide.includes('只做手写笔迹转录') ? ink.student : guide.includes('只识别红色笔迹') ? ink.teacher : null)
    const content = typed ? JSON.stringify(typed) : answers[calls++] ?? 'invalid'
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return {
    model: {
      ...modelConfig(
        {
          model: 'test',
          baseUrl: 'http://127.0.0.1:' + server.address().port,
          timeoutMs: 6000,
          maxTokens: 3000,
        },
        { DEEPSEEK_API_KEY: 'synthetic-only' },
      ),
      vision: true,
    },
    calls: () => calls,
  }
}
test('only unambiguous integer arithmetic qualifies', () => {
  assert.equal(arithmetic('３７＋２５＝'), 62)
  assert.equal(arithmetic('12 × 6 ='), 72)
  assert.equal(arithmetic('−2+4'), undefined)
  for (const p of ['x+5=7', '8/0', '2²+8', '1 2+5', '3/4', '2+3=4', '2+3=？.', '35%×2'])
    assert.equal(arithmetic(p), undefined)
})
test('invalid output retries once; exact errors override ticks, conflicting crosses require review', async (t) => {
  const rows = [
    { mark: 'tick' },
    { mark: 'cross', student: '62' },
    { mark: 'unclear' },
    { mark: 'none', confidence: 0.91 },
    { mark: 'none' },
    { mark: 'none', student: '62' },
    { mark: 'none', student: '?' },
    { mark: 'cross', confidence: 0.51 },
    { mark: 'none', prompt: 'x+5=7', answer: '2', student: '3' },
  ].map((r, i) => ({ ...sample, ...r, box: [20, i * 100, 900, i * 100 + 80] }))
  const { model, calls } = await responder(t, [
    payload([{ ...sample, box: [1, 0, 1100, 20] }]),
    payload(rows),
    JSON.stringify({ checks: [false] }),
  ])
  const page = await grade(model, 'data:image/jpeg;base64,AA==')
  assert.equal(calls(), 3)
  assert.deepEqual(
    page.items.map((q) => q.verdict),
    ['wrong', 'review', 'review', 'review', 'wrong', 'right', 'review', 'review', 'review'],
  )
  assert.equal(page.items.at(-1).verified, false)
  assert.match(page.items[4].basis, /可能有误/)
})
test('unsafe or wrong variants are rejected despite plausible reasoning', async (t) => {
  const { model, calls } = await responder(t, ['{"checks":[false]}'])
  let turn = 0
  await assert.rejects(
    checkedVariants(model, [sample], async () => ({
      items: [{ prompt: '45 + 23 =', answer: ++turn === 1 ? '58。正确答案是68。' : '68。' }],
    })),
  )
  assert.equal(turn, 2)
  assert.equal(calls(), 1)
})
test('per-account atomic scans, idempotent parallel retries, no correction overwrite or cross-account access', async (t) => {
  const { model, calls } = await responder(t, [payload(), payload(), payload(), '{', '{}'])
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(
    "PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES ('a'),('b');",
  )
  for (const migration of ['0000_mistakes', '0001_local', '0002_sources', '0003_boundaries']) {
    const sql = readFileSync('server/migrations/' + migration + '.sql', 'utf8')
    db.exec(sql)
    db.exec(sql)
  }
  const a = local(db, 'a', model, () => {}),
    b = local(db, 'b', model, () => {})
  const sheet = (n) =>
    'data:image/jpeg;base64,' + readFileSync('tests/sheet' + n + '.jpg').toString('base64')
  const body = { url: sheet(''), sourceId: 'source', name: 'test', pageNo: 1 }
  const [page, again] = await Promise.all([a.scan(body), a.scan(body)])
  assert.equal(page.added, 1)
  assert.equal(again.added, 0)
  assert.equal(calls(), 1)
  const id = page.items[0].id
  assert.throws(() => b.original(page.digest))
  assert.throws(() => b.practice({ ids: [id], action: '练习答错', title: '隔离' }))
  db.prepare('UPDATE mistakes SET prompt=?,archived_at=? WHERE id=?').run('校对文字', 1, id)
  await a.scan(body)
  const read = () => db.prepare('SELECT prompt,archived_at FROM mistakes WHERE id=?').get(id)
  assert.equal(read().archived_at, 1)
  await a.scan({ ...body, url: sheet('2') })
  assert.equal(read().archived_at, null)
  assert.equal(read().prompt, '校对文字')
  const entry = { id, prompt: read().prompt }
  a.enrich([entry])
  assert.equal(entry.ai.verified, false)
  assert.equal(entry.stats.errors, 2)
  assert.equal((await b.scan(body)).added, 1)
  await assert.rejects(a.scan({ ...body, url: sheet('2'), name: '' }))
  await assert.rejects(b.scan({ ...body, url: sheet('2') }))
  assert.equal(db.prepare('SELECT count(*) AS n FROM scans').get().n, 3)
  assert.equal(db.prepare('SELECT count(*) AS n FROM mistakes').get().n, 2)
})

test('verified unmarked non-arithmetic questions grade accurately without flooding review', async (t) => {
  const rows = [
    {
      box: [80, 100, 920, 180],
      prompt: '站在不同位置观察同一个长方体，每次最多只能看到这个长方体的（ ）个面。',
      mark: 'none',
      student: '3',
      confidence: 0.95,
      topic: '观察物体',
      reason: '',
      answer: '3',
      explanation: '从顶点方向最多看到3个面。',
      diagram: false,
    },
    {
      box: [80, 200, 920, 280],
      prompt: '相邻的两个长度单位之间的进率是10。',
      mark: 'none',
      student: '√',
      confidence: 0.96,
      topic: '长度单位',
      reason: '米和千米进率为1000',
      answer: '×',
      explanation: '米和千米之间的进率是1000。',
      diagram: false,
    },
    {
      box: [80, 300, 920, 380],
      prompt: '看图连一连。',
      mark: 'none',
      student: '连线',
      confidence: 0.9,
      topic: '观察物体',
      reason: '',
      answer: '小鸟连上面',
      explanation: '看图判断。',
      diagram: true,
    },
  ]
  const { model } = await responder(t, [
    payload(rows),
    JSON.stringify({ checks: [true, true], matches: [true, false] }),
  ])
  const page = await grade(model, 'data:image/jpeg;base64,AA==')
  assert.deepEqual(
    page.items.map((q) => q.verdict),
    ['right', 'wrong', 'review'],
  )
  assert.match(page.items[0].basis, /核验作答正确/)
  assert.match(page.items[1].basis, /核验判错/)
  assert.match(page.items[2].basis, /含图示/)
  assert.equal(answersEquivalent('√', '×'), false)
  assert.equal(answersEquivalent('c', 'C'), true)
  assert.equal(answersEquivalent('8，5，0，八点五零', '8, 5, 0, 八点五零'), true)
})

test('OCR alignment corrects drifted VLM boxes, excludes score headers, and preserves tilted lines', () => {
  const items = [
    {
      box: [80, 120, 920, 250],
      sourceNumber: '1',
      prompt: '一盒水彩笔8.50元，8.50元读作（ ）元。',
      student: '八点五零',
      diagram: false,
    },
    {
      box: [80, 250, 920, 310],
      sourceNumber: '2',
      prompt: '站在不同位置观察同一个长方体，最多看到（ ）个面。',
      student: '3',
      diagram: false,
    },
  ]
  const spans = [
    { l: 120, t: 114, r: 830, b: 148, text: '题号 一 二 三 四 五 六 七 总分' },
    { l: 120, t: 145, r: 180, b: 173, text: '得分' },
    { l: 84, t: 188, r: 417, b: 220, text: '一、填一填。（每空1分，共22分）' },
    { l: 105, t: 222, r: 890, b: 250, text: '1.一盒水彩笔8.50元，8.50元读作' },
    { l: 125, t: 252, r: 295, b: 274, text: '(八点五零)元。' },
    { l: 102, t: 268, r: 860, b: 298, text: '2.站在不同位置观察同一个长方体，最多看到(3)' },
    { l: 124, t: 298, r: 192, b: 320, text: '个面。' },
  ]
  const aligned = alignQuestionBoxes(items, spans, 1800, 2400, 0)
  assert.equal(aligned[0].grounded, true)
  // Excludes score table and section header above Q1, and keeps Q1 line 2 intact despite slight tilt overlap!
  assert(aligned[0].box[1] >= 218 && aligned[0].box[1] <= 224, 'Q1 top: ' + aligned[0].box)
  assert(aligned[0].box[3] >= 274, 'Q1 bottom includes line 2: ' + aligned[0].box)
  assert(aligned[1].box[1] >= 264 && aligned[1].box[3] >= 320, 'Q2 bounds: ' + aligned[1].box)

  // Score-table red tail originating at t=126 must NOT count as a local red mark for Q1 (t=220..278).
  const red = inspectBoxRedInk(aligned[0].levelBox, [
    { l: 776, t: 126, r: 819, b: 230, w: 43, h: 104, pixels: 287, giant: false },
  ])
  assert.equal(red.hasLocalRedMark, false)

  // Grounded box in crop.mjs preserves bounds without climbing up into headers
  const W = 200,
    H = 200
  const gray = new Uint8Array(W * H).fill(240)
  for (let x = 20; x < 180; x++) gray[50 * W + x] = 30
  const rect = questionRect({ box: [100, 220, 900, 280], grounded: true }, [], gray, W, H)
  assert.equal(rect.blank, false)
  assert(rect.top >= 42 && rect.top <= 46)
})

test('scan cache automatically upgrades legacy v1 scans and supports explicit refresh', async (t) => {
  const { model, calls } = await responder(t, [payload(), payload()])
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(
    "PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES ('a');",
  )
  for (const migration of ['0000_mistakes', '0001_local', '0002_sources', '0003_boundaries']) {
    db.exec(readFileSync('server/migrations/' + migration + '.sql', 'utf8'))
  }
  const a = local(db, 'a', model, () => {})
  const url = 'data:image/jpeg;base64,' + readFileSync('tests/sheet.jpg').toString('base64')
  const body = { url, sourceId: 's1', name: 'test', pageNo: 1 }
  // Keep the legacy mode readable for manual confirmations during an upgrade.
  const { createHash } = await import('node:crypto')
  const bytes = Buffer.from(url.slice(23), 'base64')
  const digest = createHash('sha256').update(bytes).digest('hex')
  db.prepare('INSERT INTO scans VALUES(?,?,?,?,?,?,?,?)').run(
    'a',
    digest,
    's1',
    'test',
    1,
    bytes,
    JSON.stringify({
      version: 1,
      items: [],
      byMode: { homework: { version: 5, items: [{ id: 'prior' }] } },
    }),
    1,
  )
  const first = await a.scan(body)
  assert.equal(first.version, 15)
  assert.equal(
    JSON.parse(db.prepare('SELECT result FROM scans').get().result).byMode.homework.items[0].id,
    'prior',
  )
  assert.equal(calls(), 1)
  // Normal repeat reuses the upgraded cache
  const reused = await a.scan(body)
  assert.equal(reused.reused, true)
  assert.equal(calls(), 1)
  // Explicit refresh re-runs scan without duplicating mistake rows or error logs
  const refreshed = await a.scan({ ...body, refresh: true })
  assert.equal(refreshed.reused, undefined)
  assert.equal(calls(), 2)
  assert.equal(db.prepare('SELECT count(*) AS n FROM mistakes').get().n, 1)
  assert.equal(db.prepare('SELECT count(*) AS n FROM practice_log').get().n, 1)
})

test('homework mode grades ungraded diagram/table, blank, and word problems without polluting mistakes', async (t) => {
  const rows = [
    {
      box: [60, 80, 920, 320],
      prompt: '下面是“A市—E市”沿线各大站的火车里程表。(1) B市到C市有多少千米？(2) B市到E市有多少千米？',
      mark: 'none',
      student: '(1) 423-185=238（千米） (2) 916-185=731（千米）',
      confidence: 0.94,
      topic: '里程表与减法应用',
      reason: '',
      answer: '(1) 238千米 (2) 731千米',
      explanation: 'B到C用423-185=238；B到E用916-185=731。',
      studentCorrect: true,
      diagram: true,
    },
    {
      box: [60, 360, 920, 520],
      prompt: '看图求周长。长方形长8厘米，宽5厘米。',
      mark: 'none',
      student: '8+5=13（厘米）',
      confidence: 0.93,
      topic: '长方形周长',
      reason: '只算了长加宽，忘记乘2',
      answer: '26厘米',
      explanation: '周长 = (8 + 5) × 2 = 26（厘米）。',
      studentCorrect: false,
      diagram: true,
    },
    {
      box: [60, 560, 920, 720],
      prompt: '学校门前有一条公路，每隔3米种一棵树，从头到尾共种201棵，公路长多少米？',
      mark: 'none',
      student: '',
      confidence: 0.95,
      topic: '植树问题',
      reason: '未作答',
      answer: '600米',
      explanation: '(201 - 1) × 3 = 600（米）。',
      studentCorrect: false,
      diagram: false,
    },
    {
      box: [60, 760, 920, 900],
      prompt: '补充算式。',
      mark: 'none',
      student: '看不清',
      confidence: 0.65,
      topic: '竖式计算',
      reason: '',
      answer: '12',
      explanation: '模糊。',
      studentCorrect: null,
      diagram: false,
    },
  ]
  const { model } = await responder(t, [
    payload(rows),
    JSON.stringify({ checks: [true, false], matches: [false, null] }),
  ])
  const page = await grade(model, 'data:image/jpeg;base64,AA==', { mode: 'homework' })
  assert.equal(page.mode, 'homework')
  assert.deepEqual(
    page.items.map((q) => q.verdict),
    ['right', 'wrong', 'wrong', 'review'],
  )
  assert.match(page.items[0].basis, /视觉批改正确/)
  assert.equal(page.items[0].verified, true)
  assert.match(page.items[1].basis, /视觉批改判错/)
  assert.match(page.items[2].basis, /未作答/)
  assert.match(page.items[3].basis, /核对/)

  // Verify local.scan in homework mode bypasses graded cache and waits for parent confirmation before saving to mistakes.
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES ('u1');")
  for (const migration of ['0000_mistakes', '0001_local', '0002_sources', '0003_boundaries']) {
    db.exec(readFileSync('server/migrations/' + migration + '.sql', 'utf8'))
  }
  const recheckWrong = JSON.stringify({
    student: '52',
    mark: 'none',
    answer: '62',
    explanation: '37 + 25 = 62',
    studentCorrect: false,
    reason: '十位漏加进位1',
    confidence: 0.96,
  })
  const { model: m2, calls: c2 } = await responder(t, [
    payload([{ ...sample, mark: 'none', student: '52', studentCorrect: false }]),
    recheckWrong,
    payload([{ ...sample, mark: 'none', student: '52', studentCorrect: false }]),
    recheckWrong,
  ], {student:{student:'52',discarded:[],status:'written',evidence:'黑笔52',confidence:.95},teacher:{mark:'none',correction:'',confidence:.95}})
  const svc = local(db, 'u1', m2, () => {})
  const url = 'data:image/jpeg;base64,' + readFileSync('tests/sheet.jpg').toString('base64')
  const gradedRes = await svc.scan({ url, sourceId: 's1', name: 'hw', pageNo: 1, mode: 'graded' })
  assert.equal(gradedRes.added, 1)
  const callsAfterGraded = c2()
  const hwRes = await svc.scan({ url, sourceId: 's1', name: 'hw', pageNo: 1, mode: 'homework' })
  assert(c2() > callsAfterGraded, 'homework mode must not silently reuse a graded-mode cache')
  assert.equal(hwRes.mode, 'homework')
  assert.equal(hwRes.added, 0, 'homework mode defers mistake insertion until parent confirmation')
})

test('decimal unit arithmetic and multi-step expressions grade deterministically on unmarked sheets', async (t) => {
  assert.equal(evaluateExpression('7.5米+16.8米=')?.display, '24.3米')
  assert.equal(evaluateExpression('21.3元-13.9元=')?.display, '7.4元')
  assert.equal(evaluateExpression('7×7+58')?.display, '107')
  assert.equal(evaluateExpression('1000-30×9')?.display, '730')
  assert.equal(evaluateExpression('72÷(12-6)')?.display, '12')
  assert.equal(evaluateExpression('5×(100-40)')?.display, '300')
  assert.equal(evaluateExpression('脱式计算。\n940-352-180')?.display, '408')
  assert.equal(evaluateExpression('x+5=7'), null)
  assert.equal(evaluateExpression('3/4'), null)
  assert.equal(evaluateExpression('10÷3'), null)
  assert.equal(extractStudentNumber('=47+58\n=105')?.num, 105)
  assert.equal(extractStudentNumber('=1000-270=730')?.num, 730)
  assert.equal(answersEquivalent('7.5', '7.4元'), false)
  assert.equal(answersEquivalent('24.3', '24.3米'), true)
  assert.equal(answersEquivalent('24.3厘米', '24.3米'), false)

  const rows = [
    {
      box: [60, 80, 450, 220],
      prompt: '7.5米+16.8米=',
      mark: 'none',
      student: '24.3',
      confidence: 0.95,
      topic: '小数加法',
      reason: '',
      answer: '24.3米',
      explanation: '7.5+16.8=24.3',
      diagram: false,
    },
    {
      box: [500, 80, 920, 220],
      prompt: '21.3元-13.9元=',
      mark: 'none',
      student: '7.5',
      confidence: 0.9,
      topic: '小数减法',
      reason: '学生算成7.5，应为7.4',
      answer: '7.4元',
      explanation: '21.3-13.9=7.4',
      diagram: false,
    },
    {
      box: [60, 260, 450, 420],
      prompt: '7×7+58',
      mark: 'none',
      student: '=47+58\n=105',
      confidence: 0.97,
      topic: '混合运算',
      reason: '7×7算成47',
      answer: '107',
      explanation: '7×7=49，49+58=107',
      diagram: false,
    },
    {
      box: [500, 260, 920, 420],
      prompt: '1000-30×9',
      mark: 'none',
      student: '=1000-270=730',
      confidence: 0.97,
      topic: '混合运算',
      reason: '',
      answer: '730',
      explanation: '30×9=270，1000-270=730',
      diagram: false,
    },
  ]
  const { model, calls } = await responder(t, [payload(rows)])
  const page = await grade(model, 'data:image/jpeg;base64,AA==')
  // All 4 solved deterministically without even needing verifyDetailed LLM call!
  assert.equal(calls(), 1)
  assert.deepEqual(
    page.items.map((q) => q.verdict),
    ['right', 'wrong', 'wrong', 'right'],
  )
  assert.equal(page.items[1].solution, '7.4元')
  assert.equal(page.items[2].solution, '107')
})

test('alignQuestionBoxes isolates multi-column shared-prefix grids and preserves diagram height', () => {
  // Reproduces the real "第2课时 数与代数(2)" 4-column 脱式计算 grid where all 4 items
  // share sourceNumber "2" and first line "脱式计算。"
  const items = [
    {
      box: [80, 235, 225, 325],
      sourceNumber: '2',
      prompt: '脱式计算。\n400÷8-45',
      student: '=50-45\n=5',
      diagram: false,
    },
    {
      box: [245, 235, 395, 325],
      sourceNumber: '2',
      prompt: '脱式计算。\n940-352-180',
      student: '=588-180\n=408',
      diagram: false,
    },
    {
      box: [415, 235, 560, 325],
      sourceNumber: '2',
      prompt: '脱式计算。\n(75+25)×4',
      student: '=100×4\n=400',
      diagram: false,
    },
    {
      box: [580, 235, 725, 325],
      sourceNumber: '2',
      prompt: '脱式计算。\n55÷5+150',
      student: '=11+150\n=161',
      diagram: false,
    },
    // Side-by-side diagram questions ("在点子图上画一个钝角" next to "接着画一个长方形")
    {
      box: [90, 485, 440, 640],
      sourceNumber: '1',
      prompt: '在点子图上画一个钝角。',
      student: '画了一个直角',
      diagram: true,
    },
    {
      box: [460, 485, 790, 640],
      sourceNumber: '2',
      prompt: '接着画一个长方形。',
      student: '画了一个长方形',
      diagram: true,
    },
  ]
  const spans = [
    { l: 75, t: 210, r: 190, b: 230, text: '2.脱式计算。' },
    { l: 92, t: 242, r: 198, b: 262, text: '400÷8-45' },
    { l: 90, t: 268, r: 165, b: 290, text: '=50-45' },
    { l: 256, t: 242, r: 375, b: 262, text: '940-352-180' },
    { l: 254, t: 268, r: 345, b: 292, text: '=588-180' },
    { l: 428, t: 242, r: 538, b: 262, text: '(75+25)×4' },
    { l: 590, t: 242, r: 695, b: 262, text: '55÷5+150' },
    { l: 75, t: 340, r: 185, b: 362, text: '3.我会算。' },
    { l: 105, t: 490, r: 365, b: 515, text: '1.在点子图上画一个钝角。' },
    { l: 470, t: 490, r: 710, b: 515, text: '2.接着画一个长方形。' },
    { l: 95, t: 680, r: 420, b: 708, text: '一、解决问题' },
  ]
  const aligned = alignQuestionBoxes(items, spans, 1800, 2400, 0)
  // Q2 ("940-352-180") must stay tightly inside column 2 (never stretching to x=0 or y=465!)
  assert(aligned[1].box[0] >= 220 && aligned[1].box[2] <= 410, 'col2 X bounds: ' + aligned[1].box)
  assert(aligned[1].box[1] >= 230 && aligned[1].box[3] <= 340, 'col2 Y bounds: ' + aligned[1].box)
  // Adjacent diagram Q1 ("在点子图上画一个钝角") must NOT be chopped to height 40 by Q2 on the right!
  assert(aligned[4].box[3] - aligned[4].box[1] >= 130, 'diagram height preserved: ' + aligned[4].box)
})

test('decimal cross, erroneous tick, correct tick, uncertain reading and unmarked pages retain independent evidence',async t=>{
 for(const mode of ['graded','homework']){
   const entries=[['cross','21',.98,'wrong'],['tick','21',.98,'wrong'],['cross','2.10',.99,'review'],['tick','2.1',.98,'right'],['tick','21',.87,'review'],['none','21',.98,'wrong']]
   const items=entries.map(([mark,student,confidence],i)=>({...sample,mark,student,confidence,prompt:'9.3 - 7.2 =',answer:'2.1',box:[60,i*150,800,i*150+95]}))
   const {model}=await responder(t,[payload(items),payload([{...items[0],mark:'none'}])])
   const page=await grade(model,'data:image/jpeg;base64,AA==',{mode})
   assert.deepEqual(page.items.map(q=>q.verdict),entries.map(e=>e[3]))
   assert.equal(page.items[1].solution,'2.1')
   assert.equal(page.items[1].initialDecision.verdict,'right')
   assert.equal(page.items[1].originalReading.student,'21')
   assert.match(page.items[1].reason,/精确计算/)
   const unmarked=await grade(model,'data:image/jpeg;base64,AA==',{mode})
   assert.equal(unmarked.items[0].verdict,'wrong')
 }
})

test('same-digest re-scan updates unedited mistake prompt and links homework mode without duplicating', async (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES ('u1');")
  for (const migration of ['0000_mistakes', '0001_local', '0002_sources', '0003_boundaries']) {
    db.exec(readFileSync('server/migrations/' + migration + '.sql', 'utf8'))
  }
  const itemV1 = {
    ...sample,
    prompt: '5角8分 = 元',
    student: '5.8元',
    answer: '0.58元',
    topic: '人民币单位换算',
    mark: 'cross',
    studentCorrect: false,
    sourceNumber: '6',
    confidence: 0.98,
    box: [70, 150, 880, 245],
  }
  const recheckItem = JSON.stringify({
    prompt: '5角8分 = 元',
    student: '5.8元',
    mark: 'cross',
    answer: '0.58元',
    explanation: '5角=0.5元，8分=0.08元',
    studentCorrect: false,
    reason: '小数点位置错',
    confidence: 0.98,
  })
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    const guide = JSON.parse(raw).messages?.[0]?.content || ''
    const content = guide.includes('items') ? payload([itemV1]) : recheckItem
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const model = {
    ...modelConfig(
      {
        model: 'test',
        baseUrl: 'http://127.0.0.1:' + server.address().port,
        timeoutMs: 6000,
        maxTokens: 3000,
      },
      { DEEPSEEK_API_KEY: 'synthetic-only' },
    ),
    vision: true,
  }
  const svc = local(db, 'u1', model, () => {})
  const url = 'data:image/jpeg;base64,' + readFileSync('tests/sheet.jpg').toString('base64')
  const first = await svc.scan({ url, sourceId: 's1', name: '数学验收', pageNo: 2 })
  assert.equal(first.items[0].prompt, '5角8分 = （　　）元')
  const mistakeId = first.items[0].id
  // Simulate legacy DB row that still had old prompt without brackets
  db.prepare('UPDATE mistakes SET prompt=? WHERE owner=? AND id=?').run('5角8分 = 元', 'u1', mistakeId)
  // Re-scanning in homework mode binds to the exact same mistakeId and refreshes unedited prompt
  const hw = await svc.scan({
    url,
    sourceId: 's1',
    name: '数学验收',
    pageNo: 2,
    refresh: true,
    mode: 'homework',
  })
  assert.equal(hw.items[0].id, mistakeId)
  assert.equal(hw.items[0].saved, true)
  const rowAfter = db.prepare('SELECT prompt FROM mistakes WHERE owner=? AND id=?').get('u1', mistakeId)
  assert.equal(rowAfter.prompt, '5角8分 = （　　）元')
  // Custom user edit in mistakes must NOT be overwritten by a subsequent re-scan
  db.prepare('UPDATE mistakes SET prompt=? WHERE owner=? AND id=?').run('自定义校对：5角8分 = （　　）元', 'u1', mistakeId)
  await svc.scan({ url, sourceId: 's1', name: '数学验收', pageNo: 2, refresh: true, mode: 'graded' })
  const rowCustom = db.prepare('SELECT prompt FROM mistakes WHERE owner=? AND id=?').get('u1', mistakeId)
  assert.equal(rowCustom.prompt, '自定义校对：5角8分 = （　　）元')
})


import { preserveDiagramBox, shouldKeepInitialStudent } from '../server/grading.mjs'
test('OCR fragments cannot collapse visual inputs, and blank cropped readings cannot erase an answer',()=>{
  assert.deepEqual(preserveDiagramBox([100,200,500,430],[300,305,380,350]),[100,200,500,430])
  assert.deepEqual(preserveDiagramBox([100,200,500,430],[200,300,510,450]),[100,200,510,450])
  assert.equal(shouldKeepInitialStudent({student:'37'},{student:''}),true)
  assert.equal(shouldKeepInitialStudent({student:''},{student:''}),false)
})

import { sameAnswerReading, ocrConfirmsInitialNumber } from '../server/grading.mjs'
test('multi-blank readings and OCR-supported numeric answers are checked consistently',()=>{
  assert.equal(sameAnswerReading('踢球，11；唱歌，4；21','喜欢（踢球）的人最多，有11人；喜欢（唱歌）的人最少，有4人；共有21人'),true)
  assert.equal(ocrConfirmsInitialNumber({student:'37',box:[100,400,800,500]},[{text:'3.全班共有(37)名同学。',l:120,t:420,r:700,b:457}]),true)
})

import { separateInk } from '../server/ink-evidence.mjs'
import { applyIndependentInk,needsIndependentInkReading } from '../server/grading.mjs'
test('red pen is separated with no erased dark neutral answer, and black correction is final',()=>{
  const width=40,height=40, rgb=Buffer.alloc(width*height*3,200)
  const put=(x,y,v)=>rgb.set(v,(y*width+x)*3)
  for(let y=12;y<20;y++){put(12,y,[30,30,30]);put(22,y,[180,45,50])}
  const layers=separateInk(rgb,width,height)
  assert.ok(layers.redPixels===8)
  assert.deepEqual([...layers.student.subarray((15*width+12)*3,(15*width+12)*3+3)],[30,30,30])
  assert.deepEqual([...layers.student.subarray((15*width+22)*3,(15*width+22)*3+3)],[200,200,200])
  assert.deepEqual([...layers.teacher.subarray((15*width+22)*3,(15*width+22)*3+3)],[180,45,50])
  const q={student:'2.44',answer:'0.74',mark:'cross',reason:'划掉',_initialCorrect:false}
  assert(needsIndependentInkReading(q))
  applyIndependentInk(q,{status:'corrected',student:'0.74',discarded:['2.44'],confidence:.96,evidence:'旁边补写'},{mark:'none',correction:'',confidence:1})
  assert.equal(q.student,'0.74');assert.equal(q.mark,'none');assert.equal(q._recheckedCorrect,true)
  assert.deepEqual(q.inkEvidence.discarded,['2.44'])
  const missing={student:'365；366；52；2',answer:'365；366；52；2',mark:'none'}
  applyIndependentInk(missing,{status:'written',student:'365；366；未填；未填',discarded:[],confidence:.96},{mark:'none',correction:'52；2',confidence:.95})
  assert.equal(missing.student,'365；366；未填；未填')
  assert.equal(missing.inkEvidence.teacherCorrection,'52；2')
  assert.equal(missing._inkIncomplete,true)
})

import { amountReading,gradeCurrencyPanels } from '../server/currency-grade.mjs'
test('independent currency values are compared in integer fen and Chinese reads',()=>{
  const p=[{certain:true,cents:74,amount:'0.74',explanation:'74分'},{certain:true,cents:1242,amount:'12.42',explanation:'1242分'}]
  assert.equal(amountReading(74),'零点七四')
  assert.equal(amountReading(1242),'十二点四二')
  assert.equal(gradeCurrencyPanels(p,'0.74；零点七四元；12.42;十二点四二').match,true)
  assert.equal(gradeCurrencyPanels(p,'0.74；二点七四元；12.42;十二点四二').match,false)
  assert.equal(gradeCurrencyPanels(p,'0.74；2.44；零点七四元；12.42;十二点四二').match,null)
  assert.equal(gradeCurrencyPanels([{certain:false,cents:null}],'0.74'),null)
})

import { complete } from '../server/deepseek.mjs'
import { structured } from '../server/vision.mjs'
import { exactBooleanAnswer, corroboratedSubsetError, decidePage } from '../server/grading.mjs'
test('explicit mathematical judgment survives an irrelevant crop disagreement and unavailable verifier',async()=>{
  assert.equal(exactBooleanAnswer('3角7分=3.7元').answer,'×')
  assert.equal(exactBooleanAnswer('7.3-1.2=6.1').answer,'√')
  assert.equal(exactBooleanAnswer('2.8>3.1').answer,'×')
  assert.equal(exactBooleanAnswer('3米=3千克'),null)
  const q={prompt:'3角7分=3.7元',student:'√',answer:'×',explanation:'3角7分=0.37元',reason:'判断错误',topic:'判断',mark:'none',confidence:.95,diagram:false,_cropDisputed:true,originalReading:{student:'√',answer:'×',mark:'none',confidence:.95}}
  await decidePage({}, {items:[q]}, 'graded')
  assert.equal(q.verdict,'wrong');assert.equal(q.answer,'×');assert.equal(q.verified,true)
})
test('failure to verify unrelated picture groups does not erase a corroborated subset addition error',async()=>{
  const table={prompt:'用画“正”字的方法整理上图中的数据。',student:'跳绳：正一，6；排球：正正正一，16；游泳：正正下，13；踢足球：正正，10',confidence:.93,originalReading:{student:'跳绳：正一，6；排球：正正正正，16；游泳：正正下，13；踢足球：正正，10',answer:'跳绳6人，排球16人，游泳13人，踢足球10人',confidence:.90}}
  const q={prompt:'喜欢（ ）的人最多，有（ ）人；喜欢（ ）的人最少，有（ ）人，喜欢跳绳和踢足球的共有（ ）人。',student:'喜欢（排球）的人最多，有（16）人；喜欢（跳绳）的人最少，有（6）人，喜欢跳绳和踢足球的共有（21）人。',answer:'排球，16；跳绳，6；21',confidence:.93,originalReading:{student:'排球，16；跳绳，6；21',answer:'排球，16；跳绳，6；16',confidence:.95,mark:'none'},_cropDisputed:true,diagram:true,mark:'none',reason:'',_contradictoryEcho:true}
  const partial=corroboratedSubsetError(q,[table,q],[])
  assert.equal(partial.match,false);assert.match(partial.answer,/16人/)
  assert.equal(corroboratedSubsetError(q,[table,q],[{name:'跳绳',count:7}]),null)
  assert.equal(corroboratedSubsetError({...q,student:q.student.replace('21','16')},[table,q],[]),null)
  q._quantityPartial=partial
  await decidePage({}, {items:[q]}, 'graded')
  assert.equal(q.verdict,'wrong');assert.match(q.answer,/16人/)
})
test('recognition deadline includes slow API time and stops retrying on timeout',async(t)=>{
  let calls=0
  const server=createServer(async(req,res)=>{
    for await(const _ of req){}
    calls++
    // deliberately never return model tokens before the request's deadline
    const timer=setTimeout(()=>{if(!res.destroyed)res.end('{}')},3000)
    res.on('close',()=>clearTimeout(timer))
  })
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close())
  const cfg={model:'test',apiKey:'synthetic-only',endpoint:'http://127.0.0.1:'+server.address().port,timeoutMs:5000,maxTokens:100,vision:true,deadlineAt:Date.now()+300,maxStructuredAttempts:1}
  const start=Date.now()
  await assert.rejects(structured(cfg,'测试',{},x=>x),/超时|预算/)
  assert.ok(Date.now()-start<1500)
  assert.equal(calls,1)
  await assert.rejects(complete({...cfg,deadlineAt:Date.now()-1},[{role:'user',content:'test'}]),/预算/)
  assert.equal(calls,1)
})
test('dense numbered fill-in rows use centres and keep next stem out of the crop', async()=>{
  const {tightenNumberedTextRows}=await import('../server/ocr-locate.mjs')
  const items=[
    {sourceNumber:'3',prompt:'小红有24本故事书，每人分4本，能分给（ ）人。',box:[80,404,790,465],_levelBox:[80,404,790,465]},
    {sourceNumber:'4',prompt:'240÷□，要使商是最小的两位数，□里应填（ ）。',box:[80,440,790,490],_levelBox:[80,440,790,490]},
    {sourceNumber:'5',prompt:'四件上衣和三条裤子，如果搭配成一套，可以有（ ）种搭配方法。',box:[80,469,790,543],_levelBox:[80,469,790,543]},
    {sourceNumber:'6',prompt:'一箱有6个苹果，8箱一共有（ ）个苹果。',box:[80,524,790,570],_levelBox:[80,524,790,570]}
  ]
  const spans=[
    {l:85,r:710,t:416,b:453,text:'3.小红有24本故事书，每人分4本，能分给(6)人。'},
    {l:85,r:660,t:446,b:480,text:'4.240÷□，要使商是最小的两位数，□里应填(24)。'},
    {l:85,r:790,t:477,b:505,text:'5.四件上衣和三条裤子，如果搭配成一套，'},
    {l:110,r:420,t:504,b:530,text:'可以有(12)种搭配方法。'},
    {l:85,r:650,t:531,b:559,text:'6.一箱有6个苹果，8箱一共有(48)个苹果。'}
  ]
  tightenNumberedTextRows(items,spans,1800,2400)
  assert.ok(items[1].box[1]>448)
  assert.ok(items[1].box[3]<478)
  assert.ok(items[2].box[1]>items[1].box[3])
  assert.ok(items[2].box[3]>517&&items[2].box[3]<545)
  assert.ok(items[3].box[1]>items[2].box[3])
})
test('slanted judgement rows become separate quadrilaterals with matched right-column answers',async()=>{
  const {perspectiveRegions}=await import('../server/ocr-locate.mjs')
  const items=['一共有三个苹果。','一个正方形有四条边。','三乘以五等于十五。'].map((prompt,i)=>({sourceNumber:String(i+1),prompt,student:i===1?'×':'√',box:[90,180+i*32,930,245+i*32],_levelBox:[90,180+i*32,930,245+i*32]}))
  const spans=items.flatMap((q,i)=>[
    {l:110,r:400,t:190+i*32,b:220+i*32,text:(i+1)+'.'+q.prompt,angleDeg:-2},
    {l:820,r:875,t:175+i*32,b:205+i*32,text:i===1?'(X)':'(√)'}
  ])
  perspectiveRegions(items,spans,1200,1600,3)
  assert.ok(items.every(q=>q.polygon?.length===4))
  for(let i=1;i<items.length;i++){
    assert.ok(items[i-1].polygon[3][1]<items[i].polygon[0][1])
    assert.ok(items[i-1].polygon[2][1]<items[i].polygon[1][1])
  }
  assert.ok(items[0].polygon[0][1]-items[0].polygon[1][1]>.02)
  const unmatched=items.map(({polygon,...q})=>q)
  perspectiveRegions(unmatched,spans.slice(0,-1),1200,1600,3)
  assert.ok(unmatched.every(q=>!q.polygon))
})
test('cropping a slanted question masks ink from the neighbouring row',async()=>{
  const sharp=(await import('sharp')).default
  const {polygonCrop}=await import('../server/crop.mjs')
  const image=sharp({create:{width:100,height:100,channels:3,background:'#ff0000'}})
  const bytes=await polygonCrop(image,{left:0,top:0,width:100,height:100},[[0,.4],[1,0],[1,.6],[0,1]])
  const pixels=await sharp(bytes).raw().toBuffer()
  assert.ok([...pixels.subarray(0,3)].every(x=>x>=245))
  assert.ok(pixels[5050*3]>=240&&pixels[5050*3+1]<15)
})
