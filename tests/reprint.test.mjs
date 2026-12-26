import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readPaper } from '../server/reprint.mjs'
import { installProof, loadProof } from '../server/proofs.mjs'
import { local } from '../server/local.mjs'
import { parseVerticalCalc } from '../src/paperTypes.ts'

const input = {
  blocks: [
    { type: 'section', text: '四、选一选。' },
    {
      type: 'question',
      text: '7. 8.03 中百分位是（B）。',
      choices: ['A. 0', 'B. 3', 'C. 8'],
      cols: 3,
      student: 'B',
      answer: 'B',
      marks: [{}],
    },
    {
      type: 'table',
      rows: [
        ['项目', '人数'],
        ['合计', '正正T'],
      ],
    },
    {
      type: 'grid',
      rows: [
        ['47＋2＝', '40÷8＝'],
        ['9×6＝', '81－64＝'],
      ],
      space: 5,
    },
    {
      type: 'figure',
      height: 200,
      items: [{ icon: 'lines', box: [0, 0, 800, 800], paths: [[100, 100, 900, 100, 900, 900]] }],
    },
  ],
}
test('rebuild keeps original serials, decimal, table and column order without solution fields', () => {
  const page = readPaper(input)
  assert.equal(page.blocks[0].text, '四、选一选。')
  assert.deepEqual(page.blocks[1], {
    type: 'question',
    text: '7. 8.03 中百分位是（　　）。',
    choices: ['A. 0', 'B. 3', 'C. 8'],
    cols: 3,
  })
  assert.deepEqual(page.blocks.slice(2), input.blocks.slice(2))
  assert.deepEqual(readPaper(page), page)
})
test('blank, malformed or executable drawing instructions cannot produce printable content', () => {
  for (const blocks of [
    [],
    [{ type: 'question', text: '' }],
    [{ type: 'grid', rows: [[]] }],
    [{ type: 'figure', items: [{ icon: 'svg', box: [0, 0, 800, 800] }] }],
    [
      {
        type: 'figure',
        items: [{ icon: 'lines', box: [0, 0, 800, 800], paths: [[100, 100, 1024, 80]] }],
      },
    ],
  ]) {
    assert.throws(() => readPaper({ blocks }))
  }
})
test('reviewed copies are bound to account, file, page and orientation, and skip inference', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'shiti-proofs-'))
  const db = new DatabaseSync(join(dir, 'test.sqlite'))
  try {
    db.exec('CREATE TABLE originals (owner TEXT,digest TEXT)')
    const digest = 'a'.repeat(64)
    db.prepare('INSERT INTO originals VALUES(?,?)').run('reader1', digest)
    const source = digest + '-2-0'
    await installProof(db, { ...input, source })
    await assert.rejects(installProof(db, { ...input, source }))
    assert.equal(await loadProof(db, 'reader1', digest + '-1-0'), undefined)
    assert.equal(await loadProof(db, 'reader1', digest + '-2-1'), undefined)
    assert.equal(await loadProof(db, 'reader1', '../' + source), undefined)
    db.prepare('INSERT INTO originals VALUES(?,?)').run('reader2', digest)
    assert.equal(await loadProof(db, 'reader2', source), undefined)
    await assert.rejects(installProof(db, { ...input, source: digest + '-1-0' }))
    const service = local(db, 'reader1', {}, () => assert.fail('unnecessary model request'))
    const result = await service.blank({ format: 'paper', source })
    assert.deepEqual(result, { ...readPaper(input), reviewed: true })
    assert.deepEqual(await service.blank({ format: 'proof', blocks: input.blocks }), readPaper(input))
  } finally {
    db.close()
  }
})

test('vertical decimal calculation parser recovers garbled unit headers and aligns operands', () => {
  assert.deepEqual(parseVerticalCalc('分\n米米\n2.9\n+17.5'), {
    units: ['米', '分米'],
    a: '2.9',
    op: '+',
    b: '17.5',
  })
  assert.deepEqual(parseVerticalCalc('元角\n10.3\n-6.8'), {
    units: ['元', '角'],
    a: '10.3',
    op: '−',
    b: '6.8',
  })
  assert.deepEqual(parseVerticalCalc('米 分米\n31.2\n- 4.8'), {
    units: ['米', '分米'],
    a: '31.2',
    op: '−',
    b: '4.8',
  })
  assert.equal(parseVerticalCalc('400÷8-45'), null)
})

