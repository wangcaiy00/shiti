import type { Illustration } from './paperTypes'
import type { Exercise } from './bank'

/** A printable diagram is data, never a remote URL or user handwriting. */
export interface QuestionFigure {
  height: number
  items: Illustration[]
}
const W = 1000
const range = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1))
const pick = <T>(a: T[]) => a[range(0, a.length - 1)]
class Figure {
  items: Illustration[] = []
  height: number
  constructor(height = 300) {
    this.height = height
  }
  box(x: number, y: number, w: number, h: number): Illustration['box'] {
    return [x, (y * 1000) / this.height, x + w, ((y + h) * 1000) / this.height]
  }
  add(icon: string, x: number, y: number, w: number, h: number, text?: string) {
    this.items.push({ icon, box: this.box(x, y, w, h), ...(text ? { text } : {}) })
  }
  label(text: string, x: number, y: number, w = 120, h = 36) {
    this.add('label', x, y, w, h, text)
  }
  line(points: number[]) {
    // All points use the same physical units, so angles and lengths remain proportional.
    this.items.push({
      icon: 'lines',
      box: [0, 0, 1000, 1000],
      paths: [points.map((v, i) => (i % 2 === 0 ? v : (v * 1000) / this.height))],
    })
  }
  grid(cols: number, rows: number, step = 42, x = 90, y = 25, dots = false, skipColumn?: number) {
    if (dots)
      for (let row = 0; row < rows; row++)
        for (let col = 0; col < cols; col++)
          this.add('dot', x + col * step - 4, y + row * step - 4, 8, 8)
    else {
      for (let col = 0; col <= cols; col++)
        if (col !== skipColumn) this.line([x + col * step, y, x + col * step, y + rows * step])
      for (let row = 0; row <= rows; row++)
        this.line([x, y + row * step, x + cols * step, y + row * step])
    }
  }
  finish(prompt: string, answer: string): Exercise {
    return { prompt, answer, figure: { height: this.height, items: this.items } }
  }
}
const fixedIcons: Record<string, string> = {
  苹果: 'apple',
  梨: 'pear',
  橘子: 'orange',
  香蕉: 'banana',
  西瓜: 'watermelon',
  草莓: 'strawberry',
  小猫: 'cat',
  小狗: 'dog',
  兔子: 'rabbit',
  小鸟: 'bird',
  小鱼: 'fish',
  蝴蝶: 'butterfly',
  熊猫: 'panda',
  花: 'flower',
  树: 'tree',
  铅笔: 'pencil',
  橡皮: 'eraser',
  尺子: 'ruler',
  书: 'book',
  书包: 'backpack',
  文具盒: 'pencilcase',
  杯子: 'cup',
  雨伞: 'umbrella',
  汽车: 'car',
  公交车: 'bus',
  火车: 'train',
  自行车: 'bike',
  飞机: 'plane',
  船: 'boat',
  房屋: 'house',
  球: 'ball',
  太阳: 'sun',
  云: 'cloud',
  雪花: 'snow',
  衣服: 'shirt',
  鞋子: 'shoe',
  学生: 'person',
  音乐: 'music',
  足球: 'football',
  篮球: 'basketball',
  跳绳: 'rope',
  鸡: 'chicken',
  鸭: 'duck',
  葡萄: 'grapes',
  胡萝卜: 'carrot',
  番茄: 'tomato',
  桌子: 'table',
  椅子: 'chair',
  瓶子: 'bottle',
  帽子: 'hat',
  月亮: 'moon',
  星星: 'star',
  书本: 'book',
  苹果树: 'tree',
}
const en: Record<string, string> = {
  apple: 'apple',
  pear: 'pear',
  orange: 'orange',
  banana: 'banana',
  watermelon: 'watermelon',
  strawberry: 'strawberry',
  cat: 'cat',
  dog: 'dog',
  rabbit: 'rabbit',
  bird: 'bird',
  fish: 'fish',
  butterfly: 'butterfly',
  panda: 'panda',
  flower: 'flower',
  tree: 'tree',
  pencil: 'pencil',
  eraser: 'eraser',
  ruler: 'ruler',
  book: 'book',
  bag: 'backpack',
  cup: 'cup',
  umbrella: 'umbrella',
  car: 'car',
  bus: 'bus',
  train: 'train',
  bike: 'bike',
  plane: 'plane',
  boat: 'boat',
  house: 'house',
  ball: 'ball',
  sun: 'sun',
  cloud: 'cloud',
  shirt: 'shirt',
  shoe: 'shoe',
  chicken: 'chicken',
  duck: 'duck',
  grapes: 'grapes',
  carrot: 'carrot',
  tomato: 'tomato',
  table: 'table',
  chair: 'chair',
  bottle: 'bottle',
  hat: 'hat',
  moon: 'moon',
  star: 'star',
}
export const figureCatalog = {
  money: '人民币',
  dots: '点子图',
  grid: '方格纸',
  count: '数数与实物',
  tenframe: '十格框',
  abacus: '计数器',
  numberline: '数轴',
  clock: '钟面',
  calendar: '日历',
  ruler: '直尺',
  angle: '角与量角器',
  plane: '平面图形',
  solids: '立体图形',
  net: '展开图',
  fraction: '分数条与圆',
  table: '统计表',
  bar: '条形统计图',
  line: '折线统计图',
  pie: '扇形统计图',
  tally: '正字/勾统计',
  position: '位置和方向',
  route: '路线与比例尺',
  symmetry: '轴对称',
  transform: '平移与旋转',
  probability: '骰子与转盘',
  pattern: '图形规律',
  measurement: '测量仪器',
  icons: '看图识物',
  writing: '书写格',
  picture: '看图表达',
} as const
export type FigureKind = keyof typeof figureCatalog

