export interface LessonStep {
  title: string
  body: string
  formula: string
}
export interface Explanation {
  title: string
  steps: LessonStep[]
  answer: string
  pairs: [string, string][]
  jumps?: number[]
  groups?: [number, number]
}
function formatScaled(scaled: number, places: number) {
  const scale = 10 ** places
  const whole = Math.floor(scaled / scale)
  const frac = scaled % scale
  if (!frac) return String(whole)
  const fracStr = String(frac).padStart(places, '0').replace(/0+$/, '')
  return whole + '.' + fracStr
}

function stripSerial(raw: string) {
  const trimmed = raw.trim()
  const m = trimmed.match(/^(?:[（(]\d{1,3}[）)](?=\s*\d)|\d{1,3}[、．](?=\s*\d)|\d{1,3}\.(?!\d))\s*/)
  return m ? trimmed.slice(m[0].length).trim() : trimmed
}

function moneySteps(cleaned: string): Explanation | undefined {
  const s = cleaned.normalize('NFKC').replace(/\s/g, '')
  const m = s.match(/^(?:(\d{1,4})元)?(?:(\d{1,4})角)?(?:(\d{1,4})分)?=(?:\(\)|_+|□|\?)?元$/)
  if (!m || (!m[1] && !m[2] && !m[3])) return
  const yuan = Number(m[1] || 0),
    jiao = Number(m[2] || 0),
    fen = Number(m[3] || 0)
  const totalFen = yuan * 100 + jiao * 10 + fen
  const answer = formatScaled(totalFen, 2) + '元'
  const leftLabel = (yuan ? yuan + '元' : '') + (jiao ? jiao + '角' : '') + (fen ? fen + '分' : '')
  const explainParts: string[] = []
  const sumTerms: string[] = []
  if (yuan) {
    explainParts.push(yuan + ' 元保持不变，是 ' + yuan + ' 元')
    sumTerms.push(String(yuan))
  }
  if (jiao) {
    const v = formatScaled(jiao * 10, 2)
    explainParts.push(jiao + ' 角是 ' + jiao + ' 个 0.1 元，等于 ' + v + ' 元')
    sumTerms.push(v)
  }
  if (fen) {
    const v = formatScaled(fen, 2)
    explainParts.push(fen + ' 分是 ' + fen + ' 个 0.01 元，等于 ' + v + ' 元')
    sumTerms.push(v)
  }
  return {
    title: '人民币单位换算',
    answer,
    pairs: [],
    steps: [
      {
        title: '明确进率',
        body: '1 元 = 10 角，1 角 = 10 分，1 元 = 100 分。把角和分分别写成以“元”为单位的小数。',
        formula: leftLabel + ' = （　　）元',
      },
      {
        title: '分别换成元',
        body: explainParts.join('；') + '。',
        formula: sumTerms.map((t) => t + '元').join('，'),
      },
      {
        title: '合起来得结果',
        body: '把每一部分合在一起相加，结果就是 ' + answer + '。',
        formula: (sumTerms.length > 1 ? sumTerms.join(' + ') + ' = ' : '') + answer,
      },
      {
        title: '倒推检查',
        body: '小数点后第一位表示“角”，第二位表示“分”，所以 ' + answer + ' 与 ' + leftLabel + ' 对应一致。',
        formula: answer + ' = ' + leftLabel,
      },
    ],
  }
}