// Crop regressions: generic fixtures only, no actual student material or configured model.
import sharp from 'sharp'
import { snapFigureRegion } from '../server/figure-boundary.mjs'
import {
  assignPriceRegions,
  composeFigureRegions,
  isolatedPriceRow,
  neighborLimits,
  readFigureRefinement,
  refinePaperFigures,
  safeLooseRegion,
} from '../server/figure-refine.mjs'

test('printed tilted frame is isolated from handwritten marks outside it', async () => {
  const W = 600,
    H = 340
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#dad7d0"/><path d="M 80 80 L 440 90 L 435 220 L 77 210 Z" stroke="black" stroke-width="3" fill="none"/><rect x="100" y="95" width="100" height="48" fill="#555"/><circle cx="360" cy="180" r="14" fill="#777"/><path d="M 130 234 l 12 14 22 -17 M 230 238 l 20 13 12 -19" stroke="black" stroke-width="4" fill="none"/></svg>`
  const pixels = await sharp(Buffer.from(svg)).removeAlpha().raw().toBuffer()
  const prepared = { width: W, height: H, levelRgb: pixels }
  const refined = snapFigureRegion(prepared, { box: [87, 84, 432, 245] })
  assert.equal(refined.quad?.length, 8)
  assert.ok(refined.box[0] < 82 && refined.box[2] > 438)
  assert.ok(refined.box[3] < 230, 'answer strokes must not enter the crop')
  const output = await composeFigureRegions(prepared, [refined])
  const info = await sharp(Buffer.from(output.imageUrl.split(',')[1], 'base64')).metadata()
  assert.ok(info.width > 340 && info.height < 170)
})

test('price labels are matched against all OCR spans and not inferred from model claims alone', () => {
  const grid = { type: 'grid', space: 1, rows: [['12.50元/个', '3.6元/袋']] }
  const prices = isolatedPriceRow(grid)
  assert.deepEqual(prices, grid.rows[0])
  assert.equal(isolatedPriceRow({ type: 'grid', rows: [['____元', '3.6元/袋']] }), null)
  const regions = [
    { box: [100, 120, 250, 260] },
    { box: [340, 120, 490, 260] },
    { box: [560, 120, 700, 250] },
  ]
  const spans = [{ l: 90, t: 270, r: 500, b: 292, text: '12.50元/个3.6元/袋' }]
  const matched = assignPriceRegions(regions, prices, spans, 1000, 1000)
  assert.equal(matched.size, 2)
  assert.equal(matched.get(1).text, '3.6元/袋')
  assert.equal(matched.has(2), false)
  assert.equal(
    assignPriceRegions(regions, prices, [{ ...spans[0], text: '12.50元/个8.6元/袋' }], 1000, 1000),
    null,
  )
  assert.equal(safeLooseRegion(regions[2], spans, 1000, 1000), true)
  assert.equal(neighborLimits(regions, 0, 1000, 1000)[2], 295)
  assert.throws(() =>
    readFigureRefinement({
      regions: [{ box: [0, 0, 1000, 1000] }, { box: [10, 10, 500, 500] }],
      certain: true,
    }),
  )
})

test('photo recrop preserves existing text/edits and failed crops remain marked for review', async () => {
  const blocks = [
    { type: 'question', text: '观察图片。' },
    { type: 'figure', sourceBox: [10, 10, 500, 500], imageUrl: 'data:image/png;base64,AA==' },
    { type: 'grid', space: 1, rows: [['1元', '2元']] },
    { type: 'question', text: '保留此处手工校对。' },
  ]
  const fake = {
    imageUrl: 'data:image/png;base64,AA==',
    imageAspect: 0.25,
    widthFrac: 0.8,
    suppressFollowing: true,
    verifiedCaptions: ['1元', '2元'],
  }
  const paper = await refinePaperFigures(
    {},
    { schema: 1, blocks: structuredClone(blocks) },
    {},
    async () => fake,
  )
  assert.equal(paper.blocks.length, 3)
  assert.equal(paper.blocks[2].text, blocks[3].text)
  assert.deepEqual(paper.blocks[1].figureCaptions, fake.verifiedCaptions)
  const revisited = await refinePaperFigures({}, paper, {}, async (_m, _p, _b, _prev, next) => {
    assert.deepEqual(next.rows, [['1元', '2元']])
    return fake
  })
  assert.equal(revisited.blocks.length, 3)
  const failed = await refinePaperFigures(
    {},
    { schema: 1, blocks: structuredClone(blocks) },
    {},
    async () => {
      throw Error('uncertain')
    },
  )
  assert.equal(failed.blocks.length, 4)
  assert.equal(failed.blocks[1].uncertain, true)
  assert.equal(failed.blocks[1].imageUrl, blocks[1].imageUrl)
})

