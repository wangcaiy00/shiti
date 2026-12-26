import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { boundaryPlans, locatePageEdges, organize, withMaterial } from '../server/structure.mjs'
import { local } from '../server/local.mjs'
import { gradeBoundary } from '../server/grading.mjs'
import { sheets, material, pages, joined } from './structured-fixture.mjs'

test('material and numbered tasks are different units even with a flat erroneous reading', () => {
  const [first, second, independent] = pages[0].items
  const table = {
    ...material,
    prompt: '下面是图书角藏书统计表。',
    sourceNumber: '四',
    student: '',
    answer: '',
  }
  const { items, materials } = organize({ items: [table, first, second, independent] })
  assert.equal(materials.length, 1)
  assert.deepEqual(
    items.map((q) => q.sourceNumber),
    ['四-1', '四-2', '5'],
  )
  assert.equal(items[0].material, materials[0])
  assert.equal(items[1].material, materials[0])
  assert.equal(items[2].material, undefined)
  assert.equal(
    organize({ items: [{ ...table, prompt: '请填写下面的统计表。' }, first] }).items.length,
    2,
  )
  const both = organize({ ...pages[0], items: [table, first, second] })
  assert.equal(both.items.length, 2)
  assert.equal(both.materials.length, 1)
  assert.equal(
    organize({ items: [{ ...first, sourceNumber: '3.14' }] }).items[0].sourceNumber,
    undefined,
  )
})

test('only compatible boundaries join, consecutive subquestions remain independent', () => {
  const a = { subject: '数学', ...organize(pages[0]) }
  const b = { subject: '数学', ...organize(pages[1]) }
  const plans = boundaryPlans(a, b)
  assert.equal(plans.length, 1)
  assert.equal(plans[0].continuation, b.items[0])
  assert.deepEqual(boundaryPlans(a, { ...b, subject: '英语' }), [])
  assert.deepEqual(boundaryPlans(a, { ...b, items: b.items.slice(1) }), [])
  const ordinary = { ...a, items: [{ ...a.items.at(-1), flow: undefined }] }
  assert.deepEqual(boundaryPlans(ordinary, { ...b, items: [{ ...b.items[0], flow: undefined }] }), [])
  const left = { ...a, materials: [{ ...material, continues: true }], items: [] }
  const right = { ...b, items: a.items.slice(0, 2).map((q) => ({ ...q, flow: 'previous' })) }
  const children = boundaryPlans(left, right)
  assert.equal(children.length, 2)
  for (const p of children) {
    withMaterial(p.main, p.material, -1)
    assert.equal(p.main.parts[0].delta, -1)
    assert.match(p.main.prompt, /故事书15本/)
    assert.equal(p.continuation, undefined)
  }
})

test('OCR recovers a dropped top answer only with an explicit continuation and matching neighbour', () => {
  const a = { subject: '数学', ...organize(pages[0]) }
  const b = { subject: '数学', ...organize({ ...pages[1], items: pages[1].items.slice(1) }) }
  const lines = [
    { text: '第 5 题（接上页作答）', l: 50, t: 90, r: 490, b: 115 },
    { text: '36+12=49棵', l: 150, t: 170, r: 470, b: 205 },
  ]
  locatePageEdges(b, lines.slice(1))
  assert.equal(b.items.length, 2)
  locatePageEdges(b, lines)
  assert.equal(b.items[0].flow, 'previous')
  assert.equal(boundaryPlans(a, b).length, 1)
  assert(b.items[0].box[3] < b.items[1].box[1])
  const nextPage = organize({
    items: [
      { ...pages[0].items[0], parentNumber: '四', box: [30, 80, 700, 260] },
      { ...pages[0].items[1], parentNumber: '四' },
    ],
  })
  assert.deepEqual(
    nextPage.items.map((i) => i.flow),
    ['previous', 'previous'],
  )
})