function decimalSteps(s: string): Explanation | undefined {
  const m = s.match(/^(\d{1,4}(?:\.\d{1,2})?)([+−\-])(\d{1,4}(?:\.\d{1,2})?)(?:=(?:_+|\(\)|\?)?)?$/)
  if (!m || (!m[1].includes('.') && !m[3].includes('.'))) return
  const aStr = m[1],
    op = m[2],
    bStr = m[3]
  const plus = op === '+'
  const places = Math.max(aStr.split('.')[1]?.length || 0, bStr.split('.')[1]?.length || 0)
  const scale = 10 ** places
  const toScaled = (x: string) => {
    const [w, f = ''] = x.split('.')
    return Number(w) * scale + Number(f.padEnd(places, '0'))
  }
  const aScaled = toScaled(aStr),
    bScaled = toScaled(bStr)
  if (!plus && aScaled < bScaled) return
  const endScaled = plus ? aScaled + bScaled : aScaled - bScaled
  const answer = formatScaled(endScaled, places)
  const aInt = Math.floor(aScaled / scale),
    bInt = Math.floor(bScaled / scale),
    aFrac = aScaled % scale,
    bFrac = bScaled % scale,
    endInt = Math.floor(endScaled / scale),
    endFrac = endScaled % scale
  const sym = plus ? '+' : '−'
  const aPad = aInt + '.' + String(aFrac).padStart(places, '0')
  const bPad = bInt + '.' + String(bFrac).padStart(places, '0')
  const aFracVal = '0.' + String(aFrac).padStart(places, '0')
  const bFracVal = '0.' + String(bFrac).padStart(places, '0')
  const endFracVal = '0.' + String(endFrac).padStart(places, '0')
  const steps: LessonStep[] = [
    {
      title: '小数点对齐',
      body:
        '先列竖式，把 ' +
        aStr +
        ' 和 ' +
        bStr +
        ' 的小数点上下对齐，相同数位对齐。' +
        (aPad !== aStr || bPad !== bStr ? '位数不同时在末尾补 0。' : ''),
      formula: aPad + ' ' + sym + ' ' + bPad + ' = ?',
    },
  ]
  if (plus) {
    const carry = aFrac + bFrac >= scale ? 1 : 0
    steps.push({
      title: '先算小数部分',
      body: carry
        ? '小数部分相加 ' +
          aFracVal +
          ' + ' +
          bFracVal +
          ' 满 1，向个位进 1，小数部分写 ' +
          String(endFrac).padStart(places, '0') +
          '。'
        : '小数部分直接相加：' + aFracVal + ' + ' + bFracVal + ' = ' + endFracVal + '。',
      formula: aFracVal + ' + ' + bFracVal + ' = ' + formatScaled(aFrac + bFrac, places),
    })
    steps.push({
      title: '再算整数部分',
      body:
        (carry
          ? '整数部分 ' + aInt + ' + ' + bInt + ' 再加上进位的 1，等于 ' + endInt
          : '整数部分 ' + aInt + ' + ' + bInt + ' = ' + endInt) +
        '，点上小数点得到 ' +
        answer +
        '。',
      formula: (carry ? aInt + ' + ' + bInt + ' + 1' : aInt + ' + ' + bInt) + ' = ' + endInt,
    })
  } else {
    const borrow = aFrac < bFrac ? 1 : 0
    steps.push({
      title: '先算小数部分',
      body: borrow
        ? '小数部分 ' +
          aFracVal +
          ' 不够减 ' +
          bFracVal +
          '，向个位借 1 当 ' +
          formatScaled(scale, places) +
          '，算得小数部分为 ' +
          endFracVal +
          '。'
        : '小数部分直接相减：' + aFracVal + ' − ' + bFracVal + ' = ' + endFracVal + '。',
      formula: borrow
        ? formatScaled(scale + aFrac, places) + ' − ' + bFracVal + ' = ' + endFracVal
        : aFracVal + ' − ' + bFracVal + ' = ' + endFracVal,
    })
    steps.push({
      title: '再算整数部分',
      body:
        (borrow
          ? '个位借走 1 后剩 ' + (aInt - 1) + '，再算 ' + (aInt - 1) + ' − ' + bInt + ' = ' + endInt
          : '整数部分 ' + aInt + ' − ' + bInt + ' = ' + endInt) +
        '，对齐点上小数点得到 ' +
        answer +
        '。',
      formula: (borrow ? aInt - 1 + ' − ' + bInt : aInt + ' − ' + bInt) + ' = ' + endInt,
    })
  }
  steps.push({
    title: '反过来验算',
    body: '用' + (plus ? '减' : '加') + '法检查，结果正好回到 ' + aStr + '。',
    formula: answer + ' ' + (plus ? '−' : '+') + ' ' + bStr + ' = ' + aStr,
  })
  return {
    title: plus ? '小数加法竖式计算' : '小数减法竖式计算',
    steps,
    answer,
    pairs: [],
  }
}

