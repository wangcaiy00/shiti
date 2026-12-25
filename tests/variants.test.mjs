import { test } from 'node:test'
import assert from 'node:assert/strict'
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
