import type { Exercise } from './bank'

const int = (max: number) => Math.floor(Math.random() * max) + 1
const signed = (n: number) => (n < 0 ? ' − ' + Math.abs(n) : ' + ' + n)
const letters = 'ABCDEFGH'

// Local templates keep the mathematical relationship intact. Only change a
// constraint if the corresponding answer can be recomputed from it.
export function variation(raw: string): Exercise {
  const text = raw
    .normalize('NFKC')
    .replace(/^\s*\d{1,3}\s*[.、)](?!\d)\s*/, '')
    .trim()
  const s = text.replace(/\s/g, '').replace(/[−–]/g, '-')
  const money = s.match(/^(?:(\d{1,2})元)?(?:(\d)角)?(?:(\d)分)?=(?:\(\)|_+|□)?元$/)
  if (money && (money[1] || money[2] || money[3])) {
    const y = money[1] ? ((Number(money[1]) + int(7)) % 9) + 1 : 0
    const j = money[2] ? ((Number(money[2]) + int(8)) % 9) + 1 : 0
    const f = money[3] ? ((Number(money[3]) + int(8)) % 9) + 1 : 0
    const left = (y ? y + '元' : '') + (j ? j + '角' : '') + (f ? f + '分' : '')
    const val = (y * 100 + j * 10 + f) / 100
    return { prompt: left + ' = （　　）元', answer: val + '元' }
  }
  const decimalCalc = s.match(
    /^(?:计算|求值|口算|请计算|计算下列各题)?[:：]?(\d+\.\d{1,2})([+-])(\d+\.\d{1,2})(?:=(?:_+|\(\)|\?)?|的值|[?。]|$)/,
  )
  if (decimalCalc) {
    const places = Math.max(decimalCalc[1].split('.')[1].length, decimalCalc[3].split('.')[1].length)
    const scale = 10 ** places
    const op = decimalCalc[2]
    const rawA = Math.round(Number(decimalCalc[1]) * scale)
    const rawB = Math.round(Number(decimalCalc[3]) * scale)
    const deltaA = int(19)
    const deltaB = int(13)
    const bScaled = Math.max(1, rawB + deltaB)
    const aScaled = op === '-' ? Math.max(bScaled + int(9), rawA + deltaA) : rawA + deltaA
    const resScaled = op === '+' ? aScaled + bScaled : aScaled - bScaled
    const fmt = (n: number) => {
      const str = (n / scale).toFixed(places)
      return places > 1 ? str.replace(/0+$/, '').replace(/\.$/, '') : str
    }
    return {
      prompt: `${fmt(aScaled)} ${op === '-' ? '−' : '+'} ${fmt(bScaled)} = ________`,
      answer: fmt(resScaled),
    }
  }
  // Check powers before plain equations so the coefficient of the last x
  // in a quadratic is never treated as a separate linear equation.
  const quadratic = s.match(/(?:^|[^\d.])x(?:\^?2)([+-]\d*)x([+-]\d+)=0(?![\d.])/i)
  if (quadratic) {
    const r = int(7),
      t = r + int(4)
    const a = quadratic[1][0] === '+' ? -r : r,
      b = quadratic[2][0] === '-' ? -Math.sign(a) * t : Math.sign(a) * t
    return {
      prompt: '用因式分解法解方程。\nx²' + signed(-a - b) + 'x' + signed(a * b) + ' = 0',
      answer: 'x = ' + a + ' 或 x = ' + b,
    }
  }
  const linear = s.match(/(?:^|[^\d.+\-*/×÷])(-?\d*)([xX×])([+-]\d+)?=(-?\d+)(?![\d.xX])/)
  if (linear && !s.includes('|')) {
    const a = linear[1] === '-' ? -1 : Number(linear[1] || 1),
      b = Number(linear[3] || 0),
      c = Number(linear[4])
    if (a && [a, b, c].every((v) => Math.abs(v) < 100000)) {
      const x = Math.round((c - b) / a) + int(4),
        k = b ? b + Math.sign(b) * int(3) : 0
      const left = (a === 1 ? '' : a === -1 ? '-' : a) + 'x' + (k ? signed(k) : '')
      return { prompt: '解方程并将结果代回检验。\n' + left + ' = ' + (a * x + k), answer: 'x = ' + x }
    }
  }
  const absolute = s.match(/\|x([+-]\d+)\|=(\d+)/i)
  if (absolute) {
    const k = +absolute[1],
      v = +absolute[2] + int(4)
    return {
      prompt: '已知 |x' + signed(k) + '| = ' + v + '，求 x 的所有可能值。',
      answer: 'x = ' + (v - k) + ' 或 x = ' + (-v - k),
    }
  }
  if (/a\+b=/.test(s) && /ab=/.test(s) && /a[²2]\+b[²2]/.test(s)) {
    const x = 2 + int(4),
      y = x + int(5)
    return {
      prompt: '已知 a + b = ' + (x + y) + '，ab = ' + x * y + '。不求出 a、b 的值，计算 a² + b²。',
      answer: String(x * x + y * y),
    }
  }
  const angle = s.match(/余角(?:是|为)(\d+)°/)
  if (angle && s.includes('补角') && +angle[1] < 90) {
    const n = (+angle[1] + int(4) * 5) % 89 || 15
    return {
      prompt: '已知一个角的余角为 ' + n + '°，它的补角是多少度？请写出推算过程。',
      answer: 90 + n + '°',
    }
  }
  const fraction = s.match(
    /^(?:计算|求值|口算|请计算)?[:：]?(\d+)\/(\d+)([+-])(\d+)\/(\d+)(?:=|的值|[?。]|$)/,
  )
  if (fraction) {
    const a = int(4) + 1,
      b = a + int(4),
      c = int(3),
      d = 2 * b,
      op = fraction[3]
    const n = 2 * a + (op === '+' ? c : -c)
    const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : x)
    const k = gcd(n, d)
    return {
      prompt:
        '计算并将结果化为最简分数。\n' + a + '/' + b + ' ' + op + ' ' + c + '/' + d + ' = ________',
      answer: k === d ? String(n / d) : n / k + '/' + d / k,
    }
  }
  if (s.includes('长方形') && s.includes('长') && s.includes('宽') && /面积|周长/.test(s)) {
    const w = 2 + int(7),
      l = w + int(8),
      area = s.includes('面积')
    return {
      prompt:
        '一个长方形的长为 ' + l + ' 厘米，宽为 ' + w + ' 厘米。求它的' + (area ? '面积' : '周长') + '。',
      answer: area ? l * w + ' 平方厘米' : 2 * (l + w) + ' 厘米',
    }
  }
  if (/原价|标价/.test(s) && /打.+折|折扣|降价/.test(s)) {
    const price = 20 * (2 + int(15)),
      discount = 4 + int(5)
    return {
      prompt:
        '一件商品原价 ' + price + ' 元，现按原价的 ' + discount * 10 + '% 出售。现价比原价少多少元？',
      answer: (price / 10) * (10 - discount) + ' 元',
    }
  }
  const calc = s.match(
    /^(?:计算|求值|口算|请计算|计算下列各题)?[:：]?(-?\d+)([+\-*×x÷/])(\d+)(?:=|的值|[?。]|$)/,
  )
  if (calc && Math.abs(+calc[1]) <= 100000 && +calc[3] <= 100000) {
    const op = calc[2],
      b = +calc[3] + int(3),
      n = +calc[1] + int(5),
      div = op === '÷' || op === '/'
    const a = div
      ? b * Math.max(1, Math.round(n / b) + int(2))
      : op === '-' && +calc[1] >= +calc[3]
        ? Math.max(b, n)
        : n
    const result = div ? a / b : op === '+' ? a + b : op === '-' ? a - b : a * b
    return {
      prompt: '计算　' + a + ' ' + (div ? '÷' : /[×x*]/.test(op) ? '×' : op) + ' ' + b + ' = ________',
      answer: String(result),
    }
  }
  const speed = s.match(/(\d+)h内行驶了(\d+)km/)
  if (speed && s.includes('平均速度')) {
    const t = +speed[1] + int(3),
      v = 45 + 5 * int(8)
    return {
      prompt: '一辆汽车在 ' + t + ' h 内行驶了 ' + t * v + ' km。求全程的平均速度。',
      answer: v + ' km/h',
    }
  }
  if (/惯性/.test(s) && s.includes('质量'))
    return {
      prompt: '两辆相同的购物车，一辆空载，一辆装满货物。哪一辆惯性更大？说明理由。',
      answer: '装满货物的购物车惯性更大，因为质量更大。',
    }
  if (/匀速直线运动/.test(s) && /摩擦力/.test(s)) {
    const v = 6 + int(10)
    return {
      prompt: '木箱在水平地面上受水平向右 ' + v + ' N 的拉力，做匀速直线运动。求摩擦力的大小和方向。',
      answer: v + ' N，水平向左。',
    }
  }
  // For choice questions without a verified key, change the format instead
  // of guessing the correct option. The teacher can supply a key in preview.
  const parts = text.split(/(?:^|\s+)[A-H][.、)．]\s*/g)
  if (parts.length >= 3 && parts.length <= 9) {
    const body = parts[0].trim()
    const opts = parts.slice(1).map((v) => v.trim())
    const shift = int(opts.length - 1)
    const next = opts.slice(shift).concat(opts.slice(0, shift))
    if (/^(It takes|There is|Look!)/i.test(body) || (/_{2,}/.test(body) && /[a-z]{3}/i.test(body))) {
      const rewritten = body
        .replace(/\bTom\b/g, 'Amy')
        .replace(/\btwenty\b/g, 'thirty')
        .replace(/\bthe library\b/g, 'the park')
        .replace(/\bthe children\b/g, 'the students')
        .replace(/\bour school\b/g, 'our house')
      return {
        prompt: '从词库中选词填空，写出完整句子。\n' + rewritten + '\n词库　' + next.join('　/　'),
        answer: '',
      }
    }
    const options = next.map((v, i) => letters[i] + '. ' + v).join('\n')
    return { prompt: body + '\n' + options + '\n选择后，再说明一个干扰项错在哪里。', answer: '' }
  }
  if (!text || text.length < 6) throw new Error('请先识别或补全题干。')
  const terms = Array.from(text.matchAll(/[A-Za-z]{4,}|[\u4e00-\u9fff]{2,}(?=[，。；：、？\s,]|$)/g))
  if (!terms.length) throw new Error('本地规则暂不支持这道题，请手动改编或使用 DeepSeek。')
  const term = terms[int(terms.length) - 1]
  const start = term.index!,
    word = term[0]
  return {
    prompt:
      '回忆原题，补全空缺的文字，再尝试作答。\n' +
      text.slice(0, start) +
      '________' +
      text.slice(start + word.length),
    answer: '填空参考：' + word,
  }
}