export function mathSteps(raw: string): Explanation | undefined {
  const stripped = stripSerial(raw)
  const money = moneySteps(stripped)
  if (money) return money
  // Only use this shortcut when the full problem is a single calculation.
  if (/[^\d０-９.+＋−\-－×*÷/=＝?？()（）_\s]/.test(stripped) || /[\d０-９]\s+[\d０-９]/.test(stripped))
    return
  const normalized = stripped.normalize('NFKC').replace(/\s/g, '')
  const dec = decimalSteps(normalized)
  if (dec) return dec
  const m = normalized.match(/^(\d{1,4})([+−\-×*÷/])(\d{1,4})(?:=(_+|\(\)|\?)?)?$/)
  if (!m) return
  const a = Number(m[1]),
    b = Number(m[3]),
    op = m[2]
  const steps: LessonStep[] = []
  const add = (title: string, body: string, formula: string) => steps.push({ title, body, formula })
  if ('+-−'.includes(op)) {
    const plus = op === '+',
      sign = plus ? 1 : -1,
      end = a + sign * b
    const symbol = plus ? '+' : '−',
      dir = plus ? '右' : '左'
    const jumps = [a]
    const delta = plus ? (10 - (a % 10)) % 10 : a % 10
    const first = delta > 0 && delta < b ? delta : b >= 10 && b % 10 !== 0 ? b - (b % 10) : b
    add(
      '找起点',
      '在数线上找到 ' + a + '。' + (plus ? '加法向右走。' : '减法向左走。'),
      a + ' ' + symbol + ' ' + b + ' = ?',
    )
    const middle = a + sign * first
    jumps.push(middle)
    if (first < b) {
      add(
        '拆开第二个数',
        '把 ' + b + ' 拆成 ' + first + ' 和 ' + (b - first) + '。先向' + dir + '走 ' + first + ' 格。',
        a + ' ' + symbol + ' ' + first + ' = ' + middle,
      )
      jumps.push(end)
      add(
        '接着走',
        '从 ' + middle + ' 再向' + dir + '走 ' + (b - first) + ' 格，就到 ' + end + '。',
        middle + ' ' + symbol + ' ' + (b - first) + ' = ' + end,
      )
    } else
      add(
        '沿数线移动',
        '从 ' + a + ' 向' + dir + '走 ' + b + ' 格，停在 ' + end + '。',
        a + ' ' + symbol + ' ' + b + ' = ' + end,
      )
    add(
      '反过来验算',
      '用' + (plus ? '减' : '加') + '法检查，回到了起点 ' + a + '。',
      end + ' ' + (plus ? '−' : '+') + ' ' + b + ' = ' + a,
    )
    return {
      title: plus ? '数线上的加法' : '数线上的减法',
      steps,
      answer: String(end),
      jumps,
      pairs: [],
    }
  }
  const mult = op === '×' || op === '*'
  const answer = mult ? a * b : a / b
  if (!Number.isSafeInteger(answer)) return
  const n = mult ? a : b,
    each = mult ? b : answer
  add(
    mult ? '先分组' : '先看总数',
    mult
      ? '每组 ' + each + ' 个，共 ' + n + ' 组，求一共有多少个。'
      : '把 ' + a + ' 个平均分成 ' + b + ' 组。',
    a + (mult ? ' × ' : ' ÷ ') + b + ' = ?',
  )
  if (mult && n > 1 && n <= 9)
    add('把每一组加起来', '相同的数连加，可以用乘法。', Array(n).fill(each).join(' + ') + ' = ' + answer)
  else if (mult) {
    const tens = Math.floor(n / 10) * 10
    if (tens > 0 && tens !== n)
      add(
        '拆开来乘',
        '把 ' + n + ' 分成 ' + tens + ' 和 ' + (n - tens) + '，分别乘，再相加。',
        tens * each + ' + ' + (n - tens) * each + ' = ' + answer,
      )
    else add('计算总数', '组数乘每组的个数，得到总数。', n + ' × ' + each + ' = ' + answer)
  } else
    add('每组有多少个', '想一想，哪个数和 ' + n + ' 相乘等于 ' + a + '？', n + ' × ' + each + ' = ' + a)
  add(
    '检查结果',
    mult && n
      ? '用总数除以组数，看每组是否有 ' + each + ' 个。'
      : mult
        ? '有一个因数为零，积就是零。'
        : '组数乘每组个数应当等于原来的总数。',
    mult && n ? answer + ' ÷ ' + n + ' = ' + each : n + ' × ' + each + ' = ' + n * each,
  )
  return {
    title: mult ? '用分组理解乘法' : '平均分与除法',
    answer: String(answer),
    groups: n > 0 && n <= 10 && each > 0 && each <= 10 ? [n, each] : undefined,
    steps,
    pairs: [],
  }
}
