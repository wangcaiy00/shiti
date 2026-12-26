import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {
  countAnswer,
  wantsGroupCount,
  darkHeadCandidates,
  splitPrintedGroups,
  readGroupCounts,
  readTallyTable,
} from '../server/visual-quantity.mjs'

test('counts are derived from individual image observations, not the pupil answer', () => {
  const facts = [
    { name: '绘画', count: 9 },
    { name: '足球', count: 15 },
    { name: '游泳', count: 6 },
  ]
  assert.equal(wantsGroupCount({ kind: 'figure', text: '下图是各组人数统计' }), true)
  assert.equal(wantsGroupCount({ kind: 'table', text: '人数统计' }), false)
  assert.deepEqual(countAnswer(facts, '这个班共有（ ）名同学。', '30'), {
    answer: '30',
    match: true,
    explanation: '9+15+6=30',
  })
  const q = countAnswer(
    facts,
    '喜欢（ ）的人最多，有（ ）人；喜欢（ ）的人最少，有（ ）人，喜欢足球和游泳的共有（ ）人。',
    '足球，15；游泳，6；24',
  )
  assert.equal(q.answer, '足球，15；游泳，6；21')
  assert.equal(q.match, false)
  assert.equal(countAnswer([{ name: '足球', count: null }], '共有（ ）人', '10'), null)
})
test('pixel candidates distinguish compact marks from isolated tiny noise', async () => {
  const w = 180,
    h = 150
  const circles = Array.from(
    { length: 12 },
    (_, i) =>
      '<ellipse cx="' +
      (16 + (i % 6) * 28) +
      '" cy="' +
      (30 + Math.floor(i / 6) * 65) +
      '" rx="5" ry="4" fill="#111"/>',
  ).join('')
  const noise = '<circle cx="160" cy="138" r="1.15" fill="#111"/>'
  const bytes = await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
        w +
        '" height="' +
        h +
        '"><rect width="100%" height="100%" fill="white"/>' +
        circles +
        noise +
        '</svg>',
    ),
  )
    .png()
    .toBuffer()
  assert.equal((await darkHeadCandidates(bytes)).length, 12)
})

test('tally table numbers can be checked independently of ambiguous tally strokes', () => {
  const facts = [
    { name: '踢足球', count: 10 },
    { name: '游泳', count: 8 },
  ]
  const prompt = '用画“正”字的方法整理上图中的数据。'
  const uncertain = countAnswer(facts, prompt, '踢足球：正正，10；游泳：正下，8')
  assert.equal(uncertain.numericMatch, true)
  assert.equal(uncertain.tallyMatch, null)
  assert.equal(uncertain.match, null)
  assert.match(uncertain.answer, /游泳：正＋3画，8人/)
  const wrong = countAnswer(facts, prompt, '踢足球：正正，11；游泳：正下，8')
  assert.equal(wrong.match, false)
  assert.equal(wrong.numericMatch, false)
  const right = countAnswer(facts, prompt, '踢足球：正正，10；游泳：正＋3画，8')
  assert.equal(right.match, true)
})

test('partially confirmed groups can prove a subset sum but never invent an overall total', () => {
  const facts = [
    { name: '画画', count: 7 },
    { name: '踢球', count: 11 },
    { name: '唱歌', count: null },
  ]
  const result = countAnswer(
    facts,
    '喜欢（ ）的人最多，有（ ）人；喜欢（ ）的人最少，有（ ）人，喜欢画画和踢球的共有（ ）人。',
    '踢球，11；唱歌，4；21',
  )
  assert.equal(result.match, false)
  assert.equal(result.partial, true)
  assert.match(result.answer, /18人/)
  assert.equal(countAnswer(facts, '全班共有（ ）名同学。', '22'), null)
})

async function makePage(svg, width, height) {
  const image = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      width +
      '" height="' +
      height +
      '"><rect width="100%" height="100%" fill="white"/>' +
      svg +
      '</svg>',
  )
  const levelRgb = await sharp(image).removeAlpha().raw().toBuffer()
  return { width, height, levelRgb }
}