function make(kind: FigureKind, input = ''): Exercise {
  if (kind === 'money') {
    const f = new Figure(245),
      vals = [1, 2, 5, 10, 50, 100, 500, 1000, 2000, 5000, 10000]
    const groups = Array.from({ length: 2 }, () =>
      Array.from({ length: range(3, 5) }, () => pick(vals.slice(0, 8))),
    )
    groups.forEach((g, k) => {
      const x = 25 + k * 500
      f.add('rect', x, 12, 450, 210)
      f.label(k === 0 ? '左图' : '右图', x + 150, 185, 150, 30)
      g.forEach((v, i) => {
        const print = v >= 100 ? v / 100 + '元' : v >= 10 ? v / 10 + '角' : v + '分'
        const col = i % 3,
          row = Math.floor(i / 3)
        f.add(
          v >= 100 ? 'banknote' : 'coin',
          x + 14 + col * 143,
          28 + row * 75,
          v >= 100 ? 130 : 64,
          62,
          print,
        )
      })
    })
    const read = (n: number) => {
      const s = (n / 100).toFixed(2)
      const digits = '零一二三四五六七八九'
      const [a, b] = s.split('.')
      const num = +a
      const integer =
        num < 10
          ? digits[num]
          : num < 20
            ? '十' + (num % 10 ? digits[num % 10] : '')
            : digits[Math.floor(num / 10)] + '十' + (num % 10 ? digits[num % 10] : '')
      return integer + '点' + [...b].map((v) => digits[+v]).join('')
    }
    const total = groups.map((g) => g.reduce((a, b) => a + b, 0))
    return f.finish(
      '读一读，写一写。左图（　　）元，读作（　　）；右图（　　）元，读作（　　）。',
      total
        .map((v, i) => (i ? '右图：' : '左图：') + (v / 100).toFixed(2) + '元，' + read(v) + '元')
        .join('；'),
    )
  }
  if (kind === 'dots') {
    const rows = range(5, 7),
      cols = range(6, 8),
      f = new Figure(330)
    f.grid(cols, rows, 42, 280, 26, true)
    if (!/角/.test(input))
      return f.finish(
        '数一数，这个点阵一共有多少个点？',
        rows + '×' + cols + '＝' + rows * cols + '（个）',
      )
    const target = input.includes('锐角') ? '锐角' : input.includes('直角') ? '直角' : '钝角'
    const tips = {
      钝角: '例如以第2行第3列为顶点，连到第3行第1列和第3行第5列（夹角大于90°小于180°）。',
      锐角: '例如以第2行第3列为顶点，连到第5行第2列和第5行第4列。',
      直角: '例如以第2行第3列为顶点，连到第2行第5列和第4行第3列。',
    }
    return f.finish('在下面的点子图上画一个' + target + '。', tips[target])
  }
  if (kind === 'grid' || kind === 'symmetry' || kind === 'transform' || kind === 'position') {
    const f = new Figure(390),
      step = 40,
      x = 260,
      y = 32,
      r = 8,
      c = 9
    f.grid(c, r, step, x, y, false, kind === 'symmetry' ? 4 : undefined)
    if (kind === 'grid') {
      const rw = range(3, 5),
        rh = range(2, 4),
        perim = 2 * (rw + rh)
      return f.finish(
        '每个小方格的边长为1厘米。在下面的方格纸上画一个周长为' + perim + '厘米的长方形。',
        '例如长' + rw + '厘米、宽' + rh + '厘米，周长为' + perim + '厘米。',
      )
    }
    if (kind === 'position') {
      const a = range(2, 7),
        b = range(2, 6)
      for (let i = 0; i <= c; i++) f.label('' + i, x + i * step - 15, y + r * step + 3, 30, 18)
      for (let i = 0; i <= r; i++) f.label('' + i, x - 34, y + (r - i) * step - 9, 28, 18)
      f.add('dot', x + a * step - 6, y + (r - b) * step - 6, 12, 12)
      f.label('A', x + a * step + 10, y + (r - b) * step - 20, 30, 24)
      return f.finish('用数对表示图中点A的位置。（　　）', '（' + a + '，' + b + '）')
    }
    if (kind === 'symmetry') {
      for (let i = 0; i < r; i++) f.line([x + 4 * step, y + i * step, x + 4 * step, y + i * step + 18])
      f.line([
        x + 4 * step,
        y + step,
        x + 2 * step,
        y + 3 * step,
        x + 3 * step,
        y + 5 * step,
        x + 4 * step,
        y + 6 * step,
      ])
      f.label('对称轴', x + 4 * step - 60, y + r * step + 3, 120, 26)
      return f.finish(
        '以图中的虚线为对称轴，画出另一半图形。',
        '对应点到对称轴的距离相等；右侧依次在第6、5列补出相应顶点。',
      )
    }
    const a = range(2, 3)
    if (input.includes('旋转')) {
      f.line([
        x + 4 * step,
        y + 4 * step,
        x + 6 * step,
        y + 4 * step,
        x + 4 * step,
        y + 2 * step,
        x + 4 * step,
        y + 4 * step,
      ])
      f.label('O', x + 4 * step - 30, y + 4 * step + 6, 30, 26)
      return f.finish(
        '绕点O顺时针旋转90°，画出旋转后的三角形。',
        '点O不动，原来向右2格的顶点转到下方2格，原来向上2格的顶点转到右方2格。',
      )
    }
    f.line([x + step, y + step, x + 3 * step, y + step, x + 2 * step, y + 3 * step, x + step, y + step])
    return f.finish(
      '将图中的三角形向右平移' + a + '格，再画出来。',
      '三个顶点分别向右移动' + a + '格，形状、大小不变。',
    )
  }
  if (kind === 'count' || kind === 'tenframe' || kind === 'pattern' || kind === 'abacus') {
    const icon = pick(['apple', 'pear', 'cat', 'fish', 'star', 'pencil']),
      a = range(3, 8),
      b = range(1, 5),
      f = new Figure(250)
    if (kind === 'tenframe') {
      const n = range(3, 9)
      f.grid(5, 2, 75, 300, 25)
      for (let i = 0; i < n; i++) f.add('dot', 320 + (i % 5) * 75, 45 + Math.floor(i / 5) * 75, 35, 35)
      return f.finish('十格框中有几个圆点？还差几个就是10？', n + '个，差' + (10 - n) + '个。')
    }
    if (kind === 'abacus') {
      const af = new Figure(280),
        n = range(12, 99),
        ds = [Math.floor(n / 10), n % 10]
      af.grid(2, 1, 165, 335, 25)
      ds.forEach((d, i) => {
        af.line([417 + i * 165, 25, 417 + i * 165, 190])
        for (let j = 0; j < d; j++) af.add('dot', 404 + i * 165, 174 - j * 16, 26, 13)
        af.label(i ? '个位' : '十位', 360 + i * 165, 204, 115, 34)
      })
      return af.finish('计数器上表示的数是（　　）。', '' + n)
    }
    if (kind === 'pattern') {
      ;['circle', 'triangle', 'square', 'circle', 'triangle', 'square', 'circle', 'triangle'].forEach(
        (v, i) => f.add(v, 50 + i * 105, 45, 65, 65),
      )
      return f.finish('按图形排列规律，画出下一个图形。', '正方形。')
    }
    for (let i = 0; i < a; i++) f.add(icon, 30 + i * 112, 18, 78, 78)
    for (let i = 0; i < b; i++) f.add(icon, 30 + i * 112, 125, 78, 78)
    return f.finish('看图，两行物品一共有多少个？', a + '＋' + b + '＝' + (a + b) + '（个）')
  }
  if (kind === 'numberline') {
    const f = new Figure(190),
      start = range(0, 15),
      delta = pick([1, 2, 5]),
      hidden = range(2, 6)
    f.line([90, 90, 900, 90, 875, 78])
    f.line([900, 90, 875, 104])
    for (let i = 0; i < 8; i++) {
      const x = 100 + i * 110
      f.line([x, 70, x, 96])
      f.label(i === hidden ? '□' : '' + (start + i * delta), x - 40, 105, 80, 38)
    }
    return f.finish('观察数轴，在方框内填上合适的数。', '' + (start + hidden * delta))
  }
  if (kind === 'clock') {
    const f = new Figure(270),
      h = range(1, 12),
      m = pick([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55])
    f.add('clock', 390, 10, 230, 230, h + ':' + m)
    return f.finish(
      '看钟面，写出图中的时间。（　　）时（　　）分。',
      m === 0 ? h + '时整（' + h + '时0分）。' : h + '时' + m + '分。',
    )
  }
  if (kind === 'calendar') {
    const f = new Figure(325),
      first = range(0, 6),
      days = pick([30, 31]),
      d = range(5, 20)
    f.grid(7, 6, 42, 345, 41)
    ;['一', '二', '三', '四', '五', '六', '日'].forEach((s, i) => f.label(s, 345 + i * 42, 7, 42, 28))
    for (let i = 1; i <= days; i++) {
      const idx = first + i - 1
      f.label('' + i, 345 + (idx % 7) * 42, 44 + Math.floor(idx / 7) * 42, 42, 35)
    }
    return f.finish(
      '看这个月的日历，' + d + '日是星期几？',
      '星期' + '一二三四五六日'[(first + d - 1) % 7],
    )
  }
  if (kind === 'ruler') {
    const f = new Figure(180),
      a = range(0, 3),
      b = a + range(3, 6),
      x = 120,
      step = 72
    f.add('rect', x - 9, 90, step * 10 + 18, 68)
    for (let i = 0; i <= 100; i++) {
      const xx = x + (i * step) / 10
      f.line([xx, 90, xx, i % 10 === 0 ? 119 : i % 5 === 0 ? 110 : 103])
      if (i % 10 === 0) f.label('' + i / 10, xx - 16, 122, 32, 22)
    }
    f.line([x + a * step, 48, x + b * step, 48])
    f.line([x + a * step, 35, x + a * step, 62])
    f.line([x + b * step, 35, x + b * step, 62])
    return f.finish('看刻度尺，线段长多少厘米？', b - a + '厘米。')
  }
  if (kind === 'angle') {
    const f = new Figure(280),
      a = pick([30, 45, 60, 90, 120, 135, 150]),
      r = (a * Math.PI) / 180,
      cx = 420,
      cy = 220
    f.line([cx + 200, cy, cx, cy, cx + 200 * Math.cos(r), cy - 200 * Math.sin(r)])
    f.label('O', cx - 28, cy + 5, 35, 35)
    return f.finish(
      '用量角器量一量下面的角，再写出它是什么角。',
      a + '°，' + (a < 90 ? '锐角' : a === 90 ? '直角' : '钝角'),
    )
  }
  if (kind === 'plane') {
    const f = new Figure(310),
      a = range(6, 10),
      b = range(3, 5),
      scale = 24
    if (/圆(?!柱|锥)/.test(input)) {
      const r = range(3, 6),
        cx = 465,
        cy = 140,
        rad = 112
      f.add('circle', cx - rad, cy - rad, rad * 2, rad * 2)
      f.line([cx, cy, cx + rad, cy])
      f.add('dot', cx - 4, cy - 4, 8, 8)
      f.label('r=' + r + 'cm', cx + 10, cy - 30, rad - 18, 22)
      const circ = input.includes('周长')
      return f.finish(
        '取π＝3.14，求图中圆的' + (circ ? '周长' : '面积') + '。',
        (circ ? 2 * 3.14 * r : 3.14 * r * r).toFixed(2) + (circ ? '厘米' : '平方厘米'),
      )
    }
    if (input.includes('正方形')) {
      const s = range(4, 9),
        px = s * 22
      f.add('square', 390, 32, px, px)
      f.label(s + '厘米', 390, 32 + px + 10, px, 30)
      const area = !input.includes('周长')
      return f.finish(
        '求图中正方形的' + (area ? '面积' : '周长') + '。',
        area ? s + '×' + s + '＝' + s * s + '平方厘米' : s + '×4＝' + 4 * s + '厘米',
      )
    }
    if (/三角形|平行四边形|梯形/.test(input)) {
      const x = 275,
        y = 35,
        h = b * scale,
        bottom = y + h,
        w = a * scale
      let name = '三角形',
        area = (a * b) / 2
      if (input.includes('平行四边形')) {
        name = '平行四边形'
        area = a * b
        f.line([x + 64, y, x + w + 64, y, x + w, bottom, x, bottom, x + 64, y])
      } else if (input.includes('梯形')) {
        const c = range(2, 4)
        name = '梯形'
        area = ((a + c) * b) / 2
        f.line([x + 48, y, x + 48 + c * scale, y, x + w, bottom, x, bottom, x + 48, y])
        f.label(c + '厘米', x + 48, y - 29, c * scale, 25)
      } else f.line([x, bottom, x + w, bottom, x + 72, y, x, bottom])
      for (let i = 0; i < h; i += 16) f.line([x + 72, y + i, x + 72, y + Math.min(h, i + 8)])
      f.label(a + '厘米', x, bottom + 9, w, 32)
      f.label('高' + b + '厘米', x + 80, y + h / 2 - 18, 135, 34)
      return f.finish('根据标注，求图中' + name + '的面积。', area + '平方厘米。')
    }
    f.add('rect', 300, 30, a * scale, b * scale)
    f.label(a + '厘米', 300, 30 + b * scale + 12, a * scale, 32)
    f.label(b + '厘米', 300 + a * scale + 9, 30 + (b * scale) / 2 - 18, 135, 36)
    const area = !input.includes('周长')
    return f.finish(
      '求图中长方形的' + (area ? '面积' : '周长') + '。',
      area
        ? a + '×' + b + '＝' + a * b + '平方厘米'
        : '（' + a + '＋' + b + '）×2＝' + 2 * (a + b) + '厘米',
    )
  }
  if (kind === 'solids') {
    const f = new Figure(300),
      a = range(3, 6),
      b = range(3, 5),
      h = range(2, 4),
      isCylinder = /圆柱|圆锥/.test(input)
    if (isCylinder) {
      f.add(input.includes('圆锥') ? 'cone' : 'cylinder', 385, 15, 175, 210)
      f.label('底面半径' + a + ' cm', 325, 230, 290, 32)
      f.label('高' + h + ' cm', 575, 105, 155, 36)
      const con = input.includes('圆锥')
      const vol = ((3.14 * a * a * h) / (con ? 3 : 1)).toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
      const rounded = con && (a * a * h) % 3 !== 0
      return f.finish(
        '取π＝3.14，计算图形的体积' + (con ? '（必要时保留两位小数）' : '') + '。',
        vol + '立方厘米' + (rounded ? '（保留两位小数）' : '。'),
      )
    }
    f.add('cube', 340, 24, 250, 195)
    f.label(a + ' cm', 365, 225, 125, 30)
    f.label(b + ' cm', 550, 200, 115, 28)
    f.label(h + ' cm', 595, 100, 110, 30)
    return f.finish(
      '根据图中长、宽、高，求长方体的体积。',
      a + '×' + b + '×' + h + '＝' + a * b * h + '立方厘米。',
    )
  }
  if (kind === 'net') {
    const f = new Figure(340),
      size = 66
    ;[
      [0, 1],
      [1, 0],
      [1, 1],
      [1, 2],
      [1, 3],
      [2, 1],
    ].forEach(([x, y]) => f.add('square', 400 + x * size, 22 + y * size, size, size))
    return f.finish('这个展开图可以折成什么立体图形？', '正方体。')
  }
  if (kind === 'fraction') {
    const f = new Figure(260),
      d = range(3, 8),
      n = range(1, d - 1),
      x = 130,
      w = 720 / d
    if (/圆|扇形/.test(input)) {
      f.add('fractionCircle', 390, 8, 230, 230, n + '/' + d)
      return f.finish('图中阴影部分占整个圆的几分之几？', n + '/' + d + '（等值分数也正确）。')
    }
    for (let i = 0; i < d; i++) {
      f.add('rect', x + i * w, 45, w, 110)
      if (i < n) for (let y = 52; y < 145; y += 12) f.line([x + i * w + 5, y, x + (i + 1) * w - 5, y])
    }
    return f.finish('图中阴影部分占整个长方形的几分之几？', n + '/' + d + '（等值分数也正确）。')
  }
  if (kind === 'table' || kind === 'tally' || kind === 'bar' || kind === 'line' || kind === 'pie') {
    const values = Array.from({ length: 4 }, () => range(2, 9)),
      names = ['苹果', '梨', '橘子', '香蕉'],
      f = new Figure(kind === 'pie' ? 320 : 300)
    if (kind === 'table' || kind === 'tally') {
      f.grid(4, 2, 132, 220, 10)
      names.forEach((s, i) => {
        f.label(s, 220 + i * 132, 35, 132, 62)
        if (kind === 'table') f.label('' + values[i], 220 + i * 132, 168, 132, 62)
        else {
          if (!/√|对勾|勾统计/.test(input)) {
            const count = values[i]
            if (count >= 5) f.label('正', 232 + i * 132, 175, 46, 42)
            if (count % 5)
              f.label(
                ['', '一', '丅', '下', '止'][count % 5],
                count >= 5 ? 280 + i * 132 : 232 + i * 132,
                175,
                46,
                42,
              )
          } else
            for (let j = 0; j < values[i]; j++)
              f.label('√', 230 + i * 132 + (j % 4) * 27, 165 + Math.floor(j / 4) * 35, 26, 30)
        }
      })
    } else if (kind === 'pie') {
      const total = pick([40, 60, 80, 100, 120]),
        slices = [
          { name: names[0], pct: 25 },
          { name: names[1], pct: 25 },
          { name: names[2], pct: 50 },
        ],
        target = pick(slices)
      f.add('circle', 370, 14, 240, 240)
      f.line([490, 14, 490, 254])
      f.line([490, 134, 610, 134])
      f.label(names[0], 502, 62, 82, 22)
      f.label('25%', 502, 86, 82, 20)
      f.label(names[1], 502, 166, 82, 22)
      f.label('25%', 502, 190, 82, 20)
      f.label(names[2], 386, 110, 92, 24)
      f.label('50%', 386, 138, 92, 22)
      return f.finish(
        '根据扇形统计图，若共有' + total + '人，喜欢' + target.name + '的有多少人？',
        (total * target.pct) / 100 + '人。',
      )
    } else {
      const x = 220,
        base = 244,
        step = 20
      f.label('人数（人）', 96, 4, 135, 24)
      f.line([x, 36, x, base, 840, base])
      for (let i = 0; i <= 10; i++) {
        f.line([x - 5, base - i * step, x + 5, base - i * step])
        if (i % 2 === 0) f.label('' + i, x - 44, base - i * step - 11, 32, 22)
      }
      values.forEach((v, i) => {
        const xx = x + 95 + i * 140
        f.label(kind === 'line' ? '' + (i + 1) + '月' : names[i], xx - 55, 252, 110, 30)
        if (kind === 'bar') f.add('rect', xx - 24, base - v * step, 48, v * step)
        else f.add('dot', xx - 5, base - v * step - 5, 10, 10)
      })
      if (kind === 'line') f.line(values.flatMap((v, i) => [x + 95 + i * 140, base - v * step]))
    }
    const ask = range(0, 3)
    return f.finish(
      kind === 'line'
        ? '观察折线统计图，第' + (ask + 1) + '月的数据是多少？'
        : '观察' + (kind === 'bar' ? '条形统计图' : '统计表') + '，' + names[ask] + '对应多少人？',
      values[ask] + '人。',
    )
  }
  if (kind === 'route') {
    if (/里程表|里程|沿线|各[大]?站|火车|车站|A市|D市|E市/.test(input)) {
      const f = new Figure(300)
      const ab = range(115, 245)
      const ac = ab + range(135, 265)
      const ad = ac + range(135, 265)
      const ae = ad + range(135, 265)
      const nodes: Array<[string, number, number]> = [
        ['A市', 58, 226],
        ['B市', 158, 162],
        ['C市', 274, 88],
        ['D市', 402, 74],
        ['E市', 524, 62],
      ]
      f.line(nodes.flatMap(([, x, y]) => [x, y]))
      for (const [name, x, y] of nodes) {
        f.add('circle', x - 14, y - 14, 28, 28)
        f.label(name, x - 44, y + 18, 88, 26)
      }
      // Mileage table on right side (x: 590..970, 5 rows x 2 cols)
      const tx = 590,
        ty = 26,
        tw = 380,
        mid = 795,
        rh = 48
      for (let r = 0; r <= 5; r++) f.line([tx, ty + r * rh, tx + tw, ty + r * rh])
      f.line([tx, ty, tx, ty + 5 * rh])
      f.line([mid, ty, mid, ty + 5 * rh])
      f.line([tx + tw, ty, tx + tw, ty + 5 * rh])
      const tableRows: Array<[string, string]> = [
        ['区间', '里程/千米'],
        ['A市—B市', String(ab)],
        ['A市—C市', String(ac)],
        ['A市—D市', String(ad)],
        ['A市—E市', String(ae)],
      ]
      tableRows.forEach(([col1, col2], idx) => {
        const ly = ty + idx * rh + 10
        f.label(col1, tx + 6, ly, mid - tx - 12, 28)
        f.label(col2, mid + 6, ly, tx + tw - mid - 12, 28)
      })
      const q2 = pick([
        { from: 'B市', to: 'E市', d1: ab, d2: ae },
        { from: 'C市', to: 'E市', d1: ac, d2: ae },
        { from: 'B市', to: 'D市', d1: ab, d2: ad },
      ])
      return f.finish(
        `下面是“A市—E市”沿线各大站的火车里程表。\nA市—B市${ab}千米，A市—C市${ac}千米，A市—D市${ad}千米，A市—E市${ae}千米。\n(1) B市到C市有多少千米？\n(2) ${q2.from}到${q2.to}有多少千米？`,
        `(1) ${ac}－${ab}＝${ac - ab}（千米）；(2) ${q2.d2}－${q2.d1}＝${q2.d2 - q2.d1}（千米）。`,
      )
    }
    const f = new Figure(230),
      a = range(2, 8),
      b = range(2, 8)
    f.line([170, 80, 500, 80, 830, 80])
    ;['A站', 'B站', 'C站'].forEach((n, i) => {
      f.add('circle', 150 + i * 330, 60, 40, 40)
      f.label(n, 110 + i * 330, 110, 120, 32)
    })
    if (input.includes('比例尺')) {
      f.label(a + '厘米', 270, 30, 130, 30)
      f.label(b + '厘米', 595, 30, 130, 30)
      return f.finish(
        '示意图上两段距离如图，比例尺为1∶100000。沿路线从A站到C站实际距离是多少千米？',
        a + b + '千米。',
      )
    }
    f.label(a + '千米', 270, 30, 130, 30)
    f.label(b + '千米', 595, 30, 130, 30)
    return f.finish('沿路线从A站到C站一共多少千米？', a + '＋' + b + '＝' + (a + b) + '千米。')
  }
  if (kind === 'probability') {
    const f = new Figure(270),
      n = range(1, 5)
    if (input.includes('转盘')) {
      f.add('fractionCircle', 385, 12, 230, 230, n + '/6')
      return f.finish(
        '均匀转盘被平均分成6份，转动一次，指针停在阴影区域的可能性是几分之几？',
        n + '/6（等值分数也正确）。',
      )
    }
    f.add('rect', 420, 20, 160, 160)
    const pips: Record<number, Array<[number, number]>> = {
      1: [[500, 100]],
      2: [[456, 56], [544, 144]],
      3: [[456, 56], [500, 100], [544, 144]],
      4: [[456, 56], [544, 56], [456, 144], [544, 144]],
      5: [[456, 56], [544, 56], [500, 100], [456, 144], [544, 144]],
    }
    for (const [px, py] of pips[n]) f.add('dot', px - 10, py - 10, 20, 20)
    return f.finish(
      '一个六个面分别为1至6点的均匀骰子，掷一次，点数大于图示点数的可能性是几分之几？',
      6 - n + '/6（等值分数也正确）。',
    )
  }
  if (kind === 'measurement') {
    const f = new Figure(270),
      n = range(2, 7)
    f.add('rect', 465, 35, 70, 186)
    f.add('rect', 466, 221 - n * 22, 68, n * 22)
    for (let i = 221 - n * 22 + 8; i < 221; i += 12) f.line([470, i, 530, i])
    for (let i = 0; i <= 8; i++) {
      f.line([535, 221 - i * 22, i % 2 === 0 ? 555 : 548, 221 - i * 22])
      if (i % 2 === 0) f.label('' + i, 560, 210 - i * 22, 40, 22)
    }
    return f.finish('观察量杯刻度，每一格代表100毫升，水量是多少？', n * 100 + '毫升。')
  }
  if (kind === 'writing') {
    const f = new Figure(175)
    for (let j = 0; j < 5; j++) {
      const x = 240 + j * 100
      f.add('square', x, 25, 85, 85)
      f.line([x + 42.5, 25, x + 42.5, 110])
      f.line([x, 67.5, x + 85, 67.5])
    }
    return f.finish(
      '在田字格中认真书写：' + pick(['春天', '山水', '友爱', '明亮']) + '。',
      '按题干正确书写，注意字形。',
    )
  }
  const f = new Figure(260),
    icon = pick(Object.values(fixedIcons))
  const key = Object.keys(fixedIcons).find((k) => fixedIcons[k] === icon) || ''
  if (kind === 'picture') {
    f.add('tree', 45, 20, 140, 190)
    f.add('house', 270, 35, 185, 180)
    f.add('person', 540, 62, 100, 145)
    f.add('dog', 690, 115, 120, 100)
    f.add('sun', 800, 12, 88, 88)
    return f.finish(
      '看图写话：图中有什么？试着说出一件可能发生的事情。',
      '开放题，围绕图中人物和场景，语句通顺即可。',
    )
  }
  f.add(icon, 420, 25, 160, 190)
  return f.finish('看图写出名称。（　　）', key)
}
export function createFigureVariant(kind: FigureKind, input = '') {
  return make(kind, input)
}
export function diagramVariation(
  prompt: string,
  topic = '',
  subject = '数学',
  flag = false,
): Exercise | null {
  const s = topic + ' ' + prompt
  const visual =
    flag ||
    /看图|如图|下面的图|点子图|方格纸|图中|左图|右图|钟面|统计图|在图上|展开图|图形排列|数轴|计数器|量角器|刻度尺|里程表|沿线/.test(
      s,
    )
  if (!visual) return null
  if (subject === '语文' || subject === '英语') {
    if (/田字格|米字格|书写|描红/.test(s) && subject === '语文') return make('writing')
    if (/写话|看图作文|描述图画/.test(s) && subject === '语文') return make('picture')
    if (/看图|图片|picture|图中|配图|单词/.test(s)) {
      if (subject === '英语') {
        const word = pick(Object.keys(en)),
          f = new Figure(240)
        f.add(en[word], 410, 10, 180, 200)
        return f.finish('Look at the picture and write the English word.（　　）', word)
      }
      return make('icons')
    }
    return null
  }
  const tests: Array<[RegExp, FigureKind]> = [
    [/人民币|纸币|硬币|读一读.*元/, 'money'],
    [/点子图.*角|角.*点子图/, 'dots'],
    [/轴对称|对称轴/, 'symmetry'],
    [/平移|旋转/, 'transform'],
    [/数对|坐标/, 'position'],
    [/点子图/, 'dots'],
    [/方格/, 'grid'],
    [/十格框/, 'tenframe'],
    [/计数器|算盘/, 'abacus'],
    [/数轴/, 'numberline'],
    [/钟面|时钟|钟表/, 'clock'],
    [/日历/, 'calendar'],
    [/直尺|刻度尺|测量线段/, 'ruler'],
    [/量角器|角的度量|角的测量|角的分类/, 'angle'],
    [/展开图/, 'net'],
    [/体积|圆柱|圆锥|长方体|正方体/, 'solids'],
    [/扇形统计图/, 'pie'],
    [/折线统计图/, 'line'],
    [/条形统计图/, 'bar'],
    [/正字|画.√.|画.正./, 'tally'],
    [/统计|调查|数据整理/, 'table'],
    [/里程表|里程|沿线|各[大]?站|火车|车站|路线|距离|比例尺/, 'route'],
    [/可能性|骰子|转盘/, 'probability'],
    [/规律|排列/, 'pattern'],
    [/量杯|容量|测量仪器/, 'measurement'],
    [/分数|阴影|涂色/, 'fraction'],
    [
      /(长方形|正方形|三角形|梯形|平行四边形|圆).*(面积|周长)|(面积|周长).*(长方形|正方形|三角形|梯形|平行四边形|圆)/,
      'plane',
    ],
    [/数数|数一数|一共多少个|一共有几个/, 'count'],
  ]
  for (const [re, k] of tests) if (re.test(s)) return make(k, s)
  return null
}
