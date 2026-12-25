import { requireThat as check } from './deepseek.mjs'

export const transcriptionGuide = `你是试卷排版员。完整录入整页原印刷内容，按原格式重建未作答的一页。不要解答、修正错选项、改动数据或题号、推断缺失内容。排除手写、批改、学生连线、演算和拍摄背景。只返回 JSON {"blocks":[...]}，按阅读顺序排列。
块含 type 及适用字段。纯文本保留汉字、单位、标点、题号、分数、小数点；中文句中使用全角标点（，；：。！？），小数点、算式符号与英文单位保持半角。填写处只写（　　）、□ 或 ____，等号后要作答的只写到等号。判断题末尾的（　　）紧跟题干末尾，不要另起一行。页底装订页码（如孤立数字 151）不必作为正文块输出。残缺页眉只录清晰可读的字。不添加原图没有的内容。
title 整卷标题，section 大题标题，sub 小节标题，text 印刷段落（如“时间：90分钟  满分：100分”副标题或说明）：用 text 字段保留原文，包括题型、序号、说明和分值。务必保留从中间开始的原编号。
question 单道题：text 为完整原题干（包括印刷题号，题号后空一格，长题干按印刷原行断行）。选项另放在 choices 字符串数组，每项保留 A. 等原标号，cols 为每行选项数；题内表格另填 table 二维字符串数组，逐行逐格原样抄。正字统计须原样保留，最后未满的正字用 一、T、下、止 表示1、2、3、4笔，不得换成数字。不要把图表内容并入题干。
grid 无边框多栏如口算、比大小、脱式计算、竖式、成组小题：rows 二维字符串数组，按原图从左到右、从上到下逐格抄。同一行多算式不要合成一串，几行几列就排几行几列。比大小填符号处用 ○ 表示（如 15×6 ○ 31×5）。竖式计算每道题放一个格，按换行分三行（若有单位表头则第一行写横向单位如“元 角”或“米 分米”，绝不要竖着拆成“分\n米米”；下一行写被加/被减数如 2.9；最后一行写运算符与第二个数如 + 17.5 或 - 6.8，去掉学生横线下的得数）。保留等号，去掉手写结果。脱式计算每行下设 space 为 3 到 4，竖式设 2 到 3，普通口算设 0。小标题另设 sub 块。table 有框表格也用 rows。match 左右列文字连线题用 rows，逐行左右各一项，保持原顺序，不配对。
figure 插图、几何图、路线图、看图连线整组图：务必按原卷真实上下位置输出（若图在问题(1)(2)上方，绝不可把图挪到(1)(2)后面；若图在左、表格在右并排，可将图设 column=1、表格设 column=2，随后的小问不填 column）。height 为图高相对版心宽的千分数，items 列全独立部件，每项 {"icon":"图元名","box":[左,上,右,下]}。box 相对本图块横纵各0至1000，左上为原点。路线图或数轴上的站点圆圈 circle 中心必须准确落在折线端点/拐点上，站名 label 放在圆圈正下方不与线条重叠。保留朝向、上下左右位置、数量和视图差别。图片连线题的大场景和所有待连图形、动物等都在一个 figure 内，各自独立。不要用文字代替图，不要画学生连线。可用图元 cat,bird,snail,rabbit,fish,apple,star,tree,house,cube,cylinder,circle,triangle,rect,square,dot,clock,label。house 指定 view 为 perspective（立体）、front（尖顶正面）、side（宽边）或 top（俯视图），door 为 left、right、front 或 none，chimney 为 left、right 或 none，按可见特征区分。逐一检查每个面，看到两堵墙用 perspective，门在哪个面就用对应的 left 或 right。宽墙面没有门时 door 用 none。俯视孔洞要还原。动物只看得到后背时 facing 用 back。动物用 facing 为 left、right 或 back。label 用 text 写原标注。clock 用 text 写时分。可用常见实物 pear,orange,banana,watermelon,strawberry,dog,butterfly,panda,flower,pencil,eraser,ruler,book,backpack,pencilcase,cup,umbrella,car,bus,train,bike,plane,boat,ball,sun,cloud,snow,shirt,shoe,person,music,football,basketball,rope,chicken,duck,grapes,carrot,tomato,table,chair,bottle,hat,moon,cone。货币用 banknote 或 coin，text 仅记录清晰原印刷的单位和面额，如 5元、5角、1分；不要画肖像或真币细节。点阵每个点用 dot，空白方格用 lines。其他图形用 icon 为 lines 的折线，paths 为多条折线数组，每条是 [x1,y1,x2,y2,...]，坐标相对部件内部0到1000。只画原印刷线。不得返回代码、SVG、图片链接。
通常单栏，不填写 column；若确实左右独立分栏（或图左表右并排），左栏各块 column=1 右栏 column=2。共用标题不填。普通横排多题用 grid。应用题/解决问题可指定 space 为 4 到 6 行留出答题空间。模糊难辨在块上填 uncertain:true；看不清处用□标明。没有习题或正文返回 {"blocks":[]}。完成后逐行核对题号、原选项、表格、各列算式、图形位置和小节标题。`