test('a different picture with three groups is separated and counted in one request without pupil data', async (t) => {
  let svg = ''
  for (const [i, count] of [6, 4, 8].entries()) {
    const cols = count / 2
    for (let j = 0; j < count; j++) {
      const x = 80 + i * 255 + (j % cols) * 43,
        y = 95 + Math.floor(j / cols) * 41
      const shapes = [
        '<circle r="20" fill="#3b4299"/>',
        '<rect x="-20" y="-20" width="40" height="40" fill="#156029"/>',
        '<path d="M 0 -21 L-20 20 L20 20 Z" fill="#990010"/>',
      ]
      svg += '<g transform="translate(' + x + ',' + y + ')">' + shapes[i] + '</g>'
    }
  }
  const p = await makePage(svg, 810, 280)
  const m = { box: [8, 15, 985, 830], kind: 'figure', text: '下图是各组物体的个数。' }
  const regions = await splitPrintedGroups(p, m.box)
  assert.equal(regions.length, 3)
  // A connected component per shape verifies the segmentation independently of the model fixture.
  const counts = regions.map(({ left, top, width, height }) => {
    const dark = new Set()
    for (let y = top; y < top + height; y++)
      for (let x = left; x < left + width; x++) {
        const i = y * p.width + x
        if (p.levelRgb[i * 3] < 180) dark.add(i)
      }
    let count = 0
    for (const start of dark) {
      count++
      dark.delete(start)
      const stack = [start]
      while (stack.length) {
        const i = stack.pop()
        for (const d of [1, -1, p.width, -p.width]) if (dark.delete(i + d)) stack.push(i + d)
      }
    }
    return count
  })
  assert.deepEqual(counts, [6, 4, 8])
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    requests.push(JSON.parse(body))
    const groups = counts
      .map((count, i) => ({
        id: i + 1,
        name: ['圆形', '正方形', '三角形'][i],
        rows: [count / 2, count / 2],
        count,
      }))
      .reverse()
    return Response.json({ choices: [{ message: { content: JSON.stringify({ groups }) } }] })
  })
  const model = { endpoint: 'http://127.0.0.1', timeoutMs: 3000, vision: true }
  const facts = await readGroupCounts(model, p, m, {
    prompt: '共有（ ）个图形。',
    student: '不应传递的学生答案',
    answer: '不应传递的参考答案',
  })
  assert.equal(requests.length, 1)
  assert.doesNotMatch(JSON.stringify(requests[0]), /不应传递/)
  assert.deepEqual(
    facts.map((f) => f.count),
    counts,
  )
  assert.equal(countAnswer(facts, '共有（ ）个图形。', '18').match, true)
  assert.equal(countAnswer(facts, '共有（ ）个图形。', '17').match, false)
})

test('read detached strokes separately from the digit column and respect the row labels', async () => {
  let svg = '<g stroke="#777" stroke-width="2">'
  for (const x of [20, 140, 400, 560]) svg += '<path d="M' + x + ' 16v208"/>'
  for (let i = 0; i <= 4; i++) svg += '<path d="M20 ' + (16 + 52 * i) + 'h540"/>'
  svg += '</g>'
  const glyph = (x, y, n) =>
    '<g transform="translate(' +
    x +
    ',' +
    y +
    ')" stroke="#111" stroke-width="3"><path d="M2 0H24M13 0V26M13 14H25' +
    (n >= 4 ? 'M5 17V28' : '') +
    (n === 5 ? 'M0 30H27' : '') +
    '"/></g>'
  svg += glyph(165, 78, 4) + glyph(165, 130, 5) + glyph(202, 130, 3) + glyph(165, 182, 5)
  const p = await makePage(svg, 590, 240)
  const q = {
    box: [0, 0, 1000, 1000],
    prompt: '用画正字的方法整理图中的数据。',
    student: '香蕉：下，4；苹果：正下，8；梨：正，5',
  }
  const facts = [
    { name: '梨', count: 5 },
    { name: '苹果', count: 8 },
    { name: '香蕉', count: 4 },
  ]
  const table = await readTallyTable(
    p,
    q,
    [],
    facts.map((f) => f.name),
  )
  assert.deepEqual(
    table.map((r) => [r.name, r.strokes]),
    [
      ['香蕉', 4],
      ['苹果', 8],
      ['梨', 5],
    ],
  )
  assert.equal(countAnswer(facts, q.prompt, q.student, table).match, true)
  assert.equal(countAnswer(facts, q.prompt, q.student.replace('，4', '，7'), table).match, false)
  // The digit is correct, but changing the lower-left stroke changes the verdict.
  const other = await makePage(svg.replace(glyph(165, 78, 4), glyph(165, 78, 3)), 590, 240)
  const changed = await readTallyTable(
    other,
    q,
    [],
    facts.map((f) => f.name),
  )
  const result = countAnswer(facts, q.prompt, q.student, changed)
  assert.equal(result.numericMatch, true)
  assert.equal(result.tallyMatch, false)
  assert.equal(result.match, false)
})

test('respect category order and never omit an unconfirmed summand', () => {
  const facts = [
    { name: '排球', count: 9 },
    { name: '羽毛球', count: 3 },
    { name: '跑步', count: 6 },
  ]
  const prompt =
    '喜欢（ ）的人最少，有（ ）人；喜欢（ ）的人最多，有（ ）人；喜欢羽毛球和跑步的共有（ ）人。'
  assert.equal(countAnswer(facts, prompt, '羽毛球，3；排球，9；9').match, true)
  assert.equal(countAnswer(facts, prompt, '排球，3；羽毛球，9；9').match, false)
  assert.equal(
    countAnswer(facts, '五（2）班共有（ ）名同学。', '五（2）班共有（18）名同学。').match,
    true,
  )
  const partial = [...facts, { name: '游泳', count: null }]
  assert.equal(
    countAnswer(partial, prompt.replace('羽毛球和跑步', '羽毛球、游泳和跑步'), '羽毛球，3；排球，9；13'),
    null,
  )
})
