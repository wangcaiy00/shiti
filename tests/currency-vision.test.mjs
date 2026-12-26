import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import sharp from 'sharp'
import { readCurrencyFacts, readCurrencyPanels } from '../server/currency-vision.mjs'

async function fixture() {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="220"><rect width="600" height="220" fill="white"/>' +
    [20, 320]
      .map(
        (x, i) =>
          '<g transform="translate(' +
          x +
          ',25)"><rect width="260" height="140" fill="none" stroke="black" stroke-width="3"/>' +
          '<rect x="28" y="46" width="87" height="38"/><circle cx="190" cy="65" r="' +
          (i ? 18 : 23) +
          '" fill="#eee" stroke="black" stroke-width="3"/><rect x="186" y="56" width="8" height="18"/></g>',
      )
      .join('') +
    '</svg>'
  const levelRgb = await sharp(Buffer.from(svg)).removeAlpha().raw().toBuffer()
  return { levelRgb, width: 600, height: 220 }
}

async function model(t, uncertain) {
  const mock = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    assert(!raw.includes('FORBIDDEN_STUDENT_TEXT'))
    const cells = JSON.parse(JSON.parse(raw).messages[1].content[0].text)
    const left = cells[1].width > 40
    const pieces = cells.map(({ id, kind }) => {
      if (kind === 'note')
        return {
          id,
          series: left ? 'A' : 'B',
          digit: uncertain === 'conflict' ? id : 2,
          confidence: 0.94,
          evidence: '纸币面额',
        }
      return {
        id,
        series: uncertain ? 'C' : 'D',
        digit: uncertain === true ? null : 5,
        confidence: uncertain === true ? 0.35 : 0.94,
        evidence: '硬币',
      }
    })
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ pieces: pieces.reverse() }) } }],
      }),
    )
  })
  mock.listen(0, '127.0.0.1')
  await once(mock, 'listening')
  t.after(() => mock.close())
  return {
    model: 'fixture',
    apiKey: 'test-only',
    endpoint: 'http://127.0.0.1:' + mock.address().port,
    vision: true,
    timeoutMs: 5000,
    maxTokens: 2048,
  }
}

test('one or two panels, index mapping and integer fen totals ignore answer text', async (t) => {
  const cfg = await model(t, false),
    page = await fixture()
  const q = {
    _levelBox: [0, 0, 1000, 1000],
    student: 'FORBIDDEN_STUDENT_TEXT',
    answer: 'FORBIDDEN_STUDENT_TEXT',
  }
  const panels = await readCurrencyPanels(cfg, page, q)
  assert.deepEqual(
    panels.map((p) => [p.certain, p.cents, p.amount]),
    [
      [true, 70, '0.70'],
      [true, 250, '2.50'],
    ],
  )
  const single = await readCurrencyFacts(cfg, page, { box: [500, 0, 1000, 1000] })
  assert.equal(single.cents, 250)
})

test('unreadable coin without an anchor and missing frame are not guessed or subtotalled', async (t) => {
  const cfg = await model(t, true),
    page = await fixture()
  const q = { box: [0, 0, 500, 1000] }
  const p = await readCurrencyFacts(cfg, page, q)
  assert.equal(p.pieces.length, 2)
  assert.equal(p.cents, null)
  assert.equal(p.certain, false)
  assert.deepEqual(
    await readCurrencyPanels(cfg, { ...page, levelRgb: Buffer.alloc(page.levelRgb.length, 255) }, q),
    [],
  )
})

test('independent pixel evidence vetoes a confident conflicting reading', async (t) => {
  const cfg = await model(t, 'conflict')
  const note =
    '<rect width="88" height="38" fill="#777"/><circle cx="22" cy="20" r="13"/><rect x="57" y="9" width="18" height="19" fill="white"/>'
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="140"><rect width="300" height="140" fill="white"/><rect x="10" y="10" width="280" height="120" fill="none" stroke="black" stroke-width="3"/>' +
    [32, 160].map((x) => '<g transform="translate(' + x + ',40)">' + note + '</g>').join('') +
    '</svg>'
  const levelRgb = await sharp(Buffer.from(svg)).removeAlpha().raw().toBuffer()
  const repeated = await readCurrencyFacts(
    cfg,
    { width: 300, height: 140, levelRgb },
    { box: [0, 0, 1000, 1000] },
  )
  assert.equal(repeated.certain, false)
  assert.match(repeated.reason, /相似的纸币/)
  const coin = await readCurrencyFacts(cfg, await fixture(), { box: [0, 0, 500, 1000] })
  assert.equal(coin.certain, false)
  assert.match(coin.reason, /币种/)
})