import {
  FIGURE_CROP_VERSION,
  hasLegacyFigureCrop,
  markLegacyFigureCrop,
  preferredCachedPaper,
} from '../src/figure-cache.mjs'
test('exact photo cache must not reuse an outdated crop as a current result', () => {
  const previous = {
    schema: 1,
    blocks: [
      { type: 'question', text: '原校对题干' },
      { type: 'figure', sourceBox: [100, 150, 800, 500], imageUrl: 'data:image/png;base64,AA==' },
    ],
  }
  assert.equal(hasLegacyFigureCrop(previous), true)
  const marked = markLegacyFigureCrop(previous)
  assert.equal(marked.blocks[1].uncertain, true)
  assert.equal(previous.blocks[1].uncertain, undefined)
  const current = readPaper({
    blocks: [previous.blocks[0], { ...previous.blocks[1], cropVersion: FIGURE_CROP_VERSION }],
  })
  assert.equal(current.blocks[1].cropVersion, FIGURE_CROP_VERSION)
  assert.equal(hasLegacyFigureCrop(current), false)
  assert.equal(preferredCachedPaper([previous, current]), current)
  assert.equal(preferredCachedPaper([previous]), previous)
})

import { validatedTableStyle, hasLegacyTable } from '../src/table-style.mjs'
import { snapTableGeometry } from '../server/table-boundary.mjs'
test('source table proportions and merged cells survive proof validation; nonempty cells are never covered', () => {
  const table = {type:'table',rows:[['项目','','合计'],['人数','12','']],tableStyle:{width:.72,left:.18,aspect:.24,columns:[1,2,1],heights:[2,3],merges:[[0,0,1,2],[0,2,2,1],[1,0,1,2]]}}
  const paper=readPaper({blocks:[table]})
  const style=paper.blocks[0].tableStyle
  assert.deepEqual(style.columns,[.25,.5,.25])
  assert.deepEqual(style.heights,[.4,.6])
  assert.deepEqual(style.merges,[[0,0,1,2],[0,2,2,1]])
  assert.deepEqual(paper.blocks[0].rows,table.rows)
  assert.equal(hasLegacyTable(paper),false)
  const old=readPaper({blocks:[{type:'table',rows:table.rows}]})
  assert.equal(hasLegacyTable(old),true)
  assert.equal(preferredCachedPaper([old,paper]),paper)
  assert.equal(validatedTableStyle({...table.tableStyle,width:10},table.rows),undefined)
})
test('printed table edges snap to black grid rather than student-written contents',()=>{
  const width=300,height=180,levelRgb=Buffer.alloc(width*height*3,255)
  const pixel=(x,y)=>levelRgb.fill(20,(y*width+x)*3,(y*width+x)*3+3)
  for(const x of [40,110,250]) for(let y=30;y<=120;y++)pixel(x,y)
  for(const y of [30,60,120]) for(let x=40;x<=250;x++)pixel(x,y)
  for(let i=0;i<15;i++) pixel(60+i,90+i)
  const geometry=snapTableGeometry({width,height,levelRgb},{box:[130,160,830,670],xLines:[130,365,830],yLines:[160,330,670]},[['a','b'],['','']])
  assert.ok(Math.abs(geometry.columns[0]-70)<3)
  assert.ok(Math.abs(geometry.columns[1]-140)<3)
  assert.ok(Math.abs(geometry.heights[0]-30)<3)
  assert.ok(Math.abs(geometry.heights[1]-60)<3)
})
