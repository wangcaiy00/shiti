import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanRegion } from '../src/cleanInk.ts'
import { mathSteps } from '../src/mathSteps.ts'
import { readLayout } from '../server/workbook.mjs'

test('dark connecting strokes touching black dots leave all endpoints visible', () => {
  const width = 1200,
    height = 900
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255)
  function point(x, y, r) {
    for (let a = -r; a <= r; a++)
      for (let b = -r; b <= r; b++)
        if (a * a + b * b <= r * r) {
          const p = ((y + a) * width + x + b) * 4
          rgba.fill(23, p, p + 3)
        }
  }
  for (const x of [300, 900]) for (const y of [250, 450, 650]) point(x, y, 10)
  const original = rgba.slice()
  for (let k = 0; k <= 600; k++) {
    point(k + 300, 250 + Math.round((400 * k) / 600), 3)
    point(k + 300, 650 - Math.round((400 * k) / 600), 3)
    point(k + 300, 450, 3)
  }
  const ctx = {
    canvas: { width, height },
    getImageData(x, y, w, h) {
      const data = new Uint8ClampedArray(w * h * 4)
      for (let i = 0; i < h; i++)
        data.set(rgba.subarray(((i + y) * width + x) * 4, ((i + y) * width + x + w) * 4), i * w * 4)
      return { data, w, h }
    },
    putImageData({ data, w, h }, x, y) {
      for (let i = 0; i < h; i++)
        rgba.set(data.subarray(i * w * 4, (i + 1) * w * 4), ((y + i) * width + x) * 4)
    },
  }
  cleanRegion(ctx, {
    x: 0.245,
    y: 0.27,
    w: 0.51,
    h: 0.46,
    kind: 'link',
    ink: 'black',
    confidence: 0.97,
    enabled: true,
  })
  let loss = 0,
    remaining = 0
  for (let i = 0; i < rgba.length; i += 4) {
    if (original[i] !== 255 && rgba[i] > 100) loss++
    if (original[i] === 255 && rgba[i] < 100) remaining++
  }
  assert(loss < 40, 'dot pixels lost ' + loss)
  assert(remaining < 160, 'residual pixels ' + remaining)
})
test('uncertain and oversize erasures require opt-in; invalid geometry is rejected', () => {
  const item = { box: [200, 300, 290, 345], confidence: 0.97, ink: 'gray', kind: 'answer' }
  const payload = (regions) => readLayout({ regions, questions: [] })
  const { regions } = payload([item, { ...item, confidence: 0.5 }, { ...item, box: [0, 0, 980, 980] }])
  assert.deepEqual(
    regions.map((r) => r.enabled),
    [true, false, false],
  )
  assert.throws(() => payload([{ ...item, box: [0, 0, 200, 1050] }]))
  assert.throws(() => payload([{ ...item, box: [250, 120, 180, 180] }]))
})
test('animated arithmetic covers carrying, borrowing, equal groups, decimals and money conversions', () => {
  assert.deepEqual(mathSteps('26 + 18 = ____').jumps, [26, 30, 44])
  assert.deepEqual(mathSteps('７２－１７＝').jumps, [72, 70, 55])
  assert.deepEqual(mathSteps('9×6=').groups, [9, 6])
  assert.equal(mathSteps('21÷7').answer, '3')
  assert.equal(mathSteps('0×4').answer, '0')
  const dec1 = mathSteps('5. 7.5 - 3.4 =')
  assert.equal(dec1?.answer, '4.1')
  assert.equal(dec1?.steps.length, 4)
  assert.equal(mathSteps('2.6 + 4.2 =')?.answer, '6.8')
  assert.equal(mathSteps('9.3 - 7.2 =')?.answer, '2.1')
  assert.equal(mathSteps('12.5 - 3.75 =')?.answer, '8.75')
  const money = mathSteps('6. 5角8分 = （　　）元')
  assert.equal(money?.answer, '0.58元')
  assert.equal(money?.steps.length, 4)
  assert.equal(mathSteps('6角7分 = 元')?.answer, '0.67元')
  for (const q of ['12÷0', '10÷3', '7 × 6 = 45', '2²+5', '3 x 5', '连一连 2+4'])
    assert.equal(mathSteps(q), undefined)
})
