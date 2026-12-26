export interface Illustration {
  icon: string
  box: [number, number, number, number]
  facing?: 'left' | 'right' | 'back'
  view?: 'front' | 'side' | 'perspective' | 'top'
  chimney?: 'left' | 'right' | 'none'
  door?: 'left' | 'right' | 'front' | 'none'
  text?: string
  paths?: number[][]
}
export interface TableStyle {
  version: number
  width: number
  left: number
  aspect: number
  columns: number[]
  heights: number[]
  merges: number[][]
}
export interface Block {
  type: 'title' | 'section' | 'sub' | 'text' | 'question' | 'grid' | 'table' | 'match' | 'figure'
  text?: string
  choices?: string[]
  cols?: number
  rows?: string[][]
  table?: string[][]
  tableStyle?: TableStyle
  items?: Illustration[]
  sourceBox?: [number, number, number, number]
  imageUrl?: string
  figureCaptions?: string[]
  cropVersion?: number
  imageAspect?: number
  widthFrac?: number
  height?: number
  column?: 1 | 2
  space?: number
  uncertain?: boolean
  position?:{x:number;y:number;w:number;h:number}
}
export interface Paper {
  schema: 1
  blocks: Block[]
  original?: Block[]
  reviewed?: boolean
  rebuilt?:boolean
  error?: string
}
export const blockNames: Record<Block['type'], string> = {
  title: '页眉',
  section: '大题',
  sub: '小节',
  text: '正文',
  question: '题目',
  grid: '分栏',
  table: '表格',
  match: '连线',
  figure: '插图',
}
export interface VerticalCalc {
  units: string[]
  a: string
  op: string
  b: string
}

/**
 * Parse a vertical arithmetic cell (including decimal vertical addition/subtraction
 * with optional unit headers like "元 角", "米 分米", or VLM-garbled "分\n米米").
 */
export function parseVerticalCalc(raw: string): VerticalCalc | null {
  const rows = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s && !/^[-—_─=]+$/.test(s))
  if (rows.length < 2 || rows.length > 5) return null
  const bottom = rows[rows.length - 1]
  const top = rows[rows.length - 2]
  const bm = bottom.match(/^([+＋−\-－×*])\s*(\d+(?:\.\d+)?)$/)
  const tm = top.match(/^(\d+(?:\.\d+)?)$/)
  if (!bm || !tm) return null
  const op = bm[1] === '+' || bm[1] === '＋' ? '+' : bm[1] === '×' || bm[1] === '*' ? '×' : '−'
  const headText = rows.slice(0, -2).join(' ').replace(/\s+/g, ' ').trim()
  let units: string[] = []
  if (headText) {
    const compact = headText.replace(/\s+/g, '')
    if (/^(?:分米米|米分米|米分)$/.test(compact)) units = ['米', '分米']
    else if (/^元角分$/.test(compact)) units = ['元', '角', '分']
    else if (/^元角$/.test(compact)) units = ['元', '角']
    else if (/^厘米毫米$/.test(compact)) units = ['厘米', '毫米']
    else if (/^分米厘米$/.test(compact)) units = ['分米', '厘米']
    else if (/^千克克$/.test(compact)) units = ['千克', '克']
    else if (/^[\u4e00-\u9fff\s]+$/.test(headText)) {
      const split = headText.split(/\s+/).filter(Boolean)
      if (split.length <= 3 && split.every((u) => u.length <= 2)) units = split
      else return null
    } else return null
  }
  return { units, a: tm[1], op, b: bm[2] }
}

export const drawingNames: Record<string, string> = {
  kickBall:'踢足球', swimmer:'游泳', skipping:'跳绳', kickShuttle:'踢毽子',
  house: '房屋',
  cat: '小猫',
  bird: '小鸟',
  snail: '蜗牛',
  rabbit: '兔子',
  fish: '小鱼',
  apple: '苹果',
  star: '星形',
  tree: '树',
  cube: '长方体',
  cylinder: '圆柱',
  circle: '圆形',
  rect: '矩形',
  square: '正方形',
  dot: '圆点',
  triangle: '三角形',
  clock: '钟面',
  label: '标注',
  lines: '线条',
  banknote:'货币示意', coin:'硬币示意', fractionCircle:'分数圆', pear:'梨', orange:'橘子', banana:'香蕉', watermelon:'西瓜', strawberry:'草莓', dog:'小狗', butterfly:'蝴蝶', panda:'熊猫', flower:'花', pencil:'铅笔', eraser:'橡皮', ruler:'直尺', book:'书', backpack:'书包', pencilcase:'文具盒', cup:'杯子', umbrella:'雨伞', car:'汽车', bus:'公交车', train:'火车', bike:'自行车', plane:'飞机', boat:'船', ball:'球', sun:'太阳', cloud:'云', snow:'雪花', shirt:'上衣', shoe:'鞋', person:'人物', music:'音符', football:'足球', basketball:'篮球', rope:'跳绳', chicken:'鸡', duck:'鸭', grapes:'葡萄', carrot:'胡萝卜', tomato:'番茄', table:'桌子', chair:'椅子', bottle:'瓶子', hat:'帽子', moon:'月亮', cone:'圆锥',
}