const kinds = new Set([
  'title',
  'section',
  'sub',
  'text',
  'question',
  'grid',
  'table',
  'match',
  'figure',
])
const icons = new Set(
  'cat bird snail rabbit fish apple star tree house cube cylinder circle triangle rect square dot clock label lines pear orange banana watermelon strawberry dog butterfly panda flower pencil eraser ruler book backpack pencilcase cup umbrella car bus train bike plane boat ball sun cloud snow shirt shoe person music football basketball rope chicken duck grapes carrot tomato table chair bottle hat moon cone banknote coin fractionCircle'.split(
    ' ',
  ),
)
function assert(value) {
  check(value, 502, '原卷内容不完整，请重试或换用清晰的整页照片。')
}
function plain(value, max = 1600) {
  assert(typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)))
  const s = String(value).trim()
  assert(s.length <= max)
  return s
}
function rows(value) {
  assert(Array.isArray(value) && value.length > 0 && value.length <= 60)
  const matrix = value.map((row) => {
    assert(Array.isArray(row) && row.length > 0 && row.length <= 24)
    return row.map((s) => plain(s ?? '', 400))
  })
  assert(matrix.some((row) => row.some(Boolean)))
  return matrix
}
function drawing(item) {
  assert(item && icons.has(item.icon) && Array.isArray(item.box) && item.box.length === 4)
  const valid = (v) => Number.isFinite(v) && v >= 0 && v <= 1000
  const [l, t, r, b] = item.box
  assert(item.box.every(valid) && l < r && t < b)
  const shape = { icon: item.icon, box: item.box }
  if (item.icon === 'lines') {
    assert(Array.isArray(item.paths) && item.paths.length > 0 && item.paths.length <= 100)
    shape.paths = item.paths.map((line) => {
      assert(Array.isArray(line))
      const coords = line.flat()
      assert(
        coords.length >= 4 && coords.length <= 400 && coords.length % 2 === 0 && coords.every(valid),
      )
      return coords
    })
  }
  if (['label','clock','banknote','coin','fractionCircle'].includes(item.icon)) {
    shape.text = plain(item.text, 120)
    assert(shape.text)
    if(item.icon==='banknote'||item.icon==='coin') assert(/^(?:\d{1,3})(?:元|角|分)$/.test(shape.text))
    if(item.icon==='fractionCircle'){ const [n,d]=shape.text.split('/').map(Number);assert(/^\d+\/\d+$/.test(shape.text)&&Number.isInteger(n)&&Number.isInteger(d)&&n>=0&&n<=d&&d>=2&&d<=24) }
  }
  for (const [key, values] of Object.entries({
    view: ['perspective', 'front', 'side', 'top'],
    door: ['left', 'right', 'front', 'none'],
    chimney: ['left', 'right', 'none'],
    facing: ['left', 'right', 'back'],
  }))
    if (values.includes(item[key])) shape[key] = item[key]
  return shape
}
export function readPaper(input) {
  assert(Array.isArray(input?.blocks) && input.blocks.length > 0 && input.blocks.length <= 180)
  const blocks = input.blocks.map((b) => {
    assert(b && kinds.has(b.type))
    const out = { type: b.type }
    if (b.text != null) out.text = plain(b.text, 3200)
    if(b.position && typeof b.position==='object'){
      const {x,y,w,h}=b.position
      if([x,y,w,h].every(Number.isFinite)&&x>=0&&y>=0&&w>0&&h>0&&x+w<=1.001&&y+h<=1.001)out.position={x,y,w,h}
    }
    if (b.uncertain === true) out.uncertain = true
    if (b.column === 1 || b.column === 2) out.column = b.column
    if (Number.isFinite(b.space)) out.space = Math.min(18, Math.max(0, Math.round(b.space)))
    if (['grid', 'table', 'match'].includes(b.type)) out.rows = rows(b.rows)
    else if (b.type === 'figure') {
      assert(Array.isArray(b.items) && b.items.length && b.items.length <= 120)
      out.height = Math.max(60, Math.min(1600, Number(b.height) || 260))
      out.items = b.items.map(drawing)
    } else assert(out.text)
    if (b.table?.length) out.table = rows(b.table)
    if (b.choices?.length) {
      assert(Array.isArray(b.choices) && b.choices.length <= 20)
      out.choices = b.choices.map((v) => plain(v, 800))
      assert(out.choices.every(Boolean))
      out.cols = Math.min(
        out.choices.length,
        Math.max(1, Math.round(+b.cols || Math.min(4, out.choices.length))),
      )
      out.text = out.text?.replace(
        /(?<![点角边线面图段])[（(]\s*[A-HＡ-Ｈ]\s*[)）]/gu,
        '（　　）',
      )
    }
    return out
  })
  assert(JSON.stringify(blocks).length < 90000)
  return { schema: 1, blocks }
}