test('two-page graded scans save only wrong children and joined answers, with scoped idempotent review', async (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(
    "PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES ('a'),('b');",
  )
  for (const name of ['0000_mistakes', '0001_local', '0002_sources', '0003_boundaries']) {
    const sql = readFileSync('server/migrations/' + name + '.sql', 'utf8')
    db.exec(sql)
    db.exec(sql)
  }
  const calls = { full: 0, joint: 0, other: 0 }
  const server = createServer(async (req, res) => {
    let data = ''
    for await (const c of req) data += c
    const { messages } = JSON.parse(data)
    const guide = messages[0].content
    let result
    if (guide.includes('sameQuestion')) {
      calls.joint++
      const input = JSON.parse(messages[1].content[0].text)
      result = Array.isArray(input)
        ? { results: pages[0].items.slice(0, 2).map((row) => ({ ...row, sameQuestion: true })) }
        : joined
    } else if (guide.includes('items')) result = pages[calls.full++ % 2]
    else {
      calls.other++
      const input = messages[1].content[0].text
      assert.match(input, /图书角藏书统计表/)
      result = pages[0].items[input.includes('一共') ? 1 : 0]
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const model = {
    model: 'test',
    apiKey: 'synthetic-only',
    endpoint: 'http://127.0.0.1:' + server.address().port,
    timeoutMs: 5000,
    maxTokens: 8192,
    vision: true,
  }
  const [a, b] = ['a', 'b'].map((owner) => local(db, owner, model, () => {}))
  const urls = (await sheets()).map((buf) => 'data:image/jpeg;base64,' + buf.toString('base64'))
  const request = { name: '双页测试', sourceId: 'paper', pageNo: 1 }
  const scan = (svc, pageNo, extra = {}) =>
    svc.scan({ ...request, pageNo, url: urls[pageNo - 1], ...extra })
  const left = await scan(a, 1)
  const right = await scan(a, 2)
  const pair = { ...request, first: left.digest, second: right.digest }
  assert.deepEqual(
    left.items.map((i) => [i.sourceNumber, i.verdict]),
    [
      ['四-1', 'right'],
      ['四-2', 'wrong'],
      ['5', 'review'],
    ],
  )
  assert.deepEqual(
    right.items.map((i) => i.verdict),
    ['review', 'right', 'right'],
  )
  assert.deepEqual([left.added, right.added], [1, 0])
  await assert.rejects(b.scanPair(pair), { status: 404 })
  await assert.rejects(a.scanPair({ ...pair, sourceId: 'another' }), { status: 404 })
  await assert.rejects(a.scanPair({ ...pair, pageNo: 2 }), { status: 404 })
  await assert.rejects(a.scanPair({ ...pair, mode: 'homework' }), { status: 404 })
  const [onceOnly, again] = await Promise.all([a.scanPair(pair), a.scanPair(pair)])
  assert.equal(onceOnly.added + again.added, 1)
  const q = onceOnly.items[0]
  assert.deepEqual(q.replaces, [left.items[2].id, right.items[0].id])
  assert.deepEqual(q.parts[0].rect, right.items[0].rect)
  assert.equal(q.parts[0].delta, 1)
  assert.equal(q.verdict, 'wrong')
  assert.match(q.student, /49/)
  assert.match(q.solution, /48/)
  assert.equal((await scan(a, 1)).reused, true)
  assert.equal((await scan(a, 2)).reused, true)
  assert.equal((await a.scanPair(pair)).added, 0)
  assert.deepEqual(calls, { full: 2, joint: 1, other: 2 })
  const records = db.prepare('SELECT * FROM mistakes WHERE owner=?')
  const rows = records.all('a')
  assert.equal(rows.length, 2)
  assert.equal(records.all('b').length, 0)
  assert(rows.every((r) => r.height > 300))
  assert.match(rows.find((r) => r.id !== q.id).prompt, /故事书15本/)
  db.prepare("UPDATE mistakes SET prompt='人工改过的题干' WHERE owner='a'").run()
  // Simulate the v5 annotation for a freestanding child with no parent label.
  const child = left.items[1]
  const legacy = {
    ...child,
    parts: undefined,
    sourceNumber: undefined,
    prompt: pages[0].items[1].prompt,
  }
  db.prepare("UPDATE annotations SET detail=?, fingerprint='old-child' WHERE owner='a' AND id=?").run(
    JSON.stringify(legacy),
    child.id,
  )
  a.confirm(q.id, left.digest, true)
  db.prepare("UPDATE mistakes SET picture='edited' WHERE owner='a' AND id=?").run(q.id)
  await scan(a, 1, { refresh: true })
  await scan(a, 2, { refresh: true })
  assert.equal((await a.scanPair(pair)).added, 0)
  assert(records.all('a').every((r) => r.prompt === '人工改过的题干'))
  assert.equal(records.all('a').find((r) => r.id === q.id).picture, 'edited')
  assert.equal(db.prepare("SELECT count(*) AS n FROM practice_log WHERE action='识别错题'").get().n, 2)
  assert.equal(records.all('a').length, 2)
  assert.throws(() => b.original(left.digest))
  const before = calls.joint
  const children = pages[0].items.slice(0, 2).map((item, i) => ({
    main: { ...item, sourceNumber: String(i + 1), flow: 'previous' },
    material: left.materials[0],
    side: 1,
  }))
  const answers = await gradeBoundary(
    model,
    children,
    'homework',
    Buffer.from(urls[0].slice(23), 'base64'),
  )
  assert.deepEqual(
    answers.map((q) => [q.sourceNumber, q.verdict, q.parts[0].delta]),
    [
      ['四-1', 'right', -1],
      ['四-2', 'wrong', -1],
    ],
  )
  assert.equal(calls.joint - before, 1)
})

test('subsequent subquestions (side-by-side, stacked, circled, or with embedded parent stem in Q1) all inherit shared material', () => {
  // 1. Side-by-side (1) and (2) under an Arabic-numbered material where (2) is in the right column
  const mat = {
    number: '',
    kind: 'figure',
    box: [40, 20, 480, 210],
    text: '4. 下面是“A市—E市”沿线各大站的火车里程表。A市—B市185千米，A市—C市423千米，A市—E市916千米。',
  }
  const q1 = {
    sourceNumber: '(1)',
    prompt: '(1) B市到C市有多少千米？',
    student: '238',
    answer: '238',
    mark: 'tick',
    box: [40, 240, 460, 440],
  }
  const q2 = {
    sourceNumber: '2',
    prompt: '(2) B市到E市有多少千米？',
    student: '700',
    answer: '731',
    mark: 'cross',
    box: [520, 245, 950, 445],
  }
  const q3 = {
    sourceNumber: '③',
    prompt: '③ C市到E市有多少千米？',
    student: '400',
    answer: '493',
    mark: 'cross',
    box: [40, 660, 950, 780],
  }
  const independent = {
    sourceNumber: '5',
    prompt: '5. 学校门前有一条公路，每隔3米种一棵树。',
    student: '600',
    answer: '600',
    mark: 'tick',
    box: [40, 810, 950, 920],
  }
  const organized = organize({ materials: [mat], items: [q1, q2, q3, independent] })
  assert.equal(organized.materials[0].number, '4')
  assert.deepEqual(
    organized.items.map((x) => x.sourceNumber),
    ['4-1', '4-2', '4-3', '5'],
  )
  assert.equal(organized.items[0].material, organized.materials[0])
  assert.equal(organized.items[1].material, organized.materials[0])
  assert.equal(organized.items[2].material, organized.materials[0])
  assert.equal(organized.items[3].material, undefined)

  // 2. VLM embeds parent stem inside Q1 instead of materials[]; Q2 and Q3 must inherit parent stem & figure
  const emb1 = {
    sourceNumber: '4',
    prompt:
      '4. 下面是“A市—E市”沿线各大站的火车里程表。A市—B市185千米，A市—C市423千米，A市—E市916千米。\n(1)B市到C市有多少千米？',
    diagram: true,
    box: [40, 20, 500, 430],
  }
  const emb2 = {
    sourceNumber: '(2)',
    prompt: '(2)B市到E市有多少千米？',
    diagram: false,
    box: [520, 250, 950, 430],
  }
  const emb3 = {
    sourceNumber: '(3)',
    prompt: '(3)C市到E市有多少千米？',
    diagram: false,
    box: [40, 460, 950, 580],
  }
  const embRes = organize({ items: [emb1, emb2, emb3, independent] })
  assert.equal(embRes.materials.length, 1)
  assert.equal(embRes.items[1].material, embRes.materials[0])
  assert.equal(embRes.items[2].material, embRes.materials[0])
  assert.equal(embRes.items[3].material, undefined)
  withMaterial(embRes.items[1], embRes.items[1].material)
  withMaterial(embRes.items[2], embRes.items[2].material)
  assert.match(embRes.items[1].prompt, /火车里程表/)
  assert.match(embRes.items[2].prompt, /火车里程表/)
  assert.equal(embRes.items[1].sourceNumber, '4-2')
  assert.equal(embRes.items[2].sourceNumber, '4-3')

  // 3. Pure-text embedded parent stem propagates text to Q2 without duplicating Q1's crop
  const textParent1 = {
    sourceNumber: '6',
    prompt: '6. 商店里钢笔每支12元，笔记本每本5元。(1)买3支钢笔要多少元？',
    diagram: false,
    box: [40, 100, 900, 240],
  }
  const textParent2 = {
    sourceNumber: '2',
    prompt: '(2)买4本笔记本要多少元？',
    diagram: false,
    box: [40, 260, 900, 380],
  }
  const txtRes = organize({ items: [textParent1, textParent2] })
  assert.equal(txtRes.items[1].material, undefined)
  assert.match(txtRes.items[1].prompt, /钢笔每支12元/)
  assert.match(txtRes.items[1].prompt, /买4本笔记本/)
  assert.equal(txtRes.items[1].sourceNumber, '6-2')
})

test('OCR recovers missing material number and a sequential cross-page child',()=>{
  const material={kind:'figure',text:'买水果：苹果3元，梨2元。',box:[100,500,900,720]}
  const page={subject:'数学',materials:[material],items:[
    {sourceNumber:'七-1',box:[100,730,850,850],prompt:'一共多少钱？',material,student:'5'},
    {sourceNumber:'七-2',box:[100,860,850,995],prompt:'相差多少？',material,student:'1'},
  ]}
  locatePageEdges(page,[{text:'1.买水果。',l:110,t:500,r:280,b:525}])
  assert.equal(material.number,'1')
  assert.equal(page.items[1].sourceNumber,'1-2')
  for(const q of page.items){material.rect={x:.1,y:.5,w:.8,h:.22};withMaterial(q,material)}
  const next={subject:'数学',materials:[],items:[{sourceNumber:'3',box:[100,50,850,220],flow:'previous',prompt:'提出其他问题并解答。',student:'5'}]}
  const plans=boundaryPlans(page,next)
  assert.equal(plans.length,1)
  assert.equal(plans[0].material,material)
  assert.equal(plans[0].side,1)
  const unnamed={...material,number:undefined}
  const other={...page,materials:[unnamed],items:page.items.map(q=>({...q,parentNumber:undefined}))}
  assert.equal(boundaryPlans(other,next)[0].material,unnamed)
})
