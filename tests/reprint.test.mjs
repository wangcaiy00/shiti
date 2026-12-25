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
